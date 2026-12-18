import json
import sys
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pretty_midi
import pytest
import soundfile

from sidecar.src.drummer_adt import acoustic, disambiguate_cymbals, disambiguate_hh, disambiguate_toms, track_beats


def test_stable_tracker_reanchors_the_downbeat_to_a_normalized_three_four_grid(monkeypatch, tmp_path):
    stable = np.arange(0.2, 8, 0.5)
    double_time = np.arange(0.2, 8, 0.25)
    noisy = stable + np.array([0.0, 0.08, -0.05, 0.0] * 4)
    downbeats = stable[::3] + 0.01
    library = SimpleNamespace(
        load=lambda *_, **__: (np.ones(10), 22050),
        beat=SimpleNamespace(beat_track=lambda **_: (np.array([240]), double_time)),
        onset=SimpleNamespace(onset_strength=lambda **_: np.ones(100)),
        times_like=lambda *_a, **_k: np.arange(100) / 10,
    )
    monkeypatch.setattr(track_beats, "librosa", library)
    monkeypatch.setattr(track_beats, "_get_tracker", lambda **_: lambda _path: (noisy, downbeats))
    output = tmp_path / "derived" / "beats.json"
    result = track_beats.track_beats(tmp_path / "fixture.wav", output)
    assert result["source"] == "librosa"
    assert result["time_signature_numerator"] == 3
    assert result["first_downbeat_ms"] == 200
    assert result["bpm"] == pytest.approx(120)
    assert result["beats"] == pytest.approx(stable)
    assert result["downbeats"] == pytest.approx(stable[::3])
    assert json.loads(output.read_text()) == result


def test_beat_tracker_keeps_attack_aligned_changes_even_when_the_other_grid_is_steadier(monkeypatch, tmp_path):
    variable = np.array([0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.1, 3.75, 4.4, 5.05, 5.7, 6.35])
    regular = np.arange(0, 6.01, 0.5)
    timeline = np.arange(700) / 100
    evidence = np.zeros(timeline.shape)
    evidence[np.searchsorted(timeline, variable)] = 1
    library = SimpleNamespace(
        load=lambda *_, **__: (np.ones(20), 22050),
        beat=SimpleNamespace(beat_track=lambda **_: (120, regular)),
        onset=SimpleNamespace(onset_strength=lambda **_: evidence),
        times_like=lambda *_a, **_k: timeline,
    )
    monkeypatch.setattr(track_beats, "librosa", library)
    monkeypatch.setattr(track_beats, "_get_tracker", lambda **_: lambda _: (variable, variable[::4]))
    result = track_beats.track_beats(tmp_path / "fixture.wav")
    assert result["source"] == "beat_this"
    assert result["beats"] == pytest.approx(variable)
    assert result["_diag"]["beat_this_onset_align"] > result["_diag"]["librosa_onset_align"]
    half_time = np.array([0.2, 1.2, 2.2])
    corrected, bpm = track_beats._octave_normalize(half_time, 60, 120)
    assert corrected == pytest.approx([0.2, 0.7, 1.2, 1.7, 2.2])
    assert bpm == 120


def test_tracker_caches_by_configuration_and_runs_dbn_only_on_cpu(monkeypatch):
    tracker_constructor = Mock(side_effect=lambda **options: options)
    monkeypatch.setitem(sys.modules, "beat_this.inference", SimpleNamespace(File2Beats=tracker_constructor))
    monkeypatch.setattr(track_beats, "_F2B_CACHE", {})
    monkeypatch.setattr(track_beats, "_pick_device", lambda: "mps")
    first = track_beats._get_tracker()
    assert first["device"] == "mps"
    assert track_beats._get_tracker() is first
    override = track_beats._get_tracker("alternate", device="cuda", dbn=True)
    assert override == {"checkpoint_path": "alternate", "device": "cpu", "dbn": True}
    assert tracker_constructor.call_count == 2


def test_acoustic_evidence_recovers_only_supported_hits_and_keeps_the_input_grid(monkeypatch, tmp_path):
    (tmp_path / "take_(kick).wav").touch()
    onset = SimpleNamespace(
        onset_strength=lambda **_: np.array([0.0, 0.1, 0.0, 0.9, 0.0]),
        onset_detect=lambda **_: [1, 3],
    )
    monkeypatch.setitem(sys.modules, "librosa", SimpleNamespace(
        load=lambda *_, **__: (np.zeros(4096), 22050),
        onset=onset, frames_to_time=lambda frame, **_: {1: 0.10, 3: 0.4}[frame],
    ))
    activations = np.zeros((60, 5))
    activations[21, acoustic._CLASS_ADTOF_IDX["Snare"]] = 0.85
    evidence = acoustic.compute_evidence(tmp_path, activations, [0.1, 0.2, 0.3, 0.4])
    assert evidence["Kick"] == pytest.approx([1 / 9, 0, 0, 1])
    assert evidence["Snare"] == pytest.approx([0, 0.85, 0, 0])
    grid = [[1, 1, 0, 0], [0, 0, 0, 0], [1, 0, 0, 0]]
    result, counts = acoustic.acoustic_recheck(grid, ["Kick", "Snare", "Ride"], evidence)
    assert grid == [[1, 1, 0, 0], [0, 0, 0, 0], [1, 0, 0, 0]]
    assert result == [[1, 0, 0, 1], [0, 1, 0, 0], [1, 0, 0, 0]]
    assert counts == {"acoustic_dropped": 1, "acoustic_recovered": 2}


def tones(path, frequencies, sr=22050):
    duration = 0.24
    time = np.arange(round(sr * duration)) / sr
    audio = np.zeros(sr * len(frequencies))
    for i, freq in enumerate(frequencies):
        pulse = np.sin(2 * np.pi * freq * time) * np.hanning(len(time))
        audio[i * sr:i * sr + len(pulse)] = pulse * 0.5
    soundfile.write(path, audio, sr, subtype="FLOAT")
    return list(range(len(frequencies)))


def test_crash_grouping_follows_two_repeatable_spectral_centroids(tmp_path):
    bright, dark = 3600, 1200
    path = tmp_path / "crash.wav"
    onsets = tones(path, [bright, dark, bright, dark, bright])
    labels, report = disambiguate_cymbals.split_crash_onsets_adaptive(path, onsets)
    assert labels == ["Crash 1", "Crash 2", "Crash 1", "Crash 2", "Crash 1"]
    assert report["mode"] == "split"
    assert report["c_high"] > 2 * report["c_low"]
    assert report["minority_frac"] == 0.4
    assert disambiguate_cymbals.split_crash_onsets(path, onsets).count("Crash 2") == 2
    uniform = tmp_path / "one.wav"
    assert disambiguate_cymbals.split_crash_onsets(uniform, tones(uniform, [bright] * 4)) == ["Crash 1"] * 4
    assert disambiguate_cymbals.split_crash_onsets_adaptive(path, [100, 101, 102])[1]["mode"] == "no-centroids"


def test_tom_grouping_only_changes_labels_when_the_stem_has_distinct_registers(tmp_path, monkeypatch):
    path = tmp_path / "toms.wav"
    uniform = tones(path, [280] * 4)
    assert disambiguate_toms.split_tom_onsets_by_pitch(path, uniform) == ["Tom 1"] * 4
    monkeypatch.setattr(disambiguate_toms, "_onset_centroids", lambda *_a, **_k: [90, 150, 450, 110, 180, 540])
    assert disambiguate_toms.split_tom_onsets_by_pitch(path, list(range(6))) == [
        "Tom 3", "Tom 2", "Tom 1", "Tom 3", "Tom 2", "Tom 1",
    ]
    assert disambiguate_toms.split_tom_onsets_by_pitch(path, []) == []
    assert disambiguate_toms.split_tom_onsets_by_pitch(path, [0, 1]) == ["Tom 1"] * 2


def test_hihat_rewrite_removes_weak_bleed_and_keeps_other_midi_notes(monkeypatch, tmp_path):
    midi = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(0, is_drum=True)
    inst.notes = [pretty_midi.Note(90, pitch, start, start + 0.1)
                  for start, pitch in [(0.2, 42), (0.5, 42), (1.0, 42), (1.3, 38)]]
    midi.instruments.append(inst)
    path = tmp_path / "input.mid"
    midi.write(str(path))
    monkeypatch.setattr(disambiguate_hh, "_scan_hh_onsets", lambda *_: ([1, 1, 0.001], [0.8, 0.1, 0.8]))
    report = disambiguate_hh.rewrite_midi_hh(path, tmp_path / "drums.wav",
                                             threshold=0.35, low_energy_fraction=0.1)
    assert (report["promoted_to_open"], report["kept_closed"], report["dropped"]) == (1, 1, 1)
    notes = pretty_midi.PrettyMIDI(str(path)).instruments[0].notes
    assert [note.pitch for note in notes] == [46, 42, 38]
    assert [note.velocity for note in notes] == [90, 90, 90]
