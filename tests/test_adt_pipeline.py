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

    def separate(src, dst, *, no_drums_output_path=None):
        calls.append("separate")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        if no_drums_output_path is not None:
            shutil.copyfile(src, no_drums_output_path)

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
    expected_no_drums = tmp_path / "cache" / "stems" / "exercise" / "no_drums.wav"
    assert seen == [
        {"no_drums_output_path": expected_no_drums},
        {"safe": True, "no_drums_output_path": expected_no_drums},
    ]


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


def test_maybe_fix_bar_phase_corrects_quarter_bar_backbeat_flip_and_keeps_pickups():
    # Mirror "也许不应该": 120 BPM (bar=2.0s, beat=0.5s), Snare on beats 1 & 3,
    # Kick on beat 2 & 4-and, Crash on beat 2, pickup snare at start (2.0s).
    bar_dur = 2.0
    first = 2.0
    downbeats = [2.0 + i * bar_dur for i in range(12)]
    kicks = [first + i * bar_dur + 0.5 for i in range(12)] + [first + i * bar_dur + 1.75 for i in range(12)]
    snares = [first + i * bar_dur + 0.0 for i in range(12)] + [first + i * bar_dur + 1.0 for i in range(12)]
    crashes = [first + i * bar_dur + 0.5 for i in (0, 4, 8)]
    toms = [first + 3 * bar_dur + 0.375]

    new_first, new_downs, shift_beats = pipeline._maybe_fix_bar_phase(
        kicks, snares, first, downbeats, bar_dur,
        numerator=4, crash_onsets=crashes, tom_onsets=toms,
    )
    assert shift_beats == 1
    # Because there is a pickup snare at 2.0s (< 2.5s) and first >= bar_dur,
    # one full bar is prepended so the pickup is preserved at bar 1 beat 4 (0.5s -> 2.5s).
    assert new_first == pytest.approx(0.5)
    assert new_downs[0] == pytest.approx(0.5)
    assert new_downs[1] == pytest.approx(2.5)

    # Without pickup hits inside [first, first+0.5), shift cleanly forward to beat 2 (2.5s).
    no_pickup_snares = [t for t in snares if t >= first + 0.5]
    new_first2, new_downs2, shift_beats2 = pipeline._maybe_fix_bar_phase(
        kicks, no_pickup_snares, first, downbeats, bar_dur,
        numerator=4, crash_onsets=crashes, tom_onsets=toms,
    )
    assert shift_beats2 == 1
    assert new_first2 == pytest.approx(2.5)
    assert new_downs2[0] == pytest.approx(2.5)


def test_maybe_fix_bar_phase_picks_beat_4_when_crash_and_kick_sit_on_beat_4():
    bar_dur = 2.0
    first = 0.0
    downbeats = [i * bar_dur for i in range(10)]
    kicks = [i * bar_dur + 1.5 for i in range(10)]
    snares = [i * bar_dur + 0.0 for i in range(10)] + [i * bar_dur + 1.0 for i in range(10)]
    crashes = [i * bar_dur + 1.5 for i in (0, 4, 8)]

    new_first, _, shift_beats = pipeline._maybe_fix_bar_phase(
        kicks, snares, first, downbeats, bar_dur,
        numerator=4, crash_onsets=crashes,
    )
    assert shift_beats == 3
    assert new_first == pytest.approx(1.5)


def test_maybe_fix_bar_phase_keeps_aligned_4_4_and_preserves_half_bar_fix():
    bar_dur = 2.0
    first = 1.0
    downbeats = [first + i * bar_dur for i in range(10)]
    aligned_kicks = [first + i * bar_dur + 0.0 for i in range(10)] + [first + i * bar_dur + 1.0 for i in range(10)]
    aligned_snares = [first + i * bar_dur + 0.5 for i in range(10)] + [first + i * bar_dur + 1.5 for i in range(10)]
    new_first, new_downs, shift_beats = pipeline._maybe_fix_bar_phase(
        aligned_kicks, aligned_snares, first, downbeats, bar_dur, numerator=4,
    )
    assert shift_beats == 0
    assert new_first == pytest.approx(first)
    assert new_downs == downbeats

    half_kicks = [first + i * bar_dur + 1.0 for i in range(10)]
    half_snares = [first + i * bar_dur + 0.0 for i in range(10)]
    hf_first, _, hf_shift = pipeline._maybe_fix_bar_phase(
        half_kicks, half_snares, first, downbeats, bar_dur, numerator=4,
    )
    assert hf_shift == 2
    assert hf_first == pytest.approx(first + 1.0)
    # Backward-compatible wrapper still returns bool.
    _, _, fixed = pipeline._maybe_fix_half_bar_phase(
        half_kicks, half_snares, first, downbeats, bar_dur, numerator=4,
    )
    assert fixed is True


def test_prune_short_crash_bleed_drops_dry_snare_and_kick_leaks_but_keeps_real_crashes(tmp_path):
    from sidecar.src.drummer_adt.drum_mapping import drummer_index

    sr = 44100
    duration = 6.0
    rng = np.random.default_rng(42)
    t_axis = np.arange(int(sr * duration), dtype=np.float32) / sr
    y = np.zeros_like(t_axis)

    def add_burst(start_sec: float, decay_sec: float, amp: float, *, band_noise: bool = True, low_hz: float = 0.0):
        idx = t_axis >= start_sec
        dt = t_axis[idx] - start_sec
        env = np.exp(-dt / decay_sec).astype(np.float32)
        if band_noise:
            # High-frequency cymbal/snare-wire hiss centered above 6 kHz
            noise = rng.standard_normal(dt.shape).astype(np.float32)
            # Modulate by 9 kHz carrier to ensure clean energy inside 6–14 kHz band
            y[idx] += amp * env * noise * np.cos(2 * np.pi * 9000.0 * dt).astype(np.float32)
        if low_hz > 0:
            y[idx] += amp * env * np.sin(2 * np.pi * low_hz * dt).astype(np.float32)

    # cell 4 (0.5s): dry snare leak (fast 25ms HF decay -> drops >90% by 120ms)
    add_burst(0.5, 0.025, 0.8, band_noise=True, low_hz=180.0)
    # cell 12 (1.5s): pure kick leak (tiny fast HF click + heavy low thump)
    add_burst(1.5, 0.02, 0.15, band_noise=True, low_hz=60.0)
    add_burst(1.5, 0.08, 0.9, band_noise=False, low_hz=60.0)
    # cell 20 (2.5s): another dry snare with a brief pop at +140ms, dead by +250/+400ms
    add_burst(2.5, 0.025, 0.8, band_noise=True, low_hz=180.0)
    add_burst(2.64, 0.02, 0.45, band_noise=True)
    # cell 28 (3.5s): real sustained crash (0.9s HF tail!)
    add_burst(3.5, 0.9, 0.4, band_noise=True, low_hz=60.0)
    # cell 45 (5.625s): near end of file (< 520ms remaining) -> protected!
    add_burst(5.625, 0.02, 0.8, band_noise=True, low_hz=180.0)

    wav = tmp_path / "drums.wav"
    soundfile.write(wav, y, sr)

    grid = _correction_grid(
        Snare={4, 20, 45},
        Kick={12, 28},
        **{"Crash 2": {4, 12, 20, 28, 45}},
    )
    # Extend rows to 48 cells (6s at 0.125s/cell)
    for r in range(len(grid)):
        grid[r].extend([0] * (48 - len(grid[r])))
    grid[drummer_index("Snare")][45] = 1
    grid[drummer_index("Crash 2")][45] = 1
    cell_times = [i * 0.125 for i in range(48)]

    diag = pipeline._prune_short_crash_bleed(grid, wav, cell_times)
    assert diag["short_crashes_dropped"] == 3
    remaining = np.flatnonzero(grid[drummer_index("Crash 2")]).tolist()
    assert remaining == [28, 45]


def test_prune_short_crash_bleed_uses_crash_stem_energy_without_ratio_explosion(tmp_path):
    from sidecar.src.drummer_adt.drum_mapping import drummer_index

    sr = 44100
    duration = 4.0
    rng = np.random.default_rng(7)
    t_axis = np.arange(int(sr * duration), dtype=np.float32) / sr
    # drums.wav is non-silent but has ambiguous tails; crash.wav has huge separation.
    drums = np.zeros_like(t_axis)
    crash = np.zeros_like(t_axis)

    def add_noise(buf, start, dur, amp):
        idx = (t_axis >= start) & (t_axis < start + dur)
        dt = t_axis[idx] - start
        buf[idx] += amp * rng.standard_normal(dt.shape).astype(np.float32) * np.cos(2 * np.pi * 9000.0 * dt).astype(np.float32)

    # cell 4 (0.5s): tiny crash.wav bleed whose ratio r1 explodes (0.01 -> 0.05)
    add_noise(drums, 0.5, 0.6, 0.4)
    add_noise(crash, 0.5, 0.08, 0.01)
    add_noise(crash, 0.6, 0.25, 0.03)
    # cell 16 (2.0s): real loud crash in crash.wav
    add_noise(drums, 2.0, 0.6, 0.5)
    add_noise(crash, 2.0, 0.6, 0.6)

    drums_wav = tmp_path / "drums.wav"
    crash_wav = tmp_path / "crash.wav"
    soundfile.write(drums_wav, drums, sr)
    soundfile.write(crash_wav, crash, sr)

    grid = _correction_grid(Kick={4, 16}, **{"Crash 2": {4, 16}})
    cell_times = [i * 0.125 for i in range(32)]
    diag = pipeline._prune_short_crash_bleed(grid, drums_wav, cell_times, crash_stem_path=crash_wav)
    assert diag["short_crashes_dropped"] == 1
    assert diag["crash_stem_bleed_dropped"] == 1
    assert np.flatnonzero(grid[drummer_index("Crash 2")]).tolist() == [16]


@pytest.mark.parametrize("swing", [True, False])
def test_pipeline_places_swung_eighths_or_local_triplets_before_export(rhythm, tmp_path, monkeypatch, swing):
    audio, _ = rhythm
    monkeypatch.delenv("DRUMMER_EIGHTH_SNAP")
    times = [0.22 + i * 0.5 for i in range(65)]
    notes = [(t, 35 if i % 2 == 0 else 38) for i, t in enumerate(times[:-1])]
    notes += [(t + (1 / 3 if swing else 0.25), 42) for t in times[:-1]]
    if not swing:
        notes += [(times[9] + i / 6, 38) for i in (1, 2)]

    def track(_, dst):
        beats = {"bpm": 120, "time_signature_numerator": 4, "downbeats": times[::4], "beats": times}
        dst.write_text(json.dumps(beats))
        return beats

    monkeypatch.setattr(pipeline, "track_beats", track)
    monkeypatch.setattr(pipeline, "transcribe_drum_stem", lambda _, dst, **kw: write_drum_midi(dst, notes))
    result = pipeline.run_pipeline(audio, tmp_path / "out.json", workdir=tmp_path / "cache", transcriber="adtof")
    pat = result["pattern"]
    assert pat.get("grooveFeel", "straight") == ("shuffle-8" if swing else "straight")
    assert result["_meta"]["bar_starts_sec"] == pytest.approx(times[::4])
    assert cells(result, "Hi-Hat Closed") == set(range(2, 256, 4))
    if not swing:
        assert pat["barTuplets"]["2"][0]["count"] == 3 and 36 not in cells(result, "Snare")


def test_silent_hat_stem_has_zero_finite_peak_and_preserves_the_detection(rhythm, tmp_path):
    audio, _ = rhythm
    path = tmp_path / "silent.mid"
    write_drum_midi(path, [(0.5, 42)])
    diag = pipeline.rewrite_midi_hh(path, audio)
    assert diag["median_peak"] == 0 and diag["kept_closed"] == 1


def test_hybrid_measures_independent_kit_evidence_and_records_inference(rhythm, tmp_path, monkeypatch):
    audio, _ = rhythm
    act = np.zeros((1, 550, 5))
    act[0, [200, 300, 400], 0] = 0.8
    act[0, [250, 350, 450], 1] = 0.8
    fake = SimpleNamespace(transcribe_to_midi=lambda *args, **kw: act)
    monkeypatch.setitem(sys.modules, "adtof_pytorch", fake)
    out = pipeline.run_pipeline(audio, tmp_path / "result.json", workdir=tmp_path / "cache",
                                transcriber="hybrid")
    diag = out["_meta"]["cleanup"]["playing"]
    assert diag["kick_recovered"] == diag["ride_recovered"] == 0
    assert cells(out, "Kick") == {16, 24, 32}


@pytest.mark.parametrize("failure", [False, True])
def test_hybrid_expert_mask_and_playing_never_change_the_released_grid(rhythm, tmp_path, monkeypatch, failure):
    from sidecar.src.drummer_adt import acoustic, playing

    audio, _ = rhythm
    monkeypatch.delenv("DRUMMER_EIGHTH_SNAP", raising=False)
    fake = SimpleNamespace(transcribe_to_midi=lambda *args, **kw: np.zeros((1, 550, 5)))
    monkeypatch.setitem(sys.modules, "adtof_pytorch", fake)
    monkeypatch.setattr(acoustic, "compute_evidence", lambda *a, **k: {"Kick": [0.5] * 18 + [1.0]})
    monkeypatch.setattr(playing, "measure_kit", lambda *a: {"fixture": True})
    monkeypatch.setattr(playing, "recovery_mask", lambda *a: {"Kick": [False] * 100})

    def suggest(grid, *_):
        grid[playing.DRUMS.index("Snare")][18] = 1
        if failure:
            raise ValueError("optional analysis unavailable")
        return {"snare_recovered": 1}

    monkeypatch.setattr(playing, "apply_performance", suggest)
    out = pipeline.run_pipeline(audio, tmp_path / "result.json", workdir=tmp_path / "cache",
                                transcriber="hybrid")
    assert cells(out, "Kick") == {16, 18, 24, 32}
    assert 18 not in cells(out, "Snare")
    assert out["_meta"]["review"].get("expert", []) == ([] if failure else [
        {"bar": 2, "cell": 2, "before": ["Kick"], "after": ["Snare"]},
    ])


@pytest.mark.parametrize("error", [False, True])
def test_only_hybrid_emits_optional_practice_and_never_edits_the_score(rhythm, tmp_path, monkeypatch, error):
    from sidecar.src.drummer_adt import practice
    audio, _ = rhythm
    change = {"bar": 1, "cell": 0, "before": [], "after": ["Hi-Hat Closed"],
              "practice": "shaker", "accent": True}
    calls = []

    def propose(path, clock, grid, tuplets, reserved):
        assert path.name == "drums.wav" and clock.numerator == 4
        calls.append(True)
        if error:
            raise RuntimeError("practice unavailable")
        return [change]

    monkeypatch.setattr(practice, "propose", propose)
    for mode in ("hybrid", "adtof"):
        out = pipeline.run_pipeline(audio, tmp_path / f"{mode}.json", workdir=tmp_path / mode, transcriber=mode)
        assert not cells(out, "Hi-Hat Closed")
        assert out["_meta"]["review"].get("expert", []) == ([change] if not error and mode == "hybrid" else [])
    assert len(calls) == 1
