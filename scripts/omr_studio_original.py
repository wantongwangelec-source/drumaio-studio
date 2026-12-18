"""Immutable original score/audio snapshots and transactional song restore."""
import json
import os
from pathlib import Path
import shutil
import tempfile
import time

from scripts.omr_studio_import import (DOCUMENT_FILES, IMPORT_LOCK, ImportFailure, assert_available,
                                      atomic_write, document_files, encoded, parse_score, publish_directory)

SCORE_FILES = ("omr_grid.json", "omr_manifest.json", "source_score.bin", "beats.json", *DOCUMENT_FILES)
MISSING_AUDIO = "原始音频未留存，无法恢复此前被覆盖的音频；现有音频会保留。"


def legacy_score(sdir):
    candidates = [p for p in (sdir / "score_backups").glob("*")
                  if (p / "omr_grid.json").is_file()]
    return min(candidates, key=lambda p: (p.stat().st_mtime_ns, p.name)) if candidates else None


def publish_snapshot(destination, files, state):
    """Publish a complete snapshot once, without replacing an existing one."""
    if (destination / "state.json").exists():
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".original-", dir=destination.parent) as td:
        staged = Path(td) / "snapshot"
        staged.mkdir()
        for filename, raw in files.items():
            (staged / filename).write_bytes(raw)
        (staged / "state.json").write_bytes(encoded({**state, "files": list(files)}))
        publish_directory(staged, destination)


def capture_score(sdir, name):
    destination = sdir / "original_files" / "score"
    if (destination / "state.json").exists():
        return
    source = legacy_score(sdir) or sdir
    files = {fn: (source / fn).read_bytes() for fn in SCORE_FILES if (source / fn).exists()}
    if "omr_grid.json" in files and (source / "annotated_grid.json").exists():
        grid = json.loads(files["omr_grid.json"])
        annotation = json.loads((source / "annotated_grid.json").read_text(encoding="utf-8"))
        for key in ("bpm", "ts", "offsetMs", "barBpm", "scoreTitle", "subtitle", "author"):
            if key not in grid and key in annotation:
                grid[key] = annotation[key]
        files["omr_grid.json"] = encoded(grid)
    publish_snapshot(destination, files, {"name": name, "legacy": source != sdir})


def capture_first_audio(sdir, name, audio):
    publish_snapshot(sdir / "original_files" / "audio", {"audio.bin": audio},
                     {"name": name, "mode": "file"})


def capture_audio(studio, name):
    sdir = studio.song_dir(name)
    destination = sdir / "original_files" / "audio"
    if (destination / "state.json").exists():
        return
    if studio.audio_mp3(name).exists():
        # Older replacement uploads had no backups. Their current MP3 cannot
        # safely be labelled the original; preserve it and explain the limit.
        if studio.read_manifest(name).get("audioUpdatedAt"):
            mode = "video" if studio.root_video(name).exists() else "unknown"
            publish_snapshot(destination, {}, {"name": name, "mode": mode})
        else:
            capture_first_audio(sdir, name, studio.audio_mp3(name).read_bytes())
    elif studio.root_video(name).exists():
        publish_snapshot(destination, {}, {"name": name, "mode": "video"})


def restore_info(studio, name):
    sdir = studio.song_dir(name)
    audio_state = sdir / "original_files" / "audio" / "state.json"
    try:
        mode = json.loads(audio_state.read_text(encoding="utf-8"))["mode"] if audio_state.exists() else None
    except (OSError, ValueError, KeyError):
        mode = "unknown"
    warning = MISSING_AUDIO if mode == "unknown" or (
        mode is None and studio.read_manifest(name).get("audioUpdatedAt")) else None
    return {"canRestore": (sdir / "annotated_grid.json").exists()
            or (sdir / "original_files" / "score" / "state.json").exists()
            or audio_state.exists() or legacy_score(sdir) is not None,
            "restoreWarning": warning}


def cache_paths(studio, name):
    sdir = studio.song_dir(name)
    paths = [sdir / fn for fn in ("beats.json", "drums.wav", "no_drums.wav",
                                  "bass.wav", "other.wav", "vocals.wav", "drum_kit")]
    paths.append(studio.ROOT / ".cache" / "adt_studio" / name)
    return paths


def restore_original(studio, name):
    with IMPORT_LOCK:
        assert_available(studio, name)
        sdir = studio.song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        capture_score(sdir, name)
        capture_audio(studio, name)
        source = sdir / "original_files" / "score"
        state = json.loads((source / "state.json").read_text(encoding="utf-8"))
        targets = {sdir / fn: (source / fn).read_bytes() if fn in state["files"] else None
                   for fn in SCORE_FILES}
        targets[sdir / "annotated_grid.json"] = None
        original_name = state["name"]
        manifest = json.loads(targets[sdir / "omr_manifest.json"] or b"{}")
        # Older snapshots kept the uploaded document bytes without copying its sidecars.
        score_name = manifest.get("scoreFilename") or ""
        raw_score = targets[sdir / "source_score.bin"]
        if (raw_score and Path(score_name).suffix.lower() in {".dmo", ".zip", ".json"}
                and targets[sdir / "document_source.json"] is None):
            for fn, raw in document_files(parse_score(score_name, raw_score)).items():
                if targets[sdir / fn] is None:
                    targets[sdir / fn] = raw
        for key, value in manifest.items():
            if isinstance(value, str):
                manifest[key] = value.replace("music/" + original_name, "music/" + name).replace(
                    "music\\" + original_name, "music\\" + name)
        manifest.update(annotatedGrid=None, reviewStatus="pending", updatedAt=int(time.time() * 1000))
        targets[sdir / "omr_manifest.json"] = encoded(manifest)
        grid = targets[sdir / "omr_grid.json"]
        if grid and original_name != name:
            data = json.loads(grid)
            if data.get("scoreTitle") == original_name:
                data["scoreTitle"] = name
            targets[sdir / "omr_grid.json"] = encoded(data)
        audio_source = sdir / "original_files" / "audio"
        if (audio_source / "state.json").exists():
            audio = json.loads((audio_source / "state.json").read_text(encoding="utf-8"))
            if audio["mode"] == "file":
                targets[studio.audio_mp3(name)] = (audio_source / "audio.bin").read_bytes()
            elif audio["mode"] == "video":
                if not studio.root_video(name).exists():
                    raise ImportFailure("原始视频不存在，无法恢复原视频音轨", 409)
                targets[studio.audio_mp3(name)] = None
            elif audio["mode"] == "unknown":
                targets[sdir / "beats.json"] = None
        # Back up current bytes in memory before detaching derived caches.
        current = {p: p.read_bytes() if p.exists() else None for p in targets}
        retired = Path(tempfile.mkdtemp(prefix=".restore-cache-", dir=sdir))
        moved = []
        try:
            for index, path in enumerate(cache_paths(studio, name)):
                if path.exists():
                    saved = retired / str(index)
                    os.replace(path, saved)
                    moved.append((path, saved))
            for path, raw in targets.items():
                if raw is None:
                    path.unlink(missing_ok=True)
                else:
                    atomic_write(path, raw)
        except OSError as exc:
            for path, raw in current.items():
                if raw is None:
                    path.unlink(missing_ok=True)
                else:
                    atomic_write(path, raw)
            for path, saved in reversed(moved):
                os.replace(saved, path)
            raise ImportFailure("恢复失败，已保留操作前的鼓谱、音频和缓存", 500) from exc
        finally:
            shutil.rmtree(retired, ignore_errors=True)
        warning = restore_info(studio, name)["restoreWarning"]
        return {"ok": True, "name": name, "processed": (sdir / "omr_grid.json").exists(),
                "warnings": [warning] if warning else []}
