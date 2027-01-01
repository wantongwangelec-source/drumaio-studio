"""Local score-tool endpoints, plus regressions for media timing, stems and the AI helper."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from scripts import ai_transcribe_tools, desktop_api, omr_studio as studio
from tests.test_audio_check import TRUTH, click_track, song as audio_song
from tests.test_score_check import doc, put
from tests.test_studio_media import media  # noqa: F401


def store(name, d, **extra):
    sdir = studio.song_dir(name)
    sdir.mkdir(parents=True, exist_ok=True)
    meter = d["meter"]
    payload = {**d, "timeSignature": meter, "ts": meter[0], "cellsPerBar": meter[0] * 16 // meter[1], "source": "omr", **extra}
    payload.pop("meter")
    (sdir / "omr_grid.json").write_text(json.dumps(payload), encoding="utf-8")
    return sdir


def test_live_document_and_saved_song_give_the_same_result(media):
    d = put(put(put(doc(), "Crash 1", 0), "Snare", 0), "Hi-Hat Closed", 0)
    store("Live", d)
    live = media.post("/api/score-tools/check", json={"song": d}).json()
    saved = media.post("/api/score-tools/check", json={"name": "Live"}).json()
    assert live["ok"] and live["findings"] == saved["findings"] and live["summary"]["error"] == 1


def test_sticking_and_simplify_endpoints_validate_input(media):
    d = put(doc(), "Snare", *range(8))
    out = media.post("/api/score-tools/sticking", json={"song": d, "startBar": 1, "endBar": 1}).json()
    assert len(out["edits"]) == 8
    assert media.post("/api/score-tools/sticking", json={"song": d, "startBar": 1, "endBar": 9}).status_code == 400
    assert media.post("/api/score-tools/simplify", json={"song": d, "options": ["x"]}).status_code == 400
    assert media.post("/api/score-tools/nope", json={"song": d}).status_code == 404
    assert media.post("/api/score-tools/check", json={"name": "../x"}).status_code == 400
    assert media.post("/api/score-tools/check", json={"name": "Absent"}).status_code == 404
    assert media.post("/api/score-tools/check", json={"song": {"total": 1}}).status_code == 400


def test_audio_endpoint_uses_kit_stems_and_never_the_full_mix(media):
    d = audio_song()
    sdir = store("Audio", d)
    (sdir / "Audio.audio.mp3").write_bytes(b"mix")
    refused = media.post("/api/score-tools/audio", json={"song": d, "name": "Audio"})
    assert refused.status_code == 409 and refused.json()["needsStems"] is True
    click_track(sdir / "drums.wav", TRUTH, 10)
    assert list(media.post("/api/score-tools/audio", json={"song": d, "name": "Audio"}).json()["families"]) == ["drums"]
    kit = studio.drum_kit_dir("Audio")
    kit.mkdir()
    click_track(kit / "drums_(snare)_x.wav", TRUTH, 10)
    out = media.post("/api/score-tools/audio", json={"song": d, "name": "Audio"}).json()
    assert list(out["families"]) == ["snare"] and out["families"]["snare"]["matched"] == 8


def test_bar_windows_use_stored_meter_tracked_tempo_offset_and_source_tempo(media):
    d = doc(bars=3, meter=(6, 8))
    d.pop("bpm")
    sdir = store("Six", d)
    (sdir / "beats.json").write_text(json.dumps({"bpm": 90, "first_downbeat_ms": 1500, "downbeats": []}))
    bars = media.get("/api/song-media/bar-images", params={"name": "Six", "bars": "1,2"}).json()["bars"]
    assert [bars[1]["startSec"], bars[1]["endSec"]] == [pytest.approx(3.5), pytest.approx(5.5)]

    late = doc(bars=3, offsetMs=700)
    store("Late", late)
    (studio.song_dir("Late") / "annotated_grid.json").write_text((studio.song_dir("Late") / "omr_grid.json").read_text())
    bars = media.get("/api/song-media/bar-images", params={"name": "Late", "bars": "1,2"}).json()["bars"]
    assert (bars[0]["startSec"], bars[0]["endSec"], bars[1]["startSec"]) == (0, 1.3, 1.3)


def test_bar_images_include_tuplets_of_an_unedited_import(media):
    d = doc()
    d.pop("bars")
    sdir = store("Tup", d, barTuplets={"0": [{"start": 0, "len": 4, "count": 3, "hits": [{"slot": 0, "drums": {"Snare": 1}}]}]})
    assert sdir.exists()
    [bar] = media.get("/api/song-media/bar-images", params={"name": "Tup", "bars": "1"}).json()["bars"]
    assert bar["tuplets"][0]["count"] == 3


def test_excerpt_lists_real_stems_and_refuses_an_absent_one(media, monkeypatch):
    sdir = store("Stems", doc())
    (sdir / "Stems.audio.mp3").write_bytes(b"mix")
    sf.write(sdir / "drums.wav", np.zeros(8000), 8000)
    kit = studio.drum_kit_dir("Stems")
    kit.mkdir()
    sf.write(kit / "drums_(kick)_x.wav", np.zeros(8000), 8000)
    names = [s["name"] for s in media.get("/api/song-media", params={"name": "Stems"}).json()["stems"]]
    assert names == ["drums", "kick"]
    sources = []

    cmds = []

    def ffmpeg(cmd, **_):
        cmds.append(cmd)
        sources.append(cmd[cmd.index("-i") + 1])
        Path(cmd[-1]).write_bytes(b"clip")
        return SimpleNamespace(returncode=0)
    # The packaged app has no system ffmpeg.
    monkeypatch.setattr(desktop_api.shutil, "which", lambda _: None)
    monkeypatch.setattr(desktop_api.subprocess, "run", ffmpeg)
    query = {"name": "Stems", "mode": "audio", "stem": "kick", "start_sec": 0, "end_sec": 1}
    clip = media.get("/api/song-media/excerpt", params=query).json()["audioClip"]
    assert clip["exists"] and sources == [str((kit / "drums_(kick)_x.wav").resolve())]
    assert cmds[0][cmds[0].index("-ac") + 1] == "2"
    assert cmds[0][cmds[0].index("-ar") + 1] == "44100"
    assert cmds[0][cmds[0].index("-b:a") + 1] == "128k"
    assert clip["quality"] == "high"
    media.get("/api/song-media/excerpt", params=query)
    assert len(sources) == 1
    compact_clip = media.get("/api/song-media/excerpt", params={**query, "audio_quality": "compact"}).json()["audioClip"]
    assert len(sources) == 2 and compact_clip["quality"] == "compact"
    assert cmds[1][cmds[1].index("-ac") + 1] == "1"
    assert cmds[1][cmds[1].index("-ar") + 1] == "22050"
    assert cmds[1][cmds[1].index("-b:a") + 1] == "64k"
    sf.write(kit / "drums_(kick)_x.wav", np.zeros(9000), 8000)
    media.get("/api/song-media/excerpt", params=query)
    assert len(sources) == 3, "a re-separated stem must not reuse the old clip"
    absent = media.get("/api/song-media/excerpt", params={**query, "stem": "vocals"})
    assert absent.status_code == 404 and "kick" in absent.json()["error"]


def test_pdf_pages_renders_bounded_pages_and_handles_missing_pdf(media):
    import pypdfium2 as pdfium

    store("NoPdf", doc())
    missing = media.get("/api/song-media/pdf-pages", params={"name": "NoPdf"})
    assert missing.status_code == 404

    store("PdfSong", doc())
    pdf = pdfium.PdfDocument.new()
    for _ in range(5):
        pdf.new_page(300, 400)
    pdf.save(studio.source_pdf("PdfSong"))
    pdf.close()

    res = media.get("/api/song-media/pdf-pages", params={"name": "PdfSong", "pages": "1-5", "max_dim": 800})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ok"] is True
    assert body["totalPages"] == 5
    assert body["truncated"] is True
    assert [p["page"] for p in body["pages"]] == [1, 2, 3, 4]
    assert all(p["mimeType"] == "image/jpeg" and p["dataBase64"] for p in body["pages"])

    single = media.get("/api/song-media/pdf-pages", params={"name": "PdfSong", "pages": "5"}).json()
    assert single["truncated"] is False
    assert [p["page"] for p in single["pages"]] == [5]


def test_tempo_alignment_uses_note_value_and_keeps_manual_tempo_without_evidence(media, monkeypatch):
    seen = {}

    def detect(downbeats, **kwargs):
        seen.update(kwargs)
        return {"barBpm": {}, "segments": [], "coveredBars": 0}
    monkeypatch.setattr("scripts.studio.tempo_map.detect_section_bar_bpm", detect)
    sdir = store("Tempo", doc(bars=4, meter=(6, 8)), barBpm={"2": 100}, barBpmMode="section-aligned")
    (sdir / "beats.json").write_text(json.dumps({"bpm": 120, "first_downbeat_ms": 0, "downbeats": [0, 1.5, 3]}))
    out = media.post("/api/auto-tempo-map", json={"name": "Tempo", "apply": True}).json()
    assert seen["numerator"] == 3 and out["applied"] is False
    assert json.loads((sdir / "omr_grid.json").read_text())["barBpm"] == {"2": 100}

    mixed = doc(bars=4)
    mixed["bars"][1]["meter"] = [3, 4]
    sdir = store("Mixed", mixed)
    (sdir / "beats.json").write_text(json.dumps({"bpm": 120, "first_downbeat_ms": 0, "downbeats": [0, 2, 3.5]}))
    seen.clear()
    out = media.post("/api/auto-tempo-map", json={"name": "Mixed", "apply": True}).json()
    assert not seen and out["applied"] is False and "meter" in out["reason"]


def test_ai_helper_runs_the_real_local_pipeline_and_prints_only_json(tmp_path, monkeypatch, capsys):
    (tmp_path / "source.mp3").write_bytes(b"x")
    calls = []

    def run_pipeline(audio, out, **kwargs):
        print("model chatter")
        calls.append((Path(audio).name, kwargs))
        return {"pattern": {"bars": 3, "bpm": 99}, "_meta": {}}
    monkeypatch.setitem(sys.modules, "drummer_adt.pipeline", SimpleNamespace(run_pipeline=run_pipeline))
    with pytest.raises(SystemExit) as stop:
        ai_transcribe_tools.main(["--work-dir", str(tmp_path), "run-adt"])
    out = json.loads(capsys.readouterr().out)
    assert stop.value.code == 0 and out["ok"] and (out["bars"], out["bpm"]) == (3, 99)
    assert calls[0][0] == "source.mp3" and Path(calls[0][1]["workdir"]).is_relative_to(tmp_path)
    assert json.loads((tmp_path / "adt_draft.json").read_text())["pattern"]["bars"] == 3


def candidate(d, events):
    return {"pattern": {"id": "c", "name": "c", "bpm": 120, "timeSignature": [4, 4], "bars": 1, "drums": studio.DRUMS,
                        "grid": d["grid"], "createdAt": 0, "updatedAt": 0}, "events": events, "warnings": [], "complete": True}


def finalize(raw):
    return desktop_api._finalize_ai_candidate(raw, b"x", "a.png", "m", [], {"mode": "x", "selectedFrames": 0}, studio)


def test_ai_candidate_with_a_bad_bar_is_a_validation_error():
    event = {"q": "0/1", "drum": "Snare", "state": 1, "evidence": "observed", "source": "p1"}
    for bar in (99, 0, "1", None):
        with pytest.raises(ValueError):
            finalize(candidate(put(doc(), "Snare", 0), [{**event, "bar": bar}]))


def test_ai_candidate_reports_unplayable_bars_without_changing_them():
    d = put(put(put(doc(), "Crash 1", 0), "Snare", 0), "Hi-Hat Closed", 0)
    events = [{"bar": 1, "q": "0/1", "drum": x, "state": 1, "evidence": "observed", "source": "p1"}
              for x in ("Crash 1", "Snare", "Hi-Hat Closed")]
    out = finalize(candidate(d, events))
    assert any("[1]" in w and "hand" in w for w in out["warnings"])
    assert out["pattern"]["grid"] == d["grid"]


def test_section_marks_survive_save_and_document_round_trip(media):
    d = doc(bars=4)
    put(d, "Snare", 4)
    store("Marks", d)
    body = {"name": "Marks", "grid": d["grid"], "total": 4, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4],
            "barBpm": {}, "bars": [{} for _ in range(4)], "sectionMarks": {"1": "A", "3": " Chorus ", "9": "X", "4": ""}}
    assert media.post("/api/save", json=body).json()["ok"]
    assert media.get("/api/song", params={"name": "Marks"}).json()["sectionMarks"] == {"1": "A", "3": "Chorus"}
    # An older client that does not know the field must not erase it.
    body.pop("sectionMarks")
    assert media.post("/api/save", json=body).json()["ok"]
    assert media.get("/api/song", params={"name": "Marks"}).json()["sectionMarks"] == {"1": "A", "3": "Chorus"}
    raw = media.get("/api/document", params={"name": "Marks"}).content
    from scripts.omr_studio_import import parse_score, score_payload
    assert score_payload(studio, parse_score("m.dmo", raw), "x")["sectionMarks"] == {"1": "A", "3": "Chorus"}
    assert media.post("/api/save", json={**body, "sectionMarks": {}}).json()["ok"]
    assert media.get("/api/song", params={"name": "Marks"}).json()["sectionMarks"] == {}
    assert media.post("/api/save", json={**body, "sectionMarks": ["A"]}).status_code == 400


def test_reexport_does_not_restore_cleared_sticking(media):
    d = put(doc(), "Snare", 4)
    sdir = store("Hands", d, bars=[{"cellTechniques": {}}])
    pattern = {"bars": 1, "timeSignature": [4, 4], "drums": studio.DRUMS, "grid": d["grid"], "sticking": {"Snare:4": "R"}}
    (sdir / "document_source.json").write_text(json.dumps({"pattern": pattern}))
    body = {"name": "Hands", "grid": d["grid"], "total": 1, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4],
            "barBpm": {}, "bars": [{"cellTechniques": {}, "sticking": {}}]}
    assert media.post("/api/save", json=body).json()["ok"]
    from scripts.omr_studio_import import parse_score
    out = parse_score("h.dmo", media.get("/api/document", params={"name": "Hands"}).content)
    assert "sticking" not in out["pattern"]


def test_documents_reopen_at_every_tempo_the_editor_accepts(media):
    d = put(doc(), "Snare", 4)
    store("Fast", d)
    body = {"name": "Fast", "grid": d["grid"], "total": 1, "bpm": 340, "offsetMs": 0, "ts": 4, "meter": [4, 4],
            "barBpm": {"1": 350}, "bars": [{}]}
    assert media.post("/api/save", json=body).json()["ok"]
    from scripts.omr_studio_import import parse_score, score_payload
    raw = media.get("/api/document", params={"name": "Fast"}).content
    out = score_payload(studio, parse_score("f.dmo", raw), "x")
    assert (out["bpm"], out["barBpm"]) == (340, {"1": 350})
