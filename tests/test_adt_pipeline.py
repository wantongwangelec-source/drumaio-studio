import json
import shutil
import sys
from types import SimpleNamespace

import numpy as np
import pretty_midi
import pytest
import soundfile

from sidecar.src.drummer_adt import pipeline, transcribe_mt3, transcribe_stem_first
from sidecar.src.drummer_adt.separate_drum_kit import STEM_LABELS


def write_drum_midi(path, notes):
    midi = pretty_midi.PrettyMIDI(resolution=960)
    drums = pretty_midi.Instrument(0, is_drum=True)
    for start, pitch in notes:
        drums.notes.append(pretty_midi.Note(100, pitch, start, start + 0.02))
    midi.instruments.append(drums)
    midi.write(str(path))


def cells(result, drum):
    pattern = result["pattern"]
    return {i for i, mark in enumerate(pattern["grid"][pattern["drums"].index(drum)]) if mark}


@pytest.fixture
def rhythm(tmp_path, monkeypatch):
    """Use the same MIDI onset fixture at each model boundary, keeping the real quantizer."""
    audio = tmp_path / "exercise.wav"
    soundfile.write(audio, np.zeros(8000 * 5, dtype=np.float32), 8000)
    notes = [(2, 35), (2.5, 38), (3, 35), (3.5, 38), (4, 35), (4.5, 38)]
    calls = []

    def separate(src, dst):
        calls.append("separate")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)

    def track(src, dst):
        assert src.name == "drums.wav"
        beats = {"bpm": 117, "time_signature_numerator": 4,
                 "downbeats": [2.0, 4.0, 6.0], "beats": [i / 2 for i in range(13)]}
        dst.write_text(json.dumps(beats))
        return beats

    def midi_writer(route):
        def write(_source, destination, **_options):
            calls.append(route)
            write_drum_midi(destination, notes)
        return write

    def stems(src, dest):
        calls.append("kit")
        dest.mkdir(parents=True, exist_ok=True)
        files = {}
        for label in STEM_LABELS:
            path = dest / f"exercise_({label}).wav"
            shutil.copyfile(src, path)
            files[label] = path
        return files

    def no_activations(*args, **kwargs):
        raise RuntimeError("model weights unavailable in this test")

    monkeypatch.setattr(pipeline, "separate_drums", separate)
    monkeypatch.setattr(pipeline, "track_beats", track)
    monkeypatch.setattr(pipeline, "separate_drum_kit", stems)
    monkeypatch.setattr(pipeline, "transcribe_drum_stem", midi_writer("adtof"))
    monkeypatch.setattr(pipeline, "transcribe_from_stems", midi_writer("jarredou"))
    monkeypatch.setattr(transcribe_mt3, "transcribe_drum_stem", midi_writer("mt3"))
    monkeypatch.setattr(transcribe_stem_first, "transcribe_stem_first", midi_writer("stem-first"))
    monkeypatch.setitem(sys.modules, "adtof_pytorch", SimpleNamespace(transcribe_to_midi=no_activations))
    monkeypatch.setenv("DRUMMER_EIGHTH_SNAP", "1")
    monkeypatch.delenv("DRUMMER_CRASH_SPLIT", raising=False)
    return audio, calls


@pytest.mark.parametrize("route,transcribers", [
    ("adtof", ["adtof"]), ("jarredou", ["kit", "jarredou"]), ("mt3", ["mt3"]),
    ("stem-first", ["kit", "stem-first"]), ("hybrid", ["adtof", "adtof", "kit", "jarredou"]),
])
def test_pipeline_keeps_intro_and_real_note_locations_for_each_transcriber(rhythm, tmp_path, route, transcribers):
    audio, calls = rhythm
    progress = []
    out = tmp_path / "candidate.json"
    result = pipeline.run_pipeline(audio, out, workdir=tmp_path / "cache", transcriber=route,
                                   progress_cb=lambda *args: progress.append(args))
    assert calls == ["separate", *transcribers]
    assert json.loads(out.read_text()) == result
    assert result["pattern"]["bars"] == 3
    assert result["pattern"]["bpm"] == 120
    assert result["bgmConfig"]["offsetMs"] == 0
    assert cells(result, "Kick") == {16, 24, 32}
    assert cells(result, "Snare") == {20, 28, 36}
    assert result["_meta"]["transcriber_used"] == route
    if route == "hybrid":
        assert result["_meta"]["hybrid"]["snare_source"] == "adtof"
        assert result["_meta"]["cleanup"]["structural_consensus"]["applied"] is False
    else:
        assert result["_meta"]["hybrid"] is None
    assert progress == [(phase, value) for phase in ("separating", "detecting-beats", "classifying", "quantizing")
                        for value in (0.0, 1.0)]


def test_pipeline_uses_model_cache_and_can_trim_the_intro_on_explicit_request(rhythm, tmp_path, monkeypatch):
    audio, calls = rhythm
    cache = tmp_path / "cache"
    out = tmp_path / "take.json"
    decision = SimpleNamespace(p95_density=8, threshold=6, transcriber="jarredou",
                               as_dict=lambda: {"transcriber": "jarredou"})
    monkeypatch.setattr(pipeline, "route_transcriber", lambda _stem: decision)
    pipeline.run_pipeline(audio, out, workdir=cache, transcriber="auto")
    assert calls == ["separate", "kit", "jarredou"]
    calls.clear()
    result = pipeline.run_pipeline(audio, out, workdir=cache, transcriber="auto",
                                   trim_to_drums=True, skip_separation=True)
    assert calls == ["jarredou"]
    assert result["_meta"]["routing"] == {"transcriber": "jarredou"}
    assert result["_meta"]["first_downbeat_sec"] == 2.0
    assert result["bgmConfig"]["offsetMs"] == -2000
    assert cells(result, "Kick") == {0, 8, 16}
    assert result["pattern"]["bars"] == 2

    # A completion marker cannot make a partially lost stem cache reusable.
    (cache / "stems" / audio.stem / "drum_kit" / "exercise_(hh).wav").unlink()
    calls.clear()
    pipeline.run_pipeline(audio, out, workdir=cache, transcriber="jarredou", skip_separation=True)
    assert calls == ["kit", "jarredou"]


def test_safe_mode_env_makes_the_pipeline_separate_in_memory_bounded_chunks(rhythm, tmp_path, monkeypatch):
    """The shell restarts a job with DRUMAIO_ADT_SAFE=1 after the OS killed the backend for
    running out of memory; the pipeline must then ask for chunked separation, and must not
    pass the flag on the normal path (a plain two-argument call)."""
    audio, _ = rhythm
    seen = []

    def separate(src, dst, **options):
        seen.append(options)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    monkeypatch.setattr(pipeline, "separate_drums", separate)

    monkeypatch.delenv("DRUMAIO_ADT_SAFE", raising=False)
    pipeline.run_pipeline(audio, tmp_path / "a.json", workdir=tmp_path / "cache", transcriber="adtof")
    monkeypatch.setenv("DRUMAIO_ADT_SAFE", "1")
    pipeline.run_pipeline(audio, tmp_path / "b.json", workdir=tmp_path / "cache", transcriber="adtof")
    monkeypatch.delenv("DRUMAIO_ADT_SAFE", raising=False)
    assert seen == [{}, {"safe": True}]


def test_pipeline_rejects_an_unknown_transcriber(rhythm, tmp_path):
    audio, _ = rhythm
    with pytest.raises(ValueError, match="unknown transcriber"):
        pipeline.run_pipeline(audio, tmp_path / "out.json", workdir=tmp_path / "cache", transcriber="fake")


def _correction_grid(bars=2, **marks):
    from sidecar.src.drummer_adt.drum_mapping import DRUMMER_DRUM_ORDER

    return [[int(cell in marks.get(drum, ())) for cell in range(bars * 16)]
            for drum in DRUMMER_DRUM_ORDER]


def test_physical_cleanup_keeps_the_opening_crash_and_the_supported_hihat_voice():
    from sidecar.src.drummer_adt.drum_mapping import drummer_index

    grid = _correction_grid(Kick={16}, Snare={20}, **{
        "Hi-Hat Closed": {2, 4, 6}, "Hi-Hat Open": {4, 10, 12},
        "Crash 1": {0, 7, 17}, "Crash 2": {18, 20},
    })
    assert pipeline._apply_physical_cleanup(grid) == {"hat_conflicts_resolved": 1, "isolated_crashes_dropped": 2}
    active = lambda drum: np.flatnonzero(grid[drummer_index(drum)]).tolist()
    assert active("Crash 1") == [0, 17]
    assert active("Crash 2") == [20]
    assert active("Hi-Hat Closed") == [2, 4, 6]
    assert active("Hi-Hat Open") == [10, 12]


def test_eighth_note_snap_stands_down_for_syncopated_rows_and_preserves_sparse_accents():
    from sidecar.src.drummer_adt.drum_mapping import drummer_index

    sparse = {0, 7}
    straight_kicks = {0, 4, 8, 12, 16, 20, 24, 29}
    grid = _correction_grid(Kick=straight_kicks, Snare=sparse,
                            **{"Hi-Hat Closed": set(range(0, 32, 2))})
    diag = pipeline._snap_eighth_dominant_drums(grid)
    assert diag == {"eighth_snap_rows": 1, "eighth_snap_moved": 1}
    assert set(np.flatnonzero(grid[drummer_index("Kick")])) == straight_kicks - {29} | {28}
    assert set(np.flatnonzero(grid[drummer_index("Snare")])) == sparse
    syncopated = _correction_grid(Kick=set(range(1, 32, 2)), Snare={4, 12})
    frozen = [row.copy() for row in syncopated]
    assert pipeline._snap_eighth_dominant_drums(syncopated)["eighth_snap_gated"] == 1
    assert syncopated == frozen


def test_tom_bleed_correction_uses_acoustic_support_and_disables_position_priors_in_other_meters(tmp_path):
    from sidecar.src.drummer_adt.drum_mapping import drummer_index

    high, snare, low = [drummer_index(name) for name in ("Tom 1", "Snare", "Tom 3")]
    grid = _correction_grid(Snare={5}, **{"Tom 1": {3, 5, 11}})
    hit_times = [idx * 0.125 for idx in range(32)]
    sr = 8000
    audio = np.zeros((sr * 4, 2))
    for slot, strength in [(3, 0.6), (11, 0.05)]:
        frame = int(hit_times[slot] * sr)
        audio[frame - 200:frame + 200] = strength
    stem = tmp_path / "toms.wav"
    soundfile.write(stem, audio, sr)
    diag = pipeline._suppress_tom_bleed(grid, high, snare, low, tom_stem_path=stem, cell_times_sec=hit_times)
    assert diag == {"tom_snare_shadow_dropped": 1, "tom_floor_moved": 0, "tom_low_energy_dropped": 1}
    assert np.flatnonzero(grid[high]).tolist() == [3]
    dense = _correction_grid(**{"Tom 1": {4, 8, 10, 12, 14, 15}})
    other_meter = [row.copy() for row in dense]
    assert pipeline._suppress_tom_bleed(dense, high, snare, low, dense_min_cells=4)["tom_floor_moved"] == 5
    assert pipeline._suppress_tom_bleed(other_meter, high, snare, low, dense_min_cells=4,
                                       cells_per_bar=12)["tom_floor_moved"] == 0
