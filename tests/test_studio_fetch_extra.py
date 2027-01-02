"""Extra unit tests for scripts/studio/fetch.py covering metadata, redirects, and fetchers."""

from __future__ import annotations

import io
import json
import subprocess
import urllib.request
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scripts.studio import fetch


class _FakeResp:
    def __init__(self, body: bytes, headers: dict[str, str] | None = None) -> None:
        self._buf = io.BytesIO(body)
        self.headers = headers or {'Content-Length': str(len(body))}

    def read(self, n: int = -1) -> bytes:
        return self._buf.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_same_host_redirect_strips_cookie_and_referer_on_cross_host() -> None:
    handler = fetch._SameHostCookieRedirect()
    req = urllib.request.Request(
        'https://www.bilibili.com/video/BV1',
        headers={'Cookie': 'SESSDATA=secret', 'Referer': 'https://www.bilibili.com/'},
    )
    same = handler.redirect_request(req, None, 302, 'Found', {}, 'https://www.bilibili.com/other')
    assert same is not None
    assert same.get_header('Cookie') == 'SESSDATA=secret'

    cross = handler.redirect_request(req, None, 302, 'Found', {}, 'https://cdn.example.com/file.mp4')
    assert cross is not None
    assert cross.get_header('Cookie') is None
    assert cross.get_header('Referer') is None

    with pytest.raises(ValueError, match='Unsupported URL scheme'):
        handler.redirect_request(req, None, 302, 'Found', {}, 'file:///etc/passwd')


def test_fetch_og_title_variants(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        fetch,
        '_open_http_url',
        lambda req, timeout: _FakeResp(b'<meta property="og:title" content="Song &amp; Beat - Spotify">'),
    )
    assert fetch._fetch_og_title('https://open.spotify.com/track/1') == 'Song & Beat - Spotify'

    monkeypatch.setattr(
        fetch,
        '_open_http_url',
        lambda req, timeout: _FakeResp(b'<meta content="Alt Order" property="og:title">'),
    )
    assert fetch._fetch_og_title('https://example.com') == 'Alt Order'

    monkeypatch.setattr(
        fetch,
        '_open_http_url',
        lambda req, timeout: _FakeResp(b'<title>Fallback Title</title>'),
    )
    assert fetch._fetch_og_title('https://example.com') == 'Fallback Title'

    monkeypatch.setattr(fetch, '_open_http_url', lambda *a, **k: (_ for _ in ()).throw(OSError('net')))
    assert fetch._fetch_og_title('https://example.com') is None


def test_resolve_music_metadata_platforms(monkeypatch: pytest.MonkeyPatch) -> None:
    assert fetch.resolve_music_metadata('') == (None, None)

    # Spotify oEmbed without author falls back to OG title artist
    monkeypatch.setattr(
        fetch.urllib.request,
        'urlopen',
        lambda req, timeout: _FakeResp(json.dumps({'title': 'Blue', 'author_name': ''}).encode('utf-8')),
    )
    monkeypatch.setattr(fetch, '_fetch_og_title', lambda url: 'Blue - Eiffel 65 - Spotify')
    assert fetch.resolve_music_metadata('https://open.spotify.com/track/abc', platform='spotify') == ('Blue', 'Eiffel 65')

    # Apple Music iTunes lookup
    monkeypatch.setattr(fetch, 'music_track_id', lambda url, plat: '12345')
    monkeypatch.setattr(
        fetch.urllib.request,
        'urlopen',
        lambda req, timeout: _FakeResp(
            json.dumps({'results': [{'trackName': 'Faint', 'artistName': 'Linkin Park'}]}).encode('utf-8'),
        ),
    )
    assert fetch.resolve_music_metadata('https://music.apple.com/song/12345', platform='apple_music') == ('Faint', 'Linkin Park')

    # YouTube Music delegates to resolve_video_title
    monkeypatch.setattr(fetch, 'resolve_video_title', lambda url, platform, root=None: 'Song - Artist - YouTube Music')
    assert fetch.resolve_music_metadata('https://music.youtube.com/watch?v=1', platform='youtube_music') == ('Song', 'Artist')

    # NetEase via yt-dlp dump-json
    monkeypatch.setattr(fetch, '_ytdlp_exe', lambda: ['yt-dlp'])
    monkeypatch.setattr(
        fetch.subprocess,
        'check_output',
        lambda *a, **k: json.dumps({'track': 'N', 'artist': 'A'}) + '\n',
    )
    assert fetch.resolve_music_metadata('https://music.163.com/song?id=1', platform='netease') == ('N', 'A')

    # NetEase falls back to OG when yt-dlp fails
    monkeypatch.setattr(fetch.subprocess, 'check_output', lambda *a, **k: (_ for _ in ()).throw(OSError('no')))
    monkeypatch.setattr(fetch, '_fetch_og_title', lambda url: 'SongName - Band - 网易云音乐')
    assert fetch.resolve_music_metadata('https://music.163.com/song?id=1', platform='netease') == ('SongName', 'Band')


def test_resolve_video_title_all_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    # Audio platform combined
    monkeypatch.setattr(fetch, 'resolve_music_metadata', lambda url, platform=None, root=None: ('Faint', 'Linkin Park'))
    assert fetch.resolve_video_title('https://open.spotify.com/track/1', platform='spotify') == 'Faint - Linkin Park'

    monkeypatch.setattr(fetch, 'resolve_music_metadata', lambda url, platform=None, root=None: (None, None))
    assert fetch.resolve_video_title('https://open.spotify.com/track/1', platform='spotify') is None

    # Bilibili multi-part
    monkeypatch.setattr(fetch, 'bilibili_video_id', lambda url: 'BV1xx411c7mD')
    monkeypatch.setattr(fetch, 'bili_sessdata', lambda root: None)
    monkeypatch.setattr(fetch, 'bili_page_part', lambda url: 2)
    monkeypatch.setattr(
        fetch,
        'bili_api',
        lambda api, params, sess: {
            'code': 0,
            'data': {'title': 'Drum Cover', 'pages': [{'part': 'P1'}, {'part': 'P2 Solo'}]},
        },
    )
    assert fetch.resolve_video_title('https://www.bilibili.com/video/BV1xx411c7mD?p=2', platform='bilibili') == 'Drum Cover - P2 Solo'

    # YouTube oEmbed then yt-dlp fallback
    monkeypatch.setattr(
        fetch.urllib.request,
        'urlopen',
        lambda req, timeout: _FakeResp(json.dumps({'title': 'YT Drum'}).encode('utf-8')),
    )
    assert fetch.resolve_video_title('https://www.youtube.com/watch?v=abc', platform='youtube') == 'YT Drum'

    monkeypatch.setattr(fetch.urllib.request, 'urlopen', lambda *a, **k: (_ for _ in ()).throw(OSError('blocked')))
    monkeypatch.setattr(fetch.shutil, 'which', lambda name: '/usr/bin/yt-dlp')
    monkeypatch.setattr(fetch.subprocess, 'check_output', lambda *a, **k: 'Fallback YT\n')
    assert fetch.resolve_video_title('https://www.youtube.com/watch?v=abc', platform='youtube') == 'Fallback YT'


def test_ytdlp_audio_fetch_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    out = tmp_path / 'demo.mp3'
    statuses: list[tuple[str, str, int]] = []
    monkeypatch.setattr(fetch, '_ytdlp_exe', lambda: ['yt-dlp'])

    class FakeProc:
        def __init__(self, lines: list[str], rc: int = 0) -> None:
            self.stdout = iter(lines)
            self.returncode = rc

        def wait(self) -> int:
            # Create resulting mp3 to exercise rename fallback
            (tmp_path / 'demo.mp3').write_bytes(b'ID3AUDIO')
            return self.returncode

    monkeypatch.setattr(
        fetch.subprocess,
        'Popen',
        lambda *a, **k: FakeProc(['[download] 50.0% of 1MB', '[ExtractAudio] Converting']),
    )
    ok = fetch.ytdlp_audio_fetch_once(
        'https://music.163.com/song?id=1',
        'demo',
        str(tmp_path / 'demo.%(ext)s'),
        out,
        ['--cookies-from-browser', 'chrome'],
        'netease',
        tmp_path,
        lambda *args: statuses.append(args),
    )
    assert ok is True
    assert any(p == 95 for _, _, p in statuses)

    # Cancelled during loop terminates proc and re-raises
    class CancelExc(Exception):
        pass

    killed = []
    monkeypatch.setattr(
        fetch.subprocess,
        'Popen',
        lambda *a, **k: FakeProc(['[download] 10.0%']),
    )
    calls = 0

    def check_cancel(name: str) -> None:
        nonlocal calls
        calls += 1
        if calls >= 3:
            raise CancelExc('cancelled')

    studio = MagicMock()
    studio.check_job_cancelled = check_cancel
    studio.JobCancelled = CancelExc
    studio._kill_process_tree = lambda p: killed.append(p)
    studio._ensure_job_control = lambda name: {}
    studio._proc_hooks = lambda ctrl: (lambda p: None, lambda p: None)

    with pytest.raises(CancelExc):
        fetch.ytdlp_audio_fetch_once(
            'https://y.qq.com/song',
            'demo',
            str(tmp_path / 'demo.%(ext)s'),
            out,
            None,
            'qqmusic',
            tmp_path,
            lambda *args: None,
            studio=studio,
        )
    assert len(killed) == 1


def test_snapany_resolve_and_fetch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        fetch.urllib.request,
        'urlopen',
        lambda req, timeout: _FakeResp(
            json.dumps({
                'medias': [
                    {
                        'media_type': 'video',
                        'formats': [
                            {'height': 480, 'video_url': 'https://cdn/480.mp4', 'audio_url': 'https://cdn/480.m4a'},
                            {'height': 1080, 'video_url': 'https://cdn/1080.mp4', 'audio_url': 'https://cdn/1080.m4a'},
                        ],
                    },
                ],
            }).encode('utf-8'),
        ),
    )
    assert fetch.snapany_resolve('https://www.bilibili.com/video/BV1') == ('https://cdn/1080.mp4', 'https://cdn/1080.m4a')

    out = tmp_path / 'video.mp4'
    monkeypatch.setattr(fetch, 'http_download', lambda url, dst, *a, **k: Path(dst).write_bytes(b'MEDIA'))
    monkeypatch.setattr(
        fetch.subprocess,
        'run',
        lambda cmd, cwd=None, check=True: Path(cmd[-1]).write_bytes(b'MERGED'),
    )
    assert fetch.snapany_fetch('https://www.bilibili.com/video/BV1', 'v', out, tmp_path, lambda *a: None) is True
    assert out.read_bytes() == b'MERGED'

    # Video-only (no audio_url)
    monkeypatch.setattr(fetch, 'snapany_resolve', lambda url: ('https://cdn/only.mp4', None))
    assert fetch.snapany_fetch('https://www.bilibili.com/video/BV1', 'v', out, tmp_path, lambda *a: None) is True

    # Empty resolve returns False
    monkeypatch.setattr(fetch, 'snapany_resolve', lambda url: (None, None))
    assert fetch.snapany_fetch('https://www.bilibili.com/video/BV1', 'v', out, tmp_path, lambda *a: None) is False


def test_bilibili_fetch_dash_and_durl(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    out = tmp_path / 'bili.mp4'
    monkeypatch.setattr(fetch, 'bilibili_video_id', lambda url: 'BV1xx411c7mD')
    monkeypatch.setattr(fetch, 'bili_sessdata', lambda root: None)
    monkeypatch.setattr(fetch, 'bili_page_part', lambda url: 1)

    def fake_api_dash(api: str, params: dict, sess):
        if api == fetch.BILI_VIEW_API:
            return {'code': 0, 'data': {'cid': 1, 'pages': [{'cid': 1}]}}
        return {
            'code': 0,
            'data': {
                'dash': {
                    'video': [{'codecid': 7, 'bandwidth': 500, 'baseUrl': 'https://cdn/v.m4s'}],
                    'audio': [{'bandwidth': 128, 'baseUrl': 'https://cdn/a.m4s'}],
                },
            },
        }

    monkeypatch.setattr(fetch, 'bili_api', fake_api_dash)
    monkeypatch.setattr(fetch, 'http_download', lambda url, dst, *a, **k: Path(dst).write_bytes(b'SEG'))
    monkeypatch.setattr(
        fetch.subprocess,
        'run',
        lambda cmd, cwd=None, check=True: Path(cmd[-1]).write_bytes(b'BILIMERGED'),
    )
    assert fetch.bilibili_fetch('https://www.bilibili.com/video/BV1xx411c7mD', 'b', out, tmp_path, lambda *a: None) is True
    assert out.read_bytes() == b'BILIMERGED'

    # durl fallback
    def fake_api_durl(api: str, params: dict, sess):
        if api == fetch.BILI_VIEW_API:
            return {'code': 0, 'data': {'cid': 1, 'pages': []}}
        return {'code': 0, 'data': {'durl': [{'url': 'https://cdn/d.mp4'}]}}

    monkeypatch.setattr(fetch, 'bili_api', fake_api_durl)
    assert fetch.bilibili_fetch('https://www.bilibili.com/video/BV1xx411c7mD', 'b', out, tmp_path, lambda *a: None) is True
    assert out.read_bytes() == b'SEG'

    # invalid video id returns False
    monkeypatch.setattr(fetch, 'bilibili_video_id', lambda url: None)
    assert fetch.bilibili_fetch('https://www.bilibili.com/bad', 'b', out, tmp_path, lambda *a: None) is False


def test_run_audio_fetch_drm_fallback_and_failure(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    statuses: list[tuple] = []
    manifests: list[dict] = []
    started: list[tuple] = []

    class FakeStudio:
        ROOT = tmp_path
        LOCK = fetch.threading.Lock()
        JOBS: dict = {'track': {}}

        def set_status(self, *args, **kwargs):
            statuses.append((args, kwargs))

        def song_dir(self, name: str) -> Path:
            return tmp_path / 'music' / name

        def audio_mp3(self, name: str) -> Path:
            return tmp_path / 'music' / name / f'{name}.mp3'

        def write_manifest(self, name: str, **kwargs):
            manifests.append({'name': name, **kwargs})

        def run_adt_pipeline(self, name: str, mp3: Path):
            started.append((name, mp3))

    monkeypatch.setattr(fetch, 'resolve_music_metadata', lambda url, platform=None, root=None: ('Song', 'Artist'))

    def fake_once(target, name, tmpl, out, cookie, platform, root, set_status, search=False, studio=None):
        assert search is True
        Path(out).write_bytes(b'PUBLICMP3')
        return True

    monkeypatch.setattr(fetch, 'ytdlp_audio_fetch_once', fake_once)

    class ImmediateThread:
        def __init__(self, target, args=(), daemon=True):
            self._target = target
            self._args = args

        def start(self):
            self._target(*self._args)

    monkeypatch.setattr(fetch.threading, 'Thread', ImmediateThread)

    fetch.run_audio_fetch('https://open.spotify.com/track/1', 'track', FakeStudio(), 'spotify')
    assert manifests[0]['audioMatchedPublic'] is True
    assert len(started) == 1
    assert started[0][1].read_bytes() == b'PUBLICMP3'

    # Failure sets error status
    monkeypatch.setattr(fetch, 'ytdlp_audio_fetch_once', lambda *a, **k: False)
    statuses.clear()
    fetch.run_audio_fetch('https://open.spotify.com/track/1', 'track', FakeStudio(), 'spotify')
    assert statuses[-1][1].get('error')
