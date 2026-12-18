import importlib
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace

import cv2
import numpy as np
from fastapi.testclient import TestClient
import pytest

from scripts import omr_studio as studio


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    kit_dir, custom = tmp_path / "kit", tmp_path / "custom"
    monkeypatch.setattr(studio, "DRUM_KITS_DIR", kit_dir)
    monkeypatch.setattr(studio, "USER_SOUND_DIR", custom)
    (tmp_path / "music").mkdir()
    with studio.LOCK:
        studio.JOBS.clear()
    with TestClient(studio.app, base_url="http://localhost") as client:
        yield client
    with studio.LOCK:
        studio.JOBS.clear()


def test_video_byte_ranges_support_source_seeking_and_report_invalid_ranges(media):
    name = "Range Sample"
    data = b"0123456789"
    studio.root_video(name).write_bytes(data)
    url = "/api/video"
    query = {"name": name}
    full = media.get(url, params=query)
    assert full.status_code == 200 and full.content == data
    assert full.headers["Accept-Ranges"] == "bytes"
    for start, stop in [(0, 0), (2, 5), (8, 9)]:
        part = media.get(url, params=query, headers={"Range": f"bytes={start}-{stop}"})
        assert part.status_code == 206 and part.content == data[start:stop + 1]
        assert part.headers["Content-Range"] == f"bytes {start}-{stop}/10"
    tail = media.get(url, params=query, headers={"Range": "bytes=7-"})
    assert tail.content == b"789"
    rejected = media.get(url, params=query, headers={"Range": "bytes=20-27"})
    assert rejected.status_code == 416 and rejected.headers["Content-Range"] == "bytes */10"
    assert media.get(url, params={"name": "../escape"}).status_code == 400
    assert media.get(url, params={"name": "Missing"}).status_code == 404


def test_sound_sample_uploads_pick_collision_safe_ids_and_expose_only_successful_transcodes(media, tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "CODE_ROOT", tmp_path)
    fixture = b"test-sample"
    normal = studio.DRUM_KITS_DIR / "rock" / "kick-normal.mp3"
    normal.parent.mkdir(parents=True)
    normal.write_bytes(b"normal")
    assert media.get("/api/sound", params={"drum": "Kick", "variant": "kit:rock", "layer": "ghost"}).content == b"normal"
    assert media.get("/api/sound", params={"drum": "Kick", "variant": "missing"}).status_code == 404
    assert "rock" in media.get("/api/sounds").json()["kits"]
    sources = []

    def transcode(args, **kwargs):
        source = Path(args[args.index("-i") + 1])
        sources.append(source)
        assert source.read_bytes() == fixture
        assert args[args.index("-ac") + 1] == "1"
        Path(args[-1]).write_bytes(b"converted mp3")
        return SimpleNamespace(returncode=0, stderr="")

    monkeypatch.setattr(studio, "subprocess", SimpleNamespace(run=transcode))
    form = {"drum": "Kick", "name": "Take 1"}
    for variant in ("Take-1", "Take-1-1"):
        response = media.post("/api/sound-upload", files={"file": ("kick.wav", fixture)}, data=form)
        assert response.status_code == 200, response.text
        assert response.json()["variant"] == variant
        stored = media.get("/api/sound", params={"drum": "Kick", "variant": variant})
        assert stored.content == b"converted mp3"
    assert all(not path.exists() for path in sources)
    users = [sound["id"] for sound in media.get("/api/sounds").json()["sounds"]["Kick"] if sound["origin"] == "user"]
    assert set(users) == {"Take-1", "Take-1-1"}
    assert media.post("/api/sound-upload", files={"file": ("kick.wav", b"")}, data=form).status_code == 400

    def failed(args, **_):
        Path(args[-1]).write_bytes(b"partial")
        return SimpleNamespace(returncode=1, stderr="encoder rejected input")
    monkeypatch.setattr(studio, "subprocess", SimpleNamespace(run=failed))
    unavailable = media.post("/api/sound-upload", files={"file": ("kick.wav", fixture)}, data=form)
    assert unavailable.status_code == 500
    assert "encoder rejected input" in unavailable.json()["error"]
    assert not any(studio.USER_SOUND_DIR.glob("*Take-1-2*"))


def test_drum_stem_jobs_separate_once_and_cover_failures_and_cache_reuse(media, tmp_path, monkeypatch):
    class InlineThread:
        def __init__(self, *, target, args, daemon):
            self.target, self.args = target, args

        def start(self):
            self.target(*self.args)

    calls = []
    monkeypatch.setattr(studio, "threading", SimpleNamespace(Thread=InlineThread))
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setenv("AUDIO_SEPARATOR_MODEL_DIR", str(tmp_path))
    demucs = importlib.import_module("drummer_adt.separate_drums")
    jarredou = importlib.import_module("drummer_adt.separate_drum_kit")

    def separate(source, output):
        calls.append("demucs")
        assert source.read_bytes() == b"backing"
        output.write_bytes(b"drums-only")

    def split(source, directory):
        calls.append("jarredou")
        assert source.read_bytes() == b"drums-only"
        for label in studio.STEM_LABELS:
            (directory / f"drums_({label})_fixture.wav").write_bytes(label.encode())

    monkeypatch.setattr(demucs, "separate_drums", separate)
    monkeypatch.setattr(jarredou, "separate_drum_kit", split)
    name = "Stem Fixture"
    studio.song_dir(name).mkdir()
    assert media.post("/api/separate-stems", json={"name": name}).status_code == 404
    studio.audio_mp3(name).write_bytes(b"backing")
    studio.set_status(name, "busy", 20)
    assert media.post("/api/separate-stems", json={"name": name}).status_code == 409
    studio.set_status(name, "done", 100)
    assert media.post("/api/separate-stems", json={"name": name, "stem": "drums"}).json()["cached"] is False
    assert media.get("/api/stem-status", params={"name": name}).json()["stems"] == ["drums"]
    assert media.post("/api/separate-stems", json={"name": name, "stem": "drums"}).json()["cached"] is True

    def bad_split(*_):
        raise ValueError("separator failed")
    monkeypatch.setattr(jarredou, "separate_drum_kit", bad_split)
    studio._separate_stems_thread(name)
    assert studio.JOBS[name]["error"] == "separator failed"
    assert not (studio.drum_kit_dir(name) / ".jarredou-complete").exists()

    monkeypatch.setattr(jarredou, "separate_drum_kit", split)
    studio.set_status(name, "done", 100)
    assert media.post("/api/separate-stems", json={"name": name}).json()["cached"] is False
    assert media.get("/api/stem-status", params={"name": name}).json()["complete"]
    assert media.get("/api/stem", params={"name": name, "stem": "hh"}).content == b"hh"
    assert media.get("/api/stem", params={"name": name, "stem": "drums"}).content == b"drums-only"
    assert media.get("/api/stem", params={"name": name, "stem": "unknown"}).status_code == 400
    assert media.post("/api/separate-stems", json={"name": name}).json()["cached"] is True
    studio._separate_stems_thread(name)
    assert calls == ["demucs", "jarredou"]


def test_full_score_stitches_nonduplicate_crops_and_reuses_the_render(media, tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "pytesseract", None)
    name = "Chart"
    folder = studio.song_dir(name)
    folder.mkdir()
    frame = np.full((150, 300, 3), 255, dtype=np.uint8)
    frame[25:54] = (40, 60, 90)
    frame[85:114] = (90, 60, 40)
    path = folder / "frame.png"
    assert cv2.imwrite(str(path), frame)
    rows = [
        {"start": 1, "path": str(path.relative_to(tmp_path)), "ytop": 25, "ybot": 54, "sp": 10, "cells": [(20, 200, 1)]},
        {"start": 2, "path": str(path.relative_to(tmp_path)), "ytop": 85, "ybot": 114, "sp": 10, "cells": [(20, 250, 1)]},
    ]
    duplicate = {**rows[0], "path": "z-duplicate.png"}
    (folder / "rows.json").write_text(json.dumps([rows[0], duplicate, rows[1]]))
    result = media.get("/api/fullscore", params={"name": name})
    assert result.status_code == 200
    rendered = cv2.imdecode(np.frombuffer(result.content, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert rendered.shape[1] == 1848
    track = rendered[:, 100]
    red_row = np.flatnonzero(np.all(track == (40, 60, 90), axis=1))
    blue_row = np.flatnonzero(np.all(track == (90, 60, 40), axis=1))
    assert len(red_row) == len(blue_row) == 174
    assert red_row[-1] < blue_row[0]
    path.unlink()
    assert media.get("/api/fullscore", params={"name": name}).content == result.content
    assert media.get("/api/fullscore", params={"name": "Missing"}).status_code == 404


def test_omr_media_processing_keeps_review_provenance_and_uses_the_printed_tempo_hint(media, monkeypatch):
    name = "Printed"
    folder = studio.song_dir(name)
    folder.mkdir()
    video = studio.root_video(name)
    video.write_bytes(b"source video")
    track = studio.audio_mp3(name)
    track.write_bytes(b"audio")
    (folder / "omr_header.json").write_text(json.dumps({"bpmHint": 120, "grooveFeel": "shuffle-8"}))
    grid = [[0] * 32 for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    calls = []
    tuplet = {"start": 4, "len": 4, "count": 3, "rows": ["Kick"],
              "hits": [{"slot": 1, "drums": {"Kick": 1}}]}

    def recognize(_name, progress, allow_visual):
        assert allow_visual
        progress(1, 1)
        return grid, 2, {"copiedBars": {2: 1}, "misalignedRows": [1], "rhythmBroken": [2],
                         "warnings": ["Copied bar requires review"], "barTuplets": {"0": [tuplet]}}

    monkeypatch.setattr(studio, "subprocess", SimpleNamespace(run=lambda args, **_: calls.append(Path(args[1]).name)))
    monkeypatch.setattr(studio, "extract_audio", lambda *_: track)
    monkeypatch.setattr(studio.omr_bars, "build_grid", recognize)
    monkeypatch.setattr(studio, "detect_beats", lambda _: {"bpm": 61, "source": "fixture", "beats": [0, 0.5]})
    monkeypatch.setattr(studio, "get_tempo", lambda _: {"bpm": 120, "offsetMs": -200})
    monkeypatch.setattr(studio, "apply_audio_hh_state", lambda g, *_a, **_k: (g, {"status": "fixture"}))
    studio.run_pipeline(name, video, 2)
    assert calls == ["omr_video.py", "omr_crops.py"]
    assert studio.JOBS[name]["pct"] == 100 and not studio.JOBS[name].get("error")
    saved = json.loads((folder / "omr_grid.json").read_text(encoding="utf-8"))
    assert saved["copiedBars"] == {"2": 1}
    assert saved["warnings"] == ["Copied bar requires review"]
    assert saved["grooveFeel"] == "shuffle-8"
    assert saved["rhythmBroken"] == [2]
    assert saved["barTuplets"] == {"0": [tuplet]}
    assert media.get("/api/song", params={"name": name}).json()["bars"][0]["tuplets"] == [tuplet]
    from score_formats import events_in_bar
    from studio_score_export import load_score
    from fractions import Fraction
    data, _, _, stride = load_score(folder)
    assert [event["q"] for event in events_in_bar(data, 0, stride)] == [Fraction(0), Fraction(4, 3)]
    assert studio.read_manifest(name)["reviewStatus"] == "pending"
    assert json.loads((folder / "beats.json").read_text())["bpm"] == 120
    assert video.exists()


def test_adt_library_candidate_uses_pipeline_anchor_and_preserves_tempo_and_trim(media, monkeypatch):
    name = "Performance"
    folder = studio.song_dir(name)
    folder.mkdir()
    track = studio.audio_mp3(name)
    track.write_bytes(b"test audio")
    studio.write_manifest(name, trimToDrums=True)
    adt = importlib.import_module("drummer_adt.pipeline")
    monkeypatch.setenv("DRUMMER_ADT_TRANSCRIBER", "adtof")

    def recognize(path, grid_out, *, transcriber, workdir, progress_cb, skip_separation, trim_to_drums):
        assert path == track and grid_out.parent == workdir
        assert transcriber == "adtof" and skip_separation and trim_to_drums
        beats = workdir / "beats" / f"{path.stem}.json"
        beats.parent.mkdir()
        beats.write_text(json.dumps({"bpm": 113, "first_downbeat_ms": 200, "time_signature_numerator": 4}))
        progress_cb("classifying", 0.5)
        assert studio.JOBS[name]["pct"] == 75
        return {"pattern": {"grid": [[1] + [0] * 31], "bars": 2, "bpm": 120, "barBpmOverrides": {"1": 135}},
                "_meta": {"first_downbeat_sec": 2.25}}

    monkeypatch.setattr(adt, "run_pipeline", recognize)
    studio.run_adt_pipeline(name, track)
    assert studio.JOBS[name]["pct"] == 100 and not studio.JOBS[name].get("error")
    saved = json.loads((folder / "omr_grid.json").read_text(encoding="utf-8"))
    assert saved["source"] == "adt" and saved["total"] == 2
    assert saved["barBpm"] == {"2": 135}
    assert len(saved["grid"]) == len(studio.DRUMS)
    assert studio.read_manifest(name)["trimToDrums"] is True
    assert studio.read_manifest(name)["reviewStatus"] == "pending"
    result = media.get("/api/song", params={"name": name}).json()
    assert result["tempo"]["offsetMs"] == -2250
    assert result["hasVideo"] is False
    studio.root_video(name).touch()
    assert media.get("/api/song", params={"name": name}).json()["hasVideo"] is True

    def missing_dependency(*_, **_options):
        raise ImportError("missing runtime model")
    monkeypatch.setattr(adt, "run_pipeline", missing_dependency)
    studio.run_adt_pipeline(name, track)
    assert studio.JOBS[name]["error"] == "missing runtime model"
    assert json.loads((folder / "omr_grid.json").read_text(encoding="utf-8")) == saved


def test_beat_detection_uses_cached_estimates_and_falls_back_when_the_tracker_is_unavailable(media, monkeypatch):
    name = "Timing"
    folder = studio.song_dir(name)
    folder.mkdir()
    assert studio.detect_beats(name)["source"] == "default"
    studio.audio_mp3(name).write_bytes(b"fixture")
    tracker = importlib.import_module("drummer_adt.track_beats")

    def unavailable(_):
        raise RuntimeError("model unavailable")
    monkeypatch.setattr(tracker, "track_beats", unavailable)
    monkeypatch.setattr(studio, "_first_drum_onset_ms", lambda _: 820)
    monkeypatch.setitem(sys.modules, "librosa", SimpleNamespace(
        load=lambda *_a, **_k: (np.zeros(100), 22050),
        beat=SimpleNamespace(beat_track=lambda **_: (np.array([105.25]), np.array([0.75, 1.3]))),
    ))
    result = studio.detect_beats(name)
    assert (result["bpm"], result["first_downbeat_ms"], result["drum_onset_ms"]) == (105.25, 750, 820)
    assert result["source"] == "librosa-fallback (model unavailable)"
    monkeypatch.setattr(tracker, "track_beats", lambda _: pytest.fail("should reuse cache"))
    assert studio.detect_beats(name) == result
    assert media.get("/api/detect-tempo", params={"name": name}).json()["offsetMs"] == -750


def test_video_classifier_samples_center_frames_and_routes_chart_and_music(media, monkeypatch):
    tall = np.full((960, 640, 3), 255, dtype=np.uint8)
    for top in (210, 420):
        for y in range(top, top + 81, 20):
            tall[y, 20:620] = 0
    ordinary = np.full_like(tall, 220)
    sample_times = []
    monkeypatch.setattr(studio, "_video_duration", lambda _: 14)

    def sample(args, **_):
        sample_times.append(float(args[args.index("-ss") + 1]))
        frame = tall if len(sample_times) <= 4 else ordinary
        assert cv2.imwrite(args[-1], frame)

    monkeypatch.setattr(studio, "subprocess", SimpleNamespace(run=sample))
    video = studio.root_video("Route")
    assert studio.classify_video(video) == "chart"
    assert sample_times == pytest.approx([1.4 + i * 1.6 for i in range(8)])
    assert studio.classify_video(video) == "music"
    monkeypatch.setattr(studio, "_video_duration", lambda _: 0)
    assert studio.classify_video(video) == "music"

    calls = []
    monkeypatch.setattr(studio, "classify_video", lambda _: "chart")
    monkeypatch.setattr(studio, "run_pipeline", lambda *args: calls.append(("omr", args)))
    studio.run_auto_pipeline("Route", video, 8)
    assert calls == [("omr", ("Route", video, 8))]
    monkeypatch.setattr(studio, "classify_video", lambda _: "music")
    audio = studio.audio_mp3("Route")
    monkeypatch.setattr(studio, "extract_audio", lambda *_: audio)
    monkeypatch.setattr(studio, "run_adt_pipeline", lambda *args: calls.append(("adt", args)))
    studio.run_auto_pipeline("Route", video, 8)
    assert calls[-1] == ("adt", ("Route", audio))

    def failed_extraction(*_):
        raise ValueError("no audio track")
    monkeypatch.setattr(studio, "extract_audio", failed_extraction)
    studio.run_auto_pipeline("Route", video, 8)
    assert studio.JOBS["Route"]["error"] == "no audio track"
