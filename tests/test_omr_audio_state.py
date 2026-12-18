import hashlib
import json
import sys
from types import SimpleNamespace

import numpy as np
import pytest

from scripts import omr_studio as _studio  # makes the bundled sidecar importable
from scripts import omr_audio_hh as hats


def test_omr_header_cannot_replace_stable_audio_tempo_with_misread_digits(monkeypatch):
    downbeats = [1.486, *(1.8 + n * 240 / 87 for n in range(1, 25))]
    beats = {"bpm": 87.01, "first_downbeat_ms": 1486, "time_signature_numerator": 4,
             "downbeats": downbeats, "drum_onset_ms": 1811}
    assert _studio._omr_tempo_from_header(beats, 91) == 87.01
    assert _studio._omr_tempo_from_header(beats, 87) == 87
    assert _studio._omr_tempo_from_header({"bpm": 61, "beats": [0, 0.5, 1]}, 120) == 120
    assert _studio._omr_tempo_from_header({"bpm": 61, "beats": [0, 1, 2]}, 120) == 61
    monkeypatch.setattr(_studio, "_first_nonempty_bar", lambda _: 5)
    assert _studio._auto_offset_ms("Fixture", beats) == pytest.approx(-1800, abs=15)


def test_omr_uses_individual_beats_to_detect_unmarked_shuffle(tmp_path, monkeypatch):
    from drummer_adt import groove

    audio = tmp_path / "audio.wav"
    audio.touch()
    times = np.arange(0, 12, 0.01)
    beats = [0.5 * n for n in range(20)]
    expected = np.zeros_like(times)
    for beat in beats:
        expected[np.argmin(np.abs(times - (beat + 1 / 3)))] = 1
    mock = SimpleNamespace(
        get_duration=lambda **_: 12, load=lambda *_, **__: (np.zeros(120), 10),
        effects=SimpleNamespace(hpss=lambda y: (y, y)),
        onset=SimpleNamespace(onset_strength=lambda **_: expected),
        times_like=lambda *_, **__: times,
    )
    monkeypatch.setitem(sys.modules, "librosa", mock)
    assert groove.detect_groove_feel(audio, beats) == "shuffle-8"


def fixture_grid(*, mixed=False):
    grid = [[0] * 96 for _ in hats.DRUMS]
    opened = hats.DRUMS.index("Hi-Hat Open")
    closed = hats.DRUMS.index("Hi-Hat Closed")
    slots = [16 * bar + step for bar in range(1, 6) for step in [2, 10]]
    for i, slot in enumerate(slots):
        grid[opened if mixed and i % 2 else closed][slot] = 1
    grid[hats.DRUMS.index("Kick")][16] = 2
    return grid, opened, closed, slots


def test_visual_mixed_hihat_states_are_authoritative_and_audio_is_not_decoded(monkeypatch):
    grid, _, _, _ = fixture_grid(mixed=True)
    monkeypatch.setattr(hats, "_load_reference_meta", lambda _: pytest.fail("must use visual articulation"))
    result, info = hats.apply_audio_hh_state(
        grid, 6, song="Fixture", bpm=None, beats_per_bar=None, start_sec=None,
        leading_bars=None, audio_hash=None,
    )
    assert result == grid
    assert info["enabled"] is False
    assert info["open_fraction"] == 0.5


@pytest.mark.parametrize("strong", [True, False])
def test_cached_audio_can_relabel_hihats_only_when_energy_clusters_separate(monkeypatch, tmp_path, strong):
    monkeypatch.setattr(hats, "ROOT", tmp_path)
    name = "Fixture"
    folder = tmp_path / "music" / name
    folder.mkdir(parents=True)
    (folder / "omr_manifest.json").write_text(json.dumps({"bpm": 120, "bars": 6}))
    (folder / "beats.json").write_text(json.dumps({"time_signature_numerator": 4}))
    # Prefer the backing file whose hash matches actual cached separation output.
    (folder / "Fixture.audio.mp3").write_bytes(b"uncached")
    original = b"cached"
    (tmp_path / "music" / "Fixture.mp3").write_bytes(original)
    digest = hashlib.sha256(original).hexdigest()[:16]
    cache = tmp_path / "src-tauri" / "sidecar" / "audio-cache" / digest
    stem = cache / "stems" / digest / "drum_kit" / "drums_(hh)_fixture.wav"
    stem.parent.mkdir(parents=True)
    stem.touch()
    (cache / f"{digest}.json").write_text(json.dumps({"_meta": {"first_downbeat_sec": 0.15}}))

    seconds = np.arange(600) * 512 / 22050
    section = np.floor((seconds - 0.15) / 2)
    energy = np.where(np.isin(section, [0, 2, 4]), 1.0, 0.15 if strong else 0.8)

    def load(path, **_):
        assert path == str(stem)
        return np.zeros(8192), 22050
    library = SimpleNamespace(
        load=load, stft=lambda *_, **__: np.vstack([np.zeros_like(energy), energy, energy]),
        fft_frequencies=lambda **_: np.array([100, 6000, 8000]),
    )
    monkeypatch.setitem(sys.modules, "librosa", library)
    grid, opened, closed, slots = fixture_grid()
    result, info = hats.apply_audio_hh_state(
        grid, 6, song=name, bpm=None, beats_per_bar=None, start_sec=None,
        leading_bars=None, audio_hash=None,
    )
    if strong:
        assert info["enabled"] is True
        assert info["audio_hash"] == digest
        assert info["leading_bars"] == 1
        assert info["start_sec"] == 0.15
        assert info["states"] == {2: "open", 3: "closed", 4: "open", 5: "closed", 6: "open"}
        assert [i for i, mark in enumerate(result[opened]) if mark] == [18, 26, 50, 58, 82, 90]
        assert info["changed"] == 6
    else:
        assert info["reason"] == "weak open/closed separation"
        assert result == grid
    assert [i for i, mark in enumerate(grid[closed]) if mark] == slots
    assert all(bool(result[opened][i] or result[closed][i]) == (i in slots) for i in range(96))
    kick = hats.DRUMS.index("Kick")
    assert result[kick] == grid[kick]


def test_hihat_audio_refinement_skips_when_timing_or_the_stem_cache_is_missing(monkeypatch, tmp_path):
    monkeypatch.setattr(hats, "ROOT", tmp_path)
    grid, *_ = fixture_grid()
    options = dict(song="Fixture", bpm=None, beats_per_bar=None, start_sec=None,
                   leading_bars=None, audio_hash=None)
    unchanged, report = hats.apply_audio_hh_state(grid, 6, **options)
    assert unchanged == grid
    assert report["reason"] == "missing bpm/start_sec"
    _, report = hats.apply_audio_hh_state(grid, 6, **{**options, "bpm": 120, "start_sec": 0.0})
    assert report["reason"] == "missing HH stem cache"
