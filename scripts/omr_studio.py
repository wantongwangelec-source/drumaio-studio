"""OMR annotation studio — a local web tool to turn a drum-chart video into a
corrected grid for downstream ADT packaging:

  upload mp4 -> run OMR pipeline (omr_video -> omr_crops -> per-row omr_bars) ->
  show each bar's sheet image + recognized grid -> human fixes the grid ->
  save annotated_grid.json.

Run (in the OMR venv, from repo root):
  .venv-adt/Scripts/python.exe scripts/omr_studio.py     # serves http://127.0.0.1:8731
"""
import contextvars
import functools
import hashlib
import sys, json, time, os, signal, stat, asyncio, threading, subprocess, base64, zipfile, re, tempfile, urllib.parse, shutil, uuid, platform
from statistics import median
sys.path.insert(0, "scripts")
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "sidecar" / "src"))
import uvicorn
from fastapi import FastAPI, UploadFile, Form, File, Request
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, PlainTextResponse, Response

import omr_bars  # build_grid(song) -> (grid[10][total*16], total, info)
from omr_bars import DRUMS, CPB
from omr_audio_hh import apply_audio_hh_state
from scripts.studio.cv_io import imread_unicode, imwrite_unicode

CODE_ROOT = Path(__file__).resolve().parent.parent
ROOT = Path(os.environ.get("DRUMAIO_DATA_DIR", str(CODE_ROOT))).resolve()
(ROOT / "music").mkdir(parents=True, exist_ok=True)
# Keep ADT model weights strictly inside writable user data dir (never bundled / read-only app dir)
os.environ.setdefault("TORCH_HOME", str(ROOT / ".cache" / "models" / "torch"))
os.environ.setdefault("AUDIO_SEPARATOR_MODELS_DIR", str(ROOT / ".cache" / "models" / "audio_separator"))
os.environ.setdefault("ADTOF_MODELS_DIR", str(ROOT / ".cache" / "models" / "adtof"))
os.environ.setdefault("HF_HOME", str(ROOT / ".cache" / "models" / "huggingface"))
os.chdir(ROOT)
PY = sys.executable
app = FastAPI()
_REAL_EVENT = threading.Event
JOBS = {}          # name -> {stage, pct, error, paused}
JOB_CONTROLS = {}  # name -> {"event": Event, "procs": set, "gen": int}
_JOB_GEN = 0
LOCK = threading.Lock()
JobCancelled = omr_bars.JobCancelled


def _kill_process_tree(proc):
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
        except Exception:
            pass
    else:
        try:
            pgid = os.getpgid(proc.pid)
            if pgid != os.getpgrp():
                os.killpg(pgid, signal.SIGTERM)
        except OSError:
            pass
    try:
        proc.terminate()
    except OSError:
        pass
    try:
        proc.wait(timeout=0.3)
    except Exception:
        if os.name != "nt":
            try:
                pgid = os.getpgid(proc.pid)
                if pgid != os.getpgrp():
                    os.killpg(pgid, signal.SIGKILL)
            except OSError:
                pass
        try:
            proc.kill()
        except OSError:
            pass


def _begin_job(name):
    global _JOB_GEN
    with LOCK:
        _JOB_GEN += 1
        ctrl = {"event": _REAL_EVENT(), "procs": set(), "gen": _JOB_GEN}
        JOB_CONTROLS[name] = ctrl
        return ctrl


def _ensure_job_control(name):
    global _JOB_GEN
    with LOCK:
        ctrl = JOB_CONTROLS.get(name)
        if ctrl is not None:
            return ctrl
        _JOB_GEN += 1
        ctrl = {"event": _REAL_EVENT(), "procs": set(), "gen": _JOB_GEN}
        JOB_CONTROLS[name] = ctrl
        return ctrl


def _end_job(name, ctrl):
    with LOCK:
        if JOB_CONTROLS.get(name) is ctrl:
            JOB_CONTROLS.pop(name, None)


def check_job_cancelled(name, ctrl=None):
    with LOCK:
        active = ctrl if ctrl is not None else JOB_CONTROLS.get(name)
        if active is not None and active["event"].is_set():
            raise JobCancelled()


def _proc_hooks(ctrl):
    def register(proc):
        with LOCK:
            ctrl["procs"].add(proc)

    def unregister(proc):
        with LOCK:
            ctrl["procs"].discard(proc)

    return register, unregister


def _run_cancellable_subprocess(cmd, *, name, ctrl=None, check=True, timeout=None, **kwargs):
    active = ctrl if ctrl is not None else _ensure_job_control(name)
    check_job_cancelled(name, active)
    sub_env = dict(os.environ)
    if kwargs.get("env"):
        sub_env.update(kwargs["env"])
    sub_env["PYTHONUTF8"] = "1"
    sub_env["PYTHONIOENCODING"] = "utf-8"
    kwargs["env"] = sub_env
    if not hasattr(subprocess, "Popen"):
        res = subprocess.run(cmd, check=check, timeout=timeout, **kwargs)
        check_job_cancelled(name, active)
        return res
    if os.name != "nt":
        kwargs.setdefault("start_new_session", True)
    proc = subprocess.Popen(cmd, **kwargs)
    register, unregister = _proc_hooks(active)
    register(proc)
    try:
        check_job_cancelled(name, active)
        deadline = (time.monotonic() + timeout) if timeout is not None else None
        while True:
            rc = proc.poll()
            if rc is not None:
                break
            if active["event"].is_set():
                _kill_process_tree(proc)
                raise JobCancelled()
            if deadline is not None and time.monotonic() >= deadline:
                _kill_process_tree(proc)
                raise subprocess.TimeoutExpired(cmd, timeout)
            time.sleep(0.2)
        if active["event"].is_set():
            raise JobCancelled()
        if check and rc != 0:
            raise subprocess.CalledProcessError(rc, cmd)
        return proc
    except JobCancelled:
        _kill_process_tree(proc)
        raise
    finally:
        unregister(proc)

# --- security: local-tool hardening -------------------------------------------
# The studio binds 127.0.0.1, but that alone doesn't stop (a) path traversal
# through the `name` parameter (it used to be joined into filesystem paths
# verbatim) or (b) CSRF — any web page the browser visits can POST to
# 127.0.0.1:8731. Both are closed here.
_ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}


def valid_name(name):
    """A song name must be a single, plain path component (no traversal)."""
    name = str(name or "").strip()
    if not name or name in (".", "..") or name.startswith("~"):
        return None
    if any(ch in name for ch in ("/", "\\", "\0", ":")):
        return None
    if name != Path(name).name:
        return None
    return name


def _resolve_song_name(raw):
    """Validate a song name, preserving dots in directory names while still
    accepting legacy '<name>.mp4' inputs when '<name>' is the actual song."""
    candidate = valid_name(raw)
    if not candidate:
        return None
    if candidate.lower().endswith(".mp4") and not song_dir(candidate).exists():
        stem = valid_name(Path(candidate).stem)
        if stem:
            return stem
    return candidate


def _clear_readonly_and_retry(func, path, _exc_info):
    try:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    except OSError:
        pass
    func(path)


def _remove_path_with_retry(target: Path, delays=(0.05, 0.1, 0.2, 0.4, None)):
    """Remove a file or directory with short retries for transient Windows locks."""
    target = Path(target)
    if not target.exists() and not target.is_symlink():
        return False
    for delay in delays:
        try:
            if target.is_dir() and not target.is_symlink():
                shutil.rmtree(target, onerror=_clear_readonly_and_retry)
            else:
                try:
                    os.chmod(target, stat.S_IWRITE | stat.S_IREAD)
                except OSError:
                    pass
                target.unlink(missing_ok=True)
            return True
        except PermissionError as exc:
            if delay is None or getattr(exc, "winerror", None) not in (5, 32):
                raise
            time.sleep(delay)
        except OSError:
            if delay is None or not target.exists():
                raise
            time.sleep(delay)
    return False


def checked_loop_range(value, total):
    if value is None:
        return None
    if (not isinstance(value, list) or len(value) != 2 or any(type(bar) is not int for bar in value)
            or not 0 <= value[0] <= value[1] < total):
        raise ValueError("循环范围不合法 / Invalid bar loop range")
    return value


@app.middleware("http")
async def _csrf_guard(request: Request, call_next):
    from urllib.parse import urlparse
    token = os.environ.get("DRUMAIO_SESSION")
    if token and not __import__("hmac").compare_digest(request.headers.get("x-drumaio-session", ""), token):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    raw_host = (request.headers.get("host") or "").strip().lower()
    if raw_host.startswith("["):
        end_bracket = raw_host.find("]")
        host = raw_host[:end_bracket + 1] if end_bracket != -1 else raw_host
    else:
        host = raw_host.rsplit(":", 1)[0]
    if host and host not in _ALLOWED_HOSTS:
        return JSONResponse({"ok": False, "error": "forbidden host"}, status_code=403)
    origin = request.headers.get("origin")
    if origin:
        if origin == "null":
            return JSONResponse({"ok": False, "error": "forbidden origin"}, status_code=403)
        ohost = (urlparse(origin).hostname or "").lower()
        if ohost not in {"127.0.0.1", "localhost", "::1"}:
            return JSONResponse({"ok": False, "error": "forbidden origin"}, status_code=403)
    return await call_next(request)

# --- Video fetchers delegated to scripts/studio/fetch.py ---------------------
from scripts.studio import fetch as _fetch
from scripts.studio import notation_data as _notation_data
from scripts.studio.web_assets import install_web_assets as _install_web_assets

BILI_UA = _fetch.BILI_UA
SNAP_API = _fetch.SNAP_API
SNAP_HMAC_KEY = _fetch.SNAP_HMAC_KEY
SNAP_LOCALE = _fetch.SNAP_LOCALE
BILI_VIEW_API = _fetch.BILI_VIEW_API
BILI_PLAY_API = _fetch.BILI_PLAY_API
FETCH_LOCK = _fetch.FETCH_LOCK
FETCH_STATE = _fetch.FETCH_STATE
FETCH_MIN_INTERVAL = _fetch.FETCH_MIN_INTERVAL

_video_platform = _fetch.video_platform
_video_height = _fetch.video_height
_snapany_resolve = _fetch.snapany_resolve
_ytdlp_command = _fetch.ytdlp_command
_bili_page_part = _fetch.bili_page_part
_bilibili_video_id = _fetch.bilibili_video_id
_bili_api = _fetch.bili_api


def _job_state_path(name):
    return song_dir(name) / "job_state.json"


def _log_event(event, **fields):
    """One structured line on stderr for the crash-report log. Deliberately terse: a
    handful of lifecycle events, never per-request access logs, never file names or
    anything else the user uploaded — size and duration are all we need to tell an
    out-of-memory crash on a long file apart from a model/driver failure."""
    detail = " ".join(f"{key}={value}" for key, value in fields.items() if value is not None)
    print(f"[event={event}]{(' ' + detail) if detail else ''}", file=sys.stderr, flush=True)


def _runtime_versions():
    """What is actually importable right now, for Settings → Diagnostics → Export logs.
    Never raises: a half-installed runtime is exactly when this must still answer."""
    info = {"python": platform.python_version(), "torch": None, "mps": False, "cuda": False}
    try:
        import torch
        info["torch"] = getattr(torch, "__version__", None)
        info["mps"] = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        info["cuda"] = bool(torch.cuda.is_available())
    except Exception:
        pass
    return info


def _write_job_state(name, info):
    """Mirror job status to disk so an interrupted analysis can be shown after
    the backend restarts (JOBS is in-memory and is lost when the process dies)."""
    try:
        _job_state_path(name).write_text(json.dumps(info, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def _clear_job_state(name):
    try:
        _job_state_path(name).unlink(missing_ok=True)
    except OSError:
        pass


def _drop_job(name):
    """Forget a cancelled job in memory and on disk, so a cancelled analysis is
    not mistaken later for one that was interrupted by a backend crash."""
    with LOCK:
        JOBS.pop(name, None)
    _clear_job_state(name)


def set_status(name, stage, pct, error=None, paused=None):
    with LOCK:
        ctrl = JOB_CONTROLS.get(name)
        if ctrl is not None and ctrl["event"].is_set():
            return
        JOBS[name] = {"stage": stage, "pct": pct, "error": error,
                      "paused": paused}
        finished = pct >= 100 and not error
    if finished:
        _clear_job_state(name)
    else:
        _write_job_state(name, JOBS[name])


def _http_download(media_url, dst, name, label):
    return _fetch.http_download(media_url, dst, name, label, set_status)


def _snapany_fetch(url, name, out):
    return _fetch.snapany_fetch(url, name, out, ROOT, set_status)


def _ytdlp_fetch_once(url, name, tmpl, out, cookie, platform, client=None):
    return _fetch.ytdlp_fetch_once(url, name, tmpl, out, cookie, platform, ROOT, set_status, client)


def _ytdlp_fetch(url, name, tmpl, out, cookie, platform):
    return _fetch.ytdlp_fetch(url, name, tmpl, out, cookie, platform, ROOT, set_status)


def _bili_sessdata():
    return _fetch.bili_sessdata(ROOT)


def _bilibili_fetch(url, name, out):
    return _fetch.bilibili_fetch(url, name, out, ROOT, set_status)


def _normalize_route(value):
    if value is None or value == "":
        return "auto"
    norm = str(value).strip().lower()
    return norm if norm in ("auto", "omr", "adt") else None


def start_media_pipeline(name, mp4_path, step=8.0, route="auto", trim_to_drums=False):
    norm = _normalize_route(route) or "auto"
    ctrl = _begin_job(name)
    if norm == "omr":
        target = lambda n, p, s: run_pipeline(n, p, s)
    elif norm == "adt":
        def target(n, p, s):
            try:
                mp3 = extract_audio(n, p)
                run_adt_pipeline(n, mp3, trim_to_drums)
            except JobCancelled:
                _drop_job(n)
            finally:
                _end_job(n, ctrl)
    else:
        target = lambda n, p, s: run_auto_pipeline(n, p, s)
    threading.Thread(target=target, args=(name, mp4_path, step), daemon=True).start()
    return norm


def run_fetch(url, name, platform=None, route="auto", step=8.0):
    return _fetch.run_fetch(url, name, sys.modules[__name__], platform=platform, route=route, step=step)


def song_dir(name):
    return ROOT / "music" / name


def audio_mp3(name):
    return song_dir(name) / f"{name}.audio.mp3"


def root_video(name):
    return ROOT / "music" / f"{name}.mp4"


def upload_video(name):
    return ROOT / ".cache" / "omr_uploads" / f"{name}.mp4"


def source_pdf(name):
    return song_dir(name) / f"{name}.source.pdf"


FULL_SCORE_RENDER_VERSION = 4


def full_score_path(name):
    return (ROOT / ".cache" / "omr_studio_fullscore" /
            f"{name}.raw.v{FULL_SCORE_RENDER_VERSION}.png")


def build_full_score(name):
    import cv2
    import numpy as np
    try:
        import pytesseract
        pytesseract.pytesseract.tesseract_cmd = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    except Exception:
        pytesseract = None

    rows_path = song_dir(name) / "rows.json"
    if not rows_path.exists():
        return None
    out = full_score_path(name)
    if out.exists() and out.stat().st_mtime >= rows_path.stat().st_mtime:
        return out

    rows = json.loads(rows_path.read_text(encoding="utf-8"))
    rows = sorted(rows, key=lambda r: (int(r.get("start", 0)), str(r.get("path", ""))))
    by_path = {}
    for r in rows:
        by_path.setdefault(r["path"], []).append(r)
    for same_frame_rows in by_path.values():
        same_frame_rows.sort(key=lambda r: (int(r["ytop"]), int(r["ybot"])))

    def crop_bounds(r, idx, h):
        sp = max(float(r.get("sp", 24)), 1.0)
        ytop = int(r["ytop"])
        ybot = int(r["ybot"])
        top_pad = 1.1 * sp
        bottom_pad = 0.8 * sp
        y0 = 0 if idx == 0 else max(0, int(ytop - top_pad))
        y1 = min(h, int(ybot + bottom_pad))

        same_frame_rows = by_path.get(r["path"], [])
        frame_index = next((i for i, item in enumerate(same_frame_rows) if item is r), -1)
        if frame_index > 0:
            prev = same_frame_rows[frame_index - 1]
            boundary = int((int(prev["ybot"]) + ytop) / 2)
            y0 = max(y0, boundary)
        if frame_index >= 0 and frame_index < len(same_frame_rows) - 1:
            nxt = same_frame_rows[frame_index + 1]
            boundary = int((ybot + int(nxt["ytop"])) / 2)
            y1 = min(y1, boundary)
        if y1 <= y0:
            y0, y1 = max(0, ytop), min(h, ybot)
        return y0, max(y0 + 1, y1)

    crops = []
    target_w = 1800
    covered = set()   # coverage-based dedup: drop a row only if every bar it
    # covers is already shown (never drops a row that would leave a gap — the old
    # OCR-of-printed-number heuristic mis-dropped rows whose number was misread,
    # e.g. Rumbling "57" read as "7").
    for idx, r in enumerate(rows):
        start = int(r.get("start", 0))
        span = sum(int(c[2]) for c in r.get("cells", [])) or 1
        bars_here = set(range(start, start + span))
        if bars_here and bars_here <= covered:
            continue
        src = ROOT / r["path"]
        img = imread_unicode(src)
        if img is None:
            continue
        h, w = img.shape[:2]
        y0, y1 = crop_bounds(r, idx, h)
        crop = img[y0:y1, 0:w]
        if crop.size == 0:
            continue
        covered |= bars_here
        scale = target_w / crop.shape[1]
        crop = cv2.resize(crop, (target_w, max(1, int(crop.shape[0] * scale))),
                          interpolation=cv2.INTER_AREA)
        crops.append(crop)
    if not crops:
        return None

    gap = 18
    margin = 24
    total_h = margin * 2 + sum(c.shape[0] for c in crops) + gap * (len(crops) - 1)
    canvas = np.full((total_h, target_w + margin * 2, 3), 255, dtype=np.uint8)
    y = margin
    for crop in crops:
        h = crop.shape[0]
        canvas[y:y + h, margin:margin + target_w] = crop
        y += h + gap
    out.parent.mkdir(parents=True, exist_ok=True)
    imwrite_unicode(out, canvas)
    return out


def write_manifest(name, **updates):
    path = song_dir(name) / "omr_manifest.json"
    data = {}
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            data = {}
    data.update(updates)
    data["updatedAt"] = int(time.time() * 1000)
    from scripts.omr_studio_import import atomic_write, encoded
    atomic_write(path, encoded(data))
    return data


def read_manifest(name):
    path = song_dir(name) / "omr_manifest.json"
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def extract_audio(name, mp4_path, ctrl=None):
    mp3 = audio_mp3(name)
    mp3.parent.mkdir(parents=True, exist_ok=True)
    if not mp3.exists():
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(mp4_path),
               "-vn", "-acodec", "libmp3lame", "-q:a", "4", str(mp3)]
        active = ctrl
        if active is None:
            with LOCK:
                active = JOB_CONTROLS.get(name)
        if active is not None:
            _run_cancellable_subprocess(cmd, name=name, ctrl=active, cwd=ROOT, check=True)
        else:
            subprocess.run(cmd, cwd=ROOT, check=True)
    return mp3


def delete_processed_mp4(mp4_path):
    """Deprecated: processing no longer deletes the source video — the bar
    video-preview feature streams it. Kept for potential manual use."""
    mp4_path = Path(mp4_path)
    if mp4_path.exists():
        mp4_path.unlink()
        return True
    return False


def safe_song_name(name):
    """Sanitize a user-supplied filename (keep CJK, alnum, space, _.-)."""
    cleaned = re.sub(r"[^0-9A-Za-z一-鿿 _.\-]", "", (name or "").strip())
    return cleaned.strip() or None


def _video_duration(path):
    try:
        out = subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(path)], text=True).strip()
        return float(out) if out else 0.0
    except Exception:
        return 0.0


def classify_chart_frame(img):
    """Return True if a frame shows a scrolling drum chart (light-background
    with >=2 5-line staff systems). Upscales <900p frames (e.g. 480p Bilibili
    streams) and includes a light-paper anti-aliased staff fallback (<195)."""
    import cv2
    import numpy as np
    import omr_crops as OC

    if img is None or getattr(img, "size", 0) == 0:
        return False
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    H, W = gray.shape
    if H < 900:
        scale = 960.0 / max(1, H)
        gray = cv2.resize(gray, (max(1, int(round(W * scale))), 960), interpolation=cv2.INTER_CUBIC)
        H, W = gray.shape
    x0, x1 = int(W * 0.04), int(W * 0.985)

    def _has_systems(thresh, min_band_mean):
        lines = OC.staff_lines(gray, x0, x1, thresh=thresh)
        sysz = OC.systems(lines)
        if len(sysz) < 2:
            return False
        band = gray[max(0, sysz[0][0][0] - 1):sysz[-1][0][-1] + 1, x0:x1]
        if band.size and float(np.mean(band)) <= min_band_mean:
            return False
        return True

    if _has_systems(150, 140):
        return True
    if float(np.mean(gray)) > 170 and _has_systems(195, 180):
        return True
    return False


def classify_video(mp4_path):
    """'chart' when the video shows a scrolling drum sheet (staff systems on a
    light background across sampled frames), else 'music' (MV / live / lyric
    video → route to ADT). Decision = majority over ~8 frames sampled from the
    middle 80% of the video."""
    import cv2
    import tempfile

    dur = _video_duration(mp4_path)
    if dur <= 0:
        return "music"
    sheet = sampled = 0
    with tempfile.TemporaryDirectory() as td:
        for i in range(8):
            t = dur * (0.1 + 0.8 * i / 7)
            png = Path(td) / f"c{i}.png"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.2f}",
                            "-i", str(mp4_path), "-frames:v", "1", str(png)],
                           cwd=ROOT)
            img = imread_unicode(png)
            if img is None:
                continue
            sampled += 1
            if classify_chart_frame(img):
                sheet += 1
    if sampled == 0:
        return "music"
    return "chart" if sheet / sampled >= 0.5 else "music"


# Maps drummer_adt pipeline phases to studio progress labels.
_ADT_PHASES = {
    "separating": ("分离鼓轨（Demucs）", 25),
    "detecting-beats": ("检测节拍/小节线", 45),
    "classifying": ("识别鼓件（ADT hybrid）", 65),
    "quantizing": ("量化到 16 分网格", 85),
}


def _editor_bar_bpm(pattern):
    """Convert validated, 0-based Pattern overrides to the editor's 1-based map."""
    out = {}
    for key, value in (pattern.get("barBpmOverrides") or {}).items():
        try:
            out[str(int(key) + 1)] = _round_bpm(value)
        except (TypeError, ValueError):
            continue
    return out


def _default_adt_transcriber(device=None):
    """Pick the default ADT transcriber backend, honouring explicit env override."""
    override = os.environ.get("DRUMMER_ADT_TRANSCRIBER", "").strip()
    if override:
        return override
    if device is None:
        try:
            from drummer_adt.separate_drums import _pick_device
            device = _pick_device()
        except Exception:
            device = "cpu"
    return "adtof" if device == "cpu" else "hybrid"


def _sanitize_grid_cell(value):
    return int(value) if type(value) is int and 0 <= value <= 14 else 0


def _pad_grid_to_drums(grid):
    """Pad transcriber grid rows to match len(DRUMS) (11 rows including China)."""
    rows = [[_sanitize_grid_cell(c) for c in r] for r in (grid or [])]
    ncols = len(rows[0]) if rows else 0
    while len(rows) < len(DRUMS):
        rows.append([0] * ncols)
    return rows


# The song this thread is recognising again. Its saved score must not steer the new result.
_RECOGNISING = contextvars.ContextVar("recognising", default=None)


def _from_scratch(pipeline):
    @functools.wraps(pipeline)
    def run(name, *args, **kwargs):
        token = _RECOGNISING.set(name)
        try:
            return pipeline(name, *args, **kwargs)
        finally:
            _RECOGNISING.reset(token)
    return run


_SCORE_STATE_FILES = ("annotated_grid.json", "omr_grid.json", "beats.json", "document_source.json", "document_studio.json")
_SCORE_STATE_MANIFEST = ("source", "scoreFormat", "scoreFilename", "scoreWarnings", "bars", "bpm", "ts", "reviewStatus",
                         "annotatedGrid", "grid", "audioState")


def _score_state(name):
    """Everything that makes up the shown score, so it can be brought back as it was."""
    manifest = read_manifest(name)
    files = {}
    for filename in _SCORE_STATE_FILES:
        path = song_dir(name) / filename
        files[filename] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    return {"name": name, "audio": manifest.get("audioUpdatedAt"), "files": files,
            "manifest": {k: manifest.get(k) for k in _SCORE_STATE_MANIFEST}}


def _apply_score_state(name, state):
    from scripts.omr_studio_import import atomic_write, encoded
    for filename in _SCORE_STATE_FILES:
        doc, path = state["files"].get(filename), song_dir(name) / filename
        if filename == "beats.json" and state.get("audio") != read_manifest(name).get("audioUpdatedAt"):
            continue  # Measured on audio that has been replaced since.
        if doc is None:
            path.unlink(missing_ok=True)
            continue
        if state["name"] != name and doc.get("scoreTitle") == state["name"]:
            doc = {**doc, "scoreTitle": name}
        atomic_write(path, encoded(doc))
    write_manifest(name, **state["manifest"], transcribedAt=int(time.time() * 1000))


def _previous_score_path(name):
    return song_dir(name) / "versions" / "previous.json"


def _previous_score(name):
    try:
        state = json.loads(_previous_score_path(name).read_text(encoding="utf-8"))
        return state if state["files"]["omr_grid.json"] or state["files"]["annotated_grid.json"] else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _commit_recognition(name, payload, beats=None, **manifest):
    """Show a new recognition. A score the user saved or imported is kept, and can be swapped back."""
    from scripts.omr_studio_import import IMPORT_LOCK, atomic_write, encoded
    from scripts.omr_studio_original import capture_score
    sdir = song_dir(name)
    with IMPORT_LOCK:
        before = _score_state(name)
        # An untouched machine result can be made again, so it never replaces a kept score.
        if before["files"]["annotated_grid.json"] or before["files"]["document_source.json"]:
            capture_score(sdir, name)
            _previous_score_path(name).parent.mkdir(exist_ok=True)
            atomic_write(_previous_score_path(name), encoded(before))
        try:
            atomic_write(sdir / "omr_grid.json", encoded(payload))
            if beats is not None:
                atomic_write(sdir / "beats.json", encoded(beats))
            for filename in ("annotated_grid.json", "document_source.json", "document_studio.json"):
                (sdir / filename).unlink(missing_ok=True)
            write_manifest(name, **manifest, annotatedGrid=None, transcribedAt=int(time.time() * 1000))
        except OSError:
            _apply_score_state(name, before)
            raise


@_from_scratch
def run_adt_pipeline(name, audio_path, trim_to_drums=None, ctrl=None):
    """Audio → drummer_adt pipeline → omr_grid.json-shaped payload so
    the SAME editor/annotation flow applies. Rows are padded to len(DRUMS)."""
    active = ctrl if ctrl is not None else _ensure_job_control(name)
    try:
        check_job_cancelled(name, active)
        set_status(name, "ADT 排队中", 5)
        from drummer_adt.pipeline import run_pipeline as adt_run

        workdir = ROOT / ".cache" / "adt_studio" / name
        workdir.mkdir(parents=True, exist_ok=True)
        grid_out = workdir / f"{Path(audio_path).stem}.json"

        # The one line that tells an out-of-memory crash on a long file apart from a
        # model/driver failure. Duration is probed here because every ADT path (upload,
        # retry, replace) converges on this function with the audio already on disk.
        def _safe(probe, fallback=None):
            try:
                return probe()
            except Exception:
                return fallback
        # Reuse the separator's own choice so the log says what Demucs really ran on.
        def _device():
            from drummer_adt.separate_drums import _pick_device
            return _pick_device()
        # Each field degrades on its own: the device matters most and never depends on
        # the audio file being readable.
        _log_event(
            "adt-start", name=name,
            device=_safe(_device),
            audio_bytes=_safe(lambda: audio_path.stat().st_size),
            duration_s=_safe(lambda: round(_video_duration(audio_path))),
        )

        def cb(phase, value):
            check_job_cancelled(name, active)
            stage, base = _ADT_PHASES.get(phase, ("处理中", 50))
            nxt = {25: 45, 45: 65, 65: 85, 85: 97}.get(base, 97)
            set_status(name, stage, int(base + (nxt - base) * min(1.0, max(0.0, value))))

        if trim_to_drums is None:
            trim_to_drums = bool(read_manifest(name).get("trimToDrums", False))

        transcriber = _default_adt_transcriber()
        payload = adt_run(
            audio_path, grid_out,
            skip_separation=True, transcriber=transcriber,
            workdir=workdir, progress_cb=cb,
            trim_to_drums=bool(trim_to_drums),
        )
        check_job_cancelled(name, active)
        pat = payload["pattern"]
        sdir = song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        # Only surface tempo changes that passed the pipeline's sustained-shift
        # and onset-fit gates. Raw tracker jitter must not become a different
        # decimal BPM on every bar.
        bar_bpm = _editor_bar_bpm(pat)
        groove_feel = _normalize_groove_feel(pat.get("grooveFeel"))
        review = (payload.get("_meta") or {}).get("review") or {}
        grid_payload = {
            "grid": _pad_grid_to_drums(pat["grid"]), "total": int(pat["bars"]), "drums": DRUMS,
            "source": "adt", "copiedBars": {}, "misalignedRows": [],
            "warnings": [f"ADT {label} {review[key]}" for key, label in
                         (("timing", "timing"), ("hats", "hi-hat")) if review.get(key)],
            "timeSignature": pat.get("timeSignature", [4, 4]),
            **({"barTuplets": pat["barTuplets"]} if pat.get("barTuplets") else {}),
            **({"barBpm": bar_bpm, "barBpmMode": "section-aligned"} if bar_bpm else {}),
            **({"grooveFeel": groove_feel} if groove_feel != "straight" else {}),
        }
        if review.get("expert"):
            # Match the editor's visible length, which hides trailing empty bars.
            width = grid_payload["timeSignature"][0] * 4
            last = next((b + 1 for b in reversed(range(grid_payload["total"]))
                         if (pat.get("barTuplets") or {}).get(str(b))
                         or any(any(row[b * width:(b + 1) * width]) for row in pat["grid"])),
                        grid_payload["total"])
            changes = [c for c in review["expert"] if c["bar"] <= last]
            if changes:
                grid_payload["expertReview"] = {
                    "changes": changes, "total": last, "meter": grid_payload["timeSignature"],
                    "bpm": _round_bpm(pat["bpm"]), "barBpm": bar_bpm, "grooveFeel": groove_feel,
                    "offsetMs": -int(round(payload["_meta"]["first_downbeat_sec"] * 1000)),
                }
        grid_payload = _machine_review(name, grid_payload, pat["bpm"], (payload.get("_meta") or {}).get("first_downbeat_sec") or 0)
        beats = None
        # Reuse the pipeline's beat-tracker output for the editor's tempo
        # fields (bpm / per-bar anchors) — but the OFFSET must be the
        # pipeline's OWN grid anchor (_meta.first_downbeat_sec, the
        # kick-anchored downbeat the grid was quantized against), NOT the
        # tracker's raw first downbeat. Rumble regression: tracker said
        # 0.32s, the grid was anchored at 3.22s → 2.9s of BGM mis-sync.
        beats_src = workdir / "beats" / f"{Path(audio_path).stem}.json"
        if beats_src.exists():
            beats = json.loads(beats_src.read_text(encoding="utf-8"))
            beats["bpm"] = _round_bpm(pat.get("bpm") or beats.get("bpm") or 120)
            # Raw tracker anchors remain available in the sidecar cache.
            # Auto-alignment in Studio must see the same clock as the notes.
            if (payload.get("_meta") or {}).get("bar_starts_sec"):
                beats["downbeats"] = payload["_meta"]["bar_starts_sec"]
            fdb_sec = (payload.get("_meta") or {}).get("first_downbeat_sec")
            if fdb_sec is not None:
                beats["first_downbeat_ms"] = int(round(float(fdb_sec) * 1000))
                # pin the drum onset to the same anchor so the snapping
                # heuristic in _auto_offset_ms can't re-pick a different
                # downbeat
                beats["drum_onset_ms"] = beats["first_downbeat_ms"]
            elif "drum_onset_ms" not in beats:
                beats["drum_onset_ms"] = _first_drum_onset_ms(audio_path)
        _commit_recognition(
            name, grid_payload, beats, source="adt", bars=int(pat["bars"]),
            mp3=str(Path(audio_mp3(name)).relative_to(ROOT)) if audio_mp3(name).exists() else None,
            grid=str((sdir / "omr_grid.json").relative_to(ROOT)),
            reviewStatus="pending",
            trimToDrums=bool(trim_to_drums),
        )
        set_status(name, "完成（ADT）", 100)
        _log_event("adt-done", name=name)
    except JobCancelled:
        _log_event("adt-cancelled", name=name)
        _drop_job(name)
    except Exception as e:
        # The message itself is already in the job state (Library table); here only the class,
        # so the log stays one line and free of paths.
        _log_event("adt-failed", name=name, error=type(e).__name__, stage=JOBS.get(name, {}).get("stage"))
        set_status(name, "ADT 失败", 100, error=str(e))
    finally:
        _end_job(name, active)


def _machine_review(name, payload, bpm, first_downbeat_sec):
    """Apply the machine proofreading level to a new transcription. It must never cost the user the result."""
    try:
        from scripts.studio import machine_review
        doc = {"drums": DRUMS, "grid": payload["grid"], "total": payload["total"], "bpm": bpm,
               "meter": payload["timeSignature"], "barBpm": payload.get("barBpm") or {}, "grooveFeel": payload.get("grooveFeel"),
               "offsetMs": -float(first_downbeat_sec) * 1000,
               "bars": [{"tuplets": (payload.get("barTuplets") or {}).get(str(b), [])} for b in range(payload["total"])]}
        snare = stem_wav(name, "snare")
        reserved = [c for c in (payload.get("expertReview") or {}).get("changes", []) if not c.get("practice")]
        grid, changes = machine_review.proofread(doc, {"snare": snare} if snare else {}, reserved)
        return {**payload, "grid": grid, "machineReview": {"changes": changes}} if changes else payload
    except Exception as exc:
        _log_event("machine-review-skipped", name=name, error=type(exc).__name__)
        return payload


def run_auto_pipeline(name, mp4_path, step, ctrl=None):
    """Route a video: scrolling drum chart → OMR; anything else (MV/live) →
    extract audio → ADT. The source video is KEPT after processing — the
    bar video-preview feature streams it (/api/video), so deleting it would
    silently break the preview for the song."""
    active = ctrl if ctrl is not None else _ensure_job_control(name)
    try:
        check_job_cancelled(name, active)
        set_status(name, "识别视频类型…", 3)
        kind = classify_video(mp4_path)
        check_job_cancelled(name, active)
    except JobCancelled:
        _drop_job(name)
        _end_job(name, active)
        return
    except Exception as e:
        set_status(name, "视频类型识别失败", 100, error=str(e))
        _end_job(name, active)
        return
    if kind == "chart":
        set_status(name, "检测为动态鼓谱 → OMR", 6)
        run_pipeline(name, mp4_path, step)
    else:
        set_status(name, "检测为音乐视频 → ADT", 6)
        try:
            mp3 = extract_audio(name, mp4_path)
            check_job_cancelled(name, active)
        except JobCancelled:
            _drop_job(name)
            _end_job(name, active)
            return
        except Exception as e:
            set_status(name, "提取音频失败", 100, error=str(e))
            _end_job(name, active)
            return
        run_adt_pipeline(name, mp3)


@_from_scratch
def run_pipeline(name, mp4_path, step, ctrl=None):
    active = ctrl if ctrl is not None else _ensure_job_control(name)
    try:
        check_job_cancelled(name, active)
        set_status(name, "抽帧（视频采样）", 10)
        _run_cancellable_subprocess(
            [PY, str(CODE_ROOT / "scripts/omr_video.py"), str(mp4_path), "--step", str(step),
             "--frames-only"],
            name=name, ctrl=active, cwd=ROOT, check=True,
        )
        check_job_cancelled(name, active)
        set_status(name, "提取音频", 45)
        mp3 = extract_audio(name, mp4_path)
        deleted_mp4 = False  # 保留源视频：小节视频预览要用
        check_job_cancelled(name, active)
        set_status(name, "切割小节（行优先 + 编号对齐）", 55)
        _run_cancellable_subprocess(
            [PY, str(CODE_ROOT / "scripts/omr_crops.py"), name, "--step", str(step)],
            name=name, ctrl=active, cwd=ROOT, check=True,
        )
        sdir = song_dir(name)
        header_meta = {}
        hdr_path = sdir / "omr_header.json"
        if hdr_path.exists():
            try:
                header_meta = json.loads(hdr_path.read_text(encoding="utf-8"))
            except Exception:
                header_meta = {}
        det_bpm = None
        det_start_sec = None
        det_beats = None
        det_meter = None
        beats_payload = None
        if mp3.exists():
            set_status(name, "测算伴奏节拍与律动", 62)
            beats_payload = detect_beats(name)
            bpm_hint = header_meta.get("bpmHint")
            tempo_from_header = _omr_tempo_from_header(beats_payload, bpm_hint)
            if tempo_from_header != beats_payload.get("bpm"):
                beats_payload["bpm"] = tempo_from_header
                source = beats_payload.get("source", "adt").removesuffix("+header")
                beats_payload["source"] = f"{source}+header"
                (sdir / "beats.json").write_text(
                    json.dumps(beats_payload, ensure_ascii=False, indent=2), encoding="utf-8")
            det_beats = beats_payload.get("beats")
            det_meter = beats_payload.get("time_signature_numerator")
            tempo_info = get_tempo(name)
            det_bpm = tempo_info.get("bpm") or beats_payload.get("bpm")
            if tempo_info.get("offsetMs") is not None:
                det_start_sec = max(0.0, -int(tempo_info["offsetMs"]) / 1000.0)
        groove_feel = "shuffle-8" if header_meta.get("grooveFeel") == "shuffle-8" else "straight"
        if groove_feel == "straight" and mp3.exists():
            try:
                from drummer_adt.groove import detect_groove_feel
                groove_feel = detect_groove_feel(mp3, det_beats)
            except Exception:
                groove_feel = "straight"
        if groove_feel == "shuffle-8" and header_meta.get("grooveFeel") != "shuffle-8":
            header_meta["grooveFeel"] = "shuffle-8"
            hdr_path.write_text(json.dumps(header_meta, ensure_ascii=False, indent=2), encoding="utf-8")

        set_status(name, "逐行识别鼓谱", 70)

        def _omr_progress(done, total_rows):
            check_job_cancelled(name, active)
            pct = 70 + int((done / max(1, total_rows)) * 18)  # 70 → 88
            set_status(name, f"逐行识别鼓谱（{done}/{total_rows} 行）", pct)

        build_kwargs = {"progress": _omr_progress, "allow_visual": det_meter in (None, CPB // 4)}
        if "cancel_event" in __import__("inspect").signature(omr_bars.build_grid).parameters:
            build_kwargs["cancel_event"] = active["event"]
            build_kwargs["proc_hooks"] = _proc_hooks(active)
        grid, total, omr_info = omr_bars.build_grid(name, **build_kwargs)
        check_job_cancelled(name, active)
        visual_bars = set(omr_info.get("visualBars") or [])
        unresolved_map = omr_info.get("unresolvedBars") or {}
        unresolved_set = {int(b) for b in unresolved_map}
        if det_bpm:
            set_status(name, "音频辅助校正开闭镲", 89)
        refined_grid, audio_diag = apply_audio_hh_state(
            grid, total, song=name, bpm=det_bpm, beats_per_bar=None,
            start_sec=det_start_sec, leading_bars=None, audio_hash=None,
        )
        if refined_grid is not grid:
            for b in visual_bars | unresolved_set:
                start = (b - 1) * CPB
                for drum in ("Hi-Hat Open", "Hi-Hat Closed"):
                    row = DRUMS.index(drum)
                    refined_grid[row][start:start + CPB] = grid[row][start:start + CPB]
        grid = omr_bars.apply_open_hihat(name, refined_grid, total, skip_bars=visual_bars | unresolved_set)
        check_job_cancelled(name, active)
        section_bar_bpm = {}
        if beats_payload and beats_payload.get("downbeats") and det_bpm:
            tempo_map = _compute_song_section_tempo_map(
                name,
                grid=grid,
                total=total,
                beats=beats_payload,
                base_bpm=det_bpm,
                source="omr",
            )
            section_bar_bpm = tempo_map.get("barBpm") or {}
        grid_payload = {"grid": grid, "total": total, "drums": DRUMS,
                        "source": "omr",
                        # bars filled by copying a visually-identical bar —
                        # they need explicit human review before trusting
                        # the content (the editor badges them for checking)
                        "copiedBars": {str(k): v for k, v in
                                       (omr_info.get("copiedBars") or {}).items()},
                        "misalignedRows": omr_info.get("misalignedRows") or [],
                        "rhythmBroken": omr_info.get("rhythmBroken") or [],
                        "unresolvedBars": {str(k): v for k, v in unresolved_map.items()},
                        "barTuplets": omr_info.get("barTuplets") or {},
                        "warnings": omr_info.get("warnings") or [],
                        **({"barBpm": section_bar_bpm, "barBpmMode": "section-aligned"} if section_bar_bpm else {}),
                        **({"grooveFeel": groove_feel} if groove_feel != "straight" else {}),
                        "refine": {"audio_state": audio_diag}}
        _commit_recognition(
            name, grid_payload,
            source="omr_studio",
            step=step,
            bars=total,
            mp3=str(mp3.relative_to(ROOT)),
            mp4Deleted=deleted_mp4,
            grid=str((sdir / "omr_grid.json").relative_to(ROOT)),
            audioState=audio_diag,
            reviewStatus="pending",
        )
        set_status(name, "完成", 100)
    except JobCancelled:
        _drop_job(name)
    except Exception as e:
        set_status(name, "失败", 100, error=str(e))
    finally:
        _end_job(name, active)


def render_pdf_pages(pdf_path, frames_dir, max_pages=48):
    """Render PDF pages into sequential f0001.png... images for paged OMR cropping."""
    import pypdfium2 as pdfium
    from PIL import Image

    frames_dir = Path(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)
    for stale in frames_dir.glob("f*.png"):
        stale.unlink(missing_ok=True)

    rendered = []
    with pdfium.PdfDocument(str(pdf_path)) as doc:
        if not 1 <= len(doc) <= max_pages:
            raise ValueError(f"PDF 需为未加密的 1–{max_pages} 页文件")
        for idx, page in enumerate(doc):
            w, h = page.get_size()
            scale = min(3.0, 2600.0 / max(1.0, float(max(w, h))))
            bitmap = page.render(scale=scale)
            try:
                pil = bitmap.to_pil()
                if pil.mode != "RGB":
                    bg = Image.new("RGB", pil.size, (255, 255, 255))
                    if pil.mode in ("RGBA", "LA") or "transparency" in pil.info:
                        bg.paste(pil, mask=pil.convert("RGBA").split()[-1])
                        pil = bg
                    else:
                        pil = pil.convert("RGB")
                out_png = frames_dir / f"f{idx + 1:04d}.png"
                pil.save(out_png)
                rendered.append(out_png)
            finally:
                bitmap.close()
                page.close()
    if not rendered:
        raise ValueError("PDF 页面渲染失败，未生成可识别图像")
    return rendered


@_from_scratch
def run_pdf_omr_pipeline(name, pdf_path, ctrl=None):
    """PDF sheet -> page PNGs -> paged row/bar crop -> Audiveris OMR -> omr_grid.json."""
    active = ctrl if ctrl is not None else _ensure_job_control(name)
    try:
        check_job_cancelled(name, active)
        pdf_path = Path(pdf_path)
        set_status(name, "渲染 PDF 页面…", 10)
        frames_dir = ROOT / ".cache" / "omr" / name / "frames"
        render_pdf_pages(pdf_path, frames_dir)
        check_job_cancelled(name, active)
        sdir = song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        stored_pdf = source_pdf(name)
        if pdf_path.resolve() != stored_pdf.resolve():
            shutil.copy2(pdf_path, stored_pdf)

        set_status(name, "切割小节（PDF 谱面）", 40)
        _run_cancellable_subprocess(
            [PY, str(CODE_ROOT / "scripts/omr_crops.py"), name, "--paged"],
            name=name, ctrl=active, cwd=ROOT, check=True,
        )
        check_job_cancelled(name, active)
        rows_path = sdir / "rows.json"
        if not rows_path.exists() or not json.loads(rows_path.read_text(encoding="utf-8")):
            raise RuntimeError("未在 PDF 中检测到五线谱小节，请确认 PDF 为清晰鼓谱或改用「AI 扒谱」视觉识别")

        set_status(name, "逐行 Audiveris OMR 识别内容", 60)

        def _omr_progress(done, total_rows):
            check_job_cancelled(name, active)
            pct = 60 + int((done / max(1, total_rows)) * 34)
            set_status(name, f"逐行 Audiveris OMR 识别内容（{done}/{total_rows} 行）", pct)

        build_kwargs = {"progress": _omr_progress}
        if "cancel_event" in __import__("inspect").signature(omr_bars.build_grid).parameters:
            build_kwargs["cancel_event"] = active["event"]
            build_kwargs["proc_hooks"] = _proc_hooks(active)
        grid, total, omr_info = omr_bars.build_grid(name, **build_kwargs)
        check_job_cancelled(name, active)
        unresolved_map = omr_info.get("unresolvedBars") or {}
        unresolved_set = {int(b) for b in unresolved_map}
        grid = omr_bars.apply_open_hihat(name, grid, total, skip_bars=unresolved_set)
        header_meta = {}
        hdr_path = sdir / "omr_header.json"
        if hdr_path.exists():
            try:
                header_meta = json.loads(hdr_path.read_text(encoding="utf-8"))
            except Exception:
                header_meta = {}
        bpm_hint = header_meta.get("bpmHint")
        groove_feel = "shuffle-8" if header_meta.get("grooveFeel") == "shuffle-8" else "straight"
        grid_payload = {
            "grid": _pad_grid_rows(grid),
            "total": total,
            "drums": DRUMS,
            "source": "omr",
            "copiedBars": {str(k): v for k, v in (omr_info.get("copiedBars") or {}).items()},
            "misalignedRows": omr_info.get("misalignedRows") or [],
            "rhythmBroken": omr_info.get("rhythmBroken") or [],
            "unresolvedBars": {str(k): v for k, v in unresolved_map.items()},
            "barTuplets": omr_info.get("barTuplets") or {},
            "warnings": omr_info.get("warnings") or [],
            **({"bpm": _round_bpm(bpm_hint)} if bpm_hint else {}),
            **({"grooveFeel": groove_feel} if groove_feel != "straight" else {}),
        }
        _commit_recognition(
            name, grid_payload,
            source="omr_studio",
            scoreFormat="pdf",
            bars=total,
            **({"bpm": _round_bpm(bpm_hint)} if bpm_hint else {}),
            grid=str((sdir / "omr_grid.json").relative_to(ROOT)),
            reviewStatus="pending",
        )
        set_status(name, "完成（PDF OMR）", 100)
    except JobCancelled:
        _drop_job(name)
    except Exception as e:
        set_status(name, "PDF 识谱失败", 100, error=str(e))
    finally:
        _end_job(name, active)


def multirest_map(name):
    """bar number -> multirest span N (for bars that are the start of a rest).
    ADT-sourced songs have no rows.json — they get no sheet images at all."""
    rows_path = ROOT / "music" / name / "rows.json"
    if not rows_path.exists():
        return {}, set()
    rows = json.loads(rows_path.read_text(encoding="utf-8"))
    mr = {}; has_img = set()
    for r in rows:
        b = r["start"]
        for (xa, xb, m) in r["cells"]:
            if m > 1:
                mr[b] = m
            has_img.add(b)
            b += m
    return mr, has_img


def grid_source(name):
    """'omr' | 'adt' for an ingested song (manifest first, then grid json)."""
    for path, key in ((song_dir(name) / "omr_manifest.json", "source"),
                      (song_dir(name) / "omr_grid.json", "source")):
        if path.exists():
            try:
                v = json.loads(path.read_text(encoding="utf-8")).get(key)
                if v in ("omr", "adt", "score"):
                    return v
                if v == "omr_studio":
                    return "omr"
            except Exception:
                pass
    return "omr"


def grid_review_meta(name):
    """Load immutable import diagnostics separately from saved review decisions."""
    p = song_dir(name) / "omr_grid.json"
    if not p.exists():
        return {}, set(), [], None
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
        copied = {int(k): int(v) for k, v in (d.get("copiedBars") or {}).items()}
        broken = {int(b) for b in (d.get("rhythmBroken") or [])}
        expert = d.get("expertReview") if d.get("source") == "adt" else None
        return copied, broken, list(d.get("warnings") or []), expert
    except Exception:
        return {}, set(), [], None


def _normalize_score_metadata(subtitle=None, author=None, score_title=None):
    """Normalize user-facing score credits before they enter song JSON."""
    normalized_author = str(author or "").strip()[:120] or "Drumaio"
    return {
        "scoreTitle": str(score_title or "").strip()[:120],
        "subtitle": str(subtitle or "").strip()[:120],
        "author": normalized_author,
    }


def _score_metadata(name):
    raw_subtitle = None
    raw_author = None
    raw_title = None
    ann = song_dir(name) / "annotated_grid.json"
    if not ann.exists() and grid_source(name) == "score":
        ann = song_dir(name) / "omr_grid.json"
    if ann.exists():
        try:
            data = json.loads(ann.read_text(encoding="utf-8"))
            raw_subtitle = data.get("subtitle")
            raw_author = data.get("author")
            raw_title = data.get("scoreTitle")
        except Exception:
            pass
    # Fall back to fetched manifest metadata before the user explicitly customizes credits.
    if not str(raw_author or "").strip() or str(raw_author or "").strip() == "Drumaio" or not str(raw_title or "").strip():
        manifest_path = song_dir(name) / "omr_manifest.json"
        if manifest_path.exists():
            try:
                m = json.loads(manifest_path.read_text(encoding="utf-8"))
                if (not str(raw_author or "").strip() or str(raw_author or "").strip() == "Drumaio") and m.get("author"):
                    raw_author = m.get("author")
                if not str(raw_title or "").strip() and m.get("scoreTitle"):
                    raw_title = m.get("scoreTitle")
            except Exception:
                pass
    return _normalize_score_metadata(raw_subtitle, raw_author, raw_title)


def _pad_grid_rows(rows):
    """旧存档网格没有 China 行（10 行）：China 追加在 DRUMS 末尾，旧网格
    是其严格前缀 —— 行尾补零行到当前 DRUMS 行数即可兼容，并清洗非整数脏值。"""
    want = len(DRUMS)
    out = [[_sanitize_grid_cell(c) for c in r] for r in rows]
    row_len = len(out[0]) if out else 0
    while len(out) < want:
        out.append([0] * row_len)
    return out


def load_grid(name):
    sdir = song_dir(name)
    ann = sdir / "annotated_grid.json"
    if ann.exists():
        d = json.loads(ann.read_text(encoding="utf-8"))
        return _pad_grid_rows(d["grid"]), d["total"]
    d = json.loads((sdir / "omr_grid.json").read_text(encoding="utf-8"))
    return _pad_grid_rows(d["grid"]), d["total"]


def _stored_doc(name):
    """The stored grid document that `cells_per_bar` reads, or None."""
    if _RECOGNISING.get() == name:
        return None
    for filename in ("annotated_grid.json", "omr_grid.json"):
        path = song_dir(name) / filename
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return None
    return None


def _stored_source_tempo(name, doc):
    from scripts.studio.meter import bar_meters, pattern_bar_meters
    from scripts.studio.source_tempo import checked_source_tempo

    if not doc:
        return None
    if "sourceTempo" in doc:
        return doc["sourceTempo"]
    original = song_dir(name) / "document_source.json"
    if not original.is_file():
        return None
    backup = json.loads(original.read_text(encoding="utf-8"))
    if backup.get("sourceTempo") is None:
        return None
    pattern = backup["pattern"]
    total = doc["total"]
    if pattern["bars"] != total:
        return None
    source_meters = pattern_bar_meters(pattern["timeSignature"], total, pattern.get("barTimeSignatures"))
    if list(map(tuple, source_meters)) != list(map(tuple, bar_meters(doc, total))):
        return None
    return checked_source_tempo(backup["sourceTempo"], total)


def cells_per_bar(name):
    """New file scores carry their own meter; old OMR/ADT grids stay 16-wide.

    The stored `cellsPerBar` is only trusted when it agrees with the stored meter: it must be
    exactly the widest bar. A document whose stride contradicts its meter is refused rather than
    silently re-laid out, because that would move notes.
    """
    from scripts.studio.meter import bar_meters, grid_stride
    doc = _stored_doc(name)
    if doc is None:
        return CPB
    value = doc.get("cellsPerBar")
    # 1 (a 1/16 bar) to 64 (16/4, the widest meter drummer allows).
    if type(value) is not int or not 1 <= value <= 64:
        return CPB
    total = doc.get("total")
    try:
        # 16/4 is the widest meter drummer allows, hence the 64 above. The old "% 4 == 0" rule is
        # gone on purpose: 7/8 is 14 cells, 5/8 is 10 and 3/16 is 3.
        meters = bar_meters(doc, int(total) if total else 1)
    except (ValueError, TypeError):
        meters = None
    if meters is not None and value != grid_stride(meters):
        raise ValueError("cellsPerBar 与拍号不一致 / stored cellsPerBar disagrees with the stored meter")
    return value


def has_audio(name):
    return audio_mp3(name).exists() or root_video(name).exists()


SOUND_FILE = {
    "Kick": "kick.mp3", "Snare": "snare.mp3",
    "Hi-Hat Closed": "hi-hat-closed.mp3", "Hi-Hat Open": "hi-hat-open.mp3",
    "Crash 1": "crash.mp3", "Crash 2": "crash2.mp3", "Ride": "ride.mp3",
    "Tom 1": "tom1.mp3", "Tom 2": "tom2.mp3", "Tom 3": "tom3.mp3",
    "China": "china.mp3",
}
USER_SOUND_DIR = ROOT / ".cache" / "sounds"   # uploaded kits (gitignored)
DRUM_KITS_DIR = CODE_ROOT / "assets" / "drum-kits"
DRUM_KITS = ("rock", "rock-studio", "rock-metal", "jazz", "jazz-brush", "jazz-club", "vintage", "funk")
DRUM_LAYERS = ("normal", "ghost", "accent")


def _sound_variant_paths(drum):
    """All playable files for a drum, in preference order.
    Includes curated 8-kit entries (`kit:<kit_id>`), legacy default `""`,
    legacy `<base>-<variant>.mp3` from assets/sounds, and user uploads."""
    base = SOUND_FILE.get(drum)
    if not base:
        return []
    stem = base[:-len(".mp3")]
    out = []
    for kit_id in DRUM_KITS:
        kit_path = DRUM_KITS_DIR / kit_id / f"{stem}-normal.mp3"
        if kit_path.is_file():
            out.append((f"kit:{kit_id}", kit_path))
    out.append(("", CODE_ROOT / "assets" / "sounds" / base))
    for d, _origin in ((CODE_ROOT / "assets" / "sounds", "builtin"),
                       (USER_SOUND_DIR, "user")):
        if not d.exists():
            continue
        for p in sorted(d.glob(stem + "-*.mp3")):
            out.append((p.stem[len(stem) + 1:], p))
    return out


def _first_nonempty_bar(name):
    """1-based index of the first bar that carries any hit (else 1)."""
    try:
        grid, total = load_grid(name)
    except Exception:
        return 1
    cpb = cells_per_bar(name)
    for b in range(total):
        if any(grid[di][b * cpb + c] for di in range(len(grid)) for c in range(cpb)):
            return b + 1
    return 1


def _first_drum_onset_ms(mp3):
    """Audio time (ms) where percussive energy first sustains — i.e. where the
    drums enter. Lets us align grid bar 1 past an intro the chart skips."""
    try:
        import librosa
        y, sr = librosa.load(str(mp3), sr=22050, mono=True)
        _, yp = librosa.effects.hpss(y)
        rms = librosa.feature.rms(y=yp, hop_length=512)[0]
        rt = librosa.times_like(rms, sr=sr, hop_length=512)
        if rms.size < 2:
            return None
        thr = 0.35 * float(rms.max())
        for i in range(len(rms) - 1):
            if rms[i] > thr and rms[i + 1] > thr:   # 2 consecutive frames (~46ms)
                return int(round(float(rt[i]) * 1000))
    except Exception:
        return None
    return None


def _omr_tempo_from_header(beats, hint):
    """Round to the printed tempo only when it agrees with the tracked audio."""
    raw = float(beats.get("bpm") or 120)
    if not isinstance(hint, (int, float)) or not 35 <= hint <= 260:
        return raw
    # The header is OCR. Near-misses over even a few BPM drift by seconds over a song.
    if str(beats.get("source", "")).startswith("default") or abs(raw - hint) <= 0.01 * raw:
        return hint
    # A half/double tempo estimate can be reconciled when the actual beat positions
    # already support the printed tempo. Keep the timestamps and BPM consistent.
    if min(abs(2 * raw - hint), abs(raw / 2 - hint)) <= 0.02 * hint:
        positions = beats.get("beats") or []
        intervals = [b - a for a, b in zip(positions, positions[1:]) if b > a]
        if intervals and abs(60 / median(intervals) - hint) <= 0.02 * hint:
            return hint
    return raw


def _auto_offset_ms(name, beats):
    """Drum-aligned playback offset: shift the grid so its first NON-EMPTY bar
    lands on the audio's first drum downbeat. Falls back to -first_downbeat when
    no drum onset / downbeats are available (chart starts at the song's bar 1)."""
    raw = -int(beats.get("first_downbeat_ms") or 0)
    downs = beats.get("downbeats") or []
    onset = beats.get("drum_onset_ms")
    if onset is None or not downs:
        return raw
    bpm = float(beats.get("bpm") or 120.0)
    num = int(beats.get("time_signature_numerator") or 4)
    bar = num * 60.0 / bpm if bpm else 0.0
    onset_s = onset / 1000.0
    cand = min(downs, key=lambda d: abs(d - onset_s))     # snap to nearest downbeat
    dsnap = cand if (bar and abs(cand - onset_s) <= bar * 0.5) else onset_s
    fdb = dsnap - (_first_nonempty_bar(name) - 1) * bar    # back off leading blanks
    if fdb < 0:
        # The onset detector can pick strings, an intro transient or a pickup before
        # the chart's first drum bar. If the later downbeats share a stable phase,
        # use that phase to recover bar one instead of treating the transient as it.
        origins = [d - i * bar for i, d in enumerate(downs[1:], 1)]
        if len(origins) >= 7:
            origin = median(origins)
            agreeing = sum(abs(t - origin) <= 0.025 * bar for t in origins)
            if agreeing >= 0.8 * len(origins) and abs(origin - downs[0]) < bar * 0.5:
                return -int(round(origin * 1000))
        return raw
    return -int(round(fdb * 1000))


def _round_bpm(value):
    return round(float(value), 1)


def get_tempo(name):
    """Current bpm/offset for the editor: manual override (annotated_grid) wins,
    else the cached ADT detection (beats.json) with drum-aligned offset, else
    unknown."""
    ann = song_dir(name) / "annotated_grid.json"
    if not ann.exists() and grid_source(name) == "score":
        ann = song_dir(name) / "omr_grid.json"
    if ann.exists() and _RECOGNISING.get() != name:
        try:
            d = json.loads(ann.read_text(encoding="utf-8"))
            if d.get("bpm"):
                return {"bpm": _round_bpm(d["bpm"]), "offsetMs": int(d.get("offsetMs", 0)),
                        "ts": int(d.get("ts", 4)), "source": "manual"}
        except Exception:
            pass
    b = song_dir(name) / "beats.json"
    if b.exists():
        try:
            d = json.loads(b.read_text(encoding="utf-8"))
            # ADT-sourced songs: bar 1 IS the pipeline's anchor by
            # construction — no leading blank bars, nothing to re-snap.
            # The OMR heuristic (_auto_offset_ms) would second-guess it.
            if grid_source(name) == "adt":
                offset = -int(d.get("first_downbeat_ms") or 0)
            else:
                offset = _auto_offset_ms(name, d)
            return {"bpm": _round_bpm(d.get("bpm", 120)),
                    "offsetMs": offset,
                    "ts": int(d.get("time_signature_numerator", 4)),
                    "source": d.get("source", "adt")}
        except Exception:
            pass
    return {"bpm": None, "offsetMs": None, "ts": 4, "source": None}


def detect_beats(name):
    """bpm / first-downbeat / time-signature via the ADT beat tracker (cached).
    Falls back to a librosa-only estimate if the ADT tracker isn't available."""
    cache = song_dir(name) / "beats.json"
    mp3 = audio_mp3(name)
    if not mp3.exists():
        src = root_video(name)
        if src.exists():
            extract_audio(name, src)
    if cache.exists():
        try:
            cached = json.loads(cache.read_text(encoding="utf-8"))
            # backfill drum onset for older caches so the offset can be aligned
            if "drum_onset_ms" not in cached and mp3.exists():
                cached["drum_onset_ms"] = _first_drum_onset_ms(mp3)
                cache.write_text(json.dumps(cached, ensure_ascii=False, indent=2), encoding="utf-8")
            return cached
        except Exception:
            pass
    if not mp3.exists():
        return {"bpm": 120.0, "first_downbeat_ms": 0, "downbeats": [],
                "time_signature_numerator": 4, "source": "default"}
    try:
        from drummer_adt.track_beats import track_beats
        payload = track_beats(mp3)
    except Exception as e:
        try:
            import librosa
            y, sr = librosa.load(str(mp3), sr=22050, mono=True)
            tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units="time")
            tempo = float(tempo[0]) if hasattr(tempo, "__len__") else float(tempo)
            f0 = float(beats[0]) if len(beats) else 0.0
            payload = {"bpm": round(tempo, 2), "first_downbeat_ms": int(round(f0 * 1000)),
                       "downbeats": [], "time_signature_numerator": 4,
                       "source": f"librosa-fallback ({e})"}
        except Exception as e2:
            payload = {"bpm": 120.0, "first_downbeat_ms": 0, "downbeats": [],
                       "time_signature_numerator": 4, "source": f"default ({e2})"}
    if mp3.exists():
        payload["drum_onset_ms"] = _first_drum_onset_ms(mp3)
    cache.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


def build_zip(name, grid, total, bpm_override=None, offset_override=None, bar_bpm=None, out_path=None, remove_drums_bgm=None):
    """Build an importable drummer .zip: pattern.json (corrected grid, CellState
    0-14 preserved, plus barTuplets/dynamics overlays) + embedded audio. bpm /
    playback offset come from the manual override if given, else the ADT beat
    tracker; per-bar tempo from downbeats, with manual per-bar BPM overrides
    winning. BPM values keep one decimal."""
    # 连音/力度覆盖层原样导出：app 端以 overlay 为单一事实来源，要求覆盖
    # 范围下的 16 分 grid 为空（validatePattern），因此这里不做量化展开
    # 圈选力度渐变（全局扁平、可跨小节）同样以 overlay 导出
    dyn_overlays = _saved_dynamics(name, total)
    beats = detect_beats(name) if has_audio(name) and grid_source(name) != "score" else {}
    tempo = get_tempo(name)
    if grid_source(name) == "score":
        beats = {"bpm": tempo.get("bpm"), "time_signature_numerator": tempo.get("ts"), "source": "score"}
        if offset_override is None:
            offset_override = tempo.get("offsetMs", 0)
        if bar_bpm is None:
            bar_bpm = _bar_bpm(name)
    elif tempo.get("source") == "manual":
        # Honor saved manual offsetMs / bpm from annotated_grid.json on OMR and ADT songs too.
        if offset_override is None and tempo.get("offsetMs") is not None:
            offset_override = tempo["offsetMs"]
        if bpm_override is None and tempo.get("bpm"):
            bpm_override = tempo["bpm"]
    num = int(tempo.get("ts") or beats.get("time_signature_numerator") or 4)
    bpm = _round_bpm(bpm_override) if bpm_override else _round_bpm(beats.get("bpm") or 120.0)
    if offset_override is not None:
        fdb_ms = -int(offset_override)   # offsetMs = -first_downbeat
    elif grid_source(name) == "adt":
        # ADT grids are anchored at the pipeline's first downbeat — use it
        # verbatim (see get_tempo; the OMR snap heuristic would mis-pick).
        fdb_ms = int(beats.get("first_downbeat_ms") or 0)
    else:
        fdb_ms = -_auto_offset_ms(name, beats)   # drum-aligned (skips intros)
    fdb = fdb_ms / 1000.0
    # ADT already validated its playback clock, including the decision to
    # stay steady. An explicit empty map must also survive manual edits.
    # A saved OMR score is just as explicit: export the tempo map the editor plays.
    edited = (song_dir(name) / "annotated_grid.json").exists()
    if bar_bpm is None and (edited or grid_source(name) == "adt"):
        bar_bpm = _bar_bpm(name)
    overrides = {}
    try:
        downs = [d for d in (beats.get("downbeats") or []) if d >= fdb - 1e-3]
        if downs and grid_source(name) == "omr" and not edited:
            from drummer_adt.quantize import build_bar_starts
            from drummer_adt.pipeline import _compute_bar_bpm_overrides
            starts = build_bar_starts(bpm=bpm, bars=total, first_downbeat_sec=fdb,
                                      time_signature_numerator=num, downbeats_sec=downs)
            # Use the same conservative tempo-change policy as the ADT pipeline.
            # The former 0.5 BPM override recreated tracker jitter during export,
            # even after the editor had correctly hidden it.
            ov = _compute_bar_bpm_overrides(starts, total, num, bpm)
            overrides = {str(k): _round_bpm(v) for k, v in ov.items()}
    except Exception:
        overrides = {}
    # manual per-bar BPM (1-based) overrides the auto values; key -> 0-based index
    for k, v in (bar_bpm or {}).items():
        try:
            overrides[str(int(k) - 1)] = _round_bpm(v)
        except Exception:
            pass
    now = int(time.time() * 1000)
    feel = _groove_feel(name)
    # The real meter, with its note value: 6/8 exports as 6/8, never as the same-length 3/4.
    from scripts.studio.meter import bar_meters, default_meter, sixteenth_steps
    stored = _stored_doc(name)
    signature = default_meter(stored) if stored else [num, 4]
    bar_meters_list = bar_meters(stored, total) if stored else [signature] * total
    from scripts.studio.meter import grid_stride
    from scripts.studio.techniques import stored_techniques
    from scripts.studio.sticking import stored_sticking
    stride = grid_stride(bar_meters_list)
    techniques = stored_techniques(song_dir(name), _saved_bars(name) or [], grid, DRUMS, stride, bar_meters_list)
    stickings = stored_sticking(song_dir(name), _saved_bars(name) or [], grid, DRUMS, stride, bar_meters_list, techniques)
    bar_tuplets = {}
    for bi, meter in enumerate(bar_meters_list):
        tups = _normalize_tuplet_beats(_notation_data.stored_bar_tuplets(stored or {}, bi),
                                      width=sixteenth_steps(meter))
        if tups:
            bar_tuplets[str(bi)] = tups
    pat = {"id": f"omr-{name}-{now}", "name": name,
           "bpm": bpm, "timeSignature": list(signature), "gridNoteValue": 16, "bars": total,
           "drums": DRUMS, "grid": [[int(x) for x in row] for row in grid],
           "createdAt": now, "updatedAt": now, "backgroundMusicOffset": 0,
           "barBpmOverrides": overrides,
           **({"grooveFeel": feel} if feel != "straight" else {})}
    # Per-bar meters, stored the way drummer does: only bars that differ from the default.
    bar_time_signatures = {str(i): list(m) for i, m in enumerate(bar_meters_list) if m != signature}
    if bar_time_signatures:
        pat["barTimeSignatures"] = bar_time_signatures
    if bar_tuplets:
        pat["barTuplets"] = bar_tuplets
    flat_techniques = {}
    for bi, entries in enumerate(techniques):
        for key, technique in entries.items():
            drum, cell = key.rsplit(":", 1)
            flat_techniques[f"{drum}:{bi * stride + int(cell)}"] = technique
    if flat_techniques:
        pat["cellTechniques"] = flat_techniques
    flat_sticking = {}
    for bi, entries in enumerate(stickings):
        for key, hand in entries.items():
            drum, cell = key.rsplit(":", 1)
            flat_sticking[f"{drum}:{bi * stride + int(cell)}"] = hand
    if flat_sticking:
        pat["sticking"] = flat_sticking
    loop = checked_loop_range(stored.get("loopRange"), total) if stored else None
    if loop:
        pat["loopRange"] = loop
    if dyn_overlays:
        pat["dynamics"] = dyn_overlays
    # The mobile editor has ten instruments; omit an unused legacy China row.
    tuplet_drums = set()
    for tuplets in bar_tuplets.values():
        for tuplet in tuplets:
            tuplet_drums.update(tuplet.get("rows", []))
            for hit in tuplet["hits"]:
                tuplet_drums.update(hit["drums"])
    keep = [i for i, drum in enumerate(DRUMS) if drum != "China" or any(pat["grid"][i]) or drum in tuplet_drums]
    pat["drums"] = [DRUMS[i] for i in keep]
    pat["grid"] = [pat["grid"][i] for i in keep]
    backup = {"version": "1.0.0", "exportedAt": now, "pattern": pat}
    source_tempo = _stored_source_tempo(name, stored)
    if source_tempo is not None:
        backup["sourceTempo"] = source_tempo
    mp3 = audio_mp3(name)
    use_no_drums = bool(remove_drums_bgm) if remove_drums_bgm is not None else bool(stored.get("removeDrumsFromBgm") if stored else False)
    bgm_source = "original"
    embed_audio = mp3
    if use_no_drums and _no_drums_wav_path(name) is not None:
        encoded = _ensure_no_drums_mp3(name)
        if encoded is not None and encoded.exists():
            embed_audio = encoded
            bgm_source = "no_drums"
    if embed_audio.exists():
        raw = embed_audio.read_bytes()
        bgm_name = f"{name}.no-drums.mp3" if bgm_source == "no_drums" else f"{name}.mp3"
        backup["bgmFile"] = {"id": f"bgm-{name}", "name": bgm_name, "size": len(raw),
                             "type": "audio/mpeg", "data": base64.b64encode(raw).decode(),
                             "byteLength": len(raw)}
        # playback applies -offsetMs, so a +first_downbeat needs a negative offset
        backup["bgmConfig"] = {"fileId": f"bgm-{name}", "offsetMs": -fdb_ms, "volumePct": 50,
                               "meta": {"name": bgm_name, "size": len(raw), "type": "audio/mpeg"}}
    from document import write_document
    original = song_dir(name) / "document_source.json"
    if original.exists():
        source = json.loads(original.read_text(encoding="utf-8"))
        source.pop("sourceTempo", None)
        original_pattern = dict(source.get("pattern", {}))
        for key in ("barTimeSignatures", "barTuplets", "cellTechniques", "sticking", "dynamics", "grooveFeel", "loopRange"):
            original_pattern.pop(key, None)
        backup = {**source, **backup, "pattern": {**original_pattern, **pat}}
    studio_meta = song_dir(name) / "document_studio.json"
    metadata = json.loads(studio_meta.read_text(encoding="utf-8")) if studio_meta.exists() else {}
    metadata["score"] = json.loads((song_dir(name) / "annotated_grid.json").read_text(encoding="utf-8")) if (song_dir(name) / "annotated_grid.json").exists() else {}
    # Expert review is local project state. Export only the accepted music.
    metadata["score"].pop("expertDecisions", None)
    metadata["score"].pop("expertReview", None)
    metadata["score"].pop("layerReview", None)
    metadata["score"].pop("audioReview", None)
    backup["pattern"]["documentData"] = metadata
    out = Path(out_path) if out_path is not None else song_dir(name) / f"{name}.dmo"
    write_document(out, backup, metadata)
    return out, {"bpm": bpm, "ts": num, "offsetMs": -fdb_ms,
                 "overrides": len(overrides), "source": beats.get("source"),
                 "bgmSource": bgm_source,
                 "kb": out.stat().st_size // 1024}


_install_web_assets(app, sys.modules[__name__])


@app.get("/omr-studio-timeline.js")
def timeline_script():
    """Serve the workbench's testable playhead/time-mapping helpers."""
    return FileResponse(
        Path(__file__).with_name("omr_studio_timeline.js"),
        media_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/omr-studio-editor.js")
def editor_script():
    """Serve testable manual-editing, offset-ruler and print-layout helpers."""
    return FileResponse(
        Path(__file__).with_name("omr_studio_editor.js"),
        media_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/omr-studio-notation.js")
def notation_script():
    """Serve the VexFlow drum-notation renderer (ported from the drummer app)."""
    return FileResponse(
        Path(__file__).with_name("omr_studio_notation.js"),
        media_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/vexflow.js")
def vexflow_script():
    """Serve the VexFlow UMD build (node_modules/vexflow) for browser use."""
    vf = CODE_ROOT / "build" / "vexflow.js"
    if not vf.exists():
        return JSONResponse({"err": "vexflow not installed (run bun install)"}, status_code=404)
    return FileResponse(str(vf), media_type="application/javascript")


_BRAVURA_DATA_URL = None


@app.get("/api/vexflow-font")
def vexflow_font():
    """The bundled Bravura music font as a data: URL. The recording pipeline
    rasterizes the score SVG inside an <img>, where document fonts are not
    available — the clone embeds this @font-face so percussion noteheads
    render instead of tofu boxes."""
    global _BRAVURA_DATA_URL
    if _BRAVURA_DATA_URL is None:
        src = (CODE_ROOT / "build" / "bravura.js")
        if not src.exists():
            return JSONResponse({"err": "font source missing"}, status_code=404)
        m = re.search(r"export const Bravura = '(data:font/woff2[^']+)'",
                      src.read_text(encoding="utf-8"))
        if not m:
            return JSONResponse({"err": "font data not found"}, status_code=500)
        _BRAVURA_DATA_URL = m.group(1)
    return PlainTextResponse(_BRAVURA_DATA_URL)


@app.post("/api/fix-recording")
async def fix_recording(request: Request):
    """Remux a MediaRecorder blob so players can seek it. Recorder output
    (mp4/webm) lacks container duration/index metadata — videos behave like
    a live stream. ffmpeg -c copy rebuilds the index in seconds."""
    body = await request.body()
    if not body:
        return JSONResponse({"err": "empty body"}, status_code=400)
    ext = "webm" if "webm" in (request.headers.get("content-type") or "") else "mp4"
    with tempfile.TemporaryDirectory(prefix="fixrec-") as td:
        src = Path(td) / f"in.{ext}"
        dst = Path(td) / "out.mp4"
        src.write_bytes(body)
        proc = subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
             "-c", "copy", "-movflags", "+faststart", str(dst)],
            capture_output=True, text=True, timeout=120)
        if proc.returncode != 0 or not dst.exists():
            return JSONResponse({"err": proc.stderr[-300:] or "ffmpeg failed"},
                                status_code=500)
        return Response(dst.read_bytes(), media_type="video/mp4",
                        headers={"Content-Disposition": 'attachment; filename="recording.mp4"'})


@app.get("/api/songs")
def songs():
    out = []
    for d in sorted((ROOT / "music").glob("*/omr_grid.json")):
        out.append(d.parent.name)
    return {"songs": out, "drums": DRUMS}


_TEMP_VIDEO_RE = re.compile(r"\.(?:v|part|temp|f\d+)\.mp4$", re.IGNORECASE)
_VIDEOS_SUMMARY_CACHE = {}
_VIDEOS_SUMMARY_LOCK = threading.Lock()


def _stat_token(path: Path):
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _song_summary_signature(name: str, mp4):
    sdir = song_dir(name)
    return (
        str(ROOT),
        _stat_token(mp4) if mp4 else None,
        _stat_token(sdir / "omr_grid.json"),
        _stat_token(sdir / "annotated_grid.json"),
        _stat_token(sdir / "omr_manifest.json"),
        _stat_token(sdir / "document_studio.json"),
        _stat_token(sdir / "rows.json"),
        _stat_token(audio_mp3(name)),
        _stat_token(source_pdf(name)),
        _stat_token(sdir / "document_source.json"),
    )


def _cached_song_summary(name: str, mp4, manifest: dict):
    from scripts.omr_studio_original import restore_info
    sig = _song_summary_signature(name, mp4)
    with _VIDEOS_SUMMARY_LOCK:
        cached = _VIDEOS_SUMMARY_CACHE.get(name)
        if cached and cached[0] == sig:
            return dict(cached[1])
    sdir = song_dir(name)
    grid = sdir / "omr_grid.json"
    ann = sdir / "annotated_grid.json"
    # the edited grid (annotated) is the source of truth for the bar count;
    # the manifest's `bars` is only a fallback (it goes stale after edits).
    # _effective_total drops trailing OMR padding so the list matches the
    # editor (which also hides those bars).
    bars = _effective_total(name) if (ann.exists() or grid.exists()) else None
    if bars is None:
        source = ann if ann.exists() else grid
        if source.exists():
            try:
                bars = json.loads(source.read_text(encoding="utf-8")).get("total")
            except Exception:
                bars = None
    if bars is None:
        bars = manifest.get("bars")
    review_status = "saved" if ann.exists() else ("pending" if grid.exists() else None)
    evidence = sdir / "document_studio.json"
    if evidence.exists():
        try:
            if json.loads(evidence.read_text(encoding="utf-8")).get("reviewStatus") == "candidate":
                review_status = "candidate"
        except (ValueError, OSError):
            pass
    meta = _score_metadata(name)
    meta_author = meta.get("author") or ""
    summary = {
        **restore_info(sys.modules[__name__], name),
        "name": name,
        "video": str(mp4.relative_to(ROOT)) if mp4 else None,
        "hasVideo": mp4 is not None,
        "source": grid_source(name) if grid.exists() else None,
        "scoreTitle": meta.get("scoreTitle") or None,
        "author": meta_author if meta_author and meta_author != "Drumaio" else None,
        "processed": grid.exists(),
        "hasAudio": has_audio(name),
        "hasPdf": source_pdf(name).exists(),
        "scoreFormat": manifest.get("scoreFormat"),
        "annotated": ann.exists(),
        "bars": bars,
        "reviewStatus": review_status,
        "trimToDrums": bool(manifest.get("trimToDrums", False)),
        "updatedAt": manifest.get("updatedAt"),
        "transcribedAt": manifest.get("transcribedAt"),
    }
    with _VIDEOS_SUMMARY_LOCK:
        _VIDEOS_SUMMARY_CACHE[name] = (sig, summary)
    return dict(summary)


def _orphaned_intake_job(name):
    """Job record for `music/<name>/` that holds a source (audio/PDF) but
    finished nothing and has no live JOBS entry — i.e. the backend died while
    analysing it. Returns None for complete songs, in-flight jobs and junk dirs."""
    sdir = song_dir(name)
    if not sdir.is_dir() or (sdir / "omr_grid.json").exists():
        return None
    has_audio = any(next(sdir.glob(f"*{ext}"), None) is not None for ext in AUDIO_EXTS)
    if not (has_audio or source_pdf(name).exists()):
        return None
    try:
        saved = json.loads(_job_state_path(name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    if not isinstance(saved, dict):
        saved = {}
    try:
        pct = max(0, min(100, int(saved.get("pct") or 0)))
    except (TypeError, ValueError):
        pct = 0
    # Keep a real failure message if the backend managed to write one before it died; only a
    # state with no error means the process was killed underneath the job.
    error = str(saved.get("error") or "").strip() or (
        "上次分析未完成（后台服务意外退出），请重试或删除 / Previous analysis was interrupted. Retry or delete."
    )
    return {
        "stage": str(saved.get("stage") or "分析未完成"),
        "pct": pct,
        "error": error,
        "paused": None,
    }


def resume_interrupted_adt():
    """Relaunch audio jobs the OS killed (the shell set DRUMAIO_ADT_SAFE=1 for exactly
    this). Only jobs whose saved state has *no* error are resumed — a real failure is a
    result the user must see. Returns the names that were restarted."""
    if os.environ.get("DRUMAIO_ADT_SAFE") != "1":
        return []
    music = ROOT / "music"
    if not music.is_dir():
        return []
    resumed = []
    for folder in sorted(music.glob("*/")):
        name = folder.name
        job = _orphaned_intake_job(name)
        if job is None or not audio_mp3(name).exists():
            continue
        try:
            saved = json.loads(_job_state_path(name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            saved = {}
        if not isinstance(saved, dict) or str(saved.get("error") or "").strip():
            continue
        _log_event("adt-resume", name=name)
        _begin_job(name)
        set_status(name, "排队中（ADT，内存安全模式）", 1)
        threading.Thread(target=run_adt_pipeline, args=(name, audio_mp3(name)), daemon=True).start()
        resumed.append(name)
    return resumed


@app.get("/api/videos")
def videos():
    # union: root-level videos + ingested songs (incl. audio-only ADT songs
    # that never had an mp4)
    names = {
        mp4.stem: mp4
        for mp4 in (ROOT / "music").glob("*.mp4")
        if not _TEMP_VIDEO_RE.search(mp4.name)
    }
    for gj in (ROOT / "music").glob("*/omr_grid.json"):
        names.setdefault(gj.parent.name, None)
    with LOCK:
        jobs_snap = {k: dict(v) for k, v in JOBS.items()}
    for jname, jinfo in jobs_snap.items():
        if jinfo and (jinfo.get("pct", 0) < 100 or jinfo.get("error")):
            names.setdefault(jname, None)
    # Orphaned intake: the backend crashed mid-analysis, so JOBS was lost but the
    # song directory (with the uploaded audio) is still on disk. Without this the
    # library shows nothing while /api/upload still reports the name as taken.
    orphan_jobs = {}
    for sdir in (ROOT / "music").iterdir():
        orphan = _orphaned_intake_job(sdir.name) if sdir.is_dir() and sdir.name not in names else None
        if orphan is not None:
            names[sdir.name] = None
            orphan_jobs[sdir.name] = orphan
    jobs_snap.update(orphan_jobs)
    with _VIDEOS_SUMMARY_LOCK:
        for stale in list(_VIDEOS_SUMMARY_CACHE.keys()):
            if stale not in names:
                _VIDEOS_SUMMARY_CACHE.pop(stale, None)
    entries = []
    for name in names:
        manifest_path = song_dir(name) / "omr_manifest.json"
        manifest = {}
        if manifest_path.exists():
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            except Exception:
                manifest = {}
        entries.append((name, manifest))
    # 运行中任务优先置顶，其次按最近更新倒序，没有时间戳的按名字排序
    def _entry_sort_key(e):
        ename, manifest = e
        jinfo = jobs_snap.get(ename)
        is_running = bool(jinfo and jinfo.get("pct", 0) < 100 and not jinfo.get("error"))
        return (0 if is_running else 1, -(manifest.get("updatedAt") or 0), str.lower(ename))

    entries.sort(key=_entry_sort_key)
    out = []
    for name, manifest in entries:
        mp4 = names[name]
        entry = _cached_song_summary(name, mp4, manifest)
        entry["job"] = jobs_snap.get(name)
        out.append(entry)
    return {"videos": out, "drums": DRUMS}


AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"}
PDF_EXTS = {".pdf"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}


@app.get("/api/library-backup")
async def library_backup(preferences: str = ""):
    from scripts.studio.library_backup import build_backup, ImportFailure
    from starlette.background import BackgroundTask
    from starlette.concurrency import run_in_threadpool
    try:
        if len(preferences) > 12000:
            raise ValueError("Invalid backup preferences")
        preference_values = json.loads(preferences) if preferences else {}
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    fd, filename = tempfile.mkstemp(prefix="studio-library-", suffix=".zip")
    os.close(fd)
    out = Path(filename)
    try:
        await run_in_threadpool(build_backup, sys.modules[__name__], out, preference_values)
    except (ImportFailure, OSError) as exc:
        out.unlink(missing_ok=True)
        return JSONResponse({"error": str(exc)}, status_code=getattr(exc, "status", 500))
    return FileResponse(out, filename="Drumaio Studio Library.zip", media_type="application/zip",
                        background=BackgroundTask(out.unlink, missing_ok=True))


@app.post("/api/library-restore")
async def library_restore(file: UploadFile = File(...), preview: bool = False):
    from scripts.studio.library_backup import restore_backup, ImportFailure
    from starlette.concurrency import run_in_threadpool
    try:
        return await run_in_threadpool(restore_backup, sys.modules[__name__], file.file, preview)
    except (ImportFailure, ValueError, OSError, zipfile.BadZipFile, RuntimeError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=getattr(exc, "status", 400))


@app.get("/api/rhythm-packs")
def rhythm_catalog(lang: str = "en"):
    from scripts.studio.rhythm_packs import catalog
    return catalog(lang)


@app.get("/api/rhythm-preview")
def rhythm_preview(id: str, lang: str = "en"):
    from scripts.studio.rhythm_packs import pattern
    from scripts.omr_studio_import import score_payload, ImportFailure
    try:
        p = pattern(id, lang, preview=True)
        return score_payload(sys.modules[__name__], {"format": "rhythm-pack", "pattern": p}, p["name"])
    except KeyError:
        return JSONResponse({"error": "Unknown rhythm"}, status_code=404)
    except ImportFailure as exc:
        return JSONResponse({"error": str(exc)}, status_code=exc.status)


@app.post("/api/draft")
async def create_draft(req: Request):
    from scripts.omr_studio_import import create_score, ImportFailure
    from scripts.studio.meter import checked_meter, sixteenth_steps
    from scripts.studio.rhythm_packs import pattern
    from starlette.concurrency import run_in_threadpool
    request = await req.json()
    name = valid_name(request.get("name"))
    if not name or not re.fullmatch(r'[^<>:"/\\|?*\x00-\x1f]+', name) or name.endswith("."):
        return JSONResponse({"error": "名称不合法 / Invalid score name"}, status_code=400)
    try:
        rhythm_id = request.get("rhythmId")
        if rhythm_id:
            p = pattern(rhythm_id, str(request.get("lang", "en")))
            fmt = "rhythm-pack"
        else:
            bars = request.get("bars", 4)
            if type(bars) is not int or not 1 <= bars <= 256:
                raise ValueError("小节数需为 1–256 / Use 1–256 bars")
            meter = checked_meter(request.get("meter", [4, 4]), "time signature")
            raw_bpm = request.get("bpm", 120)
            if type(raw_bpm) not in (int, float) or not 20 <= float(raw_bpm) <= 360:
                raise ValueError("BPM 需在 20–360 之间 / BPM must be 20–360")
            bpm = _round_bpm(raw_bpm)
            groove_feel = _normalize_groove_feel(request.get("grooveFeel"))
            meta = _normalize_score_metadata(
                request.get("subtitle"),
                request.get("author"),
                request.get("scoreTitle") or name,
            )
            p = {"name": name, "bars": bars, "timeSignature": meter, "bpm": bpm,
                 "gridNoteValue": 16, "drums": DRUMS, "grid": [[0] * (bars * sixteenth_steps(meter)) for _ in DRUMS],
                 **({"grooveFeel": groove_feel} if groove_feel != "straight" else {})}
            fmt = "draft"
            draft_studio = {"score": meta}
        return await run_in_threadpool(
            create_score,
            sys.modules[__name__],
            name,
            name,
            {"format": fmt, "pattern": p, **({"studio": draft_studio} if fmt == "draft" else {})},
        )
    except KeyError:
        return JSONResponse({"error": "Unknown rhythm"}, status_code=404)
    except ImportFailure as exc:
        return JSONResponse({"error": str(exc)}, status_code=exc.status)
    except (ValueError, TypeError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


@app.post("/api/import-score")
async def import_score(file: UploadFile = File(...), name: str = Form(""),
                       preview: bool = Form(False)):
    from scripts import omr_studio_import as imports
    from starlette.concurrency import run_in_threadpool
    name = valid_name(name or Path(file.filename or "").stem)
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    try:
        imports.assert_available(sys.modules[__name__], name, exists=preview)
        raw = await file.read(imports.MAX_SCORE_BYTES + 1)
        result = await run_in_threadpool(imports.parse_score, file.filename or "", raw)
        result["raw"] = raw
        action = imports.preview_score if preview else imports.create_score
        return await run_in_threadpool(action, sys.modules[__name__], name, file.filename, result)
    except imports.ImportFailure as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=exc.status)
    except OSError as exc:
        return JSONResponse({"ok": False, "error": "文件写入失败：" + str(exc)}, status_code=500)


@app.post("/api/replace-score")
async def replace_score_api(req: Request):
    from scripts import omr_studio_import as imports
    data = await req.json()
    name = valid_name(data.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    try:
        return imports.replace_score(sys.modules[__name__], name, str(data.get("token") or ""))
    except imports.ImportFailure as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=exc.status)
    except OSError as exc:
        return JSONResponse({"ok": False, "error": "鼓谱备份或写入失败：" + str(exc)}, status_code=500)


@app.post("/api/upload-audio")
async def upload_backing_audio(file: UploadFile = File(...), name: str = Form(...),
                               replace: bool = Form(False)):
    from scripts import omr_studio_import as imports
    from starlette.concurrency import run_in_threadpool
    name = valid_name(name)
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    try:
        imports.assert_available(sys.modules[__name__], name)
        raw = await file.read(imports.MAX_AUDIO_BYTES + 1)
        return await run_in_threadpool(imports.attach_audio, sys.modules[__name__], name,
                                       file.filename or "", raw, replace)
    except imports.ImportFailure as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=exc.status)
    except OSError as exc:
        return JSONResponse({"ok": False, "error": "音频写入失败：" + str(exc)}, status_code=500)


def _ingest_audio_upload(name, suffix, data):
    """Persist an uploaded audio file as music/<name>/<name>.audio.mp3
    (transcoding non-mp3 via ffmpeg in a cancellable background thread) and kick off ADT."""
    mp3 = audio_mp3(name)
    mp3.parent.mkdir(parents=True, exist_ok=True)
    ctrl = _begin_job(name)
    # Write the job state BEFORE the bytes land: a directory holding audio with no job state is
    # what `videos()` treats as an interrupted analysis, and that must never be true mid-upload.
    set_status(name, "写入音频…", 1)
    if suffix == ".mp3":
        mp3.write_bytes(data)
        # `name` is the library name the user chose (already shown in the Library table), never
        # the uploaded file's original name.
        _log_event("upload", name=name, bytes=len(data), ext=suffix)
        set_status(name, "排队中（ADT）", 1)
        threading.Thread(target=run_adt_pipeline, args=(name, mp3), daemon=True).start()
        return
    tmp = mp3.with_suffix(suffix)
    tmp.write_bytes(data)
    _log_event("upload", name=name, bytes=len(data), ext=suffix)
    set_status(name, "音频转码中…", 2)

    def _transcode_and_run():
        try:
            _run_cancellable_subprocess(
                ["ffmpeg", "-v", "error", "-y", "-i", str(tmp),
                 "-vn", "-acodec", "libmp3lame", "-q:a", "4", str(mp3)],
                name=name, ctrl=ctrl, cwd=ROOT, check=True,
            )
            tmp.unlink(missing_ok=True)
            set_status(name, "排队中（ADT）", 4)
            run_adt_pipeline(name, mp3)
        except JobCancelled:
            tmp.unlink(missing_ok=True)
            _drop_job(name)
            _end_job(name, ctrl)
        except Exception as e:
            tmp.unlink(missing_ok=True)
            set_status(name, "音频转码失败", 100, error=str(e))
            _end_job(name, ctrl)

    threading.Thread(target=_transcode_and_run, daemon=True).start()


@app.post("/api/upload")
async def upload(
    file: UploadFile,
    step: float = Form(8.0),
    route: str = Form("auto"),
    name: str = Form(""),
    replace: bool = Form(False),
):
    resolved_name = valid_name((name or "").strip() or Path(file.filename or "").stem)
    if not resolved_name:
        return JSONResponse({"ok": False, "error": "文件名不合法"}, status_code=400)
    norm_route = _normalize_route(route)
    if norm_route is None:
        return JSONResponse({"ok": False, "error": f"不支持的识谱方式：{route}"}, status_code=400)
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in AUDIO_EXTS | PDF_EXTS | VIDEO_EXTS:
        return JSONResponse(
            {"ok": False, "error": f"不支持的文件格式：{suffix or '(无后缀)'}。请使用音视频或 PDF 文件，图片请通过 AI 扒谱导入"},
            status_code=400,
        )
    if not replace and (song_dir(resolved_name).exists() or root_video(resolved_name).exists()):
        return JSONResponse(
            {"ok": False, "error": f"曲库中已存在「{resolved_name}」，请修改名称或开启覆盖", "conflict": True},
            status_code=409,
        )
    data = await file.read()
    if suffix in AUDIO_EXTS:
        if norm_route == "omr":
            return JSONResponse(
                {"ok": False, "error": "纯音频文件不支持 OMR 识谱，请选择 ADT 或自动模式"},
                status_code=400,
            )
        # 音频 → ADT 流程
        _ingest_audio_upload(resolved_name, suffix, data)
        return {"ok": True, "name": resolved_name, "route": "adt"}
    if suffix in PDF_EXTS:
        if norm_route == "adt":
            return JSONResponse(
                {"ok": False, "error": "PDF 鼓谱不支持 ADT 音频扒谱，请使用自动/OMR 或 AI 扒谱"},
                status_code=400,
            )
        pdf_file = ROOT / ".cache" / "omr_uploads" / f"{resolved_name}.pdf"
        pdf_file.parent.mkdir(parents=True, exist_ok=True)
        pdf_file.write_bytes(data)
        _begin_job(resolved_name)
        set_status(resolved_name, "排队中（PDF OMR）", 1)
        threading.Thread(target=run_pdf_omr_pipeline, args=(resolved_name, pdf_file), daemon=True).start()
        return {"ok": True, "name": resolved_name, "route": "omr"}
    # 视频 → 尊重用户选择（auto 自动分类 / omr 强制识谱 / adt 强制音频扒谱）
    mp4 = upload_video(resolved_name)
    mp4.parent.mkdir(parents=True, exist_ok=True)
    mp4.write_bytes(data)
    set_status(resolved_name, "排队中", 1)
    start_media_pipeline(resolved_name, mp4, step=step, route=norm_route)
    return {"ok": True, "name": resolved_name, "route": norm_route}


@app.post("/api/process")
async def process(req: Request):
    d = await req.json()
    name = _resolve_song_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    step = float(d.get("step", 8.0))
    force = _normalize_route(d.get("route"))  # 'auto' | 'omr' | 'adt'
    if force is None:
        return JSONResponse({"ok": False, "error": f"不支持的识谱方式：{d.get('route')}"}, status_code=400)
    trim_to_drums = bool(d.get("trimToDrums", read_manifest(name).get("trimToDrums", False)))
    if "trimToDrums" in d:
        song_dir(name).mkdir(parents=True, exist_ok=True)
        write_manifest(name, trimToDrums=trim_to_drums)
    src = root_video(name)
    if not src.exists():
        # audio-only song (uploaded mp3): re-run ADT on the stored audio
        if audio_mp3(name).exists():
            if force == "omr":
                return JSONResponse(
                    {"ok": False, "error": "纯音频曲目无视频画面，不支持 OMR 识谱"},
                    status_code=400,
                )
            _begin_job(name)
            set_status(name, "排队中（ADT）", 1)
            threading.Thread(target=run_adt_pipeline,
                             args=(name, audio_mp3(name), trim_to_drums), daemon=True).start()
            return {"ok": True, "name": name, "route": "adt"}
        if source_pdf(name).exists():
            if force == "adt":
                return JSONResponse(
                    {"ok": False, "error": "PDF 曲目不支持 ADT 音频扒谱，请使用 OMR 识谱"},
                    status_code=400,
                )
            _begin_job(name)
            set_status(name, "排队中（PDF OMR）", 1)
            threading.Thread(target=run_pdf_omr_pipeline,
                             args=(name, source_pdf(name)), daemon=True).start()
            return {"ok": True, "name": name, "route": "omr"}
        return JSONResponse({"ok": False, "error": "missing music/<name>.mp4"}, status_code=404)
    mp4 = upload_video(name)
    mp4.parent.mkdir(parents=True, exist_ok=True)
    mp4.write_bytes(src.read_bytes())
    set_status(name, "排队中", 1)
    route = start_media_pipeline(name, mp4, step=step, route=force, trim_to_drums=trim_to_drums)
    return {"ok": True, "name": name, "route": route}


@app.post("/api/start-mode")
async def start_mode(req: Request):
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    enabled = d.get("trimToDrums") is True
    song_dir(name).mkdir(parents=True, exist_ok=True)
    write_manifest(name, trimToDrums=enabled)
    return {"ok": True, "trimToDrums": enabled}


def _unique_song_name(base_name):
    cand = base_name
    suffix = 2
    while root_video(cand).exists() or (song_dir(cand) / "omr_grid.json").exists():
        cand = safe_song_name(f"{base_name} {suffix}")
        suffix += 1
    return cand


@app.post("/api/fetch-url")
async def fetch_url(req: Request):
    """Download a video (Bilibili/YouTube) or music-platform song audio, one at a time with cool-down."""
    d = await req.json()
    url = (d.get("url") or "").strip()
    if not url:
        return JSONResponse({"ok": False, "error": "需要视频或音乐链接"}, status_code=400)
    platform = _video_platform(url)
    if not platform:
        return JSONResponse(
            {
                "ok": False,
                "error": "仅支持 Bilibili、YouTube、YouTube Music、网易云音乐、QQ音乐、Apple Music、Spotify、SoundCloud、Bandcamp、酷我音乐链接",
            },
            status_code=400,
        )
    route = _normalize_route(d.get("route"))
    if route is None:
        return JSONResponse({"ok": False, "error": f"不支持的识谱方式：{d.get('route')}"}, status_code=400)
    audio_only = _fetch.is_audio_platform(platform)
    media_type = "audio" if audio_only else "video"
    # Music-platform song pages carry audio only, so always route them straight to ADT.
    effective_route = "adt" if audio_only else route
    try:
        step = max(0.5, min(60.0, float(d.get("step", 8.0) or 8.0)))
    except (TypeError, ValueError):
        return JSONResponse({"ok": False, "error": "无效采样步长 step"}, status_code=400)

    raw_name = (d.get("name") or "").strip()
    keep_raw = d.get("keepRawName") is True
    resolved_title = False
    resolved_title_text = ""
    resolved_author = ""
    auto_named = (not raw_name) or (not keep_raw and _fetch.is_raw_video_id(raw_name, url))
    name = None
    if auto_named:
        title_part, artist_part = "", ""
        if audio_only:
            t, a = _fetch.resolve_music_metadata(url, platform=platform, root=ROOT)
            if t:
                split_t, split_a = _fetch.split_title_artist(t, platform)
                title_part = split_t or t
                artist_part = (a or split_a or "").strip()
        else:
            raw_title = _fetch.resolve_video_title(url, platform=platform, root=ROOT)
            if raw_title:
                title_part = raw_title
        clean_title = safe_song_name(title_part) if title_part else None
        if clean_title:
            name = _unique_song_name(clean_title)
            resolved_title = True
            resolved_title_text = str(title_part).strip()[:120]
            resolved_author = str(artist_part or "").strip()[:120]
    if not name:
        fallback_raw = (
            raw_name
            or _fetch.bilibili_video_id(url)
            or _fetch.youtube_video_id(url)
            or _fetch.music_track_id(url, platform)
            or ""
        )
        name = safe_song_name(fallback_raw)
    if not name:
        return JSONResponse({"ok": False, "error": "需要有效链接和文件名"}, status_code=400)
    if not auto_named and (root_video(name).exists() or song_dir(name).exists()):
        return JSONResponse({"ok": False, "error": f"曲库中已存在「{name}」", "conflict": True}, status_code=409)
    now = time.time()
    with FETCH_LOCK:
        if FETCH_STATE["active"]:
            return JSONResponse({"ok": False, "error": "已有下载任务进行中，请稍候"}, status_code=429)
        wait = FETCH_MIN_INTERVAL - (now - FETCH_STATE["last"])
        if wait > 0:
            return JSONResponse({"ok": False, "error": f"频控：请 {int(wait) + 1}s 后再试"}, status_code=429)
        FETCH_STATE["active"] = True
        FETCH_STATE["name"] = name
    _begin_job(name)
    if resolved_title_text or resolved_author:
        meta_updates = {}
        if resolved_title_text:
            meta_updates["scoreTitle"] = resolved_title_text
        if resolved_author:
            meta_updates["author"] = resolved_author
        write_manifest(name, **meta_updates)
    set_status(name, "排队中", 1)
    threading.Thread(target=run_fetch, args=(url, name, platform, effective_route, step), daemon=True).start()
    return {
        "ok": True,
        "name": name,
        "author": resolved_author or None,
        "platform": platform,
        "mediaType": media_type,
        "route": effective_route,
        "resolvedTitle": resolved_title,
    }


@app.post("/api/cancel-job")
async def cancel_job(req: Request):
    """Cancel an active background transcription/fetch/stem job for a song."""
    d = await req.json()
    name = _resolve_song_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    fetch_cancelled = False
    with FETCH_LOCK:
        if FETCH_STATE.get("name") == name:
            FETCH_STATE["active"] = False
            FETCH_STATE["name"] = None
            FETCH_STATE["last"] = 0.0
            fetch_cancelled = True
    with LOCK:
        ctrl = JOB_CONTROLS.get(name)
        had_job = bool(ctrl or fetch_cancelled or (name in JOBS and JOBS[name].get("pct", 100) < 100))
        if ctrl is not None:
            ctrl["event"].set()
            procs = list(ctrl["procs"])
        else:
            procs = []
        JOBS.pop(name, None)
    _clear_job_state(name)
    with _VIDEOS_SUMMARY_LOCK:
        _VIDEOS_SUMMARY_CACHE.pop(name, None)
    for proc in procs:
        _kill_process_tree(proc)
    return {"ok": True, "cancelled": had_job, "name": name}


@app.get("/api/capabilities")
def capabilities():
    import importlib.util
    adt_modules = ("torch", "torchaudio", "demucs", "audio_separator", "adtof_pytorch", "beat_this", "pretty_midi")
    missing = [m for m in adt_modules if importlib.util.find_spec(m) is None]
    return {"ok": True, "omr": True, "adt": len(missing) == 0, "missingAdt": missing,
            "runtime": _runtime_versions()}


def _status_snapshot(name: str):
    with LOCK:
        j = dict(JOBS.get(name, {"stage": "未开始", "pct": 0, "error": None}))
    j.setdefault("paused", None)
    pct = int(j.get("pct") or 0)
    err = j.get("error")
    j["running"] = bool(pct > 0 and pct < 100 and not err)
    j["done"] = bool(pct >= 100 or err)
    return j


@app.get("/api/status")
async def status(name: str, wait: float = 0.0, since_stage: str = "", since_pct: int | None = None):
    wait_sec = max(0.0, min(30.0, float(wait or 0.0)))
    deadline = time.monotonic() + wait_sec
    j = _status_snapshot(name)
    while wait_sec > 0 and j["running"] and time.monotonic() < deadline:
        stage_changed = bool(since_stage) and j.get("stage") != since_stage
        pct_changed = since_pct is not None and int(j.get("pct") or 0) != since_pct
        if stage_changed or pct_changed:
            break
        await asyncio.sleep(min(0.25, max(0.05, deadline - time.monotonic())))
        j = _status_snapshot(name)
    return j


def _first_nonempty_bar_from_grid(grid, total, cpb=CPB):
    for b in range(total):
        if any(grid[di][b * cpb + c] for di in range(len(grid)) for c in range(cpb)):
            return b + 1
    return 1


def _compute_song_section_tempo_map(name, *, grid=None, total=None, beats=None, base_bpm=None, source=None):
    from scripts.studio.tempo_map import detect_section_bar_bpm

    if beats is None:
        bpath = song_dir(name) / "beats.json"
        if bpath.exists():
            try:
                beats = json.loads(bpath.read_text(encoding="utf-8"))
            except Exception:
                beats = None
        if beats is None and has_audio(name):
            beats = detect_beats(name)
    if not beats or not beats.get("downbeats"):
        return {
            "barBpm": {},
            "segments": [],
            "beforeMaxDriftMs": 0,
            "beforeMedianDriftMs": 0,
            "afterMaxDriftMs": 0,
            "afterMedianDriftMs": 0,
            "coveredBars": 0,
        }

    if grid is None or total is None:
        grid, total = load_grid(name)
    cpb = cells_per_bar(name) if (song_dir(name) / "omr_grid.json").exists() or (song_dir(name) / "annotated_grid.json").exists() else CPB
    src = source or grid_source(name)
    tempo = get_tempo(name)
    bpm = float(base_bpm or tempo.get("bpm") or beats.get("bpm") or 120.0)
    # BPM counts quarter notes, so a 6/8 bar is three beats long, not six.
    from scripts.studio.meter import bar_meters, quarter_notes_per_bar
    doc = _stored_doc(name) or {}
    if doc.get("timeSignature") is not None or doc.get("ts") is not None:
        meters = bar_meters(doc, total)
        if len({quarter_notes_per_bar(m) for m in meters}) > 1:
            return {"barBpm": {}, "segments": [], "beforeMaxDriftMs": 0, "beforeMedianDriftMs": 0,
                    "afterMaxDriftMs": 0, "afterMedianDriftMs": 0, "coveredBars": 0,
                    "reason": "Bars of different length cannot be aligned automatically; the meter changes within the song / 含不同长度的小节，无法自动对齐"}
        num = quarter_notes_per_bar(meters[0])
    else:
        num = int(tempo.get("ts") or beats.get("time_signature_numerator") or 4)
    if src == "adt":
        first_bar = 1
        anchor_sec = float(beats.get("first_downbeat_ms") or 0) / 1000.0
    else:
        first_bar = _first_nonempty_bar_from_grid(grid, total, cpb)
        bar_dur = (60.0 * num) / bpm if bpm > 0 else 2.0
        onset_ms = beats.get("drum_onset_ms")
        downs = beats.get("downbeats") or []
        if tempo.get("offsetMs") is not None and tempo.get("source") == "manual":
            anchor_sec = (-int(tempo["offsetMs"]) / 1000.0) + (first_bar - 1) * bar_dur
        elif onset_ms is not None and downs:
            onset_s = float(onset_ms) / 1000.0
            cand = min(downs, key=lambda d: abs(d - onset_s))
            anchor_sec = cand if abs(cand - onset_s) <= bar_dur * 0.5 else onset_s
        else:
            anchor_sec = float(beats.get("first_downbeat_ms") or 0) / 1000.0 + (first_bar - 1) * bar_dur

    return detect_section_bar_bpm(
        beats.get("downbeats") or [],
        total=total,
        base_bpm=bpm,
        first_bar=first_bar,
        numerator=num,
        anchor_sec=anchor_sec,
    )


@app.post("/api/auto-tempo-map")
async def auto_tempo_map(req: Request):
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "bad name"}, status_code=400)
    apply_changes = d.get("apply", True) is not False
    sdir = song_dir(name)
    ann_path = sdir / "annotated_grid.json"
    omr_path = sdir / "omr_grid.json"
    if not ann_path.exists() and not omr_path.exists():
        return JSONResponse({"ok": False, "error": "song not found"}, status_code=404)
    res = _compute_song_section_tempo_map(name)
    bar_bpm = {str(int(k)): _round_bpm(v) for k, v in (res.get("barBpm") or {}).items()}
    # Without aligned downbeats there is nothing to apply. Keep the tempo map the user has.
    apply_changes = apply_changes and bool(res.get("coveredBars"))
    if apply_changes:
        target = ann_path if ann_path.exists() else omr_path
        doc = json.loads(target.read_text(encoding="utf-8"))
        if bar_bpm:
            doc["barBpm"] = bar_bpm
            if target == omr_path:
                doc["barBpmMode"] = "section-aligned"
        else:
            doc.pop("barBpm", None)
            doc.pop("barBpmMode", None)
        from scripts.omr_studio_import import atomic_write, encoded
        atomic_write(target, encoded(doc))
        write_manifest(name)
    return {"ok": True, "name": name, "applied": apply_changes, **res, "barBpm": bar_bpm}


def _pipeline_bar_bpm(
    overrides,
    base_bpm,
    *,
    min_deviation_bpm=4.0,
    min_deviation_ratio=0.04,
    min_run_bars=4,
):
    """Keep only sustained, material pipeline tempo changes for the editor."""
    try:
        base = float(base_bpm)
    except (TypeError, ValueError):
        return {}
    threshold = max(float(min_deviation_bpm), abs(base) * min_deviation_ratio)
    candidates = {}
    for key, value in (overrides or {}).items():
        try:
            bar = int(key)
            bpm = _round_bpm(value)
        except (TypeError, ValueError):
            continue
        if bar > 0 and abs(bpm - base) >= threshold:
            candidates[bar] = bpm

    filtered = {}
    run = []
    last_sign = 0
    for bar in sorted(candidates):
        sign = 1 if candidates[bar] > base else -1
        if run and (bar != run[-1] + 1 or sign != last_sign):
            if len(run) >= min_run_bars:
                filtered.update((str(item), candidates[item]) for item in run)
            run = []
        run.append(bar)
        last_sign = sign
    if len(run) >= min_run_bars:
        filtered.update((str(item), candidates[item]) for item in run)
    return filtered


def _bar_bpm(name):
    """Per-bar BPM {barNumber(1-based): bpm}: the human annotation wins;
    otherwise use only validated tempo-change overrides from omr_grid.json."""
    for path in (song_dir(name) / "annotated_grid.json",
                 song_dir(name) / "omr_grid.json"):
        if not path.exists():
            continue
        try:
            d = json.loads(path.read_text(encoding="utf-8"))
            bb = d.get("barBpm") or {}
            if bb:
                normalized = {str(int(k)): _round_bpm(v) for k, v in bb.items()}
                if path.name == "annotated_grid.json" or d.get("barBpmMode") == "section-aligned":
                    return normalized
                return _pipeline_bar_bpm(normalized, get_tempo(name).get("bpm"))
            if path.name == "annotated_grid.json" and "grid" in d:
                # A human-saved grid with no overrides explicitly follows the
                # global BPM; do not resurrect stale pipeline jitter beneath it.
                return {}
        except Exception:
            continue
    return {}


def _saved_bars(name):
    """Persisted bar structure (after edits like bar-delete): per display bar an
    `imgBar` (its original OMR bar, for the sheet image) and `mr`. None if unset."""
    ann = song_dir(name) / "annotated_grid.json"
    if not ann.exists() and grid_source(name) == "score":
        ann = song_dir(name) / "omr_grid.json"
    if ann.exists():
        try:
            d = json.loads(ann.read_text(encoding="utf-8"))
            b = d.get("bars")
            return b if isinstance(b, list) and b else None
        except Exception:
            pass
    return None


def _bar_meta(name):
    """Yield (i, img_bar, m, ins, has_hits) per bar, honoring saved edits. Shared
    by song() and _effective_total() so the two always agree on what's 'real'."""
    grid, total = load_grid(name)
    cpb = cells_per_bar(name)
    mr, has_img = multirest_map(name)
    saved = _saved_bars(name)
    doc = _stored_doc(name) or {}
    ndr = len(grid)
    for i in range(total):
        if saved and i < len(saved):
            img_bar = int(saved[i].get("imgBar", i + 1))
            m = int(saved[i].get("mr", 0))
            ins = bool(saved[i].get("ins", False))
        else:
            img_bar, m, ins = i + 1, mr.get(i + 1, 0), False
        m = m if m > 1 else 0  # mr=小节跨度；旧数据/OMR 脏值 1 归一为 0
        has_hits = bool(_notation_data.stored_bar_tuplets(doc, i)) or any(
            grid[d][i * cpb + c] for d in range(ndr) for c in range(cpb)
        )
        yield i, img_bar, (img_bar in has_img), m, ins, has_hits


def _effective_total(name):
    """Real musical bar count: drops the trailing run of pure-padding bars that
    OMR over-segmentation leaves (no onsets, no sheet image, no manual mr/ins).
    Middle rest bars (with a sheet image) are kept. None if the grid can't load."""
    try:
        source = grid_source(name)
        if source == "score":
            return load_grid(name)[1]
        if source == "adt" and (song_dir(name) / "annotated_grid.json").exists():
            saved = _stored_doc(name) or {}
            # A confirmed deletion can empty the final bar. Keep it addressable for rollback.
            if "applied" in saved.get("expertDecisions", {}).values():
                return saved["total"]
        last = 0
        for i, _img_bar, has_image, m, ins, has_hits in _bar_meta(name):
            if has_hits or has_image or m or ins:
                last = i + 1
        return last
    except Exception:
        return None


@app.get("/api/song")
def song(name: str):
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    sdir = song_dir(name)
    if not (sdir / "annotated_grid.json").exists() and not (sdir / "omr_grid.json").exists():
        j = _status_snapshot(name)
        if j.get("running"):
            return JSONResponse(
                {"ok": False, "err": "processing", "processing": True, "name": name, "job": j},
                status_code=409,
            )
        if j.get("error"):
            return JSONResponse({"ok": False, "err": j["error"], "name": name, "job": j}, status_code=409)
        return JSONResponse({"ok": False, "err": "song not found", "name": name}, status_code=404)
    grid, total = load_grid(name)
    try:
        cpb = cells_per_bar(name)
    except ValueError as e:
        # The stored stride contradicts the stored meter. Refuse rather than guess a layout:
        # either guess would move the notes.
        return JSONResponse({"err": str(e)}, status_code=409)
    eff = _effective_total(name)
    if eff:
        total = eff  # hide trailing OMR padding bars
    mr, has_img = multirest_map(name)
    saved = _saved_bars(name)
    stored = _stored_doc(name)
    copied, rhythm_broken, warnings, expert = grid_review_meta(name)
    dyn_flat = _saved_dynamics(name, total)
    bars = []
    for i in range(total):
        cells = [[grid[di][i * cpb + c] for c in range(cpb)] for di in range(len(DRUMS))]
        if saved and i < len(saved):
            img_bar = int(saved[i].get("imgBar", i + 1))
            m = int(saved[i].get("mr", 0))
            ins = bool(saved[i].get("ins", False))
        else:
            img_bar, m, ins = i + 1, mr.get(i + 1, 0), False
        tups = _present_tuplets(_notation_data.stored_bar_tuplets(stored or {}, i), cpb)
        m = m if m > 1 else 0  # mr=小节跨度；旧数据/OMR 脏值 1 归一为 0
        # rhythm-broken bars: visual-copied (badge) or still-unrepaired (red
        # flag for manual review). Super-res-fixed bars aren't broken anymore.
        if saved and i < len(saved) and "rhythmBroken" in saved[i]:
            broken = bool(saved[i]["rhythmBroken"])
        else:
            broken = (img_bar in rhythm_broken) and (img_bar not in copied)
        bars.append({"bar": i + 1, "imgBar": img_bar, "img": (img_bar in has_img),
                     "mr": m, "ins": ins, "copied": img_bar in copied,
                     "rhythmBroken": broken,
                     "tuplets": tups,
                     "grid": cells})
    manifest = read_manifest(name)
    score_meta = _score_metadata(name)
    # The meter travels with the song: the default at the top level, and each bar's own meter
    # only when it differs from that default (the way drummer stores `barTimeSignatures`).
    from scripts.studio.meter import bar_meters, default_meter
    signature = default_meter(stored) if stored else [4, 4]
    meters = bar_meters(stored, total) if stored else [signature] * total
    from scripts.studio.techniques import stored_techniques
    from scripts.studio.sticking import stored_sticking
    try:
        techniques = stored_techniques(song_dir(name), saved or [], grid, DRUMS, cpb, meters)
        stickings = stored_sticking(song_dir(name), saved or [], grid, DRUMS, cpb, meters, techniques)
        source_tempo = _stored_source_tempo(name, stored)
    except ValueError as e:
        return JSONResponse({"err": str(e)}, status_code=409)
    for i, entry in enumerate(bars):
        if meters[i] != signature:
            entry["meter"] = list(meters[i])
        if i < len(techniques):
            entry["cellTechniques"] = techniques[i]
        if i < len(stickings) and stickings[i]:
            entry["sticking"] = stickings[i]
    source = grid_source(name)
    resolved_warnings = (
        list(stored["warnings"] or [])
        if stored and "warnings" in stored
        else (manifest.get("scoreWarnings", []) if source == "score" else warnings)
    )
    return {"name": name, "total": total, "drums": DRUMS, "bars": bars,
            "timeSignature": signature,
            "dynamics": dyn_flat,
            "grooveFeel": _groove_feel(name),
            "source": source, "warnings": resolved_warnings,
            **({"expertReview": expert, "expertDecisions": (stored or {}).get("expertDecisions", {})}
               if expert and source == "adt" else {}),
            **({"machineReview": machine} if source == "adt" and (machine := _machine_changes(name)) else {}),
            "cellsPerBar": cpb, "hasAudio": has_audio(name),
            "hasVideo": root_video(name).is_file(),
            "copiedCount": len(copied),
            "transcribedAt": manifest.get("transcribedAt"),
            "tempo": get_tempo(name), "barBpm": _bar_bpm(name),
            "trimToDrums": bool(manifest.get("trimToDrums", False)),
            "systemBreaks": _system_breaks(name),
            "sectionMarks": _section_marks(name),
            "layerReview": _layer_review((stored or {}).get("layerReview")),
            "audioReview": _audio_review((stored or {}).get("audioReview")),
            "loopRange": stored.get("loopRange") if stored else None,
            "sourceTempo": source_tempo,
            "removeDrumsFromBgm": bool(stored.get("removeDrumsFromBgm", False)) if stored else False,
            **score_meta}


@app.get("/api/export-gp5")
def export_gp5_ep(name: str):
    """Export the song grid as a native Guitar Pro 5 drum track."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    try:
        from export_gp5 import export_gp5 as _export
        out = _export(name, root=ROOT)
    except FileNotFoundError as e:
        return JSONResponse({"err": str(e)}, status_code=404)
    except ValueError as e:
        # The score has something GP5 cannot carry without loss (an unrepresentable position, a
        # name outside the format's legacy text encoding). Refuse rather than approximate.
        return JSONResponse({"err": str(e)}, status_code=409)
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"err": str(e)}, status_code=500)
    return FileResponse(str(out), media_type="application/octet-stream",
                        filename=out.name)


@app.get("/api/export-midi")
def export_midi_ep(name: str):
    """Export the song grid as a GM drum MIDI (openable in Guitar Pro/DAWs)."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    try:
        from export_midi import export_midi as _export
        out = _export(name, root=ROOT)
    except FileNotFoundError as e:
        return JSONResponse({"err": str(e)}, status_code=404)
    except ValueError as e:
        # Same rule as /api/song and /api/convert: data the format cannot carry exactly is refused.
        return JSONResponse({"err": str(e)}, status_code=409)
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"err": str(e)}, status_code=500)
    return FileResponse(str(out), media_type="audio/midi",
                        filename=out.name)


@app.get("/api/sounds")
def sounds_list():
    """Per-drum playable sound variants (curated 8 kits + builtin + user uploads)."""
    out = {}
    for drum in SOUND_FILE:
        out[drum] = [
            {"id": vid, "origin": "user" if str(p).startswith(str(USER_SOUND_DIR))
             else "builtin"}
            for vid, p in _sound_variant_paths(drum)
        ]
    kits = [kit_id for kit_id in DRUM_KITS if (DRUM_KITS_DIR / kit_id).is_dir()]
    return {"sounds": out, "kits": kits}


@app.post("/api/sound-upload")
async def sound_upload(drum: str = Form(...), file: UploadFile = File(...),
                       name: str = Form("")):
    """Upload a custom drum sound (wav/mp3/ogg/...). Converted to mono mp3
    via ffmpeg and stored under .cache/sounds (never touches the repo).
    Returns the new variant id so the client can auto-select it."""
    drum = drum.strip()
    base = SOUND_FILE.get(drum)
    if not base:
        return JSONResponse({"ok": False, "error": "未知鼓件"}, status_code=400)
    stem = base[:-len(".mp3")]
    raw = await file.read()
    if not raw:
        return JSONResponse({"ok": False, "error": "空文件"}, status_code=400)
    if len(raw) > 30 * 1024 * 1024:
        return JSONResponse({"ok": False, "error": "文件过大（>30MB）"},
                            status_code=413)
    USER_SOUND_DIR.mkdir(parents=True, exist_ok=True)
    # 变体名：用户命名（限安全字符）或时间戳；重名时带后缀避免覆盖
    safe = re.sub(r"[^0-9A-Za-z_-]+", "-", str(name or "").strip()).strip("-")
    vid = (safe or f"u{int(time.time() * 1000)}")[:40]
    out = USER_SOUND_DIR / f"{stem}-{vid}.mp3"
    i = 1
    while out.exists():
        out = USER_SOUND_DIR / f"{stem}-{vid}-{i}.mp3"
        i += 1
    vid = out.stem[len(stem) + 1:]
    with tempfile.NamedTemporaryFile(suffix=Path(file.filename or "a").suffix
                                     or ".bin", delete=False) as tf:
        tf.write(raw)
        tmp = Path(tf.name)
    try:
        r = subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(tmp), "-vn",
             "-ac", "1", "-codec:a", "libmp3lame", "-q:a", "4", str(out)],
            cwd=ROOT, capture_output=True, text=True, timeout=120)
        if r.returncode != 0 or not out.exists():
            out.unlink(missing_ok=True)
            return JSONResponse(
                {"ok": False, "error": "音频转换失败（ffmpeg）：" +
                 (r.stderr or "")[:200]}, status_code=500)
    finally:
        tmp.unlink(missing_ok=True)
    return {"ok": True, "drum": drum, "variant": vid}


@app.get("/api/sound")
def sound(drum: str, variant: str = "", layer: str = "normal", technique: str = ""):
    req_layer = layer.strip() if layer in DRUM_LAYERS else "normal"
    req_variant = (variant or "").strip()
    kit_headers = {"Cache-Control": "public, max-age=86400"}
    if technique:
        from scripts.studio.techniques import TECHNIQUES
        spec = TECHNIQUES.get(drum, {}).get(technique)
        if spec and req_variant.startswith("kit:") and req_variant[4:] in DRUM_KITS:
            candidate = DRUM_KITS_DIR / req_variant[4:] / f"{spec[0]}.mp3"
            if candidate.is_file():
                return FileResponse(str(candidate), media_type="audio/mpeg", headers=kit_headers)
        return JSONResponse({"err": "no technique sound"}, status_code=404)
    if req_variant.startswith("kit:"):
        kit_id = req_variant[4:]
        base = SOUND_FILE.get(drum)
        if kit_id in DRUM_KITS and base:
            stem = base[:-len(".mp3")]
            kit_dir = DRUM_KITS_DIR / kit_id
            candidate = kit_dir / f"{stem}-{req_layer}.mp3"
            if not candidate.is_file():
                candidate = kit_dir / f"{stem}-normal.mp3"
            if candidate.is_file():
                return FileResponse(str(candidate), media_type="audio/mpeg", headers=kit_headers)
        return JSONResponse({"err": "no sound"}, status_code=404)

    for vid, p in _sound_variant_paths(drum):
        if vid == req_variant:
            if p.exists():
                return FileResponse(str(p), media_type="audio/mpeg")
            break
    return JSONResponse({"err": "no sound"}, status_code=404)


@app.get("/api/audio")
def audio(name: str):
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    mp3 = audio_mp3(name)
    if not mp3.exists():
        src = root_video(name)
        if src.exists():
            extract_audio(name, src)
    if mp3.exists():
        return FileResponse(str(mp3), media_type="audio/mpeg")
    return JSONResponse({"err": "no audio"}, status_code=404)


@app.get("/api/video")
def video(name: str, request: Request):
    """Stream the song's source mp4 for the bar video preview. Range-aware
    (206 partial content) so <video> can seek to a bar's timestamp without
    downloading the whole file first."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    p = root_video(name)
    if not p.exists():
        return JSONResponse({"err": "no video"}, status_code=404)
    size = p.stat().st_size
    range_hdr = request.headers.get("range")
    m = re.match(r"bytes=(\d*)-(\d*)", range_hdr or "")
    if m and (m.group(1) or m.group(2)):
        start = int(m.group(1) or 0)
        end = int(m.group(2)) if m.group(2) else size - 1
        end = min(end, size - 1)
        if start >= size or start > end:
            return Response(status_code=416,
                            headers={"Content-Range": f"bytes */{size}"})
        with open(p, "rb") as fh:
            fh.seek(start)
            chunk = fh.read(end - start + 1)
        return Response(content=chunk, status_code=206, media_type="video/mp4",
                        headers={"Content-Range": f"bytes {start}-{end}/{size}",
                                 "Accept-Ranges": "bytes"})
    return FileResponse(str(p), media_type="video/mp4",
                        headers={"Accept-Ranges": "bytes"})


# --- isolated drum-stem playback (Demucs + Jarredou MDX23C) ------------------
STEM_LABELS = ["kick", "snare", "toms", "hh", "ride", "crash"]
_JARREDOU_COMPLETE_MARKER = ".jarredou-complete"


def drum_kit_dir(name):
    return song_dir(name) / "drum_kit"


def _adt_stem_dirs(name):
    """Cached stem directories produced by the ADT pipeline for a song."""
    stems_root = ROOT / ".cache" / "adt_studio" / name / "stems"
    if not stems_root.is_dir():
        return []
    return [d for d in sorted(stems_root.iterdir()) if d.is_dir()]


def _drums_wav_path(name):
    """Return music/<name>/drums.wav, or fall back to cached ADT drums.wav."""
    primary = song_dir(name) / "drums.wav"
    if primary.exists():
        return primary
    for sdir in _adt_stem_dirs(name):
        cand = sdir / "drums.wav"
        if cand.exists():
            return cand
    return None


def _no_drums_wav_path(name):
    """Return music/<name>/no_drums.wav, or fall back to cached ADT no_drums.wav."""
    primary = song_dir(name) / "no_drums.wav"
    if primary.exists():
        return primary
    for sdir in _adt_stem_dirs(name):
        cand = sdir / "no_drums.wav"
        if cand.exists():
            return cand
    return None


def _ensure_no_drums_mp3(name):
    """Return a cached MP3 encode of no_drums.wav for compact DMO export, or None."""
    wav = _no_drums_wav_path(name)
    if wav is None or not wav.exists():
        return None
    out = song_dir(name) / "no_drums.mp3"
    try:
        if out.exists() and out.stat().st_mtime >= wav.stat().st_mtime and out.stat().st_size > 128:
            return out
    except OSError:
        pass
    import imageio_ffmpeg
    ffmpeg = shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()
    tmp = out.with_name(out.name + ".tmp")
    try:
        proc = subprocess.run(
            [ffmpeg, "-v", "error", "-y", "-i", str(wav), "-vn",
             "-acodec", "libmp3lame", "-q:a", "4", str(tmp)],
            capture_output=True,
            timeout=120,
        )
        if proc.returncode == 0 and tmp.exists() and tmp.stat().st_size > 128:
            os.replace(tmp, out)
            return out
    except (OSError, subprocess.TimeoutExpired):
        pass
    finally:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
    return None


def stem_wav(name, label):
    """Resolve the Jarredou output wav for one stem label. The audio-separator
    package names files '<input-stem>_(<label>)_MDX23C-DrumSep-aufr33-jarredou.wav';
    the input stem is 'drums' so the prefix is 'drums_'."""
    dirs = [drum_kit_dir(name), *(sdir / "drum_kit" for sdir in _adt_stem_dirs(name))]
    for kit in dirs:
        if not kit.exists():
            continue
        matches = list(kit.glob(f"*({label})_*.wav"))
        if matches:
            return matches[0]
    return None


def _compute_peak_envelope(wav_path: Path, bins_per_sec: int):
    """Downsample a wav file into uint8 peak bins for offset alignment."""
    import numpy as np
    import soundfile as sf
    with sf.SoundFile(str(wav_path)) as f:
        sr = f.samplerate
        total_frames = len(f)
        if sr <= 0 or total_frames <= 0:
            return b"", 0.0
        duration = total_frames / sr
        n_bins = max(1, int(round(duration * bins_per_sec)))
        data = f.read(dtype="float32", always_2d=True)
    mono = np.max(np.abs(data), axis=1)
    edges = np.linspace(0, len(mono), n_bins + 1, dtype=np.int64)
    peaks = np.zeros(n_bins, dtype=np.float32)
    for i in range(n_bins):
        a, b = edges[i], edges[i + 1]
        if b > a:
            peaks[i] = float(np.max(mono[a:b]))
    max_peak = float(np.max(peaks)) if len(peaks) else 0.0
    if max_peak > 1e-6:
        peaks = np.clip(peaks / max_peak, 0.0, 1.0)
    return (peaks * 255.0).round().astype(np.uint8).tobytes(), duration


def _extract_subprocess_error(raw: str, fallback: str) -> str:
    lines = [line.strip() for line in (raw or "").splitlines() if line.strip()]
    # Skip tqdm progress updates when picking a human-readable error tail.
    filtered = [
        line for line in lines
        if "it/s]" not in line and "s/it]" not in line and "iB/s]" not in line
    ]
    return filtered[-1] if filtered else (lines[-1] if lines else fallback)


def _stem_compute_device() -> str:
    try:
        from drummer_adt.separate_drums import _pick_device
        return _pick_device()
    except Exception:
        return "cpu"


def _run_stem_subprocess(module, args, *, name, ctrl, model_dir):
    """Run heavy drum separation in a cancellable subprocess so memory is freed on exit."""
    sidecar_src = str(CODE_ROOT / "sidecar" / "src")
    existing_pp = os.environ.get("PYTHONPATH", "")
    pp_parts = [sidecar_src] + ([existing_pp] if existing_pp else [])
    sub_env = {
        "PYTHONPATH": os.pathsep.join(pp_parts),
        "AUDIO_SEPARATOR_MODEL_DIR": model_dir,
    }
    if _stem_compute_device() == "cpu" and not os.environ.get("DRUMAIO_CPU_THREADS", "").strip():
        cap = str(max(1, min(8, (os.cpu_count() or 1) // 2)))
        sub_env.setdefault("OMP_NUM_THREADS", cap)
        sub_env.setdefault("MKL_NUM_THREADS", cap)
        sub_env.setdefault("OPENBLAS_NUM_THREADS", cap)
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8", errors="replace") as err_file:
        try:
            _run_cancellable_subprocess(
                [PY, "-m", module, *[str(a) for a in args]],
                name=name,
                ctrl=ctrl,
                env=sub_env,
                stderr=err_file,
                check=True,
            )
        except subprocess.CalledProcessError as exc:
            err_file.seek(0)
            detail = _extract_subprocess_error(err_file.read(), f"{module} failed (exit {exc.returncode})")
            raise RuntimeError(detail) from exc


def _separate_stems_thread(name, drums_only=False, ctrl=None, demucs_only=False):
    """Background: Demucs drum separation -> Jarredou 6-stem split. Reports
    progress via set_status so pollJob can show it. Output wavs land in
    music/<name>/drum_kit/ (per the feature spec — stems live beside the song).
    drums_only stops after Demucs (the full separated drum track listeners
    asked for) and skips the slower Jarredou kit split."""
    active = ctrl
    try:
        check_job_cancelled(name, active)
        set_status(name, "分离鼓件：提取鼓轨（Demucs）", 5)
        # audio-separator's default model_file_dir is "/tmp/audio-separator-models/",
        # which on Windows resolves to a drive-relative C:\tmp\... that may differ
        # from the system temp where models actually get cached. Pin it to the
        # real system temp so a downloaded Jarredou model is reused, not re-fetched.
        import tempfile as _tempfile
        _model_dir = str(Path(_tempfile.gettempdir()) / "audio-separator-models")
        Path(_model_dir).mkdir(parents=True, exist_ok=True)
        os.environ["AUDIO_SEPARATOR_MODEL_DIR"] = _model_dir

        sdir = song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        drums_wav = sdir / "drums.wav"
        no_drums_wav = sdir / "no_drums.wav"
        need_demucs = not drums_wav.exists() or (demucs_only and not no_drums_wav.exists())
        if need_demucs:
            src = audio_mp3(name)
            if not src.exists():
                set_status(name, "失败：缺少音频", 0, error="no audio")
                return
            _run_stem_subprocess(
                "drummer_adt.separate_drums",
                [src.resolve(), drums_wav.resolve(), "--no-drums-output", no_drums_wav.resolve()],
                name=name,
                ctrl=active,
                model_dir=_model_dir,
            )

        check_job_cancelled(name, active)
        if drums_only or demucs_only:
            try:
                _load_or_compute_stem_waveforms(name, 200)
            except Exception:
                pass
            set_status(name, "完成", 100)
            return
        set_status(name, "分离鼓件：拆分各部件（Jarredou）", 50)
        kit = drum_kit_dir(name)
        kit.mkdir(parents=True, exist_ok=True)
        # cache-guard: a complete kit is never re-split
        marker = kit / _JARREDOU_COMPLETE_MARKER
        if marker.exists() and all(stem_wav(name, l) for l in STEM_LABELS):
            try:
                _load_or_compute_stem_waveforms(name, 200)
            except Exception:
                pass
            set_status(name, "完成", 100)
            return
        marker.unlink(missing_ok=True)
        _run_stem_subprocess(
            "drummer_adt.separate_drum_kit",
            [drums_wav.resolve(), kit.resolve()],
            name=name,
            ctrl=active,
            model_dir=_model_dir,
        )
        check_job_cancelled(name, active)
        marker.touch()
        try:
            _load_or_compute_stem_waveforms(name, 200)
        except Exception:
            pass
        set_status(name, "完成", 100)
    except JobCancelled:
        _drop_job(name)
    except Exception as e:  # noqa: BLE001
        set_status(name, "分离失败", 0, error=str(e))
    finally:
        if active is not None:
            _end_job(name, active)


@app.get("/api/stem-status")
def stem_status(name: str):
    """Which stem wavs are already cached for this song. 'drums' and 'no_drums'
    are produced by Demucs in a single pass alongside the six Jarredou kit stems."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    have = [l for l in STEM_LABELS if stem_wav(name, l)]
    if _drums_wav_path(name) is not None:
        have.append("drums")
    if _no_drums_wav_path(name) is not None:
        have.append("no_drums")
    return {"name": name, "stems": have,
            "complete": len([l for l in have if l in STEM_LABELS]) == len(STEM_LABELS)}


def _stem_waveforms_cache_path(name: str, bins_per_sec: int) -> Path:
    return song_dir(name) / f"stem_waveforms_{int(bins_per_sec)}.json"


def _load_or_compute_stem_waveforms(name: str, bins_per_sec: int = 200) -> dict:
    cache_path = _stem_waveforms_cache_path(name, bins_per_sec)
    cached = {}
    if cache_path.exists():
        try:
            loaded = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and loaded.get("binsPerSecond") == bins_per_sec:
                cached = loaded
        except Exception:
            cached = {}

    cached_stems = cached.get("stems") if isinstance(cached.get("stems"), dict) else {}
    cached_durations = cached.get("durations") if isinstance(cached.get("durations"), dict) else {}
    cached_meta = cached.get("meta") if isinstance(cached.get("meta"), dict) else {}

    stems: dict[str, str] = {}
    durations: dict[str, float] = {}
    meta: dict[str, list] = {}
    dirty = False

    for label in (*STEM_LABELS, "drums"):
        wav = _drums_wav_path(name) if label == "drums" else stem_wav(name, label)
        if not wav or not wav.exists():
            if label in cached_stems:
                dirty = True
            continue
        try:
            st = wav.stat()
            sig = [str(wav.resolve()), int(st.st_size), int(st.st_mtime_ns)]
        except OSError:
            continue
        prev_sig = cached_meta.get(label)
        if (
            prev_sig == sig
            and isinstance(cached_stems.get(label), str)
            and label in cached_durations
        ):
            stems[label] = cached_stems[label]
            durations[label] = float(cached_durations[label] or 0.0)
            meta[label] = sig
            continue
        try:
            env, dur = _compute_peak_envelope(wav, bins_per_sec)
        except Exception:
            continue
        stems[label] = base64.b64encode(env).decode("ascii")
        durations[label] = float(dur)
        meta[label] = sig
        dirty = True

    if set(cached_stems.keys()) != set(stems.keys()):
        dirty = True

    duration = max(durations.values(), default=0.0)
    complete = all(label in stems for label in STEM_LABELS)

    if dirty and stems and song_dir(name).exists():
        payload = {
            "name": name,
            "binsPerSecond": bins_per_sec,
            "duration": duration,
            "complete": complete,
            "stems": stems,
            "durations": durations,
            "meta": meta,
        }
        tmp_path = cache_path.with_suffix(".json.tmp")
        try:
            tmp_path.write_text(json.dumps(payload), encoding="utf-8")
            os.replace(tmp_path, cache_path)
        except Exception:
            tmp_path.unlink(missing_ok=True)

    return {
        "name": name,
        "binsPerSecond": bins_per_sec,
        "duration": duration,
        "complete": complete,
        "stems": stems,
    }


@app.get("/api/stem-waveforms")
def stem_waveforms(name: str, rate: int = 200):
    """Return base64-encoded uint8 peak envelopes for cached drum stems."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    bins_per_sec = max(50, min(500, int(rate or 200)))
    return _load_or_compute_stem_waveforms(name, bins_per_sec)


@app.post("/api/separate-stems")
async def separate_stems(req: Request):
    """Trigger (idempotent) stem separation. Returns immediately; the frontend
    polls /api/status for progress. {"stem": "drums"} or {"stem": "no_drums"}
    runs only the Demucs pass (producing both drums.wav and no_drums.wav),
    skipping the slower Jarredou 6-stem drum-kit split."""
    d = await req.json()
    name = valid_name(str(d.get("name") or "").strip())
    req_stem = str(d.get("stem") or "").strip().lower()
    drums_only = req_stem == "drums"
    no_drums_only = req_stem == "no_drums"
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    if not audio_mp3(name).exists() and not root_video(name).exists():
        return JSONResponse({"ok": False, "error": "缺少音频/视频"}, status_code=404)
    with LOCK:
        job = JOBS.get(name, {})
        if job.get("pct", 100) < 100 and not job.get("error"):
            return JSONResponse({"ok": False, "error": "该歌曲已有任务进行中"},
                                status_code=409)
    # if already complete, nothing to do
    if drums_only:
        if _drums_wav_path(name) is not None:
            return {"ok": True, "name": name, "cached": True}
    elif no_drums_only:
        if _no_drums_wav_path(name) is not None:
            return {"ok": True, "name": name, "cached": True}
    elif all(stem_wav(name, l) for l in STEM_LABELS):
        return {"ok": True, "name": name, "cached": True}
    ctrl = _begin_job(name)
    set_status(name, "排队中（分轨分离）", 1)
    threading.Thread(target=_separate_stems_thread, args=(name, drums_only, ctrl, no_drums_only),
                     daemon=True).start()
    return {"ok": True, "name": name, "cached": False}


@app.get("/api/stem")
def stem(name: str, stem: str):
    """Stream one isolated stem wav (drums, no_drums, or one of the 6 kit stems)."""
    name = valid_name(name)
    stem = (stem or "").strip().lower()
    if not name or (stem not in ("drums", "no_drums") and stem not in STEM_LABELS):
        return JSONResponse({"err": "bad request"}, status_code=400)
    if stem == "drums":
        wav = _drums_wav_path(name)
    elif stem == "no_drums":
        wav = _no_drums_wav_path(name)
    else:
        wav = stem_wav(name, stem)
    if wav and wav.exists():
        return FileResponse(str(wav), media_type="audio/wav")
    return JSONResponse({"err": "stem not found (POST /api/separate-stems first)"},
                        status_code=404)


@app.get("/api/consensus")
def consensus(name: str):
    """Structural-consensus review for the CURRENT grid: groove clusters,
    near-unanimous fill/prune suggestions, and the contested cells a human
    should actually look at (with firing-bar evidence). Empirically (see
    openspec 2026-06-12-consensus-adjudication) auto-applying beyond the
    near-unanimous suggestions cannot gain accuracy — the value is review
    FOCUS: ~20-50 cells instead of every cell."""
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    try:
        grid, total = load_grid(name)
    except Exception:
        return JSONResponse({"err": "no grid"}, status_code=404)
    eff = _effective_total(name)
    if eff:
        total = eff
    from drummer_adt.consensus import consensus_review
    cpb = cells_per_bar(name)
    g01 = [[1 if v else 0 for v in row[: total * cpb]] for row in grid]
    review = consensus_review(g01, DRUMS, cpb, total)
    return {"name": name, "total": total, **review}


@app.get("/api/detect-tempo")
def detect_tempo(name: str):
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    detect_beats(name)            # runs/caches the ADT tracker (slow first time)
    return get_tempo(name)


@app.get("/api/img")
def img(name: str, bar: int):
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    d = "bars"
    p = ROOT / "music" / name / d / f"bar{int(bar):03d}.png"
    if p.exists():
        return FileResponse(str(p))
    return JSONResponse({"err": "no image"}, status_code=404)


@app.get("/api/fullscore")
def fullscore(name: str):
    name = valid_name(name)
    if not name:
        return JSONResponse({"err": "bad name"}, status_code=400)
    p = build_full_score(name)
    if p and p.exists():
        return FileResponse(str(p))
    return JSONResponse({"err": "no full score"}, status_code=404)


_tuplet_span = _notation_data.tuplet_span
_normalize_tuplet_beats = _notation_data.normalize_tuplet_beats
_present_tuplets = _notation_data.present_tuplets
_normalize_dynamics = _notation_data.normalize_dynamics
_present_dynamics = _notation_data.present_dynamics
_bar_tuplets_export = _notation_data.bar_tuplets_export
_normalize_system_breaks = _notation_data.normalize_system_breaks


def _saved_dynamics(name, total_bars):
    """Flat dynamics overlays for a song: top-level annotated 'dynamics',
    with legacy per-bar bars[].dynamics migrated in when absent."""
    cpb = cells_per_bar(name)
    ann = song_dir(name) / "annotated_grid.json"
    if not ann.exists() and grid_source(name) == "score":
        ann = song_dir(name) / "omr_grid.json"
    if not ann.exists():
        return []
    try:
        d = json.loads(ann.read_text(encoding="utf-8"))
    except Exception:
        return []
    flat = d.get("dynamics")
    if isinstance(flat, list) and flat:
        return _present_dynamics(flat, total_bars, cpb)
    out = []
    for bi, b in enumerate(d.get("bars") or []):
        if not isinstance(b, dict):
            continue
        for e in _present_dynamics(b.get("dynamics") or [], 1, cpb):
            out.append({**e, "start": bi * cpb + e["start"]})
    out.sort(key=lambda x: x["start"])
    return out


def _system_breaks(name):
    ann = song_dir(name) / "annotated_grid.json"
    if not ann.exists() and grid_source(name) == "score":
        ann = song_dir(name) / "omr_grid.json"
    if ann.exists():
        try:
            return _normalize_system_breaks(
                json.loads(ann.read_text(encoding="utf-8")).get("systemBreaks"))
        except Exception:
            pass
    return []


def _layer_review(value):
    """Which transcription layers the user finished, each with a fingerprint of the notes at that time."""
    layers = ("skeleton", "timeline", "fills", "ornaments", "dynamics")
    return {k: value[k][:64] for k in layers if isinstance(value.get(k), str) and value[k]} if isinstance(value, dict) else {}


def _machine_changes(name):
    """What the machine level changed at import. Kept beside the original so it can be reviewed or taken back."""
    try:
        return json.loads((song_dir(name) / "omr_grid.json").read_text(encoding="utf-8")).get("machineReview")
    except (OSError, ValueError):
        return None


VERSIONS = ("before-arrange", "arrange", "before-detail", "detail")


def _transcription_id(name):
    """Identifies the notes a song was imported with, so a version never comes back over a different transcription."""
    try:
        doc = json.loads((song_dir(name) / "omr_grid.json").read_text(encoding="utf-8"))
        return hashlib.sha256(json.dumps([doc.get("grid"), doc.get("barTuplets")], sort_keys=True).encode()).hexdigest()
    except (OSError, ValueError, AttributeError):
        return ""


def _read_version(name, path):
    """The score kept in a version file, or None when it is missing, damaged or from an earlier transcription."""
    try:
        kept = json.loads(path.read_text(encoding="utf-8"))
        return kept["score"] if kept["versionOf"] == _transcription_id(name) else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


@app.get("/api/versions")
def list_versions(name: str):
    name = valid_name(name)
    if not name:
        return JSONResponse({"error": "名称不合法"}, status_code=400)
    found = [(v, song_dir(name) / "versions" / f"{v}.json") for v in VERSIONS]
    listed = [(v, p) for v, p in found if _read_version(name, p)]
    if _previous_score(name):
        listed.append(("previous", _previous_score_path(name)))
    return {"versions": [{"version": v, "savedAt": int(p.stat().st_mtime * 1000)} for v, p in listed]}


@app.post("/api/swap-previous-score")
async def swap_previous_score(req: Request):
    """Bring back the score from before the last recognition. The current one takes its place, so nothing is lost."""
    from scripts.omr_studio_import import IMPORT_LOCK, ImportFailure, assert_available, atomic_write, encoded
    name = valid_name((await req.json()).get("name"))
    if not name:
        return JSONResponse({"error": "名称不合法"}, status_code=400)
    with IMPORT_LOCK:
        try:
            assert_available(sys.modules[__name__], name)
        except ImportFailure as exc:
            return JSONResponse({"error": str(exc)}, status_code=409)
        previous = _previous_score(name)
        if previous is None:
            return JSONResponse({"error": "没有上一份鼓谱 / No previous score"}, status_code=404)
        current = _score_state(name)
        try:
            _apply_score_state(name, previous)
            atomic_write(_previous_score_path(name), encoded(current))
        except OSError as exc:
            _apply_score_state(name, current)
            return JSONResponse({"error": str(exc)}, status_code=500)
    return {"ok": True}


@app.post("/api/versions")
async def change_version(req: Request):
    """Keep or bring back the saved score around an Agent pass."""
    d = await req.json()
    name, version, action = valid_name(d.get("name")), d.get("version"), d.get("action")
    if not name or version not in VERSIONS or action not in ("save", "restore"):
        return JSONResponse({"error": "Invalid version request"}, status_code=400)
    from scripts.omr_studio_import import atomic_write, encoded
    current, kept = song_dir(name) / "annotated_grid.json", song_dir(name) / "versions" / f"{version}.json"
    if action == "save":
        if not current.is_file():
            return JSONResponse({"error": "请先保存曲谱 / Save the score first"}, status_code=409)
        kept.parent.mkdir(exist_ok=True)
        atomic_write(kept, encoded({"versionOf": _transcription_id(name), "score": json.loads(current.read_text(encoding="utf-8"))}))
    else:
        score = _read_version(name, kept)
        if score is None:
            return JSONResponse({"error": "没有这个版本 / No such version"}, status_code=404)
        atomic_write(current, encoded(score))
    return {"ok": True, "version": version}


def _audio_review(value):
    """Reports the user listened to and rejected, such as ``missing:Snare:7:9``. They are not raised again."""
    if not isinstance(value, dict):
        return {}
    return {k: v for k, v in list(value.items())[:20000]
            if v in ("kept", "agent") and isinstance(k, str) and re.fullmatch(r"(missing|extra):[A-Za-z0-9 -]{2,20}:\d{1,4}:\d{1,2}", k)}


_LISTENER_LOCK = threading.Lock()


def _listen_again(drums_wav):
    """Strokes the ADTOF model hears in the drum stem, by family. It cannot tell crash from ride."""
    import pretty_midi
    from drummer_adt.transcribe_drums import transcribe_drum_stem
    names = {35: "kick", 38: "snare", 47: "toms", 42: "hh"}
    with tempfile.TemporaryDirectory(prefix="listen-") as td:
        midi = Path(td) / "drums.mid"
        transcribe_drum_stem(drums_wav, midi)
        out = {}
        for instrument in pretty_midi.PrettyMIDI(str(midi)).instruments:
            for note in instrument.notes:
                if note.pitch in names:
                    out.setdefault(names[note.pitch], []).append(round(float(note.start), 4))
    return {k: sorted(v) for k, v in out.items()}


def second_listener(name):
    """Cached second opinion for a song, or None when the model or the stem is not available."""
    wav = _drums_wav_path(name)
    if wav is None:
        return None
    stamp = [wav.stat().st_size, wav.stat().st_mtime_ns]
    cache = song_dir(name) / "listener.json"
    with _LISTENER_LOCK:
        try:
            saved = json.loads(cache.read_text(encoding="utf-8"))
            if saved["stamp"] == stamp:
                return saved["heard"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        try:
            heard = _listen_again(wav)
        except Exception as exc:  # The comparison is complete without it.
            _log_event("second-listener-unavailable", name=name, error=type(exc).__name__)
            return None
        from scripts.omr_studio_import import atomic_write, encoded
        atomic_write(cache, encoded({"stamp": stamp, "heard": heard}))
        return heard


_LISTENING = {}


def second_opinion(name, wait=8.0):
    """``(heard, pending)``. Loading the model can take a minute in a new environment, so never wait for it."""
    with LOCK:
        job = _LISTENING.get(name)
        if job is None:
            job = _LISTENING[name] = {"done": threading.Event(), "heard": None}

            def listen():
                try:
                    job["heard"] = second_listener(name)
                finally:
                    with LOCK:
                        _LISTENING.pop(name, None)
                    job["done"].set()
            threading.Thread(target=listen, daemon=True).start()
    finished = job["done"].wait(wait)
    return (job["heard"], False) if finished else (None, True)


def _section_marks(name):
    doc = _stored_doc(name) or {}
    try:
        return _notation_data.normalize_section_marks(doc.get("sectionMarks"), int(doc.get("total") or 0))
    except (TypeError, ValueError):
        return {}


def _normalize_groove_feel(value):
    if value is None or value == "":
        return "straight"
    if value in ("straight", "shuffle-8"):
        return value
    raise ValueError(f"Unsupported grooveFeel: {value}")


def _groove_feel(name):
    for cand in (song_dir(name) / "annotated_grid.json", song_dir(name) / "omr_grid.json"):
        if not cand.exists():
            continue
        try:
            v = json.loads(cand.read_text(encoding="utf-8")).get("grooveFeel")
            if v in ("straight", "shuffle-8"):
                return v
        except Exception:
            pass
    return "straight"


_UNSET_SOURCE_TEMPO = object()


def _write_annotated(name, grid, total, bpm=None, offsetMs=None, ts=None, barBpm=None,
                     bars=None, dynamics=None, subtitle=None, author=None,
                     score_title=None, system_breaks=None, groove_feel=None, meter=None, loop_range=None,
                     source_tempo=_UNSET_SOURCE_TEMPO, warnings=None, remove_drums_from_bgm=None,
                     expert_decisions=None, section_marks=None, layer_review=None, audio_review=None):
    from scripts.studio.meter import bar_widths, checked_meter, grid_stride
    # The meter decides the grid stride: `ts` alone still means an x/4 meter, so older clients
    # keep working, while `meter` carries the note value (6/8 stays 6/8).
    if ts is not None and (type(ts) is not int or not 1 <= ts <= 16):
        raise ValueError("拍号不合法 / invalid time signature")
    base = checked_meter(meter, "拍号 / time signature") if meter is not None else [int(ts or 4), 4]
    if ts is not None and base[0] != ts:
        raise ValueError("拍号不一致 / ts and timeSignature disagree")
    if type(total) is not int or total < 1:
        raise ValueError("网格小节数或鼓件数量不合法")
    # Every bar's meter: its own override, else the score default. Everything else derives from it.
    overrides = [(bi, checked_meter(b.get("meter"), f"bar {bi + 1} meter"))
                 for bi, b in enumerate(bars or []) if isinstance(b, dict) and b.get("meter") is not None]
    meters = [base] * total
    for bi, override in overrides:
        if bi >= total:
            raise ValueError(f"bar {bi + 1} meter: no such bar")
        meters[bi] = override
    widths = bar_widths(meters)
    # `cellsPerBar` is derived, never trusted: it is always exactly the widest bar.
    cpb = grid_stride(meters)
    if len(grid) != len(DRUMS):
        raise ValueError("网格小节数或鼓件数量不合法")
    if any(len(row) != total * cpb or any(type(v) is not int or not 0 <= v <= 14 for v in row) for row in grid):
        raise ValueError("网格长度或音符状态不合法")
    # A padded column is not part of the bar, so a note there has nowhere to exist.
    for bi, width in enumerate(widths):
        if any(any(row[bi * cpb + c] for c in range(width, cpb)) for row in grid):
            raise ValueError(f"第 {bi + 1} 小节的拍号为 {meters[bi][0]}/{meters[bi][1]}，"
                             f"该小节只有 {width} 格，填充格内不能有音符 / "
                             f"bar {bi + 1} is {meters[bi][0]}/{meters[bi][1]} and holds {width} cells")
    from scripts.performance import song_performance, validate_performance, has_advanced_performance
    from scripts.studio.meter import bar_meters, quarter_notes_per_bar
    performance = song_performance(song_dir(name))
    previous = song_dir(name) / "annotated_grid.json"
    if has_advanced_performance(performance) and previous.exists():
        original = json.loads(previous.read_text(encoding="utf-8"))
        was = bar_meters(original, original.get("total"))
        # The grid editor can neither draw nor play advanced attacks, so a structural edit that
        # would leave one outside its bar is refused before anything is written. A bar only puts
        # an attack at risk when it gets shorter than that attack's position: narrowing a bar that
        # holds no such attack, and widening any bar, are safe and allowed.
        from fractions import Fraction

        def cropped(event):
            bar, q = event.get("bar"), event.get("q")
            if type(bar) is not int or not 0 <= bar < min(total, len(was)) or not isinstance(q, str):
                return False
            try:
                n, d = map(int, q.split("/"))
                at = Fraction(n, d)
            except (ValueError, ZeroDivisionError):
                return False
            return at < quarter_notes_per_bar(was[bar]) and at >= quarter_notes_per_bar(meters[bar])
        events = performance.get("events") if isinstance(performance, dict) else None
        if total != original.get("total") or any(
                cropped(event) for event in (events if isinstance(events, list) else [])
                if isinstance(event, dict)):
            raise ValueError("高级演奏数据已保留；当前编辑器不支持缩小此谱的小节结构或拍号 / Advanced performance: structural edits that shorten a bar require a compatible editor")
    # Each attack is checked against the real length of the bar it is in, not just the default
    # meter, so narrowing one bar cannot leave an attack outside its bar.
    validate_performance(performance, total, base, bar_meters=meters)
    ann = song_dir(name) / "annotated_grid.json"
    payload = {"grid": grid, "total": total, "drums": DRUMS,
               "savedAt": int(time.time() * 1000), "cellsPerBar": cpb}
    from scripts.studio.source_tempo import checked_source_tempo
    if source_tempo is _UNSET_SOURCE_TEMPO:
        source_tempo = _stored_source_tempo(name, _stored_doc(name))
    payload["sourceTempo"] = checked_source_tempo(source_tempo, total)
    if performance is not None:
        payload["performance"] = performance
    if bpm:
        payload["bpm"] = _round_bpm(bpm)
    if offsetMs is not None:
        payload["offsetMs"] = int(offsetMs)
    if ts:
        payload["ts"] = int(ts)
    # Written only when the client stated a note value, so an x/4 save keeps its old shape.
    if meter is not None:
        payload["timeSignature"] = base
    if barBpm:
        payload["barBpm"] = {str(int(k)): _round_bpm(v) for k, v in barBpm.items()}
    # 力度渐变：全局扁平（可跨小节）。旧客户端把每小节 dynamics 挂在
    # bars 条目里 —— 拼接迁移成扁平后再入库
    flat = list(_normalize_dynamics(dynamics or [], total, cpb))
    from scripts.studio.techniques import stored_techniques, validate_local_techniques
    from scripts.studio.sticking import validate_local_sticking
    if not any("cellTechniques" in b for b in (bars or [])):
        previous_doc = _stored_doc(name)
        if previous_doc and stored_techniques(song_dir(name), previous_doc.get("bars") or [],
                                             grid, DRUMS, cpb, meters):
            raise ValueError("The score has cell techniques; refresh the editor before saving")
    if bars:
        norm_bars = []
        for bi, b in enumerate(bars):
            entry = {"imgBar": int(b.get("imgBar", 0) or 0),
                     "mr": int(b.get("mr", 0)), "ins": bool(b.get("ins", False))}
            # A bar's own meter is kept only when it differs from the score default, the way
            # drummer stores `barTimeSignatures`.
            if bi < total and meters[bi] != base:
                entry["meter"] = list(meters[bi])
            width = widths[bi] if bi < total else 0
            tups = _normalize_tuplet_beats(b.get("tuplets"), grid, bar_index=bi, cpb=cpb, width=width)
            # mr = 小节跨度（>1 = 一卡跨多小节），跨小节卡无法承载 16-cell
            # 连音范围；旧数据的 mr=1 等于普通小节，归一为 0 后不冲突
            entry["mr"] = int(entry["mr"]) if int(entry["mr"]) > 1 else 0
            if tups and entry["mr"]:
                raise ValueError(f"bar {bi + 1}: tuplets conflict with multi-rest")
            if tups:
                entry["tuplets"] = tups
            if "cellTechniques" in b:
                entry["cellTechniques"] = validate_local_techniques(b["cellTechniques"], grid, DRUMS,
                                                                    bi, cpb, width)
            # An empty map is a decision to clear, distinct from a client that does not know the field.
            if isinstance(b.get("sticking"), dict):
                valid_hands = validate_local_sticking(
                    b["sticking"], grid, DRUMS, bi, cpb, width, entry.get("cellTechniques")
                )
                entry["sticking"] = valid_hands
            if "rhythmBroken" in b:
                entry["rhythmBroken"] = bool(b.get("rhythmBroken"))
            legacy = b.get("dynamics")
            if legacy:
                for e in _normalize_dynamics(legacy, 1, cpb):
                    flat.append({**e, "start": bi * cpb + e["start"]})
            norm_bars.append(entry)
        payload["bars"] = norm_bars
    if flat:
        payload["dynamics"] = _normalize_dynamics(flat, total, cpb)
    if system_breaks:
        payload["systemBreaks"] = _normalize_system_breaks(system_breaks)
    reviewed = _layer_review(layer_review if layer_review is not None else (_stored_doc(name) or {}).get("layerReview"))
    if reviewed:
        payload["layerReview"] = reviewed
    judged = _audio_review(audio_review if audio_review is not None else (_stored_doc(name) or {}).get("audioReview"))
    if judged:
        payload["audioReview"] = judged
    marks = _notation_data.normalize_section_marks(
        section_marks if section_marks is not None else (_stored_doc(name) or {}).get("sectionMarks"), total)
    if marks:
        payload["sectionMarks"] = marks
    loop = checked_loop_range(loop_range, total)
    if loop:
        payload["loopRange"] = loop
    if warnings is not None:
        payload["warnings"] = [str(w) for w in warnings]
    prev_doc = (_stored_doc(name) or {}) if expert_decisions is None or remove_drums_from_bgm is None else {}
    if expert_decisions is None:
        expert_decisions = prev_doc.get("expertDecisions")
    if expert_decisions and grid_source(name) == "adt":
        if not isinstance(expert_decisions, dict):
            raise ValueError("Invalid expert decisions")
        review = grid_review_meta(name)[3] or {}
        allowed = {f"{c['bar']}:{c['cell']}" for c in review.get("changes", [])}
        payload["expertDecisions"] = {k: v for k, v in expert_decisions.items()
                                      if k in allowed and v in ("kept", "applied")}
    if remove_drums_from_bgm is not None:
        payload["removeDrumsFromBgm"] = bool(remove_drums_from_bgm)
    elif prev_doc.get("removeDrumsFromBgm"):
        payload["removeDrumsFromBgm"] = True
    payload["grooveFeel"] = _normalize_groove_feel(groove_feel) if groove_feel is not None else _groove_feel(name)
    payload.update(_normalize_score_metadata(subtitle, author, score_title))
    from scripts.omr_studio_import import atomic_write, encoded
    atomic_write(ann, encoded(payload))
    return ann


@app.post("/api/save")
async def save(req: Request):
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    grid = d["grid"]; total = d["total"]
    try:
        ann = _write_annotated(name, grid, total, d.get("bpm"), d.get("offsetMs"), d.get("ts"),
                               d.get("barBpm"), d.get("bars"), dynamics=d.get("dynamics"),
                               subtitle=d.get("subtitle"), author=d.get("author"),
                               score_title=d.get("scoreTitle"), system_breaks=d.get("systemBreaks"),
                               groove_feel=d.get("grooveFeel"), meter=d.get("meter"), loop_range=d.get("loopRange"),
                               source_tempo=d.get("sourceTempo", _UNSET_SOURCE_TEMPO),
                               warnings=d.get("warnings"), expert_decisions=d.get("expertDecisions"),
                               remove_drums_from_bgm=d.get("removeDrumsFromBgm"),
                               section_marks=d.get("sectionMarks"), layer_review=d.get("layerReview"),
                               audio_review=d.get("audioReview"))
    except ValueError as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=400)
    write_manifest(name, annotatedGrid=str(ann.relative_to(ROOT)), reviewStatus="in_review")
    return {"ok": True}


@app.post("/api/export")
async def export(req: Request):
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    grid = d["grid"]; total = d["total"]
    try:
        ann = _write_annotated(name, grid, total, d.get("bpm"), d.get("offsetMs"), d.get("ts"),
                               d.get("barBpm"), d.get("bars"), dynamics=d.get("dynamics"),
                               subtitle=d.get("subtitle"), author=d.get("author"),
                               score_title=d.get("scoreTitle"), system_breaks=d.get("systemBreaks"),
                               groove_feel=d.get("grooveFeel"), meter=d.get("meter"), loop_range=d.get("loopRange"),
                               source_tempo=d.get("sourceTempo", _UNSET_SOURCE_TEMPO),
                               warnings=d.get("warnings"), expert_decisions=d.get("expertDecisions"),
                               remove_drums_from_bgm=d.get("removeDrumsFromBgm"),
                               section_marks=d.get("sectionMarks"), layer_review=d.get("layerReview"),
                               audio_review=d.get("audioReview"))
        out, info = build_zip(name, grid, total,
                              bpm_override=d.get("bpm"), offset_override=d.get("offsetMs"),
                              bar_bpm=d.get("barBpm"),
                              remove_drums_bgm=d.get("removeDrumsFromBgm"))
    except ValueError as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=400)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)
    write_manifest(name, annotatedGrid=str(ann.relative_to(ROOT)),
                   reviewStatus="exported", zip=str(out.relative_to(ROOT)),
                   bpm=info["bpm"], offsetMs=info["offsetMs"])
    return {"ok": True, "path": str(out.relative_to(ROOT)), "download": "/api/document?name=" + urllib.parse.quote(name, safe=""), **info}


@app.post("/api/delete-song")
async def delete_song(req: Request):
    """Fully delete a song: video, audio, recognition outputs, human
    annotation and all per-song caches. Irreversible — the frontend asks
    for explicit confirmation before calling."""
    d = await req.json()
    name = _resolve_song_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    targets = [
        root_video(name),                        # music/<name>.mp4
        song_dir(name),                          # music/<name>/ (audio, grids, bars…)
        upload_video(name),                      # .cache/omr_uploads/<name>.mp4
        ROOT / ".cache" / "omr_uploads" / f"{name}.pdf",  # uploaded PDF source
        ROOT / ".cache" / "adt_studio" / name,   # ADT workdir (stems/midi/beats)
        ROOT / ".cache" / "omr_bars" / name,     # Audiveris row cache
        ROOT / ".cache" / "omr" / name,          # video frames
        full_score_path(name),                   # stitched full-score render
    ]
    removed, errors = [], []
    for t in targets:
        try:
            if _remove_path_with_retry(t):
                removed.append(str(t.relative_to(ROOT)))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{t.name}: {e}")
    _drop_job(name)
    with _VIDEOS_SUMMARY_LOCK:
        _VIDEOS_SUMMARY_CACHE.pop(name, None)
    if errors:
        return JSONResponse(
            {"ok": False, "error": "; ".join(errors), "removed": removed, "errors": errors},
            status_code=500,
        )
    return {"ok": True, "removed": removed, "errors": []}


@app.post("/api/rename")
async def rename_song(req: Request):
    """Rename a song: move its video, directory and every per-song cache to a
    new name. Mirrors the delete-song target list so nothing is orphaned.
    Refuses if the song is busy (processing) or the new name already exists."""
    d = await req.json()
    old = _resolve_song_name(d.get("old"))
    new = valid_name(str(d.get("new") or ""))
    has_author = "author" in d
    new_author = str(d.get("author") or "").strip()[:120] if has_author else ""
    if not old or not new:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)

    def _apply_author_metadata(target_name):
        if not has_author:
            return
        import json as _json
        sdir = song_dir(target_name)
        mpath = sdir / "omr_manifest.json"
        if mpath.exists():
            try:
                mdata = _json.loads(mpath.read_text(encoding="utf-8"))
                if new_author:
                    mdata["author"] = new_author
                else:
                    mdata.pop("author", None)
                mdata["updatedAt"] = int(time.time() * 1000)
                mpath.write_text(_json.dumps(mdata, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass
        for fname in ("annotated_grid.json", "omr_grid.json"):
            fpath = sdir / fname
            if fpath.exists():
                try:
                    adata = _json.loads(fpath.read_text(encoding="utf-8"))
                    adata["author"] = new_author or "Drumaio"
                    fpath.write_text(_json.dumps(adata, ensure_ascii=False, indent=2), encoding="utf-8")
                except Exception:  # noqa: BLE001
                    pass

    if old == new:
        if has_author:
            _apply_author_metadata(old)
            return {"ok": True, "new": new, "author": new_author or None}
        return {"ok": True, "new": new}
    with LOCK:
        job = JOBS.get(old, {})
        if job.get("pct", 100) < 100 and not job.get("error"):
            return JSONResponse({"ok": False, "error": "该歌曲正在处理，无法重命名"},
                                status_code=409)
    # reject if the new name already exists (song dir or video)
    if song_dir(new).exists() or root_video(new).exists():
        return JSONResponse({"ok": False, "error": "新名称已存在"}, status_code=409)
    import shutil
    # music/<old>.audio.mp3 lives INSIDE the song dir; rename it after the dir
    # move so the inner path stays consistent with the new dir name.
    targets = [
        root_video(old),                              # music/<old>.mp4
        upload_video(old),                            # .cache/omr_uploads/<old>.mp4
        ROOT / ".cache" / "omr_uploads" / f"{old}.pdf",  # uploaded PDF source
        ROOT / ".cache" / "adt_studio" / old,         # ADT workdir (stems/midi/beats)
        ROOT / ".cache" / "omr_bars" / old,           # Audiveris row cache
        ROOT / ".cache" / "omr" / old,                # video frames
        full_score_path(old),                         # stitched full-score render
    ]
    moved, errors = [], []
    for old_t in targets:
        if not old_t.exists():
            continue
        new_name = (new + old_t.name[len(old):]) if old_t.name.startswith(old) else old_t.name
        new_t = old_t.with_name(new_name)
        try:
            old_t.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(old_t), str(new_t))
            moved.append(str(new_t.relative_to(ROOT)))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{old_t.name}: {e}")
    # the song directory itself (music/<old>/ -> music/<new>/)
    if song_dir(old).exists():
        try:
            shutil.move(str(song_dir(old)), str(song_dir(new)))
            moved.append(str(song_dir(new).relative_to(ROOT)))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{song_dir(old).name}/: {e}")
    # rename the inner <old>.audio.mp3 -> <new>.audio.mp3 so audio_mp3(new)
    # resolves correctly. Any other inner artifact keeps its name.
    old_audio = song_dir(new) / f"{old}.audio.mp3"
    if old_audio.exists():
        try:
            shutil.move(str(old_audio), str(audio_mp3(new)))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{old_audio.name}: {e}")
    if not errors:
        # rewrite path references inside omr_manifest.json so mp3/grid/zip/etc.
        # point at the new name. write_manifest() takes `name` positionally to
        # locate the file, so do the string rewrite on the loaded dict instead
        # of passing a conflicting `name=` kwarg.
        import json as _json
        mpath = song_dir(new) / "omr_manifest.json"
        if mpath.exists():
            try:
                mdata = _json.loads(mpath.read_text(encoding="utf-8"))
                rewrote = False
                for k, v in list(mdata.items()):
                    if not isinstance(v, str):
                        continue
                    updated = v
                    if k in ("name", "song", "title") and v == old:
                        updated = new
                    elif v.startswith(f"music/{old}/"):
                        updated = f"music/{new}/{v[len(f'music/{old}/'):]}"
                    elif v.startswith(f"music/{old}."):
                        updated = f"music/{new}.{v[len(f'music/{old}.'):]}"
                    elif v.startswith(f"{old}.") and k in ("audio", "video", "source", "zip", "dmo", "mp3", "mp4", "pdf", "file", "path", "fullScore", "scoreFilename"):
                        updated = f"{new}.{v[len(f'{old}.'):]}"
                    if updated != v:
                        mdata[k] = updated
                        rewrote = True
                if rewrote:
                    mdata["updatedAt"] = int(time.time() * 1000)
                    mpath.write_text(_json.dumps(mdata, ensure_ascii=False, indent=2),
                                     encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass
        # 曲名与动态鼓谱标题保持一致：重命名后同步 annotated_grid 里的标题
        ann_path = song_dir(new) / "annotated_grid.json"
        if ann_path.exists():
            try:
                adata = _json.loads(ann_path.read_text(encoding="utf-8"))
                if adata.get("scoreTitle") != new:
                    adata["scoreTitle"] = new
                    ann_path.write_text(
                        _json.dumps(adata, ensure_ascii=False, indent=2),
                        encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass
        _apply_author_metadata(new)
        _drop_job(old)
    out = {"ok": not errors, "new": new, "moved": moved, "errors": errors}
    if has_author:
        out["author"] = new_author or None
    return out


@app.post("/api/delete-annotated")
async def delete_annotated(req: Request):
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"ok": False, "error": "名称不合法"}, status_code=400)
    from scripts import omr_studio_original as originals
    try:
        return originals.restore_original(sys.modules[__name__], name)
    except originals.ImportFailure as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=exc.status)
    except (OSError, ValueError, KeyError) as exc:
        return JSONResponse({"ok": False, "error": "原始文件读取或恢复失败：" + str(exc)}, status_code=500)


@app.post("/api/lan/receive/start")
def lan_receive_start():
    from scripts.studio import lan_share
    studio = sys.modules[__name__]
    return lan_share.get_manager(studio).receiver.start(studio)


@app.post("/api/lan/receive/stop")
def lan_receive_stop():
    from scripts.studio import lan_share
    studio = sys.modules[__name__]
    return lan_share.get_manager(studio).receiver.stop()


@app.get("/api/lan/receive/status")
def lan_receive_status():
    from scripts.studio import lan_share
    studio = sys.modules[__name__]
    return lan_share.get_manager(studio).receiver.status()


@app.post("/api/lan/receive/respond")
async def lan_receive_respond(req: Request):
    from scripts.studio import lan_share
    d = await req.json()
    offer_id = str(d.get("offerId") or "")
    accept = bool(d.get("accept"))
    studio = sys.modules[__name__]
    ok = lan_share.get_manager(studio).receiver.respond(offer_id, accept)
    if not ok:
        return JSONResponse({"ok": False, "error": "无效或已过期的接收请求"}, status_code=404)
    return {"ok": True}


@app.post("/api/lan/broadcast/start")
async def lan_broadcast_start(req: Request):
    from scripts.studio import lan_share
    d = await req.json()
    name = valid_name(d.get("name"))
    if not name:
        return JSONResponse({"error": "名称不合法"}, status_code=400)
    studio = sys.modules[__name__]
    mgr = lan_share.get_manager(studio)
    try:
        return mgr.broadcaster.start(
            studio,
            name,
            exclude_token=mgr.receiver.status().get("token", ""),
            expand_shuffle=bool(d.get("expandShuffle")),
        )
    except FileNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=409)


@app.get("/api/lan/broadcast/status")
def lan_broadcast_status(jobId: str):
    from scripts.studio import lan_share
    studio = sys.modules[__name__]
    st = lan_share.get_manager(studio).broadcaster.status(jobId)
    if st is None:
        return JSONResponse({"error": "广播任务不存在"}, status_code=404)
    return st


@app.post("/api/lan/broadcast/cancel")
async def lan_broadcast_cancel(req: Request):
    from scripts.studio import lan_share
    try:
        d = await req.json()
    except Exception:  # noqa: BLE001
        d = {}
    studio = sys.modules[__name__]
    ok = lan_share.get_manager(studio).broadcaster.cancel(d.get("jobId"))
    return {"ok": ok}


from scripts.desktop_api import install as install_desktop
install_desktop(app, sys.modules[__name__])

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8731"))
    print(f"OMR Studio -> http://127.0.0.1:{port}")
    _log_event("backend-start", port=port, **_runtime_versions())
    try:
        resumed = resume_interrupted_adt()
        if resumed:
            _log_event("adt-resume-started", count=len(resumed))
    except Exception as e:
        # Resuming is a courtesy; it must never keep the backend from coming up.
        _log_event("adt-resume-failed", error=type(e).__name__)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
