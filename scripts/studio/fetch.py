"""Video URL fetchers (Bilibili direct API, SnapAny, yt-dlp) with rate control."""
import hashlib
import hmac
import inspect
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from urllib.parse import urlparse

BILI_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
SNAP_API = "https://api.snapany.com/v1/extract/post"
SNAP_HMAC_KEY = b"a5wU-SVyy5gXIyMbPQIfIz7UP7rCBp76U8Z8i-FtDMU"
SNAP_LOCALE = "zh"
BILI_VIEW_API = "https://api.bilibili.com/x/web-interface/view"
BILI_PLAY_API = "https://api.bilibili.com/x/player/playurl"

FETCH_LOCK = threading.Lock()
FETCH_STATE = {"active": False, "last": 0.0, "name": None}
FETCH_MIN_INTERVAL = 8.0


def _call_with_optional_studio(fn, *args, studio=None, **kwargs):
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        params = {}
    if "studio" in params or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        kwargs["studio"] = studio
    return fn(*args, **kwargs)


def video_platform(url):
    """Return the supported video platform for a pasted URL or Bilibili BV id."""
    value = str(url or "").strip()
    if re.fullmatch(r"BV[0-9A-Za-z]+", value, flags=re.IGNORECASE):
        return "bilibili"
    if not value:
        return None
    parsed = urlparse(value if "://" in value else f"https://{value}")
    host = (parsed.hostname or "").lower().rstrip(".")

    def is_domain(domain):
        return host == domain or host.endswith(f".{domain}")

    if is_domain("bilibili.com") or is_domain("b23.tv"):
        return "bilibili"
    if is_domain("youtube.com") or is_domain("youtu.be") or is_domain("youtube-nocookie.com"):
        return "youtube"
    return None


def video_height(path):
    try:
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=height", "-of", "csv=p=0", str(path),
            ],
            text=True,
        ).strip().splitlines()
        return int(out[0]) if out else 0
    except Exception:
        return 0


def snapany_resolve(url):
    ts = str(int(time.time() * 1000))
    g_footer = hmac.new(
        SNAP_HMAC_KEY, f"{url}{SNAP_LOCALE}{ts}".encode("utf-8"), hashlib.sha256
    ).hexdigest()
    body = json.dumps({"link": url}).encode("utf-8")
    headers = {
        "User-Agent": BILI_UA, "Accept": "*/*", "Accept-Language": "zh",
        "G-Timestamp": ts, "G-Footer": g_footer, "Content-Type": "application/json",
        "Origin": "https://snapany.com", "Referer": "https://snapany.com/",
    }
    req = urllib.request.Request(SNAP_API, data=body, headers=headers, method="POST")
    data = json.loads(urllib.request.urlopen(req, timeout=40).read().decode("utf-8"))
    vids = [m for m in data.get("medias", []) if m.get("media_type") == "video"]
    if not vids:
        return None, None
    m = vids[0]
    fmts = m.get("formats") or []
    if fmts:
        best = max(fmts, key=lambda f: (f.get("height") or 0, f.get("quality") or 0))
        return (best.get("video_url") or best.get("resource_url")), best.get("audio_url")
    return m.get("resource_url"), None


def http_download(media_url, dst, name, label, set_status, check_cancel=None):
    if check_cancel:
        check_cancel(name)
    req = urllib.request.Request(
        media_url,
        headers={"User-Agent": BILI_UA, "Referer": "https://www.bilibili.com/"},
    )
    with urllib.request.urlopen(req, timeout=60) as r, open(dst, "wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        got = 0
        while True:
            if check_cancel:
                check_cancel(name)
            chunk = r.read(262144)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            if total:
                set_status(name, label, min(95, 5 + int(got / total * 90)))


def snapany_fetch(url, name, out, root, set_status, studio=None):
    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    try:
        if check_cancel:
            check_cancel(name)
        set_status(name, "解析视频…（snapany）", 5)
        video_url, audio_url = snapany_resolve(url)
        if not video_url:
            return False
        if audio_url:
            vtmp = out.with_name(f"{out.stem}.v.mp4")
            atmp = out.with_name(f"{out.stem}.a.m4a")
            if check_cancel:
                http_download(video_url, vtmp, name, "下载视频中（snapany）", set_status, check_cancel=check_cancel)
                http_download(audio_url, atmp, name, "下载音频中（snapany）", set_status, check_cancel=check_cancel)
            else:
                http_download(video_url, vtmp, name, "下载视频中（snapany）", set_status)
                http_download(audio_url, atmp, name, "下载音频中（snapany）", set_status)
            if check_cancel:
                check_cancel(name)
            set_status(name, "合并音视频…", 97)
            part = out.with_name(f"{out.stem}.part.mp4")
            cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(vtmp), "-i", str(atmp), "-c", "copy", str(part)]
            if studio is not None and hasattr(studio, "_run_cancellable_subprocess"):
                studio._run_cancellable_subprocess(cmd, name=name, cwd=root, check=True)
            else:
                subprocess.run(cmd, cwd=root, check=True)
            os.replace(part, out)
            for t in (vtmp, atmp):
                try:
                    t.unlink()
                except OSError:
                    pass
        else:
            part = out.with_name(f"{out.stem}.part.mp4")
            if check_cancel:
                http_download(video_url, part, name, "下载视频中（snapany）", set_status, check_cancel=check_cancel)
            else:
                http_download(video_url, part, name, "下载视频中（snapany）", set_status)
            os.replace(part, out)
        return out.exists() and out.stat().st_size > 0
    except Exception as e:
        if cancelled_exc and isinstance(e, cancelled_exc):
            raise
        return False


def ytdlp_command(url, tmpl, cookie, platform, client=None):
    """Build a platform-appropriate yt-dlp command without leaking site headers."""
    cmd = ["yt-dlp", "--no-warnings", "--newline", "--no-playlist"]
    if platform == "bilibili":
        cmd.extend([
            "--user-agent", BILI_UA,
            "--referer", "https://www.bilibili.com/",
            "--add-header", "Accept-Language:zh-CN,zh;q=0.9",
        ])
    elif platform == "youtube" and client:
        cmd.extend(["--extractor-args", f"youtube:player_client={client}"])
    cookie_args = list(cookie or [])
    cmd.extend([
        *cookie_args,
        "-f", "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best",
        "--merge-output-format", "mp4", "-o", tmpl, url,
    ])
    return cmd


def ytdlp_fetch_once(url, name, tmpl, out, cookie, platform, root, set_status, client=None, studio=None):
    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    kill_tree = getattr(studio, "_kill_process_tree", None)
    if check_cancel:
        check_cancel(name)
    site = "YouTube" if platform == "youtube" else "Bilibili"
    label = f"下载视频中（{site}{' cookies' if cookie else ''}）"
    set_status(name, "解析视频…" + ("（cookies）" if cookie else ""), 5)
    cmd = ytdlp_command(url, tmpl, cookie, platform, client)
    proc = subprocess.Popen(
        cmd, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="ignore",
    )
    unregister = None
    if studio is not None and hasattr(studio, "_ensure_job_control") and hasattr(studio, "_proc_hooks"):
        ctrl = studio._ensure_job_control(name)
        register, unregister = studio._proc_hooks(ctrl)
        register(proc)
    try:
        if check_cancel:
            check_cancel(name)
        for line in proc.stdout:
            if check_cancel:
                check_cancel(name)
            m = re.search(r"\[download\]\s+([0-9.]+)%", line)
            if m:
                set_status(name, label, min(95, 5 + int(float(m.group(1)) * 0.9)))
            elif "[Merger]" in line or "Merging" in line:
                set_status(name, "合并音视频…", 97)
        proc.wait()
        if check_cancel:
            check_cancel(name)
    except Exception as e:
        if cancelled_exc and isinstance(e, cancelled_exc):
            if kill_tree:
                kill_tree(proc)
            else:
                try:
                    proc.terminate()
                except OSError:
                    pass
            raise
        raise
    finally:
        if unregister:
            unregister(proc)
    if not out.exists():
        stage_dir = out.parent
        cands = [p for p in stage_dir.glob(name + ".*") if p.suffix != ".mp4"]
        if proc.returncode == 0 and cands:
            os.replace(cands[0], out)
    return out.exists()


def ytdlp_fetch(url, name, tmpl, out, cookie, platform, root, set_status, studio=None):
    if platform == "youtube":
        for client in ("web_embedded", "mweb", None):
            if _call_with_optional_studio(
                ytdlp_fetch_once, url, name, tmpl, out, cookie, platform, root, set_status, client, studio=studio
            ):
                return True
        return False
    return _call_with_optional_studio(
        ytdlp_fetch_once, url, name, tmpl, out, cookie, platform, root, set_status, studio=studio
    )


def bili_page_part(url):
    m = re.search(r"[?&]p=(\d+)", url)
    return int(m.group(1)) if m else 1


def youtube_video_id(url):
    value = str(url or "").strip()
    if not value:
        return None
    m = re.search(r"(?:v=|youtu\.be/|youtube\.com/shorts/|youtube\.com/embed/)([0-9A-Za-z_-]{11})", value)
    return m.group(1) if m else None


def is_raw_video_id(name, url=None):
    value = str(name or "").strip()
    if not value:
        return True
    if re.fullmatch(r"BV[0-9A-Za-z]{10}", value, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"av\d+", value, flags=re.IGNORECASE):
        return True
    if url:
        yt_id = youtube_video_id(url)
        if yt_id and value == yt_id:
            return True
    return False


def clean_video_title(title):
    text = str(title or "").strip()
    if not text:
        return ""
    text = re.sub(r"[_\-\s]*(?:哔哩哔哩[_\-\s]*bilibili|bilibili)\s*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*[-|]\s*YouTube\s*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r'[\\/:*?"<>|\r\n\t]+', " ", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    if len(text) > 80:
        text = text[:80].rstrip(" .")
    return text


def resolve_video_title(url, platform=None, root=None):
    """Best-effort lookup of a human-readable video title for Bilibili or YouTube."""
    platform = platform or video_platform(url)
    try:
        if platform == "bilibili":
            vid = bilibili_video_id(url)
            if not vid:
                return None
            key = "bvid" if vid.upper().startswith("BV") else "aid"
            sessdata = bili_sessdata(root) if root else None
            view = bili_api(BILI_VIEW_API, {key: vid}, sessdata)
            if view.get("code") != 0:
                return None
            data = view.get("data") or {}
            title = clean_video_title(data.get("title"))
            pages = data.get("pages") or []
            part_num = bili_page_part(url)
            if part_num > 1 and part_num <= len(pages):
                part_title = clean_video_title(pages[part_num - 1].get("part"))
                if part_title and part_title not in title:
                    title = clean_video_title(f"{title} - {part_title}") if title else part_title
            return title or None
        if platform == "youtube":
            oembed_url = (
                "https://www.youtube.com/oembed?format=json&url="
                + urllib.parse.quote(str(url).strip(), safe="")
            )
            try:
                req = urllib.request.Request(oembed_url, headers={"User-Agent": BILI_UA})
                payload = json.loads(urllib.request.urlopen(req, timeout=8).read().decode("utf-8"))
                title = clean_video_title(payload.get("title"))
                if title:
                    return title
            except Exception:
                pass
            if shutil.which("yt-dlp"):
                out = subprocess.check_output(
                    ["yt-dlp", "--no-playlist", "--skip-download", "--print", "title", str(url).strip()],
                    text=True,
                    timeout=10,
                    stderr=subprocess.DEVNULL,
                ).strip().splitlines()
                title = clean_video_title(out[0]) if out else ""
                if title:
                    return title
    except Exception:
        return None
    return None


def bilibili_video_id(url):
    m = re.search(r"(BV[0-9A-Za-z]{10})", url)
    if m:
        return m.group(1)
    m = re.search(r"(?:^|/)(av\d+)", url, re.I)
    if m:
        return m.group(1)
    if "b23." in url or "bili2233" in url:
        req = urllib.request.Request(url, headers={"User-Agent": BILI_UA})
        final = urllib.request.urlopen(req, timeout=15).geturl()
        m = re.search(r"(BV[0-9A-Za-z]{10})", final)
        if m:
            return m.group(1)
    return None


def bili_sessdata(root):
    ck = next(
        (p for p in (root / ".cache" / "bili_cookies.txt", root / "music" / "bili_cookies.txt") if p.exists()),
        None,
    )
    if not ck:
        return None
    try:
        for line in ck.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("#") or "\t" not in line:
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 7 and parts[5] == "SESSDATA" and "bilibili" in parts[0]:
                return parts[6]
    except Exception:
        pass
    return None


def bili_api(api, params, sessdata=None):
    qs = urllib.parse.urlencode(params)
    headers = {"User-Agent": BILI_UA, "Referer": "https://www.bilibili.com/"}
    if sessdata:
        headers["Cookie"] = f"SESSDATA={sessdata}"
    req = urllib.request.Request(f"{api}?{qs}", headers=headers)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))


def bilibili_fetch(url, name, out, root, set_status, studio=None):
    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    try:
        if check_cancel:
            check_cancel(name)
        set_status(name, "解析视频…（B站直连）", 5)
        vid = bilibili_video_id(url)
        if not vid:
            return False
        key = "bvid" if vid.upper().startswith("BV") else "aid"
        sessdata = bili_sessdata(root)
        view = bili_api(BILI_VIEW_API, {key: vid}, sessdata)
        if view.get("code") != 0:
            return False
        pages = view.get("data", {}).get("pages") or []
        p = min(max(1, bili_page_part(url)), len(pages) or 1)
        cid = (pages[p - 1].get("cid") if pages else None) or view["data"].get("cid")
        play = bili_api(
            BILI_PLAY_API,
            {key: vid, "cid": cid, "qn": 80, "fnval": 16, "fourk": 1},
            sessdata,
        )
        if play.get("code") != 0:
            return False
        data = play.get("data", {})
        dash = data.get("dash")
        if dash and dash.get("video"):
            videos = sorted(
                dash["video"],
                key=lambda v: (v.get("codecid", 0) == 7, v.get("bandwidth") or 0),
            )
            video_url = videos[-1].get("baseUrl") or videos[-1].get("base_url")
            audios = sorted(dash.get("audio") or [], key=lambda a: a.get("bandwidth") or 0)
            audio_url = (audios[-1].get("baseUrl") or audios[-1].get("base_url")) if audios else None
            if not video_url:
                return False
            if audio_url:
                vtmp = out.with_name(f"{out.stem}.v.mp4")
                atmp = out.with_name(f"{out.stem}.a.m4a")
                if check_cancel:
                    http_download(video_url, vtmp, name, "下载视频中（B站直连）", set_status, check_cancel=check_cancel)
                    http_download(audio_url, atmp, name, "下载音频中（B站直连）", set_status, check_cancel=check_cancel)
                else:
                    http_download(video_url, vtmp, name, "下载视频中（B站直连）", set_status)
                    http_download(audio_url, atmp, name, "下载音频中（B站直连）", set_status)
                if check_cancel:
                    check_cancel(name)
                set_status(name, "合并音视频…", 97)
                part = out.with_name(f"{out.stem}.part.mp4")
                cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(vtmp), "-i", str(atmp), "-c", "copy", str(part)]
                if studio is not None and hasattr(studio, "_run_cancellable_subprocess"):
                    studio._run_cancellable_subprocess(cmd, name=name, cwd=root, check=True)
                else:
                    subprocess.run(cmd, cwd=root, check=True)
                os.replace(part, out)
                for t in (vtmp, atmp):
                    try:
                        t.unlink()
                    except OSError:
                        pass
            else:
                part = out.with_name(f"{out.stem}.part.mp4")
                if check_cancel:
                    http_download(video_url, part, name, "下载视频中（B站直连）", set_status, check_cancel=check_cancel)
                else:
                    http_download(video_url, part, name, "下载视频中（B站直连）", set_status)
                os.replace(part, out)
            return out.exists() and out.stat().st_size > 0
        durl = data.get("durl")
        if durl:
            part = out.with_name(f"{out.stem}.part.mp4")
            if check_cancel:
                http_download(durl[0]["url"], part, name, "下载视频中（B站直连）", set_status, check_cancel=check_cancel)
            else:
                http_download(durl[0]["url"], part, name, "下载视频中（B站直连）", set_status)
            os.replace(part, out)
            return out.exists() and out.stat().st_size > 0
        return False
    except Exception as e:
        if cancelled_exc and isinstance(e, cancelled_exc):
            raise
        return False


def run_fetch(url, name, studio, platform=None, route="auto", step=8.0):
    """Download a supported video, then route it through OMR, ADT, or auto classifier."""
    root = studio.ROOT
    set_status = studio.set_status
    platform = platform or video_platform(url)
    stage_dir = root / ".cache" / "fetch_tmp"
    stage_dir.mkdir(parents=True, exist_ok=True)
    tmpl = str(stage_dir / (name + ".%(ext)s"))
    staged_out = stage_dir / f"{name}.mp4"
    out = root / "music" / f"{name}.mp4"
    norm_route = route if route in ("auto", "omr", "adt") else "auto"

    def clean():
        for p in stage_dir.glob(name + ".*"):
            try:
                p.unlink()
            except OSError:
                pass

    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    cancelled = False
    try:
        cookie_name = "youtube_cookies.txt" if platform == "youtube" else "bili_cookies.txt"
        ck = next(
            (p for p in (root / ".cache" / cookie_name, root / "music" / cookie_name) if p.exists()),
            None,
        )
        ok = False
        if check_cancel:
            check_cancel(name)
        if platform == "bilibili":
            clean()
            ok = _call_with_optional_studio(bilibili_fetch, url, name, staged_out, root, set_status, studio=studio)
        if check_cancel:
            check_cancel(name)
        if not ok and ck:
            clean()
            ok = _call_with_optional_studio(
                ytdlp_fetch, url, name, tmpl, staged_out, ["--cookies", str(ck)], platform, root, set_status, studio=studio
            )
        if check_cancel:
            check_cancel(name)
        if not ok and platform == "bilibili":
            clean()
            ok = _call_with_optional_studio(snapany_fetch, url, name, staged_out, root, set_status, studio=studio)
        if check_cancel:
            check_cancel(name)
        if not ok:
            clean()
            ok = _call_with_optional_studio(
                ytdlp_fetch, url, name, tmpl, staged_out, [], platform, root, set_status, studio=studio
            )
        if check_cancel:
            check_cancel(name)
        if not ok or not staged_out.exists():
            engines = "B站直连 / snapany / yt-dlp" if platform == "bilibili" else "yt-dlp"
            raise RuntimeError(f"下载失败（{engines} 未成功）")
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staged_out), str(out))
        h = video_height(out)
        note = ""
        if platform == "bilibili" and h < 1080:
            note = "（1080p 需在 .cache/bili_cookies.txt 放登录 cookies）"
        action_label = {
            "omr": "启动 OMR 识谱…",
            "adt": "启动音频 ADT 扒谱…",
            "auto": "自动识别类型…",
        }[norm_route]
        set_status(name, f"下载完成 {h}p{note}，{action_label}" if h else f"下载完成，{action_label}", 2)
        mp4 = studio.upload_video(name)
        mp4.parent.mkdir(parents=True, exist_ok=True)
        mp4.write_bytes(out.read_bytes())
        if norm_route != "auto" and hasattr(studio, "start_media_pipeline"):
            studio.start_media_pipeline(name, mp4, step=step, route=norm_route)
        else:
            threading.Thread(target=studio.run_auto_pipeline, args=(name, mp4, step), daemon=True).start()
    except Exception as e:
        if cancelled_exc and isinstance(e, cancelled_exc):
            cancelled = True
            with getattr(studio, "LOCK", threading.Lock()):
                getattr(studio, "JOBS", {}).pop(name, None)
            return
        set_status(name, "下载失败", 100, error=str(e))
    finally:
        clean()
        with FETCH_LOCK:
            if FETCH_STATE.get("name") in (None, name):
                FETCH_STATE["active"] = False
                FETCH_STATE["name"] = None
                if not cancelled:
                    FETCH_STATE["last"] = time.time()
