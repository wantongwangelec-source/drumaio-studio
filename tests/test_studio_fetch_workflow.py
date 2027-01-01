import io
from pathlib import Path
from types import SimpleNamespace

from scripts.studio import fetch


def test_direct_download_streams_chunks_and_reports_monotone_progress(monkeypatch, tmp_path):
    payload = b"a" * 270_000 + b"b" * 300_000
    reader = io.BytesIO(payload)
    reader.headers = {"Content-Length": str(len(payload))}

    def open_request(request, *, timeout):
        assert request.full_url == "https://example.invalid/clip"
        assert timeout == 60
        assert "Referer" not in request.headers
        return reader

    monkeypatch.setattr(fetch, "_open_http_url", open_request)
    progress = []
    path = tmp_path / "clip.mp4"
    fetch.http_download("https://example.invalid/clip", path, "clip", "Downloading",
                        lambda *args: progress.append(args))
    assert path.read_bytes() == payload
    assert [item[2] for item in progress] == sorted(item[2] for item in progress)
    assert len(progress) == 3
    assert progress[-1] == ("clip", "Downloading", 95)

    # Non-http(s) URLs and spoofed b23 substring query params must be rejected
    import pytest
    with pytest.raises(ValueError):
        fetch.http_download("file:///etc/passwd", path, "clip", "Downloading", lambda *_: None)
    assert fetch.bilibili_video_id("https://evil.example/?ref=b23.tv") is None


def test_direct_platform_download_chooses_requested_part_and_compatible_streams(monkeypatch, tmp_path):
    url = "https://www.bilibili.com/video/BV1xx411c7mD?p=2"
    (tmp_path / ".cache").mkdir()
    (tmp_path / ".cache" / "bili_cookies.txt").write_text(
        "# test-only fixture\n.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tfixture-only\n"
    )
    requested = []

    def json_api(endpoint, params, session):
        requested.append((endpoint, params, session))
        if endpoint == fetch.BILI_VIEW_API:
            return {"code": 0, "data": {"pages": [{"cid": 131}, {"cid": 133}]}}
        return {"code": 0, "data": {"dash": {
            "video": [
                {"codecid": 12, "bandwidth": 4000, "baseUrl": "https://example.invalid/other-codec"},
                {"codecid": 7, "bandwidth": 1000, "base_url": "https://example.invalid/avc"},
            ],
            "audio": [
                {"bandwidth": 50, "baseUrl": "https://example.invalid/low-audio"},
                {"bandwidth": 100, "baseUrl": "https://example.invalid/high-audio"},
            ],
        }}}

    downloaded = []

    def download(source, path, *_):
        downloaded.append(source)
        path.write_text(source)

    def mux(argv, *, cwd, check):
        assert cwd == tmp_path and check
        assert Path(argv[5]).read_text() == downloaded[0]
        assert Path(argv[7]).read_text() == downloaded[1]
        Path(argv[-1]).write_bytes(b"combined media")

    monkeypatch.setattr(fetch, "bili_api", json_api)
    monkeypatch.setattr(fetch, "http_download", download)
    monkeypatch.setattr(fetch, "subprocess", SimpleNamespace(run=mux))
    out = tmp_path / "clip.mp4"
    assert fetch.bilibili_fetch(url, "clip", out, tmp_path, lambda *_: None)
    assert requested[0] == (fetch.BILI_VIEW_API, {"bvid": "BV1xx411c7mD"}, "fixture-only")
    assert requested[1][1]["cid"] == 133
    assert downloaded == ["https://example.invalid/avc", "https://example.invalid/high-audio"]
    assert out.read_bytes() == b"combined media"
    assert not out.with_suffix(".v.mp4").exists() and not out.with_suffix(".a.m4a").exists()


def test_download_process_progress_keeps_supported_container_as_fallback(monkeypatch, tmp_path):
    music = tmp_path / "music"
    music.mkdir()
    (music / "clip.webm").write_bytes(b"fixture")
    process = SimpleNamespace(
        stdout=["[download]   40.0% of 12MiB", "[Merger] Merging files"],
        returncode=0, wait=lambda: None,
    )

    def popen(argv, **options):
        assert argv[argv.index("--extractor-args") + 1] == "youtube:player_client=mweb"
        assert options["cwd"] == tmp_path
        return process

    monkeypatch.setattr(fetch, "subprocess", SimpleNamespace(
        Popen=popen, PIPE=object(), STDOUT=object(),
    ))
    progress = []
    out = music / "clip.mp4"
    assert fetch.ytdlp_fetch_once("https://youtu.be/fixture", "clip", str(music / "clip.%(ext)s"), out, [],
                                 "youtube", tmp_path, lambda *args: progress.append(args), client="mweb")
    assert [event[2] for event in progress] == [5, 41, 97]
    assert out.read_bytes() == b"fixture"
    assert not (music / "clip.webm").exists()


def test_fetch_fallbacks_clear_partial_files_and_forward_the_requested_route(monkeypatch, tmp_path):
    music = tmp_path / "music"
    music.mkdir()
    (tmp_path / ".cache").mkdir()
    cookie = tmp_path / ".cache" / "bili_cookies.txt"
    cookie.touch()
    calls = []
    status = []
    scheduled = []
    selected = tmp_path / "uploads" / "clip.mp4"

    def failed_partial(_url, name, out, *_):
        assert not out.exists()
        calls.append("direct")
        out.write_bytes(b"partial direct")
        return False

    def fail_with_cookie(_url, _name, _tmpl, out, cookies, *_):
        assert not out.exists()
        assert cookies == ["--cookies", str(cookie)]
        calls.append("cookies")
        out.write_bytes(b"partial cookies")
        return False

    def success(_url, _name, out, *_):
        assert not out.exists()
        calls.append("fallback")
        out.write_bytes(b"finished")
        return True

    fixture = SimpleNamespace(
        ROOT=tmp_path, set_status=lambda *a, **k: status.append((a, k)),
        upload_video=lambda _: selected,
        start_media_pipeline=lambda *a, **k: scheduled.append((a, k)),
    )
    monkeypatch.setattr(fetch, "FETCH_STATE", {"active": True, "last": 0})
    monkeypatch.setattr(fetch, "bilibili_fetch", failed_partial)
    monkeypatch.setattr(fetch, "ytdlp_fetch", fail_with_cookie)
    monkeypatch.setattr(fetch, "snapany_fetch", success)
    monkeypatch.setattr(fetch, "video_height", lambda _: 720)
    fetch.run_fetch("https://www.bilibili.com/video/BV1xx411c7mD", "clip", fixture, route="omr", step=3.5)
    assert calls == ["direct", "cookies", "fallback"]
    assert selected.read_bytes() == b"finished"
    assert scheduled == [(("clip", selected), {"step": 3.5, "route": "omr"})]
    assert "720p" in status[-1][0][1] and "OMR" in status[-1][0][1]
    assert fetch.FETCH_STATE["active"] is False
    assert fetch.FETCH_STATE["last"] > 0


def test_youtube_download_retries_alternate_clients_before_failing_explicitly(monkeypatch, tmp_path):
    (tmp_path / "music").mkdir()
    tried = []
    states = []

    def download_once(*args):
        tried.append(args[-1])
        return False

    fixture = SimpleNamespace(ROOT=tmp_path, set_status=lambda *a, **k: states.append((a, k)))
    monkeypatch.setattr(fetch, "FETCH_STATE", {"active": True, "last": 0})
    monkeypatch.setattr(fetch, "ytdlp_fetch_once", download_once)
    fetch.run_fetch("https://youtu.be/fixture", "clip", fixture)
    assert tried == ["web_embedded", "mweb", None]
    assert states[-1][0][-1] == 100
    assert "yt-dlp" in states[-1][1]["error"]
    assert fetch.FETCH_STATE["active"] is False
