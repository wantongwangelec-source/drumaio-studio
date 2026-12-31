"""Transactional file-score and backing-audio import for the local studio."""
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

CODE_ROOT = Path(__file__).resolve().parent.parent
SCORE_EXTS = {".mid", ".midi", ".musicxml", ".xml", ".mxl", ".gp3", ".gp4",
              ".gp5", ".gpx", ".gp", ".gp6", ".gp7", ".gp8", ".gtp", ".dmo", ".json", ".zip"}
MAX_SCORE_BYTES = 20 * 1024 * 1024
MAX_AUDIO_BYTES = 200 * 1024 * 1024
DOCUMENT_FILES = {"document_source.json": "document", "document_studio.json": "studio"}
PENDING = {}
IMPORT_LOCK = threading.RLock()
_WRITE_LOCK = threading.RLock()
_TRANSIENT_WINERRORS = (5, 32)
_REPLACE_RETRY_DELAYS = (0.01, 0.025, 0.05, 0.1, 0.2, 0.4, None)


class ImportFailure(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def replace_with_retry(src, dst, *, delays=_REPLACE_RETRY_DELAYS):
    """Replace dst with src, retrying transient Windows sharing/AV locks."""
    for delay in delays:
        try:
            os.replace(src, dst)
            return
        except PermissionError as exc:
            winerror = getattr(exc, "winerror", None)
            if delay is None or winerror not in _TRANSIENT_WINERRORS:
                raise
            if winerror == 5 and os.name == "nt":
                dst_path = Path(dst)
                if dst_path.exists() and not os.access(dst_path, os.W_OK):
                    try:
                        os.chmod(dst_path, 0o666)
                    except OSError:
                        pass
            time.sleep(delay)


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with _WRITE_LOCK:
        fd, temporary = tempfile.mkstemp(prefix=".import-", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
            replace_with_retry(temporary, path)
        finally:
            try:
                Path(temporary).unlink(missing_ok=True)
            except PermissionError:
                pass


def encoded(value):
    return json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8")


def publish_directory(staged, destination):
    """Retry transient Windows sharing errors while keeping a single atomic rename."""
    for delay in (0.02, 0.05, 0.1, 0.2, None):
        try:
            os.rename(staged, destination)
            return
        except PermissionError as exc:
            if delay is None or getattr(exc, "winerror", None) not in (5, 32) or destination.exists():
                raise
            time.sleep(delay)


def document_files(result):
    return {filename: encoded(result[key]) if result.get(key) is not None else None
            for filename, key in DOCUMENT_FILES.items()}


def fingerprint(studio, name):
    digest = hashlib.sha256()
    for filename in ("annotated_grid.json", "omr_grid.json", "omr_manifest.json", *DOCUMENT_FILES):
        path = studio.song_dir(name) / filename
        digest.update(filename.encode())
        digest.update(path.read_bytes() if path.exists() else b"missing")
    return digest.hexdigest()


def assert_available(studio, name, exists=True):
    if not studio.valid_name(name):
        raise ImportFailure("歌曲名称不合法")
    with studio.LOCK:
        job = studio.JOBS.get(name) or {}
        if job.get("pct", 100) < 100 and not job.get("error"):
            raise ImportFailure("歌曲正在处理中，请完成后重试", 409)
    present = studio.song_dir(name).exists() or studio.root_video(name).exists()
    if exists and not present:
        raise ImportFailure("歌曲不存在", 404)
    if not exists and present:
        raise ImportFailure("曲库中已存在同名歌曲，请更名或使用替换鼓谱", 409)


def parse_score(filename, raw):
    if not raw:
        raise ImportFailure("鼓谱文件为空")
    if len(raw) > MAX_SCORE_BYTES:
        raise ImportFailure("鼓谱文件超过 20 MB", 413)
    suffix = Path(filename).suffix.lower()
    if suffix not in SCORE_EXTS:
        raise ImportFailure("不支持该格式，请先导出为 MusicXML 后再导入")
    if suffix == ".gtp":
        from import_gtp import import_gtp
        try:
            return import_gtp(raw)
        except (ValueError, IndexError, UnicodeError) as exc:
            raise ImportFailure(str(exc)) from exc
    if suffix in {".dmo", ".zip", ".json"}:
        try:
            if suffix == ".json":
                backup, metadata = json.loads(raw), None
                if "pattern" not in backup:
                    backup = {"pattern": backup}
            else:
                from document import read_document
                backup, metadata = read_document(raw, require_manifest=suffix == ".dmo")
            return {**backup, "format": suffix[1:], "offsetMs": (backup.get("bgmConfig") or {}).get("offsetMs", 0), "document": backup, "studio": metadata or (backup.get("pattern") or {}).get("documentData")}
        except (ValueError, TypeError, KeyError) as exc:
            raise ImportFailure(str(exc)) from exc
    bun = os.environ.get("DRUMAIO_NODE") or shutil.which("node")
    if not bun:
        raise ImportFailure("Node runtime unavailable", 503)
    with tempfile.TemporaryDirectory(prefix="studio-score-") as td:
        src = Path(td) / ("score" + suffix)
        src.write_bytes(raw)
        try:
            proc = subprocess.run([bun, str(CODE_ROOT / "build/score-parser.cjs"),
                                   str(src), filename], cwd=CODE_ROOT, capture_output=True,
                                  text=True, encoding="utf-8", errors="replace", timeout=90)
        except subprocess.TimeoutExpired as exc:
            raise ImportFailure("鼓谱解析超时，请检查文件", 408) from exc
        if proc.returncode:
            raise ImportFailure("鼓谱解析失败：" + (proc.stderr.strip() or "文件损坏")[-500:])
        try:
            return json.loads(proc.stdout)
        except (ValueError, TypeError) as exc:
            raise ImportFailure("鼓谱解析器未返回有效结果", 500) from exc


def score_payload(studio, result, name, offset=0):
    try:
        p = result["pattern"]
        total, bpm = p["bars"], p["bpm"]
        from scripts.studio.meter import bar_widths, checked_meter, grid_stride, pattern_bar_meters
        # Drummer's rule: 1..16 beats and a power-of-two denominator (2, 4, 8, 16). 6/8 stays 6/8.
        signature = checked_meter(p["timeSignature"], "拍号 / time signature")
        if (type(total) is not int or not 1 <= total <= 256 or isinstance(bpm, bool)
                or not math.isfinite(bpm) or not 20 <= bpm <= 360):
            raise ValueError("小节数或速度不合法")
        meters = pattern_bar_meters(signature, total, p.get("barTimeSignatures"))
        from scripts.performance import validate_performance, has_advanced_performance
        validate_performance(p.get("performance"), total, signature, bar_meters=meters)
        cpb = grid_stride(meters)
        widths = bar_widths(meters)
        drums = p["drums"]
        if (not isinstance(drums, list) or len(drums) != len(set(drums))
                or any(d not in studio.DRUMS for d in drums)
                or len(p["grid"]) != len(drums)):
            raise ValueError("鼓件结构不合法")
        for row in p["grid"]:
            if len(row) != total * cpb or any(type(v) is not int or not 0 <= v <= 14 for v in row):
                raise ValueError("网格长度或音符状态不合法")
        # A narrower bar's spare columns are padding: a note there would have nowhere to exist.
        for bi, width in enumerate(widths):
            if any(any(row[bi * cpb + c] for c in range(width, cpb)) for row in p["grid"]):
                raise ValueError(f"第 {bi + 1} 小节填充格内有音符 / bar {bi + 1} has a note in a padded cell")
        grid = [list(p["grid"][drums.index(d)]) if d in drums else [0] * (total * cpb)
                for d in studio.DRUMS]
        from scripts.studio.techniques import split_techniques
        from scripts.studio.sticking import split_sticking
        techniques = split_techniques(p.get("cellTechniques"), grid, studio.DRUMS, cpb, widths)
        sticking = split_sticking(p.get("sticking"), grid, studio.DRUMS, cpb, widths, techniques)
        raw_tuplets = p.get("barTuplets") or {}
        if any(not str(k).isdigit() or not 0 <= int(k) < total for k in raw_tuplets):
            raise ValueError("连音小节编号不合法")
        bars = []
        for bi in range(total):
            entry = {"imgBar": 0, "mr": 0, "ins": False}
            if "cellTechniques" in p:
                entry["cellTechniques"] = techniques[bi]
            if sticking[bi]:
                entry["sticking"] = sticking[bi]
            if meters[bi] != signature:
                entry["meter"] = list(meters[bi])
            tups = studio._normalize_tuplet_beats(raw_tuplets.get(str(bi)), grid, bi, cpb, width=widths[bi])
            if tups:
                entry["tuplets"] = tups
            bars.append(entry)
        dynamics = studio._normalize_dynamics(p.get("dynamics") or [], total, cpb)
        if result.get("format") not in {"draft", "dmo", "zip", "json", "rhythm-pack"} and not has_advanced_performance(p.get("performance")) and not any(any(row) for row in grid) and not any(
                t.get("hits") for b in bars for t in b.get("tuplets", [])):
            raise ValueError("文件中没有可导入的鼓轨")
        bar_bpm = {}
        for k, v in (p.get("barBpmOverrides") or {}).items():
            if not str(k).isdigit() or not 0 <= int(k) < total or not math.isfinite(v) or not 20 <= v <= 360:
                raise ValueError("小节速度不合法")
            bar_bpm[str(int(k) + 1)] = studio._round_bpm(v)
        groove_feel = studio._normalize_groove_feel(p.get("grooveFeel"))
        from scripts.studio.source_tempo import checked_source_tempo
        source_tempo = checked_source_tempo(result.get("sourceTempo"), total)
        loop = studio.checked_loop_range(p.get("loopRange"), total)
        from scripts.studio.notation_data import normalize_section_marks
        layout = (result.get("studio") or {}).get("score") or {}
        metadata = studio._normalize_score_metadata(layout.get("subtitle", ""),
                                                    layout.get("author", "Drumaio"),
                                                    layout.get("scoreTitle", name))
        return {"grid": grid, "total": total, "drums": studio.DRUMS, "source": "score",
                "cellsPerBar": cpb, "bpm": studio._round_bpm(bpm), "ts": signature[0],
                "timeSignature": signature, "meters": meters,
                    "offsetMs": offset, "barBpm": bar_bpm, "bars": bars,
                **({"grooveFeel": groove_feel} if groove_feel != "straight" else {}),
                "sourceTempo": source_tempo,
                **({"loopRange": loop} if loop else {}),
                **({"performance":p["performance"]} if "performance" in p else {}),
                "dynamics": dynamics, "savedAt": int(time.time() * 1000),
                **metadata,
                "systemBreaks": [bar for bar in studio._normalize_system_breaks(layout.get("systemBreaks"))
                                 if 1 <= bar <= total],
                "sectionMarks": normalize_section_marks(layout.get("sectionMarks"), total),
                "warnings": list(result.get("warnings") or (result.get("studio") or {}).get("warnings") or []) + (["高级演奏数据已保留；当前网格不显示或播放这些附加事件。Advanced performance retained; additional attacks are not rendered or played by this editor."] if has_advanced_performance(p.get("performance")) else [])}
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ImportFailure("鼓谱数据不合法：" + str(exc)) from exc


def convert_audio(raw, suffix):
    if not raw:
        raise ImportFailure("音频文件为空")
    if len(raw) > MAX_AUDIO_BYTES:
        raise ImportFailure("音频文件超过 200 MB", 413)
    with tempfile.TemporaryDirectory(prefix="studio-audio-") as td:
        src, dst = Path(td) / ("input" + suffix), Path(td) / "output.mp3"
        src.write_bytes(raw)
        try:
            import imageio_ffmpeg
            ffmpeg = shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()
            r = subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(src), "-vn",
                                "-acodec", "libmp3lame", "-q:a", "4", str(dst)],
                               capture_output=True, timeout=120)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ImportFailure("音频转换不可用或超时", 503) from exc
        if r.returncode or not dst.exists() or dst.stat().st_size < 128:
            raise ImportFailure("音频无效或无法解码，请选择有效 MP3/音频文件")
        return dst.read_bytes()


def imported_manifest(studio, name, result, filename, payload):
    manifest = studio.read_manifest(name)
    # Keep media provenance, but discard recognition-specific score metadata.
    for key in ("copiedBars", "rhythmBroken", "warnings", "barBpm", "grid", "beats"):
        manifest.pop(key, None)
    manifest.update(source="score", scoreFormat=result["format"], scoreFilename=filename,
                    scoreWarnings=result.get("warnings", []), bars=payload["total"],
                    bpm=payload["bpm"], ts=payload["ts"], trimToDrums=False,
                    annotatedGrid=str((studio.song_dir(name) / "annotated_grid.json").relative_to(studio.ROOT)),
                    updatedAt=int(time.time() * 1000), reviewStatus="candidate" if result["format"] == "ai-candidate" else "in_review")
    return manifest


def create_score(studio, name, filename, result):
    payload = score_payload(studio, result, name, result.get("offsetMs", 0))
    audio = None
    bgm = result.get("bgmFile")
    if bgm:
        try:
            raw = base64.b64decode(bgm["data"], validate=True)
            suffix = Path(bgm.get("name", "audio.mp3")).suffix.lower()
            if suffix not in studio.AUDIO_EXTS:
                raise ValueError("不支持的内嵌伴奏")
            audio = convert_audio(raw, suffix)
        except (KeyError, TypeError, ValueError) as exc:
            raise ImportFailure("ZIP 内嵌音频不合法") from exc
    elif isinstance(result.get("extractedAudio"), (bytes, bytearray)) and len(result["extractedAudio"]) >= 128:
        audio = bytes(result["extractedAudio"])
    with IMPORT_LOCK:
        assert_available(studio, name, exists=False)
        music = studio.ROOT / "music"
        music.mkdir(parents=True, exist_ok=True)
        # Stage OUTSIDE music so library discovery cannot see a partial song.
        with tempfile.TemporaryDirectory(prefix=".studio-create-", dir=studio.ROOT) as td:
            staged = Path(td) / "song"
            staged.mkdir()
            (staged / "omr_grid.json").write_bytes(encoded(payload))
            (staged / "annotated_grid.json").write_bytes(encoded(payload))
            (staged / "omr_manifest.json").write_bytes(encoded(imported_manifest(studio, name, result, filename, payload)))
            for fn, raw in document_files(result).items():
                if raw is not None:
                    (staged / fn).write_bytes(raw)
            (staged / "source_score.bin").write_bytes(result.get("raw", b""))
            if Path(filename or "").suffix.lower() == ".pdf" and result.get("raw"):
                (staged / f"{name}.source.pdf").write_bytes(result["raw"])
            if audio:
                (staged / f"{name}.audio.mp3").write_bytes(audio)
            from scripts.omr_studio_original import capture_score, capture_first_audio
            capture_score(staged, name)
            if audio:
                capture_first_audio(staged, name, audio)
            publish_directory(staged, studio.song_dir(name))
    return {"ok": True, "name": name, "warnings": result.get("warnings", [])}


def preview_score(studio, name, filename, result):
    payload = score_payload(studio, result, name)
    with IMPORT_LOCK:
        assert_available(studio, name)
        now = time.monotonic()
        for token, item in list(PENDING.items()):
            if item["expires"] < now:
                del PENDING[token]
        while len(PENDING) >= 8:
            del PENDING[next(iter(PENDING))]
        token = uuid.uuid4().hex
        PENDING[token] = {"name": name, "filename": filename, "result": result,
                          "payload": payload, "fingerprint": fingerprint(studio, name),
                          "expires": now + 600}
    return {"ok": True, "name": name, "token": token, "bars": payload["total"],
            "bpm": payload["bpm"], "ts": payload["ts"], "warnings": result.get("warnings", [])}


def replace_score(studio, name, token):
    with IMPORT_LOCK:
        assert_available(studio, name)
        item = PENDING.pop(token, None)
        if not item or item["name"] != name or item["expires"] < time.monotonic():
            raise ImportFailure("预览已过期，请重新选择鼓谱", 409)
        if item["fingerprint"] != fingerprint(studio, name):
            raise ImportFailure("歌曲在预览后已改变，请重新选择鼓谱", 409)
        payload = item["payload"]
        payload["offsetMs"] = studio.get_tempo(name).get("offsetMs") or 0
        sdir = studio.song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        from scripts.omr_studio_original import capture_score, capture_audio
        capture_score(sdir, name)
        capture_audio(studio, name)
        manifest = imported_manifest(studio, name, item["result"], item["filename"], payload)
        files = {"omr_grid.json": encoded(payload), "annotated_grid.json": encoded(payload),
                 "omr_manifest.json": encoded(manifest), "source_score.bin": item["result"].get("raw", b""),
                 **document_files(item["result"])}
        original = {fn: (sdir / fn).read_bytes() if (sdir / fn).exists() else None for fn in files}
        backup = sdir / "score_backups" / uuid.uuid4().hex
        backup.mkdir(parents=True)
        for fn, data in original.items():
            if data is not None:
                (backup / fn).write_bytes(data)
        try:
            for fn, data in files.items():
                if data is None:
                    (sdir / fn).unlink(missing_ok=True)
                else:
                    atomic_write(sdir / fn, data)
        except OSError as exc:
            for fn, data in original.items():
                if data is None:
                    (sdir / fn).unlink(missing_ok=True)
                else:
                    atomic_write(sdir / fn, data)
            raise ImportFailure("鼓谱提交失败，已恢复旧谱", 500) from exc
        return {"ok": True, "name": name, "backup": str(backup.relative_to(studio.ROOT)),
                "warnings": item["result"].get("warnings", [])}


def attach_audio(studio, name, filename, raw, replace=False):
    with IMPORT_LOCK:
        assert_available(studio, name)
        target = studio.audio_mp3(name)
        if (target.exists() or studio.root_video(name).exists()) and not replace:
            raise ImportFailure("歌曲已有音频，请确认替换", 409)
        before = fingerprint(studio, name)
    suffix = Path(filename).suffix.lower()
    if suffix not in studio.AUDIO_EXTS:
        raise ImportFailure("请选择 MP3 或支持的音频文件")
    audio = convert_audio(raw, suffix)
    with IMPORT_LOCK:
        assert_available(studio, name)
        if fingerprint(studio, name) != before:
            raise ImportFailure("歌曲在上传期间已改变，请重试", 409)
        sdir = studio.song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        original_audio = target.read_bytes() if target.exists() else None
        manifest_path = sdir / "omr_manifest.json"
        original_manifest = manifest_path.read_bytes() if manifest_path.exists() else None
        from scripts.omr_studio_original import capture_score, capture_audio, capture_first_audio
        capture_score(sdir, name)
        capture_audio(studio, name)
        retired = Path(tempfile.mkdtemp(prefix=".retired-audio-", dir=sdir))
        moved = []
        caches = [sdir / fn for fn in ("beats.json", "drums.wav", "no_drums.wav", "bass.wav", "other.wav", "vocals.wav", "drum_kit")]
        caches.append(studio.ROOT / ".cache" / "adt_studio" / name)
        try:
            # Detach old derived audio first. A locked cache fails before the
            # new MP3 is committed; rollback restores both audio and caches.
            for index, path in enumerate(caches):
                if path.exists():
                    saved = retired / str(index)
                    os.replace(path, saved)
                    moved.append((path, saved))
            atomic_write(target, audio)
            studio.write_manifest(name, audioUpdatedAt=int(time.time() * 1000))
            if not original_audio and not studio.root_video(name).exists():
                capture_first_audio(sdir, name, audio)
        except OSError as exc:
            if original_audio is None:
                target.unlink(missing_ok=True)
            else:
                atomic_write(target, original_audio)
            if original_manifest is None:
                manifest_path.unlink(missing_ok=True)
            else:
                atomic_write(manifest_path, original_manifest)
            for path, saved in reversed(moved):
                os.replace(saved, path)
            raise ImportFailure("音频提交失败，已保留原音频及缓存", 500) from exc
        finally:
            shutil.rmtree(retired, ignore_errors=True)
    return {"ok": True, "name": name}
