from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np
import pretty_midi
import pytest
import soundfile

from sidecar.src.drummer_adt import (
    complexity_router, separate_drum_kit, separate_drums, transcribe_drums,
    transcribe_mt3, transcribe_per_stem, transcribe_stem_first, mt3_t5_compat,
)


@pytest.fixture
def _reset_forecast():
    """Memory numbers are read once per process; tests must not see each other's."""
    separate_drums._MEMORY_CACHE.clear()
    yield
    separate_drums._MEMORY_CACHE.clear()


def test_stem_first_rejects_cross_stem_bleed_but_preserves_real_toms_and_crash_identity(monkeypatch, tmp_path):
    amplitudes = {"kick": 0.3, "snare": 1.0, "hh": 0.2, "toms": 0.02, "crash": 0.8}
    onsets = {0.3: [(0.1, 105)], 1.0: [(0.5, 125)], 0.2: [(0.7, 90)],
              0.02: [(0.5, 120), (1.2, 100)], 0.8: [(1.4, 101), (1.6, 102)]}
    loads = []

    def load(path, *, sr, mono):
        stem = Path(path).stem
        loads.append(stem)
        nominal = amplitudes[stem]
        y = np.zeros(sr * 2)
        y[0] = nominal
        for onset, _ in onsets[nominal]:
            t = int(sr * onset)
            y[t:t + 2048] = nominal if stem != "toms" or onset == 0.5 else 0.5
        return y, sr

    def classify(wav, times, values):
        assert len(times) == len(values)
        return values

    monkeypatch.setattr(transcribe_stem_first.librosa, "load", load)
    monkeypatch.setattr(transcribe_stem_first, "_bandpass", lambda samples, *_: samples)
    monkeypatch.setattr(transcribe_stem_first, "detect_onsets_from_audio", lambda y, *_a, **_k: onsets[y[0]])
    monkeypatch.setattr(transcribe_stem_first, "split_tom_onsets_by_pitch", lambda *a: classify(*a, ["Tom 3"]))
    monkeypatch.setattr(transcribe_stem_first, "split_crash_onsets", lambda *a: classify(*a, ["Crash 2", "Crash 1"]))
    paths = {stem: tmp_path / f"{stem}.wav" for stem in amplitudes}
    output = transcribe_stem_first.transcribe_stem_first(paths, tmp_path / "out" / "test.mid")
    notes = pretty_midi.PrettyMIDI(str(output)).instruments[0].notes
    assert [note.pitch for note in notes] == [35, 38, 42, 43, 57, 49]
    assert [note.velocity for note in notes] == [105, 125, 90, 100, 101, 102]
    assert sorted(loads) == sorted(amplitudes)


def test_simultaneous_bleed_filter_preserves_strong_attacks_and_separate_groups():
    hits = {name: [(0.25, vel)] for name, vel in [("kick", 100), ("snare", 98), ("hh", 70), ("toms", 20),
                                                  ("crash", 80), ("ride", 24)]}
    hits["ride"].append((0.6, 75))
    retained, dropped = transcribe_stem_first._suppress_simultaneous(hits, max_simultaneous=4)
    assert dropped == 2
    assert retained["toms"] == []
    assert retained["ride"] == [(0.6, 75)]
    assert retained["hh"] == [(0.25, 70)]
    assert len(hits["ride"]) == 2


def test_simultaneous_bleed_filter_does_not_chain_fast_sixteenths():
    # Continuous 16th-note hits 48 ms apart (~156 BPM) must stay in separate groups, not collapse to 4 hits.
    hits = {"snare": [(round(i * 0.048, 4), 100) for i in range(8)]}
    retained, dropped = transcribe_stem_first._suppress_simultaneous(hits, window_sec=0.05, max_simultaneous=4)
    assert dropped == 0
    assert len(retained["snare"]) == 8


def test_per_stem_onset_gate_discards_tiny_audio_bleed_even_at_a_strength_peak(monkeypatch):
    sr = 22050
    waveform = np.zeros(sr)
    waveform[int(sr * 0.25):int(sr * 0.25) + 40] = 0.9
    waveform[int(sr * 0.75):int(sr * 0.75) + 40] = 0.001
    fake_librosa = SimpleNamespace(onset=SimpleNamespace(
        onset_strength=lambda **_: np.array([0, 1, 0.7]),
        onset_detect=lambda **_: np.array([1, 2]),
    ), frames_to_time=lambda *_a, **_k: np.array([0.25, 0.75]))
    monkeypatch.setattr(transcribe_per_stem, "librosa", fake_librosa)
    params = dict(delta=0.07, min_gap_sec=0.04)
    assert transcribe_per_stem.detect_onsets_from_audio(waveform, sr, **params) == [(0.25, 120), (0.75, 90)]
    assert transcribe_per_stem.detect_onsets_from_audio(waveform, sr, **params, amp_gate=0.1) == [(0.25, 120)]
    assert transcribe_per_stem.detect_onsets_from_audio(np.zeros(0), sr, **params) == []


@pytest.mark.parametrize("onsets,expected", [([], "adtof"), ([0.25, 1.25], "adtof"),
                                            (np.arange(0, 2, 0.1), "jarredou")])
def test_auto_router_uses_kick_density_with_a_stable_empty_stem_default(monkeypatch, tmp_path, onsets, expected):
    monkeypatch.setattr(complexity_router, "_kick_band_onsets", lambda *_: np.asarray(onsets))
    monkeypatch.setattr(complexity_router, "librosa", SimpleNamespace(get_duration=lambda **_: 2.0))
    route = complexity_router.route(tmp_path / "fixture.wav").as_dict()
    assert route["transcriber"] == expected
    assert route["p95_density"] <= route["p99_density"] <= route["max_density"]
    assert (route["score"] >= 1) == (expected == "jarredou")


def test_adtof_wrapper_forwards_explicit_device_thresholds_and_local_weights(monkeypatch, tmp_path):
    weights = tmp_path / "fixture.pt"
    weights.touch()
    monkeypatch.setenv("DRUMMER_ADT_FINETUNED", str(weights))
    runs = []

    def transcribe(source, output, **options):
        runs.append((Path(source), options))
        Path(output).touch()
        return output

    monkeypatch.setitem(sys.modules, "adtof_pytorch", SimpleNamespace(transcribe_to_midi=transcribe))
    source = tmp_path / "drums.wav"
    target = tmp_path / "midi" / "drums.mid"
    result = transcribe_drums.transcribe_drum_stem(source, target, device="cpu", thresholds=None)
    assert result == target and result.exists()
    transcribe_drums.transcribe_drum_stem(source, target, device="cuda", thresholds=[0.1] * 5)
    assert runs == [
        (source, {"device": "cpu", "weights": str(weights)}),
        (source, {"device": "cuda", "weights": str(weights), "thresholds": [0.1] * 5}),
    ]


def test_jarredou_wrapper_requires_all_six_named_stems(monkeypatch, tmp_path):
    expected = [f"fixture_({stem})_model.wav" for stem in separate_drum_kit.STEM_LABELS]
    monkeypatch.setattr(separate_drum_kit, "_load_separator",
                        lambda _: SimpleNamespace(separate=lambda _input: expected))
    out = tmp_path / "stems"
    files = separate_drum_kit.separate_drum_kit(tmp_path / "drums.wav", out)
    assert set(files) == set(separate_drum_kit.STEM_LABELS)
    assert files["snare"] == out / "fixture_(snare)_model.wav"
    expected.remove("fixture_(crash)_model.wav")
    with pytest.raises(RuntimeError, match="missing stem 'crash'"):
        separate_drum_kit.separate_drum_kit(tmp_path / "drums.wav", out)


def test_jarredou_cpu_tuning_caps_threads_and_uses_balanced_overlap(monkeypatch, tmp_path):
    captured = {}

    class FakeSeparator:
        def __init__(self, **kwargs):
            captured["kwargs"] = kwargs

        def load_model(self, *, model_filename):
            captured["model"] = model_filename

    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)),
        set_num_threads=lambda n: captured.setdefault("threads", n),
    )
    monkeypatch.delenv("DRUMAIO_CPU_THREADS", raising=False)
    monkeypatch.delenv("DRUMAIO_JARREDOU_OVERLAP", raising=False)
    monkeypatch.setattr(separate_drum_kit.os, "cpu_count", lambda: 20)
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "audio_separator", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "audio_separator.separator", SimpleNamespace(Separator=FakeSeparator))

    separate_drum_kit._load_separator(tmp_path / "kit")
    assert captured["threads"] == 8
    assert captured["kwargs"]["mdxc_params"]["overlap"] == 4
    assert captured["model"] == separate_drum_kit.JARREDOU_MODEL

    captured.clear()
    monkeypatch.setenv("DRUMAIO_CPU_THREADS", "3")
    monkeypatch.setenv("DRUMAIO_JARREDOU_OVERLAP", "2")
    separate_drum_kit._load_separator(tmp_path / "kit")
    assert captured["threads"] == 3
    assert captured["kwargs"]["mdxc_params"]["overlap"] == 2

    monkeypatch.delenv("DRUMAIO_CPU_THREADS", raising=False)
    assert separate_drums._cpu_thread_limit(20) == 8
    assert separate_drums._cpu_thread_limit(4) == 2


def test_demucs_falls_back_to_cpu_and_publishes_only_the_completed_drum_stem(monkeypatch, tmp_path):
    class FixtureTensor(np.ndarray):
        def cpu(self):
            return self

        def numpy(self):
            return np.asarray(self)

    wav = np.array([[0.0, 0.5, -0.5, 0.0], [0.0, 0.5, -0.5, 0.0]]).view(FixtureTensor)
    mock_model = SimpleNamespace(audio_channels=2, samplerate=8000, sources=["bass", "drums"])
    monkeypatch.setattr(separate_drums, "_load_track", lambda *_: wav)
    requested = []

    def load_model(name):
        requested.append(name)
        return mock_model
    monkeypatch.setattr(separate_drums, "_load_model", load_model)
    devices = []

    def apply_model(model, normalized, *, device, shifts, **_):
        assert model is mock_model
        devices.append((device, shifts))
        if device == "cuda":
            raise RuntimeError("GPU unavailable")
        return np.stack([np.zeros_like(normalized[0]), normalized[0]])[None].view(FixtureTensor)

    monkeypatch.setitem(sys.modules, "demucs.apply", SimpleNamespace(apply_model=apply_model))
    monkeypatch.delenv("DRUMMER_DEMUCS_MODEL", raising=False)
    path = tmp_path / "stems" / "drums.wav"
    no_drums_path = tmp_path / "stems" / "no_drums.wav"
    assert separate_drums.separate_drums(
        tmp_path / "input.wav", path, device="cuda", no_drums_output_path=no_drums_path
    ) == path
    assert requested == ["htdemucs_ft"]
    assert devices == [("cuda", 1), ("cpu", 0)]
    decoded, rate = soundfile.read(path)
    no_drums_decoded, nd_rate = soundfile.read(no_drums_path)
    assert rate == nd_rate == 8000
    np.testing.assert_allclose(decoded, wav.T, atol=1e-4)
    # Non-drum stem (bass) in mock is zeros -> reconstructed back to ref.mean() (~0.0)
    assert no_drums_decoded.shape == decoded.shape
    assert not path.with_name("drums.wav.tmp").exists()
    assert not no_drums_path.with_name("no_drums.wav.tmp").exists()


def test_memory_forecast_triggers_chunking_only_when_the_peak_would_not_fit(_reset_forecast):
    """Demucs keeps the whole decoded song plus one full 4-stem output per bag member in
    memory; a 10 minute stereo 44.1 kHz song peaks around 3.7 GB of *unified* memory on an
    Apple Silicon Mac. Forecast the peak and chunk only when it would crowd the machine."""
    estimate = separate_drums.estimate_peak_bytes
    # One source track of 1 minute of stereo 44.1 kHz float32.
    one_track = 60 * 44100 * 2 * 4
    # mix + 4 stems x (bag estimate + sub-model output + shift average) = 13 tracks.
    assert estimate(seconds=60, samplerate=44100, channels=2, stems=4) == 13 * one_track
    assert estimate(seconds=60, samplerate=44100, channels=2, stems=4, shifts=False) == 9 * one_track
    # Linear in length, so the forecast scales to any song.
    assert estimate(seconds=600, samplerate=44100, channels=2, stems=4) == 10 * estimate(seconds=60, samplerate=44100, channels=2, stems=4)

    # 16 GB machine with 10 GB free, a 4 minute song (1.05 GB peak): comfortable, one pass.
    assert separate_drums.should_chunk(seconds=240, samplerate=44100, channels=2, stems=4, available_bytes=10 << 30) is False
    # 8 GB machine with 2 GB free, a 6 minute song (1.58 GB peak): more than 60% of what is free.
    assert separate_drums.should_chunk(seconds=360, samplerate=44100, channels=2, stems=4, available_bytes=2 << 30) is True
    # Just under the line stays on the fast path: 4 minutes (1.05 GB) against 2 GB free = 52%.
    assert separate_drums.should_chunk(seconds=240, samplerate=44100, channels=2, stems=4, available_bytes=2 << 30) is False
    # Unknown memory must not chunk: never slow the common case down over a missing number.
    assert separate_drums.should_chunk(seconds=3600, samplerate=44100, channels=2, stems=4, available_bytes=None) is False
    assert separate_drums.should_chunk(seconds=3600, samplerate=44100, channels=2, stems=4, available_bytes=0) is False


def _demucs_fixture(monkeypatch, *, samples, samplerate=8000):
    """A fake Demucs (real torch tensors, as the real one returns) that echoes the mix into
    every stem and records each call."""
    # Intel macOS excludes torch in backend/pyproject.toml; skip there while running for real elsewhere.
    torch = pytest.importorskip("torch")

    calls = []
    time_axis = torch.linspace(0.0, 1.0, samples, dtype=torch.float32)
    wav = torch.stack([time_axis, time_axis])  # (channels, samples)
    model = SimpleNamespace(audio_channels=2, samplerate=samplerate, sources=["bass", "drums"])
    monkeypatch.setattr(separate_drums, "_load_track", lambda *_: wav)
    monkeypatch.setattr(separate_drums, "_load_model", lambda name: model)

    def apply_model(mdl, normalized, *, device, shifts, **_):
        mix = normalized[0]
        calls.append({"len": mix.shape[-1], "device": device, "shifts": shifts})
        return torch.stack([torch.zeros_like(mix), mix])[None]

    monkeypatch.setitem(sys.modules, "demucs.apply", SimpleNamespace(apply_model=apply_model))
    # Plenty of memory by default so the one-pass tests are about anything but the forecast.
    monkeypatch.setattr(separate_drums, "machine_memory", lambda: (64 << 30, 32 << 30))
    return wav, calls


def test_short_songs_are_separated_in_one_pass(monkeypatch, tmp_path, _reset_forecast):
    wav, calls = _demucs_fixture(monkeypatch, samples=8000)
    monkeypatch.delenv("DRUMMER_DEMUCS_MODEL", raising=False)
    path = tmp_path / "drums.wav"
    separate_drums.separate_drums(tmp_path / "input.wav", path, device="cpu")
    assert len(calls) == 1 and calls[0]["len"] == 8000


def test_long_songs_are_chunked_with_overlap_and_stitched_back_to_the_full_length(monkeypatch, tmp_path, _reset_forecast):
    """Chunking bounds the peak to one chunk instead of the whole song. Neighbouring chunks
    overlap and are cross-faded, so the seam never lands on a hard cut (a click on every
    hit near the boundary); the result is exactly as long as the input."""
    samples, samplerate = 40 * 8000, 8000  # 40 seconds
    wav, calls = _demucs_fixture(monkeypatch, samples=samples, samplerate=samplerate)
    monkeypatch.delenv("DRUMMER_DEMUCS_MODEL", raising=False)
    monkeypatch.setattr(separate_drums, "should_chunk", lambda **_: True)
    monkeypatch.setattr(separate_drums, "CHUNK_SECONDS", 10)
    monkeypatch.setattr(separate_drums, "CHUNK_OVERLAP_SECONDS", 2)
    path = tmp_path / "drums.wav"
    separate_drums.separate_drums(tmp_path / "input.wav", path, device="cpu")

    assert len(calls) >= 4, "a 40 s song with 10 s chunks needs several passes"
    assert all(c["len"] <= 10 * samplerate for c in calls), "no call may see more than one chunk"
    # The caller's device/shifts choice is honoured on every chunk (quality is not traded away).
    assert all(c["device"] == "cpu" and c["shifts"] == 0 for c in calls)
    decoded, rate = soundfile.read(path)
    assert rate == samplerate and decoded.shape == (samples, 2)
    # The echoed ramp survives stitching: monotonic in time apart from the cross-fades.
    assert abs(decoded[0, 0]) < 0.05 and abs(decoded[-1, 0] - 1.0) < 0.05


def test_crossfade_matches_the_original_ramp_across_every_seam(monkeypatch):
    """The one thing a seam must never do is jump. Feed the identity model a linear ramp
    (with a constant offset per source so index mix-ups show up) and check every sample
    of the stitched result against the original."""
    torch = pytest.importorskip("torch")
    from sidecar.src.drummer_adt.separate_drums import _chunk_starts, _crossfade

    samples, samplerate = 40 * 8000, 8000
    ramp = torch.linspace(0.0, 1.0, samples).mul(10).add(100)  # 100 .. 110
    wav = torch.stack([ramp, ramp])

    def identity(_model, mix, *, device, shifts, **_):
        return torch.stack([mix[0] * 0 + 7, mix[0]])[None]  # bass=7 everywhere, drums=ramp

    model = SimpleNamespace(sources=["bass", "drums"])
    monkeypatch.setattr(separate_drums, "CHUNK_SECONDS", 10)
    monkeypatch.setattr(separate_drums, "CHUNK_OVERLAP_SECONDS", 2)
    starts = _chunk_starts(samples, 10 * samplerate, 2 * samplerate)
    assert starts[0] == 0 and starts[-1] + 10 * samplerate == samples, "the last chunk ends at the song's end"

    out = separate_drums._separate_in_chunks(identity, model, wav, device="cpu", shifts=0, samplerate=samplerate)
    assert out.shape == (2, 2, samples), "(sources, channels, samples), same as apply_model(...)[0]"
    torch.testing.assert_close(out[1, 0], ramp, atol=1e-4, rtol=0)
    torch.testing.assert_close(out[1, 1], ramp, atol=1e-4, rtol=0)
    torch.testing.assert_close(out[0], torch.full((2, samples), 7.0), atol=1e-5, rtol=0)


def test_forcing_the_safe_mode_chunks_even_when_the_forecast_says_it_fits(monkeypatch, tmp_path, _reset_forecast):
    """The shell restarts a job in safe mode after an out-of-memory kill; that must chunk
    regardless of what the (wrong) forecast said."""
    wav, calls = _demucs_fixture(monkeypatch, samples=20 * 8000)
    monkeypatch.delenv("DRUMMER_DEMUCS_MODEL", raising=False)
    monkeypatch.setattr(separate_drums, "should_chunk", lambda **_: False)
    monkeypatch.setattr(separate_drums, "CHUNK_SECONDS", 10)
    path = tmp_path / "drums.wav"
    separate_drums.separate_drums(tmp_path / "input.wav", path, device="cpu", safe=True)
    assert len(calls) >= 2


def test_mt3_requires_explicit_cpu_opt_in_and_uses_the_requested_audio_source(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: False)))
    monkeypatch.delenv("DRUMMER_MT3_ALLOW_CPU", raising=False)
    assert transcribe_mt3.is_available() is False
    with pytest.raises(RuntimeError, match="CUDA GPU"):
        transcribe_mt3._pick_device()
    monkeypatch.setenv("DRUMMER_MT3_ALLOW_CPU", "1")
    source = tmp_path / "full-mix.wav"
    monkeypatch.setenv("DRUMMER_MT3_AUDIO", str(source))
    recorded = []

    def load(path, *, sr, mono):
        assert Path(path) == source and sr == 16000 and mono
        return [0.0, 0.1], sr

    def infer(samples, **options):
        assert samples.dtype == np.float32
        recorded.append(options)
        return SimpleNamespace(save=lambda path: Path(path).write_bytes(b"MThd"))

    shim = []
    monkeypatch.setattr(mt3_t5_compat, "apply", lambda: shim.append("applied"))
    monkeypatch.setitem(sys.modules, "librosa", SimpleNamespace(load=load))
    monkeypatch.setitem(sys.modules, "mt3_infer", SimpleNamespace(transcribe=infer))
    out = transcribe_mt3.transcribe_drum_stem(tmp_path / "drums.wav", tmp_path / "midi" / "mt3.mid",
                                             model="yourmt3")
    assert out.read_bytes() == b"MThd"
    assert shim == ["applied"]
    assert recorded == [{"model": "yourmt3", "sr": 16000, "device": "cpu"}]
