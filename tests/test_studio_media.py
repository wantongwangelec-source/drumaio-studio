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

    def recognize(_name, progress, allow_visual, **_kw):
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


def test_pdf_omr_pipeline_saves_song_with_unresolved_bar_warnings(media, monkeypatch):
    name = "PdfUnresolved"
    folder = studio.song_dir(name)
    folder.mkdir()
    pdf_path = folder / "input.pdf"
    pdf_path.write_bytes(b"%PDF-1.4")
    grid = [[0] * 32 for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    seen_skip = []
    warning = "第 [2] 小节存在无法精确表示的音符，请对照原谱手动修订：Snare@4"

    monkeypatch.setattr(studio, "render_pdf_pages", lambda *_a, **_k: [folder / "f0001.png"])

    def fake_run(args, **_k):
        (folder / "rows.json").write_text(
            json.dumps([{"start": 1, "path": "", "ytop": 20, "ybot": 100, "sp": 10,
                         "cells": [(0, 100, 1), (100, 200, 1)]}]),
            encoding="utf-8",
        )

    monkeypatch.setattr(studio, "subprocess", SimpleNamespace(run=fake_run))
    monkeypatch.setattr(
        studio.omr_bars,
        "build_grid",
        lambda *_a, **_k: (
            grid,
            2,
            {
                "copiedBars": {},
                "misalignedRows": [],
                "rhythmBroken": [2],
                "unresolvedBars": {"2": [("Snare", "4")]},
                "warnings": [warning],
                "barTuplets": {},
            },
        ),
    )

    def fake_open_hihat(_name, g, _total, bars_dir=None, *, skip_bars=()):
        seen_skip.extend(skip_bars)
        return g

    monkeypatch.setattr(studio.omr_bars, "apply_open_hihat", fake_open_hihat)
    studio.run_pdf_omr_pipeline(name, pdf_path)

    assert studio.JOBS[name]["pct"] == 100
    assert not studio.JOBS[name].get("error")
    assert 2 in seen_skip
    assert (folder / "omr_grid.json").exists()
    assert (folder / "omr_manifest.json").exists()
    saved = json.loads((folder / "omr_grid.json").read_text(encoding="utf-8"))
    assert saved["unresolvedBars"] == {"2": [["Snare", "4"]]}
    resp = media.get("/api/song", params={"name": name}).json()
    assert resp["warnings"] == [warning]
    assert resp["bars"][1]["rhythmBroken"] is True


def test_save_persists_resolved_warnings_and_bar_rhythm_flags(media):
    name = "ResolvedWarnings"
    folder = studio.song_dir(name)
    folder.mkdir()
    grid = [[0] * 32 for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    grid[studio.DRUMS.index("Kick")][16] = 1
    warning = "第 [2] 小节存在无法精确表示的音符，请对照原谱手动修订：Snare@4"
    (folder / "omr_grid.json").write_text(
        json.dumps({
            "grid": grid,
            "total": 2,
            "drums": studio.DRUMS,
            "source": "omr",
            "rhythmBroken": [2],
            "warnings": [warning],
        }, ensure_ascii=False),
        encoding="utf-8",
    )
    studio.write_manifest(name, source="omr_studio", bars=2, reviewStatus="pending")

    initial = media.get("/api/song", params={"name": name}).json()
    assert initial["warnings"] == [warning]
    assert initial["bars"][1]["rhythmBroken"] is True

    save_resp = media.post("/api/save", json={
        "name": name,
        "grid": grid,
        "total": 2,
        "bpm": 120,
        "offsetMs": 0,
        "ts": 4,
        "meter": [4, 4],
        "barBpm": {},
        "bars": [
            {"imgBar": 1, "mr": 0, "ins": False, "rhythmBroken": False},
            {"imgBar": 2, "mr": 0, "ins": False, "rhythmBroken": False},
        ],
        "warnings": [],
    })
    assert save_resp.status_code == 200 and save_resp.json()["ok"] is True

    after = media.get("/api/song", params={"name": name}).json()
    assert after["warnings"] == []
    assert after["bars"][1]["rhythmBroken"] is False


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


def test_stem_waveforms_and_adt_cache_fallback(media, tmp_path):
    import base64
    import soundfile as sf

    assert media.get("/api/stem-waveforms", params={"name": "../bad"}).status_code == 400
    empty = media.get("/api/stem-waveforms", params={"name": "NoStems"}).json()
    assert empty["stems"] == {} and empty["complete"] is False

    sr = 1000
    def write_wav(path, samples):
        path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(path), np.asarray(samples, dtype=np.float32), sr)

    # Song with direct music/<name>/drum_kit/ stems (0.2s silent, 0.2s loud).
    name = "WaveSong"
    kick_samples = np.concatenate([np.zeros(200), np.full(200, 0.5)])
    snare_samples = np.concatenate([np.full(100, 0.25), np.zeros(300)])
    write_wav(studio.drum_kit_dir(name) / "drums_(kick)_MDX23C.wav", kick_samples)
    write_wav(studio.drum_kit_dir(name) / "drums_(snare)_MDX23C.wav", snare_samples)

    resp = media.get("/api/stem-waveforms", params={"name": name, "rate": 100})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["name"] == name
    assert data["binsPerSecond"] == 100
    assert data["complete"] is False
    assert data["duration"] == pytest.approx(0.4, abs=0.01)
    assert set(data["stems"].keys()) == {"kick", "snare"}

    kick_bins = np.frombuffer(base64.b64decode(data["stems"]["kick"]), dtype=np.uint8)
    snare_bins = np.frombuffer(base64.b64decode(data["stems"]["snare"]), dtype=np.uint8)
    assert len(kick_bins) == 40
    assert int(kick_bins[:18].max()) == 0
    assert int(kick_bins[22:].min()) == 255
    assert int(snare_bins[:8].min()) == 255
    assert int(snare_bins[12:].max()) == 0

    # ADT fallback: no music/<name>/drum_kit/, stems live under .cache/adt_studio/<name>/stems/<audio>/drum_kit/
    adt_name = "AdtFallback"
    adt_stems = tmp_path / ".cache" / "adt_studio" / adt_name / "stems" / "track"
    write_wav(adt_stems / "drums.wav", kick_samples)
    write_wav(adt_stems / "drum_kit" / "drums_(kick)_MDX23C.wav", kick_samples)
    assert studio.stem_wav(adt_name, "kick") is not None
    status = media.get("/api/stem-status", params={"name": adt_name}).json()
    assert set(status["stems"]) == {"kick", "drums"}
    assert media.get("/api/stem", params={"name": adt_name, "stem": "kick"}).status_code == 200
    assert media.get("/api/stem", params={"name": adt_name, "stem": "drums"}).status_code == 200
    adt_waves = media.get("/api/stem-waveforms", params={"name": adt_name, "rate": 100}).json()
    assert set(adt_waves["stems"].keys()) == {"kick", "drums"}


def test_delete_song_handles_pdf_uploads_dot_names_and_legacy_mp4(media, tmp_path):
    name = "faint"
    sdir = studio.song_dir(name)
    sdir.mkdir(parents=True)
    (sdir / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")
    pdf_upload = tmp_path / ".cache" / "omr_uploads" / f"{name}.pdf"
    pdf_upload.parent.mkdir(parents=True, exist_ok=True)
    pdf_upload.write_bytes(b"%PDF-1.4")
    frames = tmp_path / ".cache" / "omr" / name / "frames"
    frames.mkdir(parents=True, exist_ok=True)
    (frames / "p1.png").write_bytes(b"png")
    omr_bars = tmp_path / ".cache" / "omr_bars" / name
    omr_bars.mkdir(parents=True, exist_ok=True)
    (omr_bars / "row1.png").write_bytes(b"png")
    with studio.LOCK:
        studio.JOBS[name] = {"stage": "done", "pct": 100}

    assert any(item["name"] == name for item in media.get("/api/videos").json()["videos"])
    assert name in studio._VIDEOS_SUMMARY_CACHE

    res = media.post("/api/delete-song", json={"name": name})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert not sdir.exists()
    assert not pdf_upload.exists()
    assert not (tmp_path / ".cache" / "omr" / name).exists()
    assert not omr_bars.exists()
    assert name not in studio.JOBS
    assert name not in studio._VIDEOS_SUMMARY_CACHE
    assert not any(item["name"] == name for item in media.get("/api/videos").json()["videos"])

    dot_name = "01. Faint"
    dot_dir = studio.song_dir(dot_name)
    dot_dir.mkdir(parents=True)
    (dot_dir / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")
    dot_res = media.post("/api/delete-song", json={"name": dot_name})
    assert dot_res.status_code == 200
    assert dot_res.json()["ok"] is True
    assert not dot_dir.exists()

    legacy_mp4 = studio.root_video("LegacyClip")
    legacy_mp4.write_bytes(b"mp4")
    legacy_res = media.post("/api/delete-song", json={"name": "LegacyClip.mp4"})
    assert legacy_res.status_code == 200
    assert legacy_res.json()["ok"] is True
    assert not legacy_mp4.exists()


def test_delete_song_retries_windows_locks_and_reports_persistent_errors(media, tmp_path, monkeypatch):
    import shutil
    import time

    real_rmtree = shutil.rmtree
    monkeypatch.setattr(time, "sleep", lambda _secs: None)

    locked_once = "LockedOnce"
    once_dir = studio.song_dir(locked_once)
    once_dir.mkdir(parents=True)
    (once_dir / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")
    attempts = {"count": 0}

    def flaky_rmtree(path, *args, **kwargs):
        attempts["count"] += 1
        if attempts["count"] == 1:
            err = PermissionError(13, "sharing violation", str(path))
            err.winerror = 32
            raise err
        return real_rmtree(path, *args, **kwargs)

    monkeypatch.setattr(shutil, "rmtree", flaky_rmtree)
    res = media.post("/api/delete-song", json={"name": locked_once})
    assert res.status_code == 200
    assert res.json()["ok"] is True
    assert attempts["count"] == 2
    assert not once_dir.exists()

    always_locked = "AlwaysLocked"
    locked_dir = studio.song_dir(always_locked)
    locked_dir.mkdir(parents=True)
    (locked_dir / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")

    def denied_rmtree(path, *args, **kwargs):
        err = PermissionError(13, "access denied", str(path))
        err.winerror = 5
        raise err

    monkeypatch.setattr(shutil, "rmtree", denied_rmtree)
    fail_res = media.post("/api/delete-song", json={"name": always_locked})
    assert fail_res.status_code == 500
    body = fail_res.json()
    assert body["ok"] is False
    assert body["errors"]
    assert "AlwaysLocked" in body["error"]


def test_cancel_job_stops_pdf_omr_pipeline_and_clears_running_status(media, tmp_path, monkeypatch):
    import threading
    import time
    from scripts import omr_bars

    # 1. Basic cancel endpoint removes active job and blocks late status updates
    name = "CancelPdf"
    ctrl = studio._begin_job(name)
    studio.set_status(name, "渲染 PDF 页面…", 10)
    assert name in studio.JOBS
    res = media.post("/api/cancel-job", json={"name": name})
    assert res.status_code == 200
    assert res.json() == {"ok": True, "cancelled": True, "name": name}
    assert name not in studio.JOBS
    studio.set_status(name, "late update", 50)
    assert name not in studio.JOBS
    assert not any(v["name"] == name for v in media.get("/api/videos").json()["videos"])
    studio._end_job(name, ctrl)

    # 2. Cancelling mid-flight PDF OMR pipeline aborts cleanly without writing omr_grid.json
    mid_name = "MidCancelPdf"
    pdf_path = tmp_path / "sample.pdf"
    pdf_path.write_bytes(b"%PDF-1.4")
    sdir = studio.song_dir(mid_name)
    sdir.mkdir(parents=True, exist_ok=True)
    (sdir / "rows.json").write_text('[{"start":1,"path":"r1.png","cells":[[0,10,1]]}]', encoding="utf-8")

    monkeypatch.setattr(studio, "render_pdf_pages", lambda _p, _f, **_kw: [tmp_path / "f0001.png"])

    def fake_subproc(cmd, *, name, ctrl=None, **_kw):
        return None

    real_run_subproc = studio._run_cancellable_subprocess
    monkeypatch.setattr(studio, "_run_cancellable_subprocess", fake_subproc)
    entered = threading.Event()
    finished = threading.Event()

    def blocking_build_grid(_song, progress=None, cancel_event=None, proc_hooks=None):
        entered.set()
        while not cancel_event.is_set():
            time.sleep(0.02)
        raise studio.omr_bars.JobCancelled()

    real_build_grid = studio.omr_bars.build_grid
    monkeypatch.setattr(studio.omr_bars, "build_grid", blocking_build_grid)
    studio._begin_job(mid_name)
    studio.set_status(mid_name, "排队中（PDF OMR）", 1)

    def runner():
        studio.run_pdf_omr_pipeline(mid_name, pdf_path)
        finished.set()

    t = threading.Thread(target=runner, daemon=True)
    t.start()
    assert entered.wait(timeout=3)
    cancel_res = media.post("/api/cancel-job", json={"name": mid_name})
    assert cancel_res.status_code == 200
    assert cancel_res.json()["cancelled"] is True
    assert finished.wait(timeout=3)
    assert not (sdir / "omr_grid.json").exists()
    assert mid_name not in studio.JOBS

    # 3. _run_cancellable_subprocess terminates an active child process quickly
    sub_name = "SubCancel"
    sub_ctrl = studio._begin_job(sub_name)
    t0 = time.monotonic()

    def trigger_cancel():
        time.sleep(0.15)
        sub_ctrl["event"].set()

    threading.Thread(target=trigger_cancel, daemon=True).start()
    with pytest.raises(studio.JobCancelled):
        real_run_subproc(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            name=sub_name,
            ctrl=sub_ctrl,
        )
    assert time.monotonic() - t0 < 3.0
    studio._end_job(sub_name, sub_ctrl)

    # 4. omr_bars.build_grid exits immediately with JobCancelled when cancel_event is set
    ev = threading.Event()
    ev.set()
    with pytest.raises(studio.omr_bars.JobCancelled):
        real_build_grid(
            "AnySong",
            rows_override=[{"start": 1, "path": str(tmp_path / "missing.png"), "cells": [[0, 10, 1]]}],
            cache_dir=tmp_path / "cache",
            cancel_event=ev,
        )


def test_upload_validates_extension_respects_custom_name_and_blocks_overwrite_without_replace(media, tmp_path, monkeypatch):
    queued = []
    monkeypatch.setattr(
        studio,
        "start_media_pipeline",
        lambda name, mp4_path, step=8.0, route="auto", trim_to_drums=False: queued.append((name, route, step)) or route,
    )
    monkeypatch.setattr(studio, "_ingest_audio_upload", lambda name, suffix, data: queued.append((name, "audio", suffix)))
    monkeypatch.setattr(studio, "run_pdf_omr_pipeline", lambda name, pdf_path: queued.append((name, "pdf", str(pdf_path))))

    # Unsupported extensions must return 400 (never silently saved as .mp4)
    for bad_name in ("sheet.png", "notes.txt"):
        r_bad = media.post("/api/upload", files={"file": (bad_name, b"bytes")})
        assert r_bad.status_code == 400, bad_name

    # Custom name respected for video upload
    r_custom = media.post(
        "/api/upload",
        data={"step": "8", "route": "omr", "name": "CustomVideo"},
        files={"file": ("clip.mp4", b"mp4-bytes", "video/mp4")},
    )
    assert r_custom.status_code == 200, r_custom.text
    assert r_custom.json()["name"] == "CustomVideo"
    assert ("CustomVideo", "omr", 8.0) in queued

    # Existing song conflict returns 409 unless replace=true
    existing = studio.song_dir("ExistingSong")
    existing.mkdir(parents=True, exist_ok=True)
    (existing / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")

    r_conflict = media.post(
        "/api/upload",
        data={"step": "8", "route": "auto"},
        files={"file": ("ExistingSong.mp3", b"mp3-bytes", "audio/mpeg")},
    )
    assert r_conflict.status_code == 409
    assert r_conflict.json().get("conflict") is True

    r_named_conflict = media.post(
        "/api/upload",
        data={"step": "8", "route": "auto", "name": "ExistingSong"},
        files={"file": ("other.mp3", b"mp3-bytes", "audio/mpeg")},
    )
    assert r_named_conflict.status_code == 409
    assert r_named_conflict.json().get("conflict") is True

    r_replace = media.post(
        "/api/upload",
        data={"step": "8", "route": "auto", "name": "ExistingSong", "replace": "true"},
        files={"file": ("other.mp3", b"mp3-bytes", "audio/mpeg")},
    )
    assert r_replace.status_code == 200, r_replace.text
    assert r_replace.json()["name"] == "ExistingSong"


def test_fetch_url_allows_blank_name_and_cancel_releases_fetch_lock(media, tmp_path, monkeypatch):
    import threading
    from scripts.studio import fetch as fetch_mod

    with fetch_mod.FETCH_LOCK:
        fetch_mod.FETCH_STATE["active"] = False
        fetch_mod.FETCH_STATE["last"] = 0.0
        fetch_mod.FETCH_STATE["name"] = None

    calls = []
    done = threading.Event()

    def fake_run_fetch(url, name, platform=None, route="auto", step=8.0):
        calls.append((url, name, platform, route, step))
        with fetch_mod.FETCH_LOCK:
            fetch_mod.FETCH_STATE["active"] = False
            fetch_mod.FETCH_STATE["name"] = None
            fetch_mod.FETCH_STATE["last"] = 0.0
        done.set()

    monkeypatch.setattr(studio, "run_fetch", fake_run_fetch)
    monkeypatch.setattr(fetch_mod, "resolve_video_title", lambda *_a, **_kw: None)

    r_bili = media.post(
        "/api/fetch-url",
        json={"url": "https://www.bilibili.com/video/BV1xx411c7mD", "name": "", "route": "omr"},
    )
    assert r_bili.status_code == 200, r_bili.text
    assert "BV1xx411c7mD" in r_bili.json()["name"]
    assert r_bili.json()["route"] == "omr"
    assert done.wait(2.0)

    done.clear()
    with fetch_mod.FETCH_LOCK:
        fetch_mod.FETCH_STATE["last"] = 0.0
    r_yt = media.post(
        "/api/fetch-url",
        json={"url": "https://youtu.be/dQw4w9WgXcQ", "name": "   ", "route": "adt"},
    )
    assert r_yt.status_code == 200, r_yt.text
    assert "dQw4w9WgXcQ" in r_yt.json()["name"]
    assert r_yt.json()["route"] == "adt"
    assert done.wait(2.0)

    # Cancelling an active fetch releases FETCH_STATE immediately (no 429 on retry)
    ctrl = studio._begin_job("FetchingSong")
    studio.set_status("FetchingSong", "下载视频中…", 20)
    with fetch_mod.FETCH_LOCK:
        fetch_mod.FETCH_STATE["active"] = True
        fetch_mod.FETCH_STATE["name"] = "FetchingSong"
        fetch_mod.FETCH_STATE["last"] = 9999999999.0

    r_cancel = media.post("/api/cancel-job", json={"name": "FetchingSong"})
    assert r_cancel.status_code == 200
    assert fetch_mod.FETCH_STATE["active"] is False
    assert fetch_mod.FETCH_STATE["last"] == 0.0
    studio._end_job("FetchingSong", ctrl)

    done.clear()
    r_retry = media.post(
        "/api/fetch-url",
        json={"url": "https://www.bilibili.com/video/BV1yy411c7mE", "name": "RetrySong", "route": "auto"},
    )
    assert r_retry.status_code == 200, r_retry.text
    assert done.wait(2.0)


def test_fetch_http_download_and_ytdlp_cancel_promptly(media, tmp_path, monkeypatch):
    import threading
    import time
    from scripts.studio import fetch as fetch_mod

    name = "YtCancelSong"
    ctrl = studio._begin_job(name)
    monkeypatch.setattr(
        fetch_mod,
        "ytdlp_command",
        lambda *_a, **_k: [sys.executable, "-c", "import time; time.sleep(30)"],
    )

    t0 = time.monotonic()

    def trigger_cancel():
        time.sleep(0.2)
        media.post("/api/cancel-job", json={"name": name})

    t = threading.Thread(target=trigger_cancel, daemon=True)
    t.start()
    with pytest.raises(studio.JobCancelled):
        fetch_mod.ytdlp_fetch_once(
            "https://www.bilibili.com/video/BV1xx411c7mD",
            name,
            str(tmp_path / "x.%(ext)s"),
            tmp_path / "x.mp4",
            [],
            "bilibili",
            tmp_path,
            studio.set_status,
            studio=studio,
        )
    assert time.monotonic() - t0 < 3.0
    t.join(timeout=3.0)
    studio._end_job(name, ctrl)
