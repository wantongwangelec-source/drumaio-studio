"""Turning stem evidence into strokes a person can accept or reject one by one."""
import json

import numpy as np
import pytest

from scripts import omr_studio as studio
from scripts.studio import audio_check
from tests.test_audio_check import TRUTH, click_track, song
from tests.test_score_check import put
from tests.test_score_tools_api import store
from tests.test_studio_media import media  # noqa: F401
import soundfile as sf


def quiet_and_loud(tmp_path):
    """Eight written backbeats, a soft repeated stroke nobody wrote, and one full-strength one."""
    soft = [.5 + b * 2 + 1.125 for b in range(4)]
    a = sf.read(click_track(tmp_path / "a.wav", TRUTH, 10))[0]
    b = sf.read(click_track(tmp_path / "b.wav", soft, 10, amp=.36))[0]
    c = sf.read(click_track(tmp_path / "c.wav", [.5 + 2 + .75], 10))[0]
    sf.write(tmp_path / "s.wav", a + b + c, 22050)
    return tmp_path / "s.wav", soft


def test_missing_strokes_carry_a_dynamic_and_their_repetition(tmp_path):
    stem, soft = quiet_and_loud(tmp_path)
    missing = audio_check.compare(song(), {"snare": stem})["families"]["snare"]["missing"]
    ghosts = [m for m in missing if m["cell"] == 9]
    assert len(ghosts) == 4 and all((m["state"], m["repeats"], m["drum"]) == (2, 4, "Snare") for m in ghosts)
    [single] = [m for m in missing if m["cell"] == 6]
    assert (single["state"], single["repeats"]) == (1, 1)


def test_a_second_listener_agrees_or_not(tmp_path):
    stem, soft = quiet_and_loud(tmp_path)
    d = put(song(), "Snare", 14)
    fam = audio_check.compare(d, {"snare": stem}, listener={"snare": [*TRUTH, *soft[:2]]})["families"]["snare"]
    assert [m["second"] for m in fam["missing"] if m["cell"] == 9] == [True, True, False, False]
    assert [x["second"] for x in fam["extra"]] == [True]  # It did not hear the written stroke either.
    assert "second" not in audio_check.compare(d, {"snare": stem})["families"]["snare"]["extra"][0]


def test_decisions_are_saved_per_song_and_never_exported(media):
    d = put(song(), "Snare", 0)
    d.pop("offsetMs")
    store("Judge", d)
    body = {"name": "Judge", "grid": d["grid"], "total": 4, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4], "barBpm": {},
            "bars": [{} for _ in range(4)], "audioReview": {"missing:Snare:2:9": "kept", "extra:Kick:1:0": "bad", "x": "kept"}}
    assert media.post("/api/save", json=body).json()["ok"]
    assert media.get("/api/song", params={"name": "Judge"}).json()["audioReview"] == {"missing:Snare:2:9": "kept"}
    body.pop("audioReview")
    assert media.post("/api/save", json=body).json()["ok"]
    assert media.get("/api/song", params={"name": "Judge"}).json()["audioReview"] == {"missing:Snare:2:9": "kept"}
    raw = media.get("/api/document", params={"name": "Judge"}).content
    from scripts.omr_studio_import import parse_score
    assert "audioReview" not in json.dumps(parse_score("j.dmo", raw)["studio"])


def test_listener_runs_once_per_stem_and_its_absence_is_not_an_error(media, monkeypatch):
    d = song()
    sdir = store("Second", d)
    click_track(sdir / "drums.wav", TRUTH, 10)
    kit = studio.drum_kit_dir("Second")
    kit.mkdir()
    click_track(kit / "drums_(snare)_x.wav", TRUTH[:-1], 10)
    calls = []

    def listen(path):
        calls.append(path)
        return {"snare": [float(t) for t in TRUTH[:-1]]}
    monkeypatch.setattr(studio, "_listen_again", listen)
    post = lambda: media.post("/api/score-tools/audio", json={"song": d, "name": "Second"}).json()
    first = post()
    assert first["secondListener"] is True and first["families"]["snare"]["extra"][0]["second"] is True
    post()
    assert len(calls) == 1
    click_track(sdir / "drums.wav", TRUTH, 11)

    def broken(_):
        raise ImportError("no model")
    monkeypatch.setattr(studio, "_listen_again", broken)
    out = post()
    assert out["ok"] and out["secondListener"] is False


def test_dropped_downbeat_crash_becomes_a_suggestion_only():
    from drummer_adt.drum_mapping import DRUMMER_DRUM_ORDER as D
    from drummer_adt.playing import dropped_crashes
    before = [[0] * 32 for _ in D]
    for drum, cells in (("Kick", (0, 16, 20)), ("Crash 1", (0, 16, 20)), ("Hi-Hat Closed", (0,))):
        for c in cells:
            before[D.index(drum)][c] = 1
    after = [r[:] for r in before]
    after[D.index("Crash 1")] = [0] * 32
    assert dropped_crashes(before, after, 16, {}, []) == [{"bar": 2, "cell": 0, "before": ["Kick"], "after": ["Crash 1", "Kick"]}]
    assert dropped_crashes(before, after, 16, {"1": [{"start": 0, "len": 4}]}, []) == []
    assert dropped_crashes(before, after, 16, {}, [{"bar": 2, "cell": 0}]) == []


def test_a_slow_detector_does_not_hold_up_the_comparison(media, monkeypatch):
    import threading
    d = song()
    sdir = store("Slow", d)
    click_track(sdir / "drums.wav", TRUTH, 10)
    gate, calls = threading.Event(), []

    def slow(_):
        calls.append(1)
        gate.wait(10)
        return {"snare": TRUTH}
    monkeypatch.setattr(studio, "_listen_again", slow)
    assert studio.second_opinion("Slow", wait=0.05) == (None, True)
    assert studio.second_opinion("Slow", wait=0.05) == (None, True)
    gate.set()
    heard, pending = studio.second_opinion("Slow", wait=5)
    assert heard == {"snare": TRUTH} and not pending and len(calls) == 1
