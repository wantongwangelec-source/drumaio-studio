"""Portable Studio library snapshots with an inspect-before-restore flow."""
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from scripts.omr_studio_import import IMPORT_LOCK, ImportFailure


MAX_ENTRIES = 60000
MAX_BYTES = 25 * 1024 ** 3
MANIFEST = "library.json"
ALLOWED_PREFS = {
    "language", "theme", "naturalSpacing", "defaultRoute", "showDrumLabels",
    "barsPerRow", "cursorStep", "drumKit", "drumVariants", "drumMix",
}
SAFE_PART = re.compile(r'[^<>:"/\\|?*\x00-\x1f]+')
SOUND_NAME = re.compile(r"[A-Za-z0-9_-]+\.mp3")
MEDIA = {".mp3", ".mp4", ".wav", ".m4a", ".flac", ".png", ".jpg", ".webp", ".zip", ".dmo"}
WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"{prefix}{i}" for prefix in ("COM", "LPT") for i in range(1, 10))}


def _parts(name):
    parts = tuple(name.split("/"))
    if (not parts or len(parts) > 16 or any(part in (".", "..") or not SAFE_PART.fullmatch(part)
            or part.endswith((".", " ")) or part.split(".", 1)[0].upper() in WINDOWS_RESERVED for part in parts)):
        raise ImportFailure("Invalid backup path")
    return parts


def _preferences(value):
    return {key: item for key, item in value.items() if key in ALLOWED_PREFS} if isinstance(value, dict) else {}


def build_backup(studio, output, preferences=None):
    music = studio.ROOT / "music"
    with IMPORT_LOCK, ZipFile(output, "w") as archive:
        count = size = 0
        for folder, prefix in ((music, "music"), (studio.USER_SOUND_DIR, "sounds")):
            for path in sorted(folder.rglob("*")):
                if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(folder.resolve()):
                    continue
                relative = path.relative_to(folder)
                if any(part.startswith(".") and part != ".original" for part in relative.parts):
                    continue
                if prefix == "sounds" and (len(relative.parts) != 1 or not SOUND_NAME.fullmatch(path.name)):
                    continue
                if prefix == "music" and len(relative.parts) == 1 and path.suffix.lower() != ".mp4":
                    continue
                member = prefix + "/" + relative.as_posix()
                _parts(member)
                size += path.stat().st_size
                count += 1
                if count > MAX_ENTRIES or size > MAX_BYTES:
                    raise ImportFailure("Library exceeds the backup size limit", 413)
                archive.write(path, member, ZIP_STORED if path.suffix.lower() in MEDIA else ZIP_DEFLATED)
        archive.writestr(MANIFEST, json.dumps({
            "format": "drumaio-studio-library", "version": 1, "preferences": _preferences(preferences),
        }, ensure_ascii=False))


def _inspect(studio, archive):
    entries = archive.infolist()
    if len(entries) > MAX_ENTRIES + 1 or sum(i.file_size for i in entries) > MAX_BYTES + 65536:
        raise ImportFailure("Library backup exceeds the restore size limit", 413)
    seen = set()
    songs = set()
    targets = {}
    payload = []
    for info in entries:
        key = info.filename.casefold()
        if key in seen or info.is_dir() or stat.S_ISLNK(info.external_attr >> 16):
            raise ImportFailure("Invalid or duplicate backup entry")
        seen.add(key)
        if info.filename == MANIFEST:
            continue
        parts = _parts(info.filename)
        if len(parts) < 2:
            raise ImportFailure("Invalid backup entry")
        group, top, *subpath = parts
        if group == "music" and (subpath or PurePosixPath(top).suffix.lower() == ".mp4"):
            if any(part.startswith(".") and part != ".original" for part in (top, *subpath)):
                raise ImportFailure("Invalid song in backup")
            songs.add(top if subpath else PurePosixPath(top).stem)
            target = studio.ROOT / "music" / top
        elif group == "sounds" and not subpath and SOUND_NAME.fullmatch(top):
            target = studio.USER_SOUND_DIR / top
        else:
            raise ImportFailure("Unexpected backup entry")
        staged = (group, top)
        if not target.parent.resolve().is_relative_to(studio.ROOT.resolve()):
            raise ImportFailure("Invalid library target")
        targets[staged] = target
        payload.append((info, parts))
    try:
        manifest = archive.getinfo(MANIFEST)
        with archive.open(manifest) as mf:
            raw_manifest = mf.read(65537)
        if len(raw_manifest) > 65536:
            raise ImportFailure("Invalid library backup manifest")
        data = json.loads(raw_manifest)
        if not isinstance(data, dict) or data.get("format") != "drumaio-studio-library" or data.get("version") != 1:
            raise ImportFailure("Unsupported library backup")
    except (KeyError, ValueError) as exc:
        raise ImportFailure("Invalid library backup manifest") from exc
    conflicts = sorted({target.name for target in targets.values() if target.exists() or target.is_symlink()})
    # A root video and its score directory both occupy the same library identity.
    conflicts = sorted(set(conflicts) | {name for name in songs if
                       studio.song_dir(name).exists() or studio.root_video(name).exists()})
    summary = {"songs": sorted(songs), "sampleCount": sum(k[0] == "sounds" for k in targets),
               "conflicts": conflicts, "preferences": _preferences(data.get("preferences"))}
    return summary, payload, targets


def restore_backup(studio, incoming, preview):
    with IMPORT_LOCK, ZipFile(incoming) as archive:
        summary, payload, targets = _inspect(studio, archive)
        if preview:
            return summary
        if summary["conflicts"]:
            raise ImportFailure("Resolve existing song or sample names before restoring", 409)
        with tempfile.TemporaryDirectory(prefix=".library-restore-", dir=studio.ROOT) as temp:
            stage = Path(temp)
            total_written = 0
            for info, parts in payload:
                output = stage.joinpath(*parts)
                output.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, output.open("xb") as destination:
                    while True:
                        chunk = source.read(1024 * 1024)
                        if not chunk:
                            break
                        total_written += len(chunk)
                        if total_written > MAX_BYTES:
                            raise ImportFailure("Library backup exceeds the restore size limit", 413)
                        destination.write(chunk)
            moved = []
            try:
                for parts, target in targets.items():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    source = stage.joinpath(*parts)
                    if target.exists() or target.is_symlink():
                        raise ImportFailure("Library changed during restore", 409)
                    os.rename(source, target)
                    moved.append((target, source))
            except (OSError, ImportFailure):
                for target, source in reversed(moved):
                    os.rename(target, source)
                raise
        return summary
