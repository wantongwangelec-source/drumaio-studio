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
