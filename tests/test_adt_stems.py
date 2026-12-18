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
    assert separate_drums.separate_drums(tmp_path / "input.wav", path, device="cuda") == path
    assert requested == ["htdemucs_ft"]
    assert devices == [("cuda", 1), ("cpu", 0)]
    decoded, rate = soundfile.read(path)
    assert rate == 8000
    np.testing.assert_allclose(decoded, wav.T, atol=1e-4)
    assert not path.with_name("drums.wav.tmp").exists()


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
