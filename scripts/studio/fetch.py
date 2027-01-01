"""Video URL fetchers (Bilibili direct API, SnapAny, yt-dlp) with rate control."""
import hashlib
import hmac
import html as _html
import inspect
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from urllib.parse import urlparse

AUDIO_PLATFORMS = frozenset({
    "youtube_music",
    "netease",
    "qqmusic",
    "apple_music",
    "spotify",
    "soundcloud",
    "bandcamp",
    "kuwo",
})

# DRM-protected platforms: never attempt to decrypt or extract streams directly.
# Resolve public track metadata only and match a public audio source via yt-dlp search.
DRM_SEARCH_ONLY_PLATFORMS = frozenset({"apple_music", "spotify"})

PLATFORM_LABELS = {
    "bilibili": "Bilibili",
    "youtube": "YouTube",
    "youtube_music": "YouTube Music",
    "netease": "网易云音乐",
    "qqmusic": "QQ音乐",
    "apple_music": "Apple Music",
    "spotify": "Spotify",
    "soundcloud": "SoundCloud",
    "bandcamp": "Bandcamp",
    "kuwo": "酷我音乐",
}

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


def is_audio_platform(platform):
    """Return True for music/audio-only platforms that route directly to ADT."""
    return str(platform or "").strip().lower() in AUDIO_PLATFORMS


def video_platform(url):
    """Return the supported video or music platform for a pasted URL or Bilibili BV id."""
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
    if is_domain("music.youtube.com"):
        return "youtube_music"
    if is_domain("youtube.com") or is_domain("youtu.be") or is_domain("youtube-nocookie.com"):
        return "youtube"
    if is_domain("music.163.com") or is_domain("y.music.163.com") or is_domain("163cn.tv"):
        return "netease"
    if is_domain("y.qq.com") or is_domain("c6.y.qq.com"):
        return "qqmusic"
    if is_domain("music.apple.com"):
        return "apple_music"
    if is_domain("open.spotify.com"):
        return "spotify"
    if is_domain("soundcloud.com"):
        return "soundcloud"
    if is_domain("bandcamp.com"):
        return "bandcamp"
    if is_domain("kuwo.cn"):
        return "kuwo"
    return None


def music_track_id(url, platform=None):
    """Extract a stable track identifier from a supported music platform URL."""
    value = str(url or "").strip()
    if not value:
        return None
    platform = platform or video_platform(value)
    if platform == "netease":
        m = re.search(r"[?&#]id=(\d+)", value) or re.search(r"/song/(\d+)", value)
        return m.group(1) if m else None
    if platform == "qqmusic":
        m = (
            re.search(r"/songDetail/([0-9A-Za-z]+)", value)
            or re.search(r"[?&]songmid=([0-9A-Za-z]+)", value)
            or re.search(r"[?&]songid=(\d+)", value)
        )
        return m.group(1) if m else None
    if platform == "apple_music":
        m = re.search(r"[?&]i=(\d+)", value) or re.search(r"/song/[^/]+/(\d+)", value) or re.search(r"/(\d+)(?:[?#]|$)", value)
        return m.group(1) if m else None
    if platform == "spotify":
        m = re.search(r"/track/([0-9A-Za-z]+)", value)
        return m.group(1) if m else None
    if platform == "youtube_music":
        return youtube_video_id(value)
    if platform == "kuwo":
        m = re.search(r"/play_detail/(\d+)", value)
        return m.group(1) if m else None
    return None


def _ytdlp_exe():
    """Prefer standalone yt-dlp on PATH, else invoke backend Python's yt_dlp module."""
    binary = shutil.which("yt-dlp")
    return [binary] if binary else [sys.executable, "-m", "yt_dlp"]


def _assert_http_url(url):
    parsed = urllib.parse.urlparse(str(url).strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Unsupported URL scheme: {parsed.scheme or '(none)'}")
    return parsed


class _SameHostCookieRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _assert_http_url(newurl)
        next_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if next_req is None:
            return None
        old_host = (urllib.parse.urlparse(req.full_url).hostname or "").lower()
        new_host = (urllib.parse.urlparse(newurl).hostname or "").lower()
        if old_host != new_host:
            next_req.remove_header("Cookie")
            next_req.remove_header("Referer")
        return next_req


def _open_http_url(req, *, timeout):
    return urllib.request.build_opener(_SameHostCookieRedirect).open(req, timeout=timeout)


def _fetch_og_title(url):
    try:
        _assert_http_url(url)
        req = urllib.request.Request(
            str(url).strip(),
            headers={"User-Agent": BILI_UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"},
        )
        raw = _open_http_url(req, timeout=8).read(262144).decode("utf-8", errors="ignore")
        m = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']', raw, re.I)
        if not m:
            m = re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:title["\']', raw, re.I)
        if not m:
            m = re.search(r"<title[^>]*>([^<]+)</title>", raw, re.I)
        if m:
            return _html.unescape(m.group(1)).strip()
    except Exception:
        return None
    return None


def split_title_artist(raw_title, platform=None):
    """Split 'Song - Artist' style titles into ``(title, artist)`` cleanly."""
    text = str(raw_title or "").strip()
    if not text:
        return "", ""
    # Strip common platform suffixes
    text = re.sub(r"\s*[-|·•]\s*(?:网易云音乐|QQ音乐|Apple Music|Spotify|酷我音乐|SoundCloud|Bandcamp|YouTube Music)\s*$", "", text, flags=re.I)
    text = re.sub(r"\s+on\s+(?:Apple Music|Spotify|SoundCloud)\s*$", "", text, flags=re.I)
    text = re.sub(r"^‎", "", text).strip()
    for sep in (" - ", " – ", " — ", " | ", " ｜ "):
        if sep in text:
            left, right = text.split(sep, 1)
            if left.strip() and right.strip():
                if platform == "netease" and "单曲" in right:
                    return left.strip(), right.replace("单曲", "").strip()
                return left.strip(), right.strip()
    return text, ""


_split_title_artist = split_title_artist


def resolve_music_metadata(url, platform=None, root=None):
    """Best-effort public metadata lookup returning ``(title, artist)`` without bypassing DRM."""
    value = str(url or "").strip()
    platform = platform or video_platform(value)
    if not value or not platform:
        return None, None
    try:
        if platform == "spotify":
            oembed = "https://open.spotify.com/oembed?url=" + urllib.parse.quote(value, safe="")
            req = urllib.request.Request(oembed, headers={"User-Agent": BILI_UA})
            data = json.loads(urllib.request.urlopen(req, timeout=8).read().decode("utf-8"))
            title = str(data.get("title") or "").strip()
            author = str(data.get("author_name") or "").strip()
            if title:
                # Spotify oEmbed puts track title in `title`; enrich artist from OG description if absent
                if not author:
                    og = _fetch_og_title(value)
                    if og:
                        _, og_artist = _split_title_artist(og, platform)
                        if og_artist and og_artist.lower() != "spotify":
                            author = og_artist
                return title, author
        if platform == "apple_music":
            tid = music_track_id(value, platform)
            if tid:
                lookup = f"https://itunes.apple.com/lookup?id={urllib.parse.quote(tid, safe='')}"
                req = urllib.request.Request(lookup, headers={"User-Agent": BILI_UA})
                data = json.loads(urllib.request.urlopen(req, timeout=8).read().decode("utf-8"))
                results = data.get("results") or []
                if results:
                    row = results[0]
                    t = str(row.get("trackName") or row.get("collectionName") or "").strip()
                    a = str(row.get("artistName") or "").strip()
                    if t:
                        return t, a
        if platform == "youtube_music":
            yt_title = resolve_video_title(value, platform="youtube", root=root)
            if yt_title:
                return _split_title_artist(yt_title, platform)
        if platform in ("netease", "qqmusic", "soundcloud", "bandcamp", "kuwo"):
            try:
                cmd = [*_ytdlp_exe(), "--no-warnings", "--no-playlist", "--skip-download", "--dump-json", value]
                out = subprocess.check_output(cmd, text=True, timeout=12, stderr=subprocess.DEVNULL).strip().splitlines()
                if out:
                    info = json.loads(out[0])
                    t = str(info.get("track") or info.get("title") or "").strip()
                    a = str(info.get("artist") or info.get("creator") or info.get("uploader") or "").strip()
                    if t:
                        return t, a
            except Exception:
                pass
        og = _fetch_og_title(value)
        if og:
            t, a = _split_title_artist(og, platform)
            if t:
                return t, a
    except Exception:
        return None, None
    return None, None


def ytdlp_audio_command(target, tmpl, cookie=None, platform=None, search=False):
    """Build a yt-dlp command that downloads best audio and transcodes to MP3."""
    cmd = [*_ytdlp_exe(), "--no-warnings", "--newline", "--no-playlist"]
    if not search and platform == "netease":
        cmd.extend(["--referer", "https://music.163.com/", "--user-agent", BILI_UA])
    elif not search and platform == "qqmusic":
        cmd.extend(["--referer", "https://y.qq.com/", "--user-agent", BILI_UA])
    if cookie:
        cmd.extend(list(cookie))
    cmd.extend([
        "-f", "bestaudio/best",
        "-x", "--audio-format", "mp3", "--audio-quality", "4",
        "-o", tmpl,
        target,
    ])
    return cmd


def ytdlp_audio_fetch_once(target, name, tmpl, out, cookie, platform, root, set_status, search=False, studio=None):
    """Run one audio-only yt-dlp invocation and write the resulting MP3 to ``out``."""
    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    kill_tree = getattr(studio, "_kill_process_tree", None)
    if check_cancel:
        check_cancel(name)
    site = "公开音源" if search else PLATFORM_LABELS.get(platform, str(platform or "audio"))
    label = f"下载音频中（{site}{' cookies' if cookie else ''}）"
    set_status(name, f"解析音频…（{site}）", 5)
    cmd = ytdlp_audio_command(target, tmpl, cookie, platform, search=search)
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
                set_status(name, label, min(92, 5 + int(float(m.group(1)) * 0.85)))
            elif "[ExtractAudio]" in line:
                set_status(name, "提取 MP3 音频…", 95)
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
        cands = [p for p in stage_dir.glob(name + ".*") if p.suffix.lower() == ".mp3"]
        if proc.returncode == 0 and cands:
            os.replace(cands[0], out)
    return out.exists() and out.stat().st_size > 0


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
    parsed = _assert_http_url(media_url)
    host = (parsed.hostname or "").lower()
    headers = {"User-Agent": BILI_UA}
    if host.endswith(".bilibili.com") or host == "bilibili.com" or host.endswith(".bilivideo.com") or host.endswith(".hdslb.com"):
        headers["Referer"] = "https://www.bilibili.com/"
    req = urllib.request.Request(media_url, headers=headers)
    with _open_http_url(req, timeout=60) as r, open(dst, "wb") as f:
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
        track_id = music_track_id(url)
        if track_id and value == track_id:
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
    """Best-effort lookup of a human-readable title for supported video or music URLs."""
    platform = platform or video_platform(url)
    if is_audio_platform(platform):
        title, artist = resolve_music_metadata(url, platform=platform, root=root)
        if title:
            combined = f"{title} - {artist}" if artist and artist.lower() not in title.lower() else title
            return clean_video_title(combined) or None
        return None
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
    parsed_host = (urllib.parse.urlparse(str(url)).hostname or "").lower()
    if parsed_host in {"b23.tv", "bili2233.cn"} or parsed_host.endswith(".b23.tv") or parsed_host.endswith(".bili2233.cn"):
        _assert_http_url(url)
        req = urllib.request.Request(url, headers={"User-Agent": BILI_UA})
        final = _open_http_url(req, timeout=15).geturl()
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
    _assert_http_url(api)
    qs = urllib.parse.urlencode(params)
    headers = {"User-Agent": BILI_UA, "Referer": "https://www.bilibili.com/"}
    if sessdata:
        headers["Cookie"] = f"SESSDATA={sessdata}"
    req = urllib.request.Request(f"{api}?{qs}", headers=headers)
    return json.loads(_open_http_url(req, timeout=30).read().decode("utf-8"))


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


def run_audio_fetch(url, name, studio, platform, step=8.0):
    """Fetch audio from a music-platform song page and route directly to ADT.

    DRM platforms (Apple Music / Spotify) never attempt direct stream extraction;
    they resolve public song metadata and match a public audio source via yt-dlp.
    Non-DRM platforms try direct yt-dlp extraction first and fall back to public
    metadata search when a track is VIP/region-gated.
    """
    root = studio.ROOT
    set_status = studio.set_status
    stage_dir = root / ".cache" / "fetch_tmp"
    stage_dir.mkdir(parents=True, exist_ok=True)
    tmpl = str(stage_dir / (name + ".%(ext)s"))
    staged_out = stage_dir / f"{name}.mp3"

    def clean():
        for p in stage_dir.glob(name + ".*"):
            try:
                p.unlink()
            except OSError:
                pass

    check_cancel = getattr(studio, "check_job_cancelled", None)
    cancelled_exc = getattr(studio, "JobCancelled", None)
    cancelled = False
    site_label = PLATFORM_LABELS.get(platform, str(platform))
    try:
        cookie_name = f"{platform}_cookies.txt"
        ck = next(
            (p for p in (root / ".cache" / cookie_name, root / "music" / cookie_name) if p.exists()),
            None,
        )
        ok = False
        used_public_match = False

        if platform not in DRM_SEARCH_ONLY_PLATFORMS:
            if check_cancel:
                check_cancel(name)
            if ck:
                clean()
                ok = _call_with_optional_studio(
                    ytdlp_audio_fetch_once, url, name, tmpl, staged_out,
                    ["--cookies", str(ck)], platform, root, set_status, search=False, studio=studio,
                )
            if check_cancel:
                check_cancel(name)
            if not ok:
                clean()
                ok = _call_with_optional_studio(
                    ytdlp_audio_fetch_once, url, name, tmpl, staged_out,
                    [], platform, root, set_status, search=False, studio=studio,
                )

        if not ok:
            if check_cancel:
                check_cancel(name)
            set_status(name, f"正在获取「{site_label}」曲目信息…", 3)
            title, artist = resolve_music_metadata(url, platform=platform, root=root)
            query = " ".join(part for part in (title, artist) if part).strip() or name
            reason = "受版权保护" if platform in DRM_SEARCH_ONLY_PLATFORMS else "直连受限或需 VIP"
            set_status(name, f"{site_label}{reason}，从公开音源匹配「{query}」…", 4)
            clean()
            ok = _call_with_optional_studio(
                ytdlp_audio_fetch_once, f"ytsearch1:{query} audio", name, tmpl, staged_out,
                [], platform, root, set_status, search=True, studio=studio,
            )
            used_public_match = ok

        if check_cancel:
            check_cancel(name)
        if not ok or not staged_out.exists():
            raise RuntimeError(
                f"无法从「{site_label}」或公开音源获取音频，请直接上传本地 MP3 或粘贴 YouTube/B站链接"
            )

        sdir = studio.song_dir(name)
        sdir.mkdir(parents=True, exist_ok=True)
        mp3 = studio.audio_mp3(name)
        shutil.move(str(staged_out), str(mp3))
        if hasattr(studio, "write_manifest"):
            studio.write_manifest(
                name,
                source="adt",
                audioFilename=mp3.name,
                audioPlatform=platform,
                audioMatchedPublic=used_public_match,
            )
        match_note = "（已从公开音源匹配）" if used_public_match else ""
        set_status(name, f"音频下载完成{match_note}，启动 ADT 扒谱…", 2)
        threading.Thread(target=studio.run_adt_pipeline, args=(name, mp3), daemon=True).start()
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


def run_fetch(url, name, studio, platform=None, route="auto", step=8.0):
    """Download a supported video or music-platform audio, then route through OMR/ADT."""
    platform = platform or video_platform(url)
    if is_audio_platform(platform):
        return run_audio_fetch(url, name, studio, platform=platform, step=step)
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
