import pytest
from fastapi.testclient import TestClient


def test_notation_data_module_exports_and_normalizes():
    from scripts.studio import notation_data as nd

    assert nd.tuplet_span({"start": 4, "len": 4}) == (4, 4)
    assert nd.tuplet_span({"beat": 2}) == (4, 4)
    tups = nd.normalize_tuplet_beats(
        [{"start": 0, "len": 4, "count": 3, "hits": [{"slot": 0, "drums": {"Snare": 1}}]}]
    )
    assert tups == [{"start": 0, "len": 4, "count": 3, "hits": [{"slot": 0, "drums": {"Snare": 1}}]}]
    dyn = nd.normalize_dynamics([{"start": 0, "len": 8, "mode": "cresc"}], total_bars=2)
    assert dyn == [{"start": 0, "len": 8, "mode": "cresc"}]
    assert nd.normalize_system_breaks([5, 1, 5, 0, -2]) == [1, 5]


def test_notation_data_rejects_fractional_zero_len_and_unscoped_drums():
    from scripts.studio import notation_data as nd

    with pytest.raises(ValueError):
        nd.normalize_tuplet_beats([{"start": 0, "len": 0, "count": 3, "hits": []}])
    with pytest.raises(ValueError):
        nd.normalize_tuplet_beats([{"start": 0.5, "len": 4, "count": 3, "hits": []}])
    with pytest.raises(ValueError):
        nd.normalize_tuplet_beats([
            {"start": 0, "len": 4, "count": 3, "rows": ["Snare"], "hits": [{"slot": 0, "drums": {"Kick": 1}}]}
        ])
    with pytest.raises(ValueError):
        nd.normalize_dynamics([{"start": 0.5, "len": 4, "mode": "cresc"}], total_bars=2)


def test_fetch_module_exports_platform_and_ytdlp():
    from scripts.studio import fetch

    assert fetch.video_platform("BV1xx411c7mD") == "bilibili"
    assert fetch.video_platform("https://youtu.be/dQw4w9WgXcQ") == "youtube"
    assert fetch.video_platform("https://music.youtube.com/watch?v=dQw4w9WgXcQ") == "youtube_music"
    assert fetch.video_platform("https://music.163.com/#/song?id=186016") == "netease"
    assert fetch.video_platform("https://y.music.163.com/m/song?id=186016") == "netease"
    assert fetch.video_platform("https://y.qq.com/n/ryqq/songDetail/001RaE0n4DUXY9") == "qqmusic"
    assert fetch.video_platform("https://music.apple.com/cn/album/test/123?i=456") == "apple_music"
    assert fetch.video_platform("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC") == "spotify"
    assert fetch.video_platform("https://soundcloud.com/artist/track") == "soundcloud"
    assert fetch.video_platform("https://artist.bandcamp.com/track/song") == "bandcamp"
    assert fetch.video_platform("https://www.kuwo.cn/play_detail/123456") == "kuwo"
    assert fetch.video_platform("https://example.com/v") is None
    assert fetch.is_audio_platform("bilibili") is False
    assert fetch.is_audio_platform("youtube") is False
    assert fetch.is_audio_platform("netease") is True
    assert fetch.is_audio_platform("qqmusic") is True
    assert fetch.is_audio_platform("apple_music") is True
    assert fetch.is_audio_platform("spotify") is True
    assert fetch.music_track_id("https://music.163.com/#/song?id=186016", "netease") == "186016"
    assert fetch.music_track_id("https://y.qq.com/n/ryqq/songDetail/001RaE0n4DUXY9", "qqmusic") == "001RaE0n4DUXY9"
    assert fetch.music_track_id("https://music.apple.com/cn/album/test/123?i=456", "apple_music") == "456"
    assert fetch.music_track_id("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", "spotify") == "4uLU6hMCjMI75M1A2tKUQC"
    assert fetch.is_raw_video_id("3321349505", "https://music.163.com/#/song?id=3321349505") is True
    assert fetch.is_raw_video_id("4uLU6hMCjMI75M1A2tKUQC", "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC") is True
    assert fetch.is_raw_video_id("My Custom Title", "https://music.163.com/#/song?id=3321349505") is False
    audio_cmd = fetch.ytdlp_audio_command("https://music.163.com/song?id=186016", "out.%(ext)s", None, "netease")
    assert "-x" in audio_cmd and "--audio-format" in audio_cmd and "mp3" in audio_cmd
    cmd = fetch.ytdlp_command("https://youtu.be/abc", "out.%(ext)s", None, "youtube")
    assert "yt-dlp" in cmd


def test_web_assets_serves_built_spa_and_blocks_traversal(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    web_dir = tmp_path / "build" / "web"
    assets_dir = web_dir / "assets"
    assets_dir.mkdir(parents=True)
    (web_dir / "index.html").write_text("<!doctype html><div id='root'>SPA</div>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("nope", encoding="utf-8")

    monkeypatch.setattr(studio, "CODE_ROOT", tmp_path)
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    r = client.get("/")
    assert r.status_code == 200
    assert "SPA" in r.text
    assert r.headers.get("cache-control") == "no-store"

    r_asset = client.get("/assets/app.js")
    assert r_asset.status_code == 200
    assert "console.log('ok')" in r_asset.text

    r_bad = client.get("/assets/../../secret.txt")
    assert r_bad.status_code in (400, 404)


def test_web_assets_requires_built_spa(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    monkeypatch.setattr(studio, "CODE_ROOT", tmp_path)
    monkeypatch.delenv("DRUMAIO_REQUIRE_SPA", raising=False)
    client = TestClient(studio.app, base_url="http://127.0.0.1")
    # Legacy standalone HTML fallback was removed; missing build/web/index.html always fails cleanly with 503.
    r = client.get("/")
    assert r.status_code == 503
    assert "npm run build" in r.json()["error"]

    monkeypatch.setenv("DRUMAIO_REQUIRE_SPA", "1")
    r_strict = client.get("/")
    assert r_strict.status_code == 503


def test_classify_chart_frame_handles_480p_staves():
    import numpy as np
    from scripts import omr_studio as studio

    # Synthetic 852x480 light-background sheet with 2 five-line staves spaced 5px apart
    img = np.full((480, 852, 3), 240, dtype=np.uint8)
    for y0 in (80, 220):
        for k in range(5):
            y = y0 + k * 5
            img[y:y + 1, 40:810] = 20
    assert studio.classify_chart_frame(img) is True

    # Anti-aliased 480p compressed sheet where thin staff lines are gray (~175 on 240 white)
    aa_img = np.full((480, 852, 3), 240, dtype=np.uint8)
    for y0 in (80, 220):
        for k in range(5):
            y = y0 + k * 5
            aa_img[y:y + 1, 40:810] = 175
    assert studio.classify_chart_frame(aa_img) is True

    uniform_gray = np.full((480, 852, 3), 185, dtype=np.uint8)
    assert studio.classify_chart_frame(uniform_gray) is False

    dark = np.full((480, 852, 3), 20, dtype=np.uint8)
    assert studio.classify_chart_frame(dark) is False


def test_save_and_song_roundtrip_groove_feel_and_rejects_invalid(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    sdir = tmp_path / "music" / "ShuffleTest"
    sdir.mkdir(parents=True)
    grid = [[0] * 16 for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    (sdir / "omr_grid.json").write_text(
        '{"grid": ' + str(grid) + ', "total": 1, "drums": ' + __import__("json").dumps(studio.DRUMS) + '}',
        encoding="utf-8",
    )

    client = TestClient(studio.app, base_url="http://127.0.0.1")
    r_bad = client.post("/api/save", json={
        "name": "ShuffleTest", "grid": grid, "total": 1, "bpm": 87, "ts": 4, "grooveFeel": "invalid-feel"
    })
    assert r_bad.status_code == 400

    r_ok = client.post("/api/save", json={
        "name": "ShuffleTest", "grid": grid, "total": 1, "bpm": 87, "ts": 4, "grooveFeel": "shuffle-8"
    })
    assert r_ok.status_code == 200
    r_song = client.get("/api/song?name=ShuffleTest")
    assert r_song.status_code == 200
    assert r_song.json().get("grooveFeel") == "shuffle-8"


def test_ingest_endpoints_and_capabilities_respect_user_route(tmp_path, monkeypatch):
    import threading
    from types import SimpleNamespace
    from scripts import omr_studio as studio
    from scripts.studio import fetch

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir(parents=True, exist_ok=True)
    studio.FETCH_STATE["active"] = False
    studio.FETCH_STATE["last"] = 0.0
    studio.JOBS.clear()

    client = TestClient(studio.app, base_url="http://127.0.0.1")

    # 1. /api/capabilities reports OMR + truthful ADT dependency readiness
    cap = client.get("/api/capabilities")
    assert cap.status_code == 200
    cap_data = cap.json()
    assert cap_data["ok"] is True
    assert cap_data["omr"] is True
    assert isinstance(cap_data["adt"], bool)
    assert isinstance(cap_data["missingAdt"], list)

    # 2. /api/fetch-url validates route and forwards (route, step)
    bad_fetch = client.post("/api/fetch-url", json={
        "url": "https://www.bilibili.com/video/BV1xx411c7mD",
        "name": "bad_route_song",
        "route": "unknown",
    })
    assert bad_fetch.status_code == 400

    fetch_calls = []
    done = threading.Event()

    def fake_run_fetch(url, name, platform=None, route="auto", step=8.0):
        fetch_calls.append((url, name, platform, route, step))
        studio.FETCH_STATE["active"] = False
        done.set()

    monkeypatch.setattr(studio, "run_fetch", fake_run_fetch)
    ok_fetch = client.post("/api/fetch-url", json={
        "url": "https://www.bilibili.com/video/BV1xx411c7mD",
        "name": "adt_url_song",
        "route": "adt",
        "step": 4,
    })
    assert ok_fetch.status_code == 200
    assert ok_fetch.json()["route"] == "adt"
    assert done.wait(2.0)
    assert fetch_calls == [("https://www.bilibili.com/video/BV1xx411c7mD", "adt_url_song", "bilibili", "adt", 4.0)]

    # 3. /api/upload honors explicit route for video & rejects route=omr on audio
    routed_calls = []
    monkeypatch.setattr(
        studio,
        "start_media_pipeline",
        lambda name, mp4_path, step=8.0, route="auto", trim_to_drums=False: routed_calls.append((name, route, step)),
    )
    r_vid = client.post(
        "/api/upload",
        data={"step": "6", "route": "adt"},
        files={"file": ("clip.mp4", b"fake-mp4-bytes", "video/mp4")},
    )
    assert r_vid.status_code == 200
    assert r_vid.json()["route"] == "adt"
    assert routed_calls == [("clip", "adt", 6.0)]

    r_audio_omr = client.post(
        "/api/upload",
        data={"step": "8", "route": "omr"},
        files={"file": ("track.mp3", b"fake-mp3-bytes", "audio/mpeg")},
    )
    assert r_audio_omr.status_code == 400

    # 4. scripts/studio/fetch.py forwards explicit route to studio.start_media_pipeline
    started = []
    statuses = []
    fake_studio = SimpleNamespace(
        ROOT=tmp_path,
        set_status=lambda *a, **kw: statuses.append(a),
        upload_video=lambda n: tmp_path / ".cache" / "omr_uploads" / f"{n}.mp4",
        run_auto_pipeline=lambda *a, **kw: started.append(("auto", a)),
        start_media_pipeline=lambda n, mp4, step=8.0, route="auto": started.append(("explicit", n, route, step)),
    )

    def fake_bili_fetch(u, n, out_p, r, s):
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_bytes(b"video-data")
        return True

    monkeypatch.setattr(fetch, "bilibili_fetch", fake_bili_fetch)
    monkeypatch.setattr(fetch, "video_height", lambda *a, **kw: 1080)
    fetch.FETCH_STATE["active"] = False
    fetch.FETCH_STATE["last"] = 0.0
    fetch.run_fetch("https://www.bilibili.com/video/BV1xx411c7mD", "route_vid", fake_studio, route="omr", step=2.5)
    assert started == [("explicit", "route_vid", "omr", 2.5)]
    assert not any("失败" in str(st) for st in statuses)


def test_select_demucs_config_uses_fast_single_model_on_cpu(monkeypatch):
    import sys
    from pathlib import Path
    sidecar_src = str(Path(__file__).resolve().parent.parent / "sidecar" / "src")
    if sidecar_src not in sys.path:
        sys.path.insert(0, sidecar_src)
    from drummer_adt.separate_drums import select_demucs_config

    monkeypatch.delenv("DRUMMER_DEMUCS_MODEL", raising=False)
    assert select_demucs_config("cpu") == ("htdemucs", 0)
    assert select_demucs_config("cuda") == ("htdemucs_ft", 1)
    assert select_demucs_config("mps") == ("htdemucs_ft", 1)
    assert select_demucs_config("cpu", "htdemucs_ft") == ("htdemucs_ft", 0)

    monkeypatch.setenv("DRUMMER_DEMUCS_MODEL", "htdemucs_ft")
    assert select_demucs_config("cpu") == ("htdemucs_ft", 0)


def test_merge_sliver_bars_coalesces_dense_fill_stems():
    from scripts import omr_crops

    # Real f0155.png Bar 84 fragmentation from BV1rZ421K7zZ: dense stems split
    # Bar 4 into 8 narrow slices so naive median width shrank to 74px.
    f0155_bars = [
        (68, 398), (398, 777), (777, 1076),
        (1076, 1153), (1153, 1178), (1178, 1252), (1252, 1276),
        (1276, 1350), (1350, 1374), (1374, 1438), (1438, 1623),
    ]
    assert omr_crops.merge_sliver_bars(f0155_bars, sp=12.0) == [
        (68, 398), (398, 777), (777, 1076), (1076, 1623),
    ]

    # Normal 4-bar row stays untouched.
    normal = [(70, 420), (420, 770), (770, 1120), (1120, 1470)]
    assert omr_crops.merge_sliver_bars(normal, sp=12.0) == normal

    # Leading clef/timesig sliver merges right; trailing end-bar sliver merges left.
    assert omr_crops.merge_sliver_bars(
        [(50, 130), (130, 480), (480, 830), (830, 1180)], sp=12.0
    ) == [(50, 480), (480, 830), (830, 1180)]
    assert omr_crops.merge_sliver_bars(
        [(70, 420), (420, 770), (770, 1120), (1120, 1180)], sp=12.0
    ) == [(70, 420), (420, 770), (770, 1180)]


def test_maybe_fix_half_bar_phase_corrects_inverted_halftime_only():
    import sys
    from pathlib import Path

    sidecar_src = str(Path(__file__).resolve().parent.parent / "sidecar" / "src")
    if sidecar_src not in sys.path:
        sys.path.insert(0, sidecar_src)
    from drummer_adt.pipeline import _maybe_fix_half_bar_phase

    bar_dur = 1.6  # 150 BPM in 4/4
    first_db = 0.8
    downs = [first_db + i * bar_dur for i in range(16)]

    # Case 1: Inverted half-time (Snare at beat 1, Kick at beat 3 + 3&).
    inv_kicks = []
    inv_snares = []
    for d in downs:
        inv_snares.append(d + 0.005)
        inv_kicks.append(d + 0.50 * bar_dur)
        inv_kicks.append(d + 0.625 * bar_dur)
    new_db, new_downs, fixed = _maybe_fix_half_bar_phase(
        inv_kicks, inv_snares, first_db, downs, bar_dur, numerator=4
    )
    assert fixed is True
    assert abs(new_db - (first_db + 0.5 * bar_dur)) < 1e-6
    assert abs(new_downs[0] - (downs[0] + 0.5 * bar_dur)) < 1e-6

    # Case 2: Normal half-time (Kick on 1, Snare on 3) must NOT shift.
    norm_kicks = [d for d in downs]
    norm_snares = [d + 0.5 * bar_dur for d in downs]
    new_db2, new_downs2, fixed2 = _maybe_fix_half_bar_phase(
        norm_kicks, norm_snares, first_db, downs, bar_dur, numerator=4
    )
    assert fixed2 is False
    assert new_db2 == first_db
    assert new_downs2 == downs

    # Case 3: Standard 2 & 4 backbeat rock must NOT shift.
    rock_kicks = [t for d in downs for t in (d, d + 0.5 * bar_dur)]
    rock_snares = [t for d in downs for t in (d + 0.25 * bar_dur, d + 0.75 * bar_dur)]
    new_db3, _, fixed3 = _maybe_fix_half_bar_phase(
        rock_kicks, rock_snares, first_db, downs, bar_dur, numerator=4
    )
    assert fixed3 is False
    assert new_db3 == first_db

    # Case 4: Non-4/4 meter must NOT shift.
    new_db4, _, fixed4 = _maybe_fix_half_bar_phase(
        inv_kicks, inv_snares, first_db, downs, bar_dur, numerator=3
    )
    assert fixed4 is False
    assert new_db4 == first_db


def test_default_adt_transcriber_and_grid_padding(monkeypatch, tmp_path):
    monkeypatch.setenv("DRUMAIO_DATA_DIR", str(tmp_path / "data"))
    import importlib
    from scripts import omr_studio

    importlib.reload(omr_studio)

    monkeypatch.delenv("DRUMMER_ADT_TRANSCRIBER", raising=False)
    assert omr_studio._default_adt_transcriber("cpu") == "adtof"
    assert omr_studio._default_adt_transcriber("cuda") == "hybrid"
    assert omr_studio._default_adt_transcriber("mps") == "hybrid"

    monkeypatch.setenv("DRUMMER_ADT_TRANSCRIBER", "hybrid")
    assert omr_studio._default_adt_transcriber("cpu") == "hybrid"

    padded = omr_studio._pad_grid_to_drums([[""] * 16] * 10)
    assert len(padded) == len(omr_studio.DRUMS)
    assert len(padded[-1]) == 16


def test_sounds_api_serves_curated_drum_kits_and_layers(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    kits_root = tmp_path / "drum-kits"
    for kit in studio.DRUM_KITS:
        kdir = kits_root / kit
        kdir.mkdir(parents=True)
        (kdir / "snare-normal.mp3").write_bytes(b"ID3" + kit.encode() + b"-normal")
        (kdir / "snare-ghost.mp3").write_bytes(b"ID3" + kit.encode() + b"-ghost")
        (kdir / "snare-accent.mp3").write_bytes(b"ID3" + kit.encode() + b"-accent")

    monkeypatch.setattr(studio, "DRUM_KITS_DIR", kits_root)
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    listed = client.get("/api/sounds")
    assert listed.status_code == 200
    payload = listed.json()
    assert payload["kits"] == list(studio.DRUM_KITS)
    snare_ids = [entry["id"] for entry in payload["sounds"]["Snare"]]
    assert "kit:rock" in snare_ids
    assert "kit:funk" in snare_ids

    r_ghost = client.get("/api/sound", params={"drum": "Snare", "variant": "kit:rock", "layer": "ghost"})
    assert r_ghost.status_code == 200
    assert r_ghost.headers["content-type"].startswith("audio/mpeg")
    assert b"rock-ghost" in r_ghost.content

    r_bad_kit = client.get("/api/sound", params={"drum": "Snare", "variant": "kit:../evil", "layer": "normal"})
    assert r_bad_kit.status_code == 404
    r_bad_kit = client.get("/api/sound", params={"drum": "Unknown", "variant": "kit:rock", "layer": "normal"})
    assert r_bad_kit.status_code == 404


def test_videos_api_includes_inflight_and_failed_jobs(tmp_path, monkeypatch):
    import json
    from scripts import omr_studio as studio

    (tmp_path / "music" / "DoneSong").mkdir(parents=True)
    (tmp_path / "music" / "DoneSong" / "omr_grid.json").write_text(
        json.dumps(
            {
                "bpm": 120,
                "ts": 4,
                "total": 2,
                "drums": ["Kick"],
                "grid": [[0] * 32],
                "bars": [{"bar": 1}, {"bar": 2}],
            }
        ),
        encoding="utf-8",
    )

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    with studio.LOCK:
        saved_jobs = dict(studio.JOBS)
        studio.JOBS.clear()
        studio.JOBS["DownloadingSong"] = {
            "stage": "下载视频中",
            "pct": 25,
            "error": None,
            "paused": None,
        }
        studio.JOBS["BrokenSong"] = {
            "stage": "下载失败",
            "pct": 100,
            "error": "yt-dlp failed",
            "paused": None,
        }

    try:
        client = TestClient(studio.app, base_url="http://127.0.0.1")
        res = client.get("/api/videos")
        assert res.status_code == 200
        videos = res.json()["videos"]
        by_name = {v["name"]: v for v in videos}
        assert {"DownloadingSong", "BrokenSong", "DoneSong"} <= set(by_name.keys())
        assert videos[0]["name"] == "DownloadingSong"
        assert by_name["DownloadingSong"]["job"]["pct"] == 25
        assert by_name["DownloadingSong"]["processed"] is False
        assert by_name["BrokenSong"]["job"]["error"] == "yt-dlp failed"
    finally:
        with studio.LOCK:
            studio.JOBS.clear()
            studio.JOBS.update(saved_jobs)


def test_omr_detects_light_gray_staff_lines_without_breaking_dark_staffs():
    import numpy as np
    from scripts import omr_bars, omr_crops

    def make_page(line_gray: int) -> np.ndarray:
        img = np.full((240, 800), 248, dtype=np.uint8)
        # Draw 5 horizontal staff lines across the page with spacing 12px
        ys = [60, 72, 84, 96, 108]
        for y in ys:
            img[y, 60:740] = line_gray
        # Draw vertical barlines spanning top..bottom
        for bx in (60, 230, 400, 570, 740):
            img[60:109, bx : bx + 2] = line_gray
        return img

    dark = make_page(40)
    _, dark_sys, dark_thr = omr_crops.detect_frame_systems(dark, 32, 788)
    assert dark_thr == 150
    assert len(dark_sys) == 1
    assert len(omr_crops.barlines(dark, dark_sys[0][0], 32, 788, dark_sys[0][1], thresh=dark_thr)) >= 5

    # Regression for Lemon.mp4 where anti-aliased gray staff lines are ~168 on 248 background
    light = make_page(168)
    _, light_sys, light_thr = omr_crops.detect_frame_systems(light, 32, 788)
    assert light_thr > 150
    assert len(light_sys) == 1
    assert len(omr_crops.barlines(light, light_sys[0][0], 32, 788, light_sys[0][1], thresh=light_thr)) >= 5

    five, sp = omr_bars.staff_lines(light)
    assert len(five) == 5
    assert abs(sp - 12.0) <= 1.0


def test_sidecar_pure_helpers_import_without_optional_ml_packages():
    import subprocess
    import sys
    from pathlib import Path

    sidecar_src = str(Path(__file__).resolve().parent.parent / "sidecar" / "src")
    code = """
import importlib.abc
import sys

BLOCKED = ("torch", "torchaudio", "demucs", "audio_separator", "beat_this", "adtof_pytorch")

class _BlockML(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        top = fullname.split(".")[0]
        if top in BLOCKED:
            raise ModuleNotFoundError(f"blocked for macos-intel test: {fullname}")
        return None

sys.meta_path.insert(0, _BlockML())
sys.path.insert(0, sys.argv[1])

from drummer_adt.separate_drums import select_demucs_config
from drummer_adt.separate_drum_kit import STEM_LABELS
from drummer_adt.track_beats import _stable_bpm_from_ibi
from drummer_adt.transcribe_drums import TUNED_THRESHOLDS
from drummer_adt.pipeline import _maybe_fix_half_bar_phase

assert select_demucs_config("cpu") == ("htdemucs", 0)
assert "kick" in STEM_LABELS
assert abs(_stable_bpm_from_ibi([0.5, 0.5]) - 120.0) < 1e-6
assert len(TUNED_THRESHOLDS) == 5
_, _, fixed = _maybe_fix_half_bar_phase([1.0], [1.5], 1.0, [1.0, 3.0], 2.0, numerator=4)
assert fixed is False
"""
    proc = subprocess.run(
        [sys.executable, "-c", code, sidecar_src],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"stdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"


def test_omr_cv_digit_ocr_and_multirest_header_without_tesseract(monkeypatch):
    import cv2
    import numpy as np
    from scripts import omr_crops

    monkeypatch.setattr(omr_crops, "pytesseract", None)

    for expected in ("4", "5", "10", "14"):
        canvas = np.full((120, 260), 255, dtype=np.uint8)
        cv2.putText(canvas, expected, (70, 95), cv2.FONT_HERSHEY_DUPLEX, 2.0, 0, 5, cv2.LINE_AA)
        assert omr_crops._ocr_digits_cv(canvas < 150) == expected

    # Synthetic blue 4-bar multirest bar 1 with leading clef+meter ink + number "4" above staff
    frame = np.full((240, 900, 3), 248, dtype=np.uint8)
    for k in range(5):
        y = 90 + k * 12
        cv2.line(frame, (40, y), (860, y), (90, 90, 90), 1)
    # Leading clef + 4/4 block near left edge
    cv2.rectangle(frame, (48, 86), (92, 142), (30, 30, 30), -1)
    # Blue multi-rest beam across the inner body of the bar (leaving ends clean)
    cv2.rectangle(frame, (140, 108), (820, 118), (190, 90, 10), -1)
    cv2.putText(frame, "4", (470, 62), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (190, 90, 10), 3, cv2.LINE_AA)
    # Tempo + boxed Shuffle in header
    cv2.putText(frame, "= 87", (55, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (20, 20, 20), 2, cv2.LINE_AA)
    cv2.rectangle(frame, (132, 22), (218, 48), (40, 40, 40), 2)
    cv2.putText(frame, "Shuffle", (140, 41), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (20, 20, 20), 2, cv2.LINE_AA)

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    assert omr_crops.cell_multiplicity(gray, 90, 138, 12.0, 40, 860) == 4
    meta = omr_crops.detect_score_header_meta(frame, 90, 12.0)
    assert meta.get("grooveFeel") == "shuffle-8"
    assert meta.get("bpmHint") == 87


def test_omr_fill_empty_skips_stemless_rest_bars(tmp_path):
    import cv2
    import numpy as np
    from scripts import omr_bars

    bars_dir = tmp_path / "bars"
    bars_dir.mkdir(parents=True)

    # Bar 1: genuine rest bar (5 horizontal staff lines, 0 stems)
    rest_img = np.full((140, 300, 3), 248, dtype=np.uint8)
    for k in range(5):
        cv2.line(rest_img, (10, 45 + k * 12), (290, 45 + k * 12), (80, 80, 80), 1)
    cv2.imwrite(str(bars_dir / "bar001.png"), rest_img)

    # Bar 2: active groove bar with stems
    groove_img = rest_img.copy()
    for x in (60, 140, 220):
        cv2.line(groove_img, (x, 22), (x, 65), (20, 20, 20), 2)
    cv2.imwrite(str(bars_dir / "bar002.png"), groove_img)

    grid = [[0] * 32 for _ in omr_bars.DRUMS]
    grid[omr_bars.DRUMS.index("Snare")][16 + 4] = 1
    out_grid, copied = omr_bars.fill_empty_bars_from_visual_matches("Demo", grid, 2, bars_dir=bars_dir)
    assert 1 not in copied
    assert sum(out_grid[omr_bars.DRUMS.index("Snare")][:16]) == 0


def test_groove_feel_detection_distinguishes_straight_and_shuffle():
    import numpy as np
    from drummer_adt.groove import detect_groove_feel_from_onset_env
    from scripts import omr_studio

    times = np.linspace(0.0, 20.0, 2001)
    beats = np.arange(0.5, 19.5, 0.5)  # 120 BPM

    def synth_env(sub_offsets):
        env = np.full_like(times, 0.05)
        for b in beats:
            for off in sub_offsets:
                t = b + off * 0.5
                env += np.exp(-0.5 * ((times - t) / 0.012) ** 2) * 3.0
        return env

    assert detect_groove_feel_from_onset_env(synth_env([0.0, 0.5]), times, beats) == "straight"
    assert detect_groove_feel_from_onset_env(synth_env([0.0, 2.0 / 3.0]), times, beats) == "shuffle-8"
    assert detect_groove_feel_from_onset_env(synth_env([0.0, 1.0 / 3.0, 0.5, 5.0 / 6.0]), times, beats) == "shuffle-8"
    assert hasattr(omr_studio, "_groove_feel")


def test_videos_listing_caches_unchanged_songs_and_kit_sounds_set_cache_headers(tmp_path, monkeypatch):
    import json
    from fastapi.testclient import TestClient
    from scripts import omr_studio

    monkeypatch.setattr(omr_studio, "ROOT", tmp_path)
    music = tmp_path / "music"
    song_folder = music / "CacheGroove"
    song_folder.mkdir(parents=True)
    grid_path = song_folder / "omr_grid.json"
    grid_path.write_text(
        json.dumps({
            "drums": omr_studio.DRUMS,
            "total": 2,
            "bpm": 120,
            "ts": 4,
            "grid": [[0] * 32 for _ in omr_studio.DRUMS],
        }),
        encoding="utf-8",
    )

    calls = 0
    orig_effective_total = omr_studio._effective_total

    def counted_effective_total(name):
        nonlocal calls
        calls += 1
        return orig_effective_total(name)

    monkeypatch.setattr(omr_studio, "_effective_total", counted_effective_total)

    client = TestClient(omr_studio.app, base_url="http://127.0.0.1")
    r1 = client.get("/api/videos")
    assert r1.status_code == 200
    assert r1.json()["videos"][0]["name"] == "CacheGroove"
    assert calls == 1

    # Second call with unchanged files reuses cached song summary
    r2 = client.get("/api/videos")
    assert r2.status_code == 200
    assert r2.json()["videos"][0]["name"] == "CacheGroove"
    assert calls == 1

    # Modifying annotated_grid.json immediately invalidates cache
    ann_path = song_folder / "annotated_grid.json"
    ann_path.write_text(
        json.dumps({
            "drums": omr_studio.DRUMS,
            "total": 4,
            "bpm": 124,
            "ts": 4,
            "grid": [[0] * 64 for _ in omr_studio.DRUMS],
            "scoreTitle": "CacheGroove Edited",
        }),
        encoding="utf-8",
    )
    r3 = client.get("/api/videos")
    assert r3.status_code == 200
    assert r3.json()["videos"][0]["annotated"] is True
    assert r3.json()["videos"][0]["scoreTitle"] == "CacheGroove Edited"
    assert calls == 2

    # Built-in kit sounds advertise long-lived Cache-Control so dev proxy avoids repeated disk roundtrips
    sound_res = client.get("/api/sound", params={"drum": "Kick", "variant": "kit:rock", "layer": "normal"})
    assert sound_res.status_code == 200
    assert "max-age=" in sound_res.headers.get("cache-control", "")



