"""Three levels: machine proofreading, then saved versions around each Agent pass, and the evidence it works from."""
import json

import pytest

from scripts import omr_studio as studio
from scripts.studio import audio_check, machine_review
from tests.test_audio_check import SR, TRUTH, click_track, song
from tests.test_audio_review import quiet_and_loud
from tests.test_score_check import DRUMS, doc, put
from tests.test_score_tools_api import store
from tests.test_studio_media import media  # noqa: F401


def test_machine_review_fixes_limbs_and_restores_snares_only(tmp_path):
    stem, soft = quiet_and_loud(tmp_path)
    d = put(put(song(), "Crash 1", 4), "Hi-Hat Closed", 4)
    put(d, "Kick", 11, bar=2)  # One odd bar is a question for a person, not for a rule.
    before = [r[:] for r in d["grid"]]
    grid, changes = machine_review.proofread(d, {"snare": stem}, [])
    assert d["grid"] == before
    by_rule = {}
    for c in changes:
        by_rule.setdefault(c["rule"], []).append((c["bar"], c["cell"], c["drum"], c["from"], c["to"]))
    assert by_rule["hands"] == [(1, 4, "Hi-Hat Closed", 1, 0)]
    assert {(b, c, t) for b, c, _, _, t in by_rule["heard"]} == {*((b, 9, 2) for b in (1, 2, 3, 4)), (2, 6, 1)}
    assert set(by_rule) == {"hands", "heard"}
    for c in changes:
        assert grid[DRUMS.index(c["drum"])][(c["bar"] - 1) * 16 + c["cell"]] == c["to"]


def test_machine_review_leaves_open_suggestions_tuplets_and_full_hands_alone(tmp_path):
    stem, _ = quiet_and_loud(tmp_path)
    d = song()
    put(put(d, "Hi-Hat Closed", 9, bar=0), "Tom 1", 9, bar=0)
    d["bars"][1]["tuplets"] = [{"start": 8, "len": 4, "count": 3, "rows": ["Snare"], "hits": []}]
    for c in (8, 9, 10, 11):
        put(d, "Snare", c, bar=1, state=0)
    _, changes = machine_review.proofread(d, {"snare": stem}, [{"bar": 3, "cell": 9}])
    assert {(c["bar"], c["cell"]) for c in changes} == {(4, 9), (2, 6)}


def test_adt_import_stores_the_machine_changes_with_the_score(media, monkeypatch):
    import types, sys
    from pathlib import Path
    grid = [[0] * 16 for _ in DRUMS]
    for drum in ("Crash 1", "Snare", "Hi-Hat Closed", "Kick"):
        grid[DRUMS.index(drum)][0] = 1

    def run(audio, out, **_):
        return {"pattern": {"bars": 1, "bpm": 120, "timeSignature": [4, 4], "grid": grid}, "_meta": {"first_downbeat_sec": 0}}
    monkeypatch.setitem(sys.modules, "drummer_adt.pipeline", types.SimpleNamespace(run_pipeline=run))
    studio.song_dir("Auto").mkdir(parents=True)
    studio.audio_mp3("Auto").write_bytes(b"x")
    studio.run_adt_pipeline("Auto", studio.audio_mp3("Auto"))
    out = media.get("/api/song", params={"name": "Auto"}).json()
    assert out["machineReview"]["changes"] == [{"bar": 1, "cell": 0, "drum": "Hi-Hat Closed", "from": 1, "to": 0, "rule": "hands"}]
    assert out["bars"][0]["grid"][DRUMS.index("Hi-Hat Closed")][0] == 0


def test_a_failing_review_keeps_the_transcription(media, monkeypatch):
    monkeypatch.setattr(machine_review, "proofread", lambda *_: 1 / 0)
    payload = {"grid": [[1] * 16 for _ in DRUMS], "total": 1, "timeSignature": [4, 4]}
    assert studio._machine_review("None", payload, 120, 0) == payload


def test_versions_are_saved_listed_and_restored(media):
    d = put(doc(), "Snare", 4)
    store("Ver", d)
    body = {"name": "Ver", "grid": d["grid"], "total": 1, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4], "barBpm": {}, "bars": [{}]}
    post = lambda **b: media.post("/api/versions", json={"name": "Ver", **b})
    assert post(action="save", version="arrange").status_code == 409  # Nothing saved by the user yet.
    media.post("/api/save", json=body)
    assert post(action="save", version="before-arrange").json()["ok"]
    changed = [r[:] for r in d["grid"]]
    changed[DRUMS.index("Kick")][0] = 1
    media.post("/api/save", json={**body, "grid": changed})
    assert post(action="save", version="arrange").json()["ok"]
    assert [v["version"] for v in media.get("/api/versions", params={"name": "Ver"}).json()["versions"]] == ["before-arrange", "arrange"]
    assert post(action="restore", version="before-arrange").json()["ok"]
    assert media.get("/api/song", params={"name": "Ver"}).json()["bars"][0]["grid"][DRUMS.index("Kick")][0] == 0
    assert post(action="restore", version="arrange").json()["ok"]
    assert media.get("/api/song", params={"name": "Ver"}).json()["bars"][0]["grid"][DRUMS.index("Kick")][0] == 1
    assert post(action="restore", version="detail").status_code == 404
    assert post(action="save", version="../x").status_code == 400


def test_versions_of_a_replaced_transcription_are_not_offered(media):
    d = put(doc(), "Snare", 4)
    store("Swap", d)
    body = {"name": "Swap", "grid": d["grid"], "total": 1, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4], "barBpm": {}, "bars": [{}]}
    media.post("/api/save", json=body)
    post = lambda action: media.post("/api/versions", json={"name": "Swap", "action": action, "version": "before-detail"})
    listed = lambda: [v["version"] for v in media.get("/api/versions", params={"name": "Swap"}).json()["versions"]]
    assert post("save").json()["ok"] and listed() == ["before-detail"]
    source = studio.song_dir("Swap") / "omr_grid.json"
    first = source.read_bytes()
    # A new author does not make it another transcription.
    source.write_text(json.dumps({**json.loads(first), "author": "Someone"}), encoding="utf-8")
    assert listed() == ["before-detail"]
    source.write_text(json.dumps(put(json.loads(first), "Kick", 2)), encoding="utf-8")
    current = (studio.song_dir("Swap") / "annotated_grid.json").read_bytes()
    assert listed() == [] and post("restore").status_code == 404
    assert (studio.song_dir("Swap") / "annotated_grid.json").read_bytes() == current
    source.write_bytes(first)
    assert listed() == ["before-detail"] and post("restore").json()["ok"]
    assert "versionOf" not in json.loads((studio.song_dir("Swap") / "annotated_grid.json").read_text(encoding="utf-8"))


def test_evidence_lists_heard_and_written_strokes_with_exact_beats(tmp_path):
    stem, soft = quiet_and_loud(tmp_path)
    d = put(song(), "Snare", 14)
    out = audio_check.evidence(d, {"snare": stem}, {"snare": TRUTH}, 1, 2)
    snare = out["bars"][0]["snare"]
    assert [(s["beat"], s.get("written")) for s in snare] == [(2, "Snare normal"), (3.25, None), (4, "Snare normal"), (4.5, "Snare normal")]
    assert snare[0]["second"] is True and snare[1]["second"] is False
    assert snare[1]["strength"] < .6 and snare[3]["strength"] < .1
    with pytest.raises(ValueError):
        audio_check.evidence(d, {"snare": stem}, None, 1, 20)


def test_coverage_counts_what_the_recording_supports(tmp_path):
    stem, _ = quiet_and_loud(tmp_path)
    d = put(put(song(), "Snare", 14), "Ride", 0)
    cover = audio_check.compare(d, {"snare": stem})["coverage"]
    assert cover["written"] == 10 and cover["confirmed"] == 8 and cover["disputed"] == 6 and cover["unjudged"] == 1
    assert cover["bars"][0]["bar"] == 2 or cover["bars"][0]["bar"] == 1


def test_an_agent_decision_is_stored_apart_from_the_users(media):
    assert studio._audio_review({"missing:Snare:2:9": "agent", "extra:Kick:1:0": "kept", "extra:Kick:1:1": "robot"}) == {
        "missing:Snare:2:9": "agent", "extra:Kick:1:0": "kept"}


@pytest.fixture
def recognise(monkeypatch):
    """Run the ADT pipeline with a stand-in recogniser that writes one kick at the given cell."""
    import sys, types

    def go(name, cell, bpm=120):
        grid = [[0] * 16 for _ in DRUMS]
        grid[DRUMS.index("Kick")][cell] = 1

        def run(audio, out, **_):
            if cell < 0:
                raise RuntimeError("no luck")
            return {"pattern": {"bars": 1, "bpm": bpm, "timeSignature": [4, 4], "grid": grid}, "_meta": {"first_downbeat_sec": 0}}
        monkeypatch.setitem(sys.modules, "drummer_adt.pipeline", types.SimpleNamespace(run_pipeline=run))
        studio.song_dir(name).mkdir(parents=True, exist_ok=True)
        studio.audio_mp3(name).write_bytes(b"x")
        studio.run_adt_pipeline(name, studio.audio_mp3(name))
    return go


def kicks(client, name):
    out = client.get("/api/song", params={"name": name}).json()
    row = out["bars"][0]["grid"][DRUMS.index("Kick")]
    return [c for c, v in enumerate(row) if v], out["tempo"]["bpm"]


def edit_and_save(client, name, cell, bpm):
    d = put(doc(), "Kick", cell)
    assert client.post("/api/save", json={"name": name, "grid": d["grid"], "total": 1, "bpm": bpm, "offsetMs": 0, "ts": 4,
                                          "meter": [4, 4], "barBpm": {}, "bars": [{}]}).status_code == 200


def test_recognising_again_shows_the_result_and_swaps_with_the_saved_score(media, recognise):
    listed = lambda: [v["version"] for v in media.get("/api/versions", params={"name": "Again"}).json()["versions"]]
    swap = lambda: media.post("/api/swap-previous-score", json={"name": "Again"})
    recognise("Again", 1)
    assert listed() == [] and swap().status_code == 404
    edit_and_save(media, "Again", 5, 99)
    first = media.get("/api/song", params={"name": "Again"}).json()["transcribedAt"]
    recognise("Again", 9)
    assert kicks(media, "Again")[0] == [9]
    assert media.get("/api/song", params={"name": "Again"}).json()["transcribedAt"] > first
    assert listed() == ["previous"]
    recognise("Again", 10)  # The unedited result in between is not worth losing the saved score for.
    assert kicks(media, "Again")[0] == [10]
    assert swap().json()["ok"] and kicks(media, "Again") == ([5], 99)
    assert swap().json()["ok"] and kicks(media, "Again")[0] == [10]


def test_a_failed_recognition_leaves_the_saved_score(media, recognise):
    recognise("Fail", 1)
    edit_and_save(media, "Fail", 5, 99)
    recognise("Fail", -1)
    assert kicks(media, "Fail") == ([5], 99)
    assert media.get("/api/versions", params={"name": "Fail"}).json()["versions"] == []


def test_recognition_ignores_the_saved_tempo(media):
    d = put(doc(), "Kick", 0)
    store("Tempo", d)
    edit_and_save(media, "Tempo", 0, 99)
    assert studio.get_tempo("Tempo")["bpm"] == 99
    assert studio._from_scratch(lambda name: studio.get_tempo(name)["bpm"])("Tempo") is None
    assert studio.get_tempo("Tempo")["bpm"] == 99


def test_an_imported_document_comes_back_with_its_source(media, recognise):
    from scripts.omr_studio_import import create_score
    grid = put(doc(), "Kick", 3)["grid"]
    pattern = {"id": "x", "name": "Doc", "bpm": 90, "timeSignature": [4, 4], "bars": 1, "drums": DRUMS, "grid": grid, "createdAt": 0, "updatedAt": 0}
    create_score(studio, "Doc", "a.dmo", {"format": "dmo", "pattern": pattern, "document": {"pattern": pattern, "custom": 7}, "raw": b"{}"})
    source = studio.song_dir("Doc") / "document_source.json"
    kept = source.read_bytes()
    recognise("Doc", 9)
    assert kicks(media, "Doc")[0] == [9] and studio.grid_source("Doc") == "adt" and not source.exists()
    assert media.post("/api/swap-previous-score", json={"name": "Doc"}).json()["ok"]
    assert kicks(media, "Doc") == ([3], 90) and studio.grid_source("Doc") == "score"
    assert json.loads(source.read_bytes()) == json.loads(kept)
