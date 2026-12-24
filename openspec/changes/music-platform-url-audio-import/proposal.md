# Change: Music Platform Song-Page URL Audio Import (Reusing Existing URL Input)

## Why
The existing `/api/fetch-url` flow only accepted Bilibili and YouTube video links. Users want to paste song-page links from mainstream music platforms — **NetEase Cloud Music (网易云音乐)**, **QQ Music (QQ音乐)**, **Apple Music**, **Spotify**, **YouTube Music**, **SoundCloud**, **Bandcamp**, and **Kuwo (酷我音乐)** — directly into the existing `ImportHub` URL input, automatically recognize audio vs. video, download/match audio cleanly, and route audio links directly to ADT.

## Boundaries & Compliance
- **Zero DRM bypass or credential circumvention.** Apple Music (FairPlay) and Spotify (Widevine) streams are DRM-protected; we NEVER attempt to decrypt or extract DRM streams. Instead, we query official public metadata endpoints (`itunes.apple.com/lookup`, `open.spotify.com/oembed`, or public `<meta property="og:title">`) and resolve matching public audio via `yt-dlp` (`ytsearch1:`), reporting the source transparently to the user.
- For non-DRM audio platforms (`youtube_music`, `netease`, `qqmusic`, `soundcloud`, `bandcamp`, `kuwo`), we first attempt direct `yt-dlp` audio extraction (honoring optional user-placed cookie files under `.cache/<platform>_cookies.txt`), and fall back to public metadata + `ytsearch1:` matching if a track is gated/unavailable.
- If no public audio match succeeds, return a clear error suggesting local MP3 upload or a YouTube/Bilibili link.

## What Changes
1. **`scripts/studio/fetch.py`**:
   - Extend `video_platform(url)` to detect `youtube_music`, `netease`, `qqmusic`, `apple_music`, `spotify`, `soundcloud`, `bandcamp`, and `kuwo` alongside `bilibili` and `youtube`.
   - Add `is_audio_platform`, `music_track_id`, `resolve_music_metadata`, `ytdlp_audio_command` (supports standalone `yt-dlp` or `sys.executable -m yt_dlp` for packaged builds), `ytdlp_audio_fetch`, and `run_audio_fetch`.
   - Extend `resolve_video_title` and `run_fetch` to handle audio platforms cleanly, moving the downloaded MP3 to `music/<name>/<name>.audio.mp3`, updating `omr_manifest.json`, and launching `studio.run_adt_pipeline`.
2. **`scripts/omr_studio.py`**:
   - `/api/fetch-url` accepts all detected video & music platforms, automatically sets `mediaType = "audio"` and forces effective `route = "adt"` for audio platforms, falls back to `music_track_id` when metadata lookup fails, and returns `mediaType` in its response.
3. **`web/src/workbench/i18n/index.ts`**:
   - Update `pasteUrl` placeholder to hint at both video and music platform URLs while keeping the existing `ImportHub` component unchanged.

## Impact
- Affected code: `scripts/studio/fetch.py`, `scripts/omr_studio.py`, `web/src/workbench/i18n/index.ts`, and `tests/test_studio_media.py` / `tests/test_studio_modules.py`.
