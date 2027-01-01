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
    sub_envs = []
    fail_jarredou = {"flag": False}
    cancel_jarredou = {"flag": False}

    def fake_run(cmd, *, name, ctrl=None, check=True, timeout=None, **kwargs):
        env = kwargs.get("env") or {}
        sub_envs.append(env)
        if "drummer_adt.separate_drums" in cmd:
            calls.append(("demucs", list(cmd)))
            src = Path(cmd[cmd.index("drummer_adt.separate_drums") + 1])
            out = Path(cmd[cmd.index("drummer_adt.separate_drums") + 2])
            assert src.read_bytes() == b"backing"
            out.write_bytes(b"drums-only")
            assert "--no-drums-output" in cmd
            no_drums = Path(cmd[cmd.index("--no-drums-output") + 1])
            no_drums.write_bytes(b"no-drums-only")
            return SimpleNamespace(returncode=0)
        if "drummer_adt.separate_drum_kit" in cmd:
            calls.append(("jarredou", list(cmd)))
            if cancel_jarredou["flag"]:
                raise studio.JobCancelled()
            if fail_jarredou["flag"]:
                stderr = kwargs.get("stderr")
                if stderr is not None:
                    stderr.write("separator failed\n")
                    stderr.flush()
                raise studio.subprocess.CalledProcessError(1, cmd)
            src = Path(cmd[cmd.index("drummer_adt.separate_drum_kit") + 1])
            directory = Path(cmd[cmd.index("drummer_adt.separate_drum_kit") + 2])
            assert src.read_bytes() == b"drums-only"
            for label in studio.STEM_LABELS:
                (directory / f"drums_({label})_fixture.wav").write_bytes(label.encode())
            return SimpleNamespace(returncode=0)
        raise AssertionError(f"unexpected subprocess cmd: {cmd}")

    monkeypatch.setattr(studio, "threading", SimpleNamespace(Thread=InlineThread))
    monkeypatch.setattr(studio, "_run_cancellable_subprocess", fake_run)
    monkeypatch.setattr(studio, "_stem_compute_device", lambda: "mps")
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setenv("AUDIO_SEPARATOR_MODEL_DIR", str(tmp_path))
    name = "Stem Fixture"
    studio.song_dir(name).mkdir()
    assert media.post("/api/separate-stems", json={"name": name}).status_code == 404
    studio.audio_mp3(name).write_bytes(b"backing")
    studio.set_status(name, "busy", 20)
    assert media.post("/api/separate-stems", json={"name": name}).status_code == 409
    studio.set_status(name, "done", 100)
    assert media.post("/api/separate-stems", json={"name": name, "stem": "drums"}).json()["cached"] is False
    assert set(media.get("/api/stem-status", params={"name": name}).json()["stems"]) == {"drums", "no_drums"}
    assert media.post("/api/separate-stems", json={"name": name, "stem": "drums"}).json()["cached"] is True
    assert media.post("/api/separate-stems", json={"name": name, "stem": "no_drums"}).json()["cached"] is True
    assert media.get("/api/stem", params={"name": name, "stem": "no_drums"}).content == b"no-drums-only"
    assert str(studio.CODE_ROOT / "sidecar" / "src") in sub_envs[0]["PYTHONPATH"]
    assert sub_envs[0]["AUDIO_SEPARATOR_MODEL_DIR"] == str(tmp_path / "audio-separator-models")
    assert "OMP_NUM_THREADS" not in sub_envs[0]

    monkeypatch.setattr(studio, "_stem_compute_device", lambda: "cpu")
    monkeypatch.delenv("DRUMAIO_CPU_THREADS", raising=False)
    fail_jarredou["flag"] = True
    studio._separate_stems_thread(name)
    assert "separator failed" in studio.JOBS[name]["error"]
    assert not (studio.drum_kit_dir(name) / ".jarredou-complete").exists()
    assert "OMP_NUM_THREADS" in sub_envs[-1]
    fail_jarredou["flag"] = False

    cancel_jarredou["flag"] = True
    studio.set_status(name, "running", 50)
    studio._separate_stems_thread(name)
    assert name not in studio.JOBS
    cancel_jarredou["flag"] = False

    studio.set_status(name, "done", 100)
    assert media.post("/api/separate-stems", json={"name": name}).json()["cached"] is False
    assert media.get("/api/stem-status", params={"name": name}).json()["complete"]
    assert media.get("/api/stem", params={"name": name, "stem": "hh"}).content == b"hh"
    assert media.get("/api/stem", params={"name": name, "stem": "drums"}).content == b"drums-only"
    assert media.get("/api/stem", params={"name": name, "stem": "unknown"}).status_code == 400
    assert media.post("/api/separate-stems", json={"name": name}).json()["cached"] is True
    studio._separate_stems_thread(name)
    assert [kind for kind, _ in calls] == ["demucs", "jarredou", "jarredou", "jarredou"]


def test_remove_drums_from_bgm_persists_and_selects_no_drums_audio_on_export(media, monkeypatch):
    import base64
    from scripts.document import read_document

    name = "MinusDrumsExport"
    sdir = studio.song_dir(name)
    sdir.mkdir(parents=True, exist_ok=True)
    studio.audio_mp3(name).write_bytes(b"ORIG-MP3")
    (sdir / "no_drums.wav").write_bytes(b"NODRUMS-WAV")
    monkeypatch.setattr(studio, "_ensure_no_drums_mp3", lambda _name: sdir / "no_drums.mp3" if ((sdir / "no_drums.mp3").write_bytes(b"NODRUMS-MP3") or True) else None)

    grid = [[0] * 16 for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    save_res = media.post("/api/save", json={
        "name": name, "grid": grid, "total": 1, "bpm": 120, "offsetMs": 0, "ts": 4,
        "removeDrumsFromBgm": True,
    })
    assert save_res.status_code == 200
    song_res = media.get("/api/song", params={"name": name}).json()
    assert song_res["removeDrumsFromBgm"] is True

    # Default export honors persisted removeDrumsFromBgm=True -> embeds no_drums.mp3
    out, info = studio.build_zip(name, grid, 1)
    backup, _ = read_document(out.read_bytes(), True)
    assert info["bgmSource"] == "no_drums"
    assert base64.b64decode(backup["bgmFile"]["data"]) == b"NODRUMS-MP3"

    # Explicit override to original -> embeds original audio.mp3
    out_orig, info_orig = studio.build_zip(name, grid, 1, remove_drums_bgm=False)
    backup_orig, _ = read_document(out_orig.read_bytes(), True)
    assert info_orig["bgmSource"] == "original"
    assert base64.b64decode(backup_orig["bgmFile"]["data"]) == b"ORIG-MP3"

    # Missing no_drums.wav falls back safely to original audio
    (sdir / "no_drums.wav").unlink()
    out_fb, info_fb = studio.build_zip(name, grid, 1, remove_drums_bgm=True)
    backup_fb, _ = read_document(out_fb.read_bytes(), True)
    assert info_fb["bgmSource"] == "original"
    assert base64.b64decode(backup_fb["bgmFile"]["data"]) == b"ORIG-MP3"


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


def _inline_thread(monkeypatch):
    """Run pipeline threads synchronously so crash/orphan scenarios are deterministic."""
    class InlineThread:
        def __init__(self, *, target, args, daemon):
            self.target, self.args = target, args

        def start(self):
            self.target(*self.args)

    real_threading = __import__("threading")
    monkeypatch.setattr(
        studio, "threading",
        SimpleNamespace(Thread=InlineThread, Lock=real_threading.Lock, Event=real_threading.Event,
                        get_ident=real_threading.get_ident),
    )


def test_upload_replace_restarts_adt_for_orphaned_audio_without_grid(media, monkeypatch):
    """A backend crash can leave music/<name>/<name>.audio.mp3 without omr_grid.json.
    Re-uploading with replace=true must re-queue ADT instead of 409, and must not
    need the user to pick the file again when the stored audio is still there."""
    orphan = studio.song_dir("Orphan Song")
    orphan.mkdir(parents=True)
    studio.audio_mp3("Orphan Song").write_bytes(b"mp3-bytes")
    runs = []
    monkeypatch.setattr(studio, "run_adt_pipeline", lambda name, mp3, *a, **k: runs.append((name, mp3.read_bytes())))
    _inline_thread(monkeypatch)

    r_restart = media.post("/api/upload", data={"step": "8", "route": "auto", "name": "Orphan Song", "replace": "true"},
                           files={"file": ("Orphan Song.mp3", b"mp3-bytes", "audio/mpeg")})
    assert r_restart.status_code == 200, r_restart.text
    assert r_restart.json()["name"] == "Orphan Song"
    assert runs == [("Orphan Song", b"mp3-bytes")]
    # Without replace the orphan still conflicts so the UI can offer the explicit choice.
    r_conflict = media.post("/api/upload", data={"step": "8", "route": "auto"},
                            files={"file": ("Orphan Song.mp3", b"mp3-bytes", "audio/mpeg")})
    assert r_conflict.status_code == 409 and r_conflict.json().get("conflict") is True


def test_library_lists_orphaned_intake_as_failed_after_backend_restart(media, monkeypatch):
    """Regression: a crash erased the in-memory JOBS entry, the library showed 0 songs,
    yet re-uploading the same file said the name already existed."""
    (studio.song_dir("Done Song")).mkdir(parents=True)
    (studio.song_dir("Done Song") / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")
    orphan = studio.song_dir("Crashed Song")
    orphan.mkdir(parents=True)
    studio.audio_mp3("Crashed Song").write_bytes(b"mp3-bytes")
    (orphan / "job_state.json").write_text(json.dumps({"stage": "分离鼓轨（Demucs）", "pct": 25, "error": None}), encoding="utf-8")
    # A directory with no source at all (e.g. deleted mid-write) must not become a ghost entry.
    (studio.song_dir("Empty Dir")).mkdir(parents=True)

    listed = {item["name"]: item for item in media.get("/api/videos").json()["videos"]}
    assert set(listed) == {"Done Song", "Crashed Song"}
    job = listed["Crashed Song"]["job"]
    assert job["error"] and "未完成" in job["error"]
    assert job["pct"] == 25 and "分离鼓轨" in job["stage"]
    assert listed["Crashed Song"]["hasAudio"] is True
    assert listed["Done Song"].get("job") is None


def test_job_state_is_persisted_and_cleared_when_the_job_completes(media, monkeypatch):
    name = "Persisted Job"
    studio.song_dir(name).mkdir(parents=True)
    ctrl = studio._begin_job(name)
    state = studio.song_dir(name) / "job_state.json"
    studio.set_status(name, "分离鼓轨（Demucs）", 25)
    assert json.loads(state.read_text(encoding="utf-8"))["pct"] == 25
    studio.set_status(name, "完成（ADT）", 100)
    assert not state.exists()
    studio.set_status(name, "ADT 失败", 100, error="boom")
    assert json.loads(state.read_text(encoding="utf-8"))["error"] == "boom"
    studio._end_job(name, ctrl)
    # Deleting the song removes the persisted state with its directory.
    assert media.post("/api/delete-song", json={"name": name}).status_code == 200
    assert not state.exists()


def test_backend_log_records_upload_size_and_duration_but_never_the_file_name(media, monkeypatch, capsys):
    """The backend log must let us tell "OOM on a long file" apart from "model/driver crash"
    without leaking what the user uploaded: size and duration only, never the file name."""
    monkeypatch.setattr(studio, "run_adt_pipeline", lambda name, mp3, *a, **k: None)
    _inline_thread(monkeypatch)
    monkeypatch.setattr(studio, "_video_duration", lambda path: 245.7)

    r = media.post("/api/upload", data={"step": "8", "route": "auto", "name": "Gig Take"},
                   files={"file": ("My Secret Wedding Gig.mp3", b"mp3-bytes" * 100, "audio/mpeg")})
    assert r.status_code == 200, r.text

    out = capsys.readouterr()
    line = next(l for l in (out.out + out.err).splitlines() if "[event=upload]" in l)
    assert "bytes=900" in line and "ext=.mp3" in line
    # The library name is logged (it is what ties a crash to a row of the Library table) …
    assert "name=Gig Take" in line
    # … but the uploaded file's original name is private and must never reach the log.
    assert "Secret Wedding" not in out.out + out.err


def test_capabilities_report_runtime_versions(media):
    """A crash report needs the versions that were actually running, not just "adt: true"."""
    caps = media.get("/api/capabilities").json()
    assert {"python", "torch", "mps", "cuda"} <= set(caps["runtime"])
    assert caps["runtime"]["python"].count(".") == 2
    # Booleans, not strings: the System table should read `mps | true`.
    assert isinstance(caps["runtime"]["mps"], bool) and isinstance(caps["runtime"]["cuda"], bool)
    assert isinstance(caps["runtime"]["torch"], (str, type(None)))


def test_adt_logs_start_and_outcome_with_duration_and_device(media, monkeypatch, capsys):
    """`adt-start` is the line that tells an out-of-memory kill on a long file apart from a
    model/driver failure: how long the audio was and what device Demucs was about to run on.
    The outcome lines say whether the pipeline finished, failed or was cancelled."""
    monkeypatch.setattr(studio, "_video_duration", lambda path: 245.7)
    monkeypatch.setattr("drummer_adt.separate_drums._pick_device", lambda: "mps")

    # Failure: only the exception class is logged; the message lives in the job state.
    def boom(*a, **k):
        raise RuntimeError("C:/users/someone/private/path/model.ckpt missing")
    monkeypatch.setattr("drummer_adt.pipeline.run_pipeline", boom)
    studio.song_dir("Crash Song").mkdir(parents=True)
    mp3 = studio.audio_mp3("Crash Song")
    mp3.write_bytes(b"mp3-bytes")
    ctrl = studio._begin_job("Crash Song")
    studio.run_adt_pipeline("Crash Song", mp3, ctrl=ctrl)
    out = capsys.readouterr()
    start = next(l for l in out.err.splitlines() if "[event=adt-start]" in l)
    assert "name=Crash Song" in start and "duration_s=246" in start and "device=mps" in start
    assert "audio_bytes=9" in start
    failed = next(l for l in out.err.splitlines() if "[event=adt-failed]" in l)
    assert "error=RuntimeError" in failed
    assert "private/path" not in out.err, "the exception message may contain user paths"

    # The audio file is gone (e.g. removed under a retry): the device — the field that says
    # whether Demucs ran on mps/cuda/cpu — must still be logged rather than dropped with it.
    monkeypatch.setattr("drummer_adt.pipeline.run_pipeline", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    monkeypatch.setattr(studio, "_video_duration", lambda path: 245.7 if path.exists() else (_ for _ in ()).throw(OSError("no file")))
    studio.run_adt_pipeline("Gone Song", studio.audio_mp3("Gone Song"), ctrl=studio._begin_job("Gone Song"))
    out = capsys.readouterr()
    start = next(l for l in out.err.splitlines() if "name=Gone Song" in l)
    assert "device=mps" in start and "duration_s" not in start


def test_safe_mode_resume_restarts_only_the_audio_jobs_the_os_killed(media, monkeypatch, capsys):
    """After an out-of-memory kill the shell relaunches the backend with DRUMAIO_ADT_SAFE=1.
    The backend then resumes the interrupted audio jobs by itself, so the user never sees
    "backend exited": finished songs, real failures and PDF jobs are left alone."""
    killed = studio.song_dir("Killed Song")
    killed.mkdir(parents=True)
    studio.audio_mp3("Killed Song").write_bytes(b"mp3-bytes")
    (killed / "job_state.json").write_text(json.dumps({"stage": "分离鼓轨（Demucs）", "pct": 25, "error": None}), encoding="utf-8")
    # A job that failed with a real error is a result the user must see, not something to rerun.
    failed = studio.song_dir("Failed Song")
    failed.mkdir(parents=True)
    studio.audio_mp3("Failed Song").write_bytes(b"mp3-bytes")
    (failed / "job_state.json").write_text(json.dumps({"stage": "ADT 失败", "pct": 100, "error": "no model"}), encoding="utf-8")
    # A finished song must never be touched.
    done = studio.song_dir("Done Song")
    done.mkdir(parents=True)
    studio.audio_mp3("Done Song").write_bytes(b"mp3-bytes")
    (done / "omr_grid.json").write_text('{"grid":[],"total":0,"drums":[]}', encoding="utf-8")

    runs = []
    monkeypatch.setattr(studio, "run_adt_pipeline", lambda name, mp3, *a, **k: runs.append(name))
    _inline_thread(monkeypatch)

    monkeypatch.delenv("DRUMAIO_ADT_SAFE", raising=False)
    assert studio.resume_interrupted_adt() == []
    monkeypatch.setenv("DRUMAIO_ADT_SAFE", "1")
    assert studio.resume_interrupted_adt() == ["Killed Song"]
    assert runs == ["Killed Song"]
    out = capsys.readouterr()
    assert "[event=adt-resume] name=Killed Song" in out.err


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


def test_omr_crops_handles_unicode_spaces_and_brackets_on_windows(tmp_path):
    """Regression test for Windows OpenCV non-ASCII path failure & glob bracket bug."""
    import cv2
    import numpy as np
    import os
    import subprocess

    song = "Delusion AllONE OK ROCK动态鼓谱 [HD]"
    frames_dir = tmp_path / ".cache" / "omr" / song / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    # Draw a crisp synthetic single-system 4-bar drum sheet frame (white bg, 5 staff lines + 5 barlines)
    H, W = 400, 1200
    img = np.full((H, W, 3), 255, dtype=np.uint8)
    top = 150
    sp = 16
    for k in range(5):
        y = top + k * sp
        cv2.line(img, (80, y), (1120, y), (0, 0, 0), 2)
    for bx in (120, 360, 600, 840, 1080):
        cv2.line(img, (bx, top), (bx, top + 4 * sp), (0, 0, 0), 2)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    (frames_dir / "f0000.png").write_bytes(buf.tobytes())

    crops_script = Path(__file__).resolve().parent.parent / "scripts" / "omr_crops.py"
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    res = subprocess.run(
        [sys.executable, str(crops_script), song, "--step", "8.0"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert res.returncode == 0, f"stderr={res.stderr}\nstdout={res.stdout}"
    out_dir = tmp_path / "music" / song
    assert (out_dir / "rows.json").exists()
    bar1 = out_dir / "bars" / "bar001.png"
    assert bar1.exists()
    from scripts.studio.cv_io import imread_unicode
    decoded = imread_unicode(bar1)
    assert decoded is not None and decoded.size > 0


def test_song_media_inventory_bar_images_and_excerpt_endpoints(media, monkeypatch):
    name = "MediaCheck"
    sdir = studio.song_dir(name)
    bars_dir = sdir / "bars"
    bars_dir.mkdir(parents=True, exist_ok=True)

    # Write a synthetic bar001.png (mapped from 1-based bar 1 via imgBar=1)
    bar_img = np.full((180, 1400, 3), 255, dtype=np.uint8)
    cv2.line(bar_img, (20, 90), (1380, 90), (0, 0, 0), 3)
    ok, png_bytes = cv2.imencode(".png", bar_img)
    assert ok
    (bars_dir / "bar001.png").write_bytes(png_bytes.tobytes())

    # Write synthetic video/audio/stem placeholders
    studio.root_video(name).write_bytes(b"fake-mp4")
    studio.audio_mp3(name).write_bytes(b"fake-mp3")
    (sdir / "drums.wav").write_bytes(b"fake-wav")

    # Write a saved grid with 2 bars (bar 1 has imgBar=1, bar 2 has no image)
    grid = [[0] * 32 for _ in studio.DRUMS]
    snare_idx = studio.DRUMS.index("Snare")
    grid[snare_idx][4] = 1
    (sdir / "annotated_grid.json").write_text(
        json.dumps(
            {
                "name": name,
                "total": 2,
                "drums": studio.DRUMS,
                "cellsPerBar": 16,
                "bpm": 120,
                "ts": 4,
                "timeSignature": [4, 4],
                "offsetMs": 0,
                "grid": grid,
                "bars": [
                    {"bar": 1, "imgBar": 1, "img": True, "mr": 0, "ins": False, "tuplets": []},
                    {"bar": 2, "imgBar": 0, "img": False, "mr": 0, "ins": True, "tuplets": []},
                ],
            }
        ),
        encoding="utf-8",
    )

    # Path traversal rejected
    assert media.get("/api/song-media", params={"name": "../evil"}).status_code == 400
    assert media.get("/api/song-media/bar-images", params={"name": "../evil", "bars": "1"}).status_code == 400
    assert media.get("/api/song-media/excerpt", params={"name": "../evil"}).status_code == 400

    # Inventory endpoint
    inv_res = media.get("/api/song-media", params={"name": name})
    assert inv_res.status_code == 200, inv_res.text
    inv = inv_res.json()
    assert inv["ok"] is True
    assert inv["name"] == name
    assert inv["totalBars"] == 2
    assert inv["barImages"]["barsWithImage"] == [1]
    assert inv["barImages"]["barsWithoutImage"] == [2]
    assert Path(inv["barImages"]["dirPath"]).resolve() == bars_dir.resolve()
    assert inv["video"]["exists"] is True and inv["video"]["sizeBytes"] == len(b"fake-mp4")
    assert inv["audio"]["exists"] is True and inv["audio"]["sizeBytes"] == len(b"fake-mp3")
    assert any(s["name"] == "drums" for s in inv["stems"])

    # Bar images endpoint (resizes wide images <= 1200px & returns sparse hits + timestamps)
    bi_res = media.get("/api/song-media/bar-images", params={"name": name, "bars": "1,2"})
    assert bi_res.status_code == 200, bi_res.text
    bi = bi_res.json()
    assert bi["ok"] is True
    assert len(bi["bars"]) == 2
    b1, b2 = bi["bars"]
    assert b1["bar"] == 1 and b1["imgBar"] == 1 and b1["hasImage"] is True
    assert b1["mimeType"] == "image/png" and len(b1["dataBase64"]) > 20
    assert b1["width"] <= 1200
    assert b1["startSec"] == pytest.approx(0.0, abs=0.05)
    assert b1["endSec"] == pytest.approx(2.0, abs=0.05)
    assert b1["hits"]["Snare"] == [[4, 1]]
    assert b2["bar"] == 2 and b2["hasImage"] is False and "dataBase64" not in b2

    # Max 8 bars cap enforced
    many_res = media.get("/api/song-media/bar-images", params={"name": name, "bars": "1,2,3,4,5,6,7,8,9,10"})
    assert many_res.status_code == 200
    assert len(many_res.json()["bars"]) <= 8

    # Excerpt endpoint with mocked cv2.VideoCapture for deterministic video frame extraction
    class _FakeCap:
        def __init__(self, _path):
            self._pos_ms = 0.0

        def isOpened(self):
            return True

        def get(self, prop):
            if prop == cv2.CAP_PROP_FPS:
                return 30.0
            if prop == cv2.CAP_PROP_FRAME_COUNT:
                return 300.0
            if prop == cv2.CAP_PROP_FRAME_WIDTH:
                return 1280.0
            if prop == cv2.CAP_PROP_FRAME_HEIGHT:
                return 720.0
            return 0.0

        def set(self, prop, value):
            if prop == cv2.CAP_PROP_POS_MSEC:
                self._pos_ms = float(value)
            return True

        def read(self):
            frame = np.full((720, 1280, 3), 200, dtype=np.uint8)
            cv2.putText(frame, f"{self._pos_ms:.0f}", (20, 80), cv2.FONT_HERSHEY_SIMPLEX, 2, (0, 0, 0), 3)
            return True, frame

        def release(self):
            return None

    monkeypatch.setattr(cv2, "VideoCapture", _FakeCap)
    ex_res = media.get(
        "/api/song-media/excerpt",
        params={"name": name, "mode": "video-frames", "start_bar": 1, "end_bar": 2, "frame_count": 2},
    )
    assert ex_res.status_code == 200, ex_res.text
    ex = ex_res.json()
    assert ex["ok"] is True
    assert len(ex["frames"]) == 2
    assert ex["frames"][0]["mimeType"] == "image/jpeg"
    assert ex["frames"][0]["width"] <= 1024
    assert len(ex["frames"][0]["dataBase64"]) > 20
    assert ex["videoPath"] and ex["audioPath"]

    # Audio excerpt returns clip path + optional base64 when ffmpeg succeeds
    from scripts import desktop_api as api_mod
    def _fake_ffmpeg(cmd, **_kw):
        out_path = Path(cmd[-1])
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(b"ID3-fake-clip")
        return SimpleNamespace(returncode=0, stdout=b"", stderr=b"")

    monkeypatch.setattr(api_mod.subprocess, "run", _fake_ffmpeg)
    monkeypatch.setattr(api_mod.shutil, "which", lambda exe: "/usr/bin/ffmpeg" if exe == "ffmpeg" else None)
    aud_res = media.get(
        "/api/song-media/excerpt",
        params={"name": name, "mode": "audio", "start_bar": 1, "end_bar": 2, "include_audio_base64": "true"},
    )
    assert aud_res.status_code == 200, aud_res.text
    aud = aud_res.json()
    assert aud["audioClip"]["exists"] is True
    assert aud["audioClip"]["clipPath"]
    assert aud["audioClip"]["dataBase64"]
    assert aud["audioPath"]


def test_stem_waveforms_disk_cache_reuses_and_invalidates_on_change(media, monkeypatch):
    import soundfile as sf

    name = "CacheStems"
    sdir = studio.song_dir(name)
    kit = studio.drum_kit_dir(name)
    kit.mkdir(parents=True, exist_ok=True)
    sr = 1000
    sig = np.zeros(sr, dtype=np.float32)
    sig[100:150] = 0.9
    drums_wav = sdir / "drums.wav"
    sf.write(str(drums_wav), sig, sr)

    calls = []
    orig_compute = studio._compute_peak_envelope

    def tracked_compute(wav_path, bins_per_sec):
        calls.append(Path(wav_path).name)
        return orig_compute(wav_path, bins_per_sec)

    monkeypatch.setattr(studio, "_compute_peak_envelope", tracked_compute)

    r1 = media.get("/api/stem-waveforms", params={"name": name, "rate": 200})
    assert r1.status_code == 200
    assert calls == ["drums.wav"]
    cache_file = sdir / "stem_waveforms_200.json"
    assert cache_file.exists()
    assert "drums" in r1.json()["stems"]

    # Second call serves directly from disk cache without recomputing
    calls.clear()
    r2 = media.get("/api/stem-waveforms", params={"name": name, "rate": 200})
    assert r2.status_code == 200
    assert calls == []
    assert r2.json()["stems"] == r1.json()["stems"]

    # Adding a new stem invalidates and computes only the new stem
    kick_wav = kit / "drums_(kick)_MDX23C-DrumSep-aufr33-jarredou.wav"
    sf.write(str(kick_wav), sig, sr)
    r3 = media.get("/api/stem-waveforms", params={"name": name, "rate": 200})
    assert r3.status_code == 200
    assert calls == [kick_wav.name]
    assert set(r3.json()["stems"].keys()) == {"drums", "kick"}


def test_fetch_url_auto_routes_music_platforms_to_audio_adt(media, monkeypatch):
    from scripts.studio import fetch as fetch_mod

    with fetch_mod.FETCH_LOCK:
        fetch_mod.FETCH_STATE["active"] = False
        fetch_mod.FETCH_STATE["last"] = 0.0
        fetch_mod.FETCH_STATE["name"] = None

    monkeypatch.setattr(fetch_mod, "resolve_music_metadata", lambda *_a, **_kw: ("晴天", "周杰伦"))
    launched = []
    monkeypatch.setattr(studio, "run_fetch", lambda url, name, platform=None, route="auto", step=8.0: launched.append((url, name, platform, route, step)))

    res = media.post(
        "/api/fetch-url",
        json={"url": "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", "name": "", "route": "omr"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["platform"] == "spotify"
    assert body["mediaType"] == "audio"
    assert body["route"] == "adt"
    assert body["name"] == "晴天"
    assert body["author"] == "周杰伦"
    assert body["resolvedTitle"] is True
    assert studio._score_metadata("晴天")["author"] == "周杰伦"
    assert studio._score_metadata("晴天")["scoreTitle"] == "晴天"


def test_run_audio_fetch_uses_direct_then_public_search_fallback_for_drm_and_gated(tmp_path, monkeypatch):
    from scripts.studio import fetch as fetch_mod
    from types import SimpleNamespace

    class FakeStudio:
        def __init__(self, root):
            self.ROOT = root
            self.JOBS = {}
            self.LOCK = __import__("threading").Lock()
            self.statuses = []
            self.adt_calls = []

        def set_status(self, name, stage, pct, error=None):
            self.statuses.append((name, stage, pct, error))
            self.JOBS[name] = {"stage": stage, "pct": pct, "error": error}

        def song_dir(self, name):
            return self.ROOT / "music" / name

        def audio_mp3(self, name):
            return self.ROOT / "music" / name / f"{name}.audio.mp3"

        def write_manifest(self, name, **kw):
            p = self.song_dir(name) / "omr_manifest.json"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(__import__("json").dumps(kw), encoding="utf-8")

        def run_adt_pipeline(self, name, mp3_path, trim_to_drums=None):
            self.adt_calls.append((name, mp3_path))

    # 1) Spotify (DRM) skips direct download and resolves metadata -> public ytsearch1:
    st1 = FakeStudio(tmp_path / "s1")
    seen_targets = []

    def fake_audio_once(target, name, tmpl, out, cookie, platform, root, set_status, search=False, studio=None):
        seen_targets.append((target, search))
        if search:
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(b"MP3-DATA")
            return True
        return False

    monkeypatch.setattr(fetch_mod, "resolve_music_metadata", lambda *_a, **_kw: ("Lemon", "Kenshi Yonezu"))
    monkeypatch.setattr(fetch_mod, "ytdlp_audio_fetch_once", fake_audio_once)
    fetch_mod.run_audio_fetch("https://open.spotify.com/track/abc123", "Lemon", st1, platform="spotify")
    assert len(seen_targets) == 1
    assert seen_targets[0][1] is True and seen_targets[0][0].startswith("ytsearch1:")
    assert st1.audio_mp3("Lemon").read_bytes() == b"MP3-DATA"
    assert len(st1.adt_calls) == 1

    # 2) NetEase tries direct download first and falls back to public search if gated
    st2 = FakeStudio(tmp_path / "s2")
    seen_targets.clear()
    fetch_mod.run_audio_fetch("https://music.163.com/#/song?id=186016", "晴天", st2, platform="netease")
    assert seen_targets[0][1] is False and "music.163.com" in seen_targets[0][0]
    assert seen_targets[1][1] is True and seen_targets[1][0].startswith("ytsearch1:")
    assert st2.audio_mp3("晴天").read_bytes() == b"MP3-DATA"
    assert len(st2.adt_calls) == 1


def test_rename_song_updates_author_with_or_without_name_change(media):
    name = "AuthorEditSong"
    folder = studio.song_dir(name)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "annotated_grid.json").write_text(
        json.dumps({"scoreTitle": name, "author": "Drumaio", "grid": [], "total": 1}),
        encoding="utf-8",
    )
    (folder / "omr_manifest.json").write_text(
        json.dumps({"scoreTitle": name, "author": "OldArtist"}),
        encoding="utf-8",
    )

    # 1) Author-only update when old == new
    r1 = media.post("/api/rename", json={"old": name, "new": name, "author": "NewArtist"})
    assert r1.status_code == 200
    assert r1.json()["ok"] is True
    assert r1.json()["author"] == "NewArtist"
    assert json.loads((folder / "annotated_grid.json").read_text(encoding="utf-8"))["author"] == "NewArtist"
    assert json.loads((folder / "omr_manifest.json").read_text(encoding="utf-8"))["author"] == "NewArtist"

    # 2) Rename both name and author together
    new_name = "AuthorRenamedSong"
    r2 = media.post("/api/rename", json={"old": name, "new": new_name, "author": "FinalArtist"})
    assert r2.status_code == 200
    assert r2.json()["ok"] is True
    assert r2.json()["new"] == new_name
    assert r2.json()["author"] == "FinalArtist"
    new_folder = studio.song_dir(new_name)
    assert json.loads((new_folder / "annotated_grid.json").read_text(encoding="utf-8"))["author"] == "FinalArtist"
    assert json.loads((new_folder / "omr_manifest.json").read_text(encoding="utf-8"))["author"] == "FinalArtist"


def test_rename_song_does_not_corrupt_manifest_or_extensions_and_failed_stems_allow_retry(media):
    old = "mp"
    new = "rock"
    folder = studio.song_dir(old)
    folder.mkdir(parents=True, exist_ok=True)
    studio.root_video(old).write_bytes(b"vid")
    (folder / "omr_manifest.json").write_text(
        json.dumps({"name": "mp", "source": "omr_mp", "reviewStatus": "saved", "audio": "mp.audio.mp3"}),
        encoding="utf-8",
    )
    studio.set_status(old, "分离失败", 0, error="boom")
    # Failed job must not lock rename with 409
    r = media.post("/api/rename", json={"old": old, "new": new})
    assert r.status_code == 200, r.text
    assert studio.root_video(new).exists()
    assert not (studio.ROOT / "music" / "rock.rock4").exists()
    manifest = json.loads((studio.song_dir(new) / "omr_manifest.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "rock"
    assert manifest["source"] == "omr_mp"
    assert manifest["audio"] == "rock.audio.mp3"

    # Dotted song names must not be truncated by /api/separate-stems
    dotted = "song.v2"
    dfolder = studio.song_dir(dotted)
    dfolder.mkdir(parents=True, exist_ok=True)
    studio.audio_mp3(dotted).write_bytes(b"backing")
    studio.set_status(dotted, "分离失败", 0, error="retry me")
    resp = media.post("/api/separate-stems", json={"name": dotted, "stem": "drums"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == dotted
