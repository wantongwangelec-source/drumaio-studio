from scripts.omr_studio import _video_platform, _ytdlp_command


def test_video_platform_recognizes_bilibili_and_youtube_links():
    assert _video_platform("https://www.bilibili.com/video/BV1xx411c7mD") == "bilibili"
    assert _video_platform("https://b23.tv/abc123") == "bilibili"
    assert _video_platform("BV1xx411c7mD") == "bilibili"
    assert _video_platform("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "youtube"
    assert _video_platform("https://youtu.be/dQw4w9WgXcQ") == "youtube"
    assert _video_platform("https://youtube.com/shorts/dQw4w9WgXcQ") == "youtube"


def test_video_platform_rejects_lookalike_and_unsupported_hosts():
    assert _video_platform("https://youtube.com.example.test/watch?v=123") is None
    assert _video_platform("https://notbilibili.com/video/BV1xx411c7mD") is None
    assert _video_platform("https://vimeo.com/123") is None


def test_youtube_ytdlp_command_does_not_send_bilibili_headers():
    cmd = _ytdlp_command(
        "https://youtu.be/dQw4w9WgXcQ",
        "music/test.%(ext)s",
        [],
        "youtube",
    )

    assert "--no-playlist" in cmd
    assert "--merge-output-format" in cmd
    assert "--referer" not in cmd
    assert not any("bilibili.com" in part for part in cmd)


def test_bilibili_ytdlp_command_keeps_site_headers_and_cookies():
    cmd = _ytdlp_command(
        "https://www.bilibili.com/video/BV1xx411c7mD",
        "music/test.%(ext)s",
        ["--cookies", "bili_cookies.txt"],
        "bilibili",
    )

    assert cmd[cmd.index("--referer") + 1] == "https://www.bilibili.com/"
    assert cmd[cmd.index("--cookies") + 1] == "bili_cookies.txt"


def test_is_raw_video_id_detects_bare_ids_without_flagging_song_titles():
    from scripts.studio import fetch

    assert fetch.is_raw_video_id("BV1Zj421S7Dc")
    assert fetch.is_raw_video_id("bv1xx411c7md")
    assert fetch.is_raw_video_id("av170001")
    assert fetch.is_raw_video_id("dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    assert not fetch.is_raw_video_id("Smells Like Teen Spirit")
    assert not fetch.is_raw_video_id("Nirvana - Smells Like Teen Spirit")
    assert not fetch.is_raw_video_id("Faint")


def test_resolve_video_title_uses_bilibili_api_and_strips_platform_suffix(monkeypatch, tmp_path):
    from scripts.studio import fetch

    monkeypatch.setattr(
        fetch,
        "bili_api",
        lambda api, params, sessdata=None: {
            "code": 0,
            "data": {"title": "【架子鼓谱】Nirvana - Smells Like Teen Spirit_哔哩哔哩_bilibili"},
        },
    )
    title = fetch.resolve_video_title(
        "https://www.bilibili.com/video/BV1Zj421S7Dc",
        platform="bilibili",
        root=tmp_path,
    )
    assert title == "【架子鼓谱】Nirvana - Smells Like Teen Spirit"


def test_fetch_url_auto_resolves_missing_or_raw_bv_name_and_deduplicates(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio
    from scripts.studio import fetch

    (tmp_path / "music").mkdir()
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "FETCH_STATE", {"active": False, "last": 0.0})
    monkeypatch.setattr(studio, "JOBS", {})
    monkeypatch.setattr(
        fetch,
        "resolve_video_title",
        lambda url, platform=None, root=None: "Nirvana - Smells Like Teen Spirit",
    )
    started = []

    class _FakeThread:
        def __init__(self, target=None, args=(), daemon=True):
            started.append((target, args))

        def start(self):
            pass

    monkeypatch.setattr(studio.threading, "Thread", _FakeThread)
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    # 1. Omitted name auto-resolves video title
    res = client.post("/api/fetch-url", json={"url": "https://www.bilibili.com/video/BV1Zj421S7Dc"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["name"] == "Nirvana - Smells Like Teen Spirit"
    assert body["resolvedTitle"] is True
    assert started[-1][1][1] == "Nirvana - Smells Like Teen Spirit"

    # 2. Raw BV ID also upgrades to resolved title and deduplicates existing song
    (tmp_path / "music" / "Nirvana - Smells Like Teen Spirit.mp4").write_bytes(b"mp4")
    studio.FETCH_STATE["active"] = False
    studio.FETCH_STATE["last"] = 0.0
    res2 = client.post(
        "/api/fetch-url",
        json={"url": "https://www.bilibili.com/video/BV1Zj421S7Dc", "name": "BV1Zj421S7Dc"},
    )
    assert res2.status_code == 200
    assert res2.json()["name"] == "Nirvana - Smells Like Teen Spirit 2"


def test_song_endpoint_returns_409_processing_instead_of_500_while_job_is_running(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio

    (tmp_path / "music").mkdir()
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(
        studio,
        "JOBS",
        {"InFlight": {"stage": "逐行识别鼓谱（12/31 行）", "pct": 77, "error": None}},
    )
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    res = client.get("/api/song", params={"name": "InFlight"})
    assert res.status_code == 409
    body = res.json()
    assert body["err"] == "processing"
    assert body["processing"] is True
    assert body["job"]["pct"] == 77

    # Nonexistent song with no active job returns 404 (not 500)
    res_missing = client.get("/api/song", params={"name": "DoesNotExist"})
    assert res_missing.status_code == 404


def test_status_endpoint_reports_running_done_and_supports_wait(monkeypatch):
    import threading
    import time
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio

    monkeypatch.setattr(
        studio,
        "JOBS",
        {"DemoJob": {"stage": "抽帧（视频采样）", "pct": 10, "error": None}},
    )

    def _bump():
        time.sleep(0.15)
        with studio.LOCK:
            studio.JOBS["DemoJob"] = {"stage": "逐行识别鼓谱", "pct": 70, "error": None}

    t = threading.Thread(target=_bump, daemon=True)
    t.start()
    client = TestClient(studio.app, base_url="http://127.0.0.1")
    res = client.get(
        "/api/status",
        params={"name": "DemoJob", "wait": 2, "since_stage": "抽帧（视频采样）", "since_pct": 10},
    )
    t.join(timeout=2)
    assert res.status_code == 200
    data = res.json()
    assert data["pct"] == 70
    assert data["running"] is True
    assert data["done"] is False


def test_draft_custom_options_and_export_file_endpoint(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio

    (tmp_path / "music").mkdir()
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    res = client.post(
        "/api/draft",
        json={
            "name": "Odd Groove",
            "bars": 4,
            "meter": [7, 8],
            "bpm": 108.5,
            "grooveFeel": "shuffle-8",
            "scoreTitle": "Odd Groove Study",
            "subtitle": "7/8 Shuffle",
            "author": "AI Coach",
        },
    )
    assert res.status_code == 200
    song = client.get("/api/song", params={"name": "Odd Groove"}).json()
    assert song["tempo"]["bpm"] == 108.5
    assert song["timeSignature"] == [7, 8]
    assert song["grooveFeel"] == "shuffle-8"
    assert song["scoreTitle"] == "Odd Groove Study"
    assert song["subtitle"] == "7/8 Shuffle"
    assert song["author"] == "AI Coach"

    # Export to .dmo inside DRUMAIO_DATA_DIR/exports/
    exp = client.post("/api/export-file", json={"name": "Odd Groove", "format": "dmo"})
    assert exp.status_code == 200
    exp_body = exp.json()
    assert exp_body["ok"] is True
    assert exp_body["relativePath"].startswith("exports/")
    assert (tmp_path / exp_body["relativePath"]).is_file()
    assert exp_body["bytes"] > 100

    # PDF/MP4 returns actionable 400 guidance pointing to Performance modal
    exp_pdf = client.post("/api/export-file", json={"name": "Odd Groove", "format": "pdf"})
    assert exp_pdf.status_code == 400
    assert "Performance" in exp_pdf.json()["error"]
