# Tasks

- [x] Write failing tests for platform detection, track ID extraction, public metadata parsing (Spotify oEmbed / Apple iTunes lookup / OG tags), audio-only `ytdlp_audio_command`, `run_audio_fetch` direct + DRM search fallback, and `/api/fetch-url` auto-routing audio platforms to ADT.
- [x] Implement music platform URL detection, metadata resolution, and audio fetch in `scripts/studio/fetch.py`.
- [x] Update `/api/fetch-url` in `scripts/omr_studio.py` to auto-detect audio vs video and force ADT for audio platforms.
- [x] Update `pasteUrl` placeholder in `web/src/workbench/i18n/index.ts`.
- [x] Run full `npm run build`, `npm test`, and `pytest` suites.
