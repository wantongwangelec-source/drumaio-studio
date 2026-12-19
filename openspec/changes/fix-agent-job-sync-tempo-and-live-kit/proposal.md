# Change: Live Drum Sound Switching, Agent Job Progress & Auto-Refresh, Auto Video Title Resolution, and Section Tempo Alignment

## Why
1. **Mid-playback drum kit/variant switching fell back to oscillator beeps**:
   - `WorkbenchAudioEngine.setDrumKit()` and `setVariants()` unconditionally called `this.sampleBuffers.clear()` without re-preloading samples, while React's `useEffect([drumVariants])` invoked `setVariants()` on every single kit or per-drum variant change. Because `preloadSamples()` only ran on `start()` and `triggerDrum()` never lazy-loaded missing samples, every subsequent drum hit fell back to Web Audio sine/triangle oscillators until playback was stopped and restarted.
2. **Agent-triggered transcription jobs were invisible in the UI and caused premature Agent exit**:
   - MCP tools (`fetch_video_url`, `process_video`, `rename_song`, `delete_song`) called the Python backend directly from `desktop/main.cjs` without emitting `library-changed` to the renderer, so the UI never started its existing 1-second active-job polling loop, showed no progress bar, and did not refresh the library when transcription finished.
   - `desktop/tool-registry.cjs` lacked a `get_job_status` tool, and `/api/song` raised an unhandled `FileNotFoundError` (`HTTP 500`) while `omr_grid.json` was still being generated, causing external/local CLIs (e.g., Claude CLI) to spam `list_songs`, receive `HTTP 500` on `get_song`, and exit early assuming the job had stalled.
3. **Agent URL imports defaulted to raw video IDs (e.g., `BV1Zj421S7Dc`)**:
   - `/api/fetch-url` and MCP `fetch_video_url` required `name` even though `scripts/studio/fetch.py` already fetches Bilibili `view` metadata (`data.title`) and `yt-dlp` can query titles. Agents passed the raw BV ID as the song name instead of a meaningful title.
4. **Live/no-click tracks with sustained section tempo shifts drifted progressively out of sync**:
   - On live-recorded tracks without a click track (e.g., Nirvana's *Smells Like Teen Spirit*, where intro/choruses sit near 118 BPM and verses pull back to 115–116 BPM for 15–20 consecutive bars), cumulative drift grows past `+600 ms` by bar 30 and `+1270 ms` by bar 119.
   - The OMR pipeline (`run_pipeline`) never persisted `barBpm` into `omr_grid.json`, and the existing `_pipeline_bar_bpm` / `_compute_bar_bpm_overrides` single-bar threshold (`max(4 BPM, 4%)`) ignored sustained 2–3 BPM section shifts that cause large cumulative phase drift.

## What Changes
1. **Live Drum Sample Cache & Seamless Kit/Variant Switching (`web/src/workbench/audio/engine.ts`)**:
   - Stop wiping `this.sampleBuffers` in `setDrumKit()` and `setVariants()` (cache keys already include `${drum}::${variant}::${technique ?? layer}`).
   - Deduplicate in-flight `loadSample()` promises, track `lastDecodedBuffer` per drum as a glitch-free fallback while new buffers decode, eagerly preload active song drums and techniques on kit/variant switches, and trigger lazy background loading inside `triggerDrum()` on cache miss.
2. **Agent Job Status, Patience & Renderer Live Sync (`scripts/omr_studio.py`, `desktop/tool-registry.cjs`, `desktop/main.cjs`, `desktop/agent-runtime.cjs`, `web/src/App.tsx`, `web/src/workbench/api/desktopBridge.ts`)**:
   - Make `/api/song` return a structured `409 Conflict` payload (`{ err: "processing", job }`) when a song has an active background job instead of `500`.
   - Expose MCP `get_job_status` (with optional `waitSeconds` up to 30s to await stage/pct change or completion) and guide Agents in `buildSystemPrompt` & tool descriptions to monitor 1–3 minute transcription jobs patiently via `get_job_status`.
   - Broadcast `library-changed` from `desktop/main.cjs` whenever MCP tools mutate the library or start a job (`fetch_video_url`, `process_video`, `rename_song`, `delete_song`, `align_song_tempo`), and wire `App.tsx` to refresh the library and track `info.jobName` so live progress and completion auto-refresh appear immediately in the UI.
3. **Automatic Video Title Resolution (`scripts/studio/fetch.py`, `scripts/omr_studio.py`, `desktop/tool-registry.cjs`, `desktop/agent-runtime.cjs`)**:
   - Add `resolve_video_title(url, platform, root)` (Bilibili `BILI_VIEW_API` `data.title`, YouTube oEmbed / `yt-dlp --print title`), optional `name` in `/api/fetch-url` and MCP `fetch_video_url`, automatic replacement of omitted or raw BV/video-ID names with the sanitized resolved title (with numeric suffix deduplication if needed), and clear Agent prompt guidance.
4. **Piecewise-Linear Cumulative-Drift Section Tempo Alignment (`scripts/studio/tempo_map.py`, `scripts/omr_studio.py`, `desktop/tool-registry.cjs`, `web/src/workbench/api/client.ts`, `web/src/workbench/components/modals/BackingOffsetModal.tsx`, `web/src/App.tsx`)**:
   - Add `detect_section_bar_bpm()` using local-median outlier rejection + cumulative-phase-drift guard (returning `{}` on steady click-track songs with low drift) + optimal piecewise-linear DP segmentation (`min_seg_bars >= 4`) with phase-closed `0.1 BPM` segment tempos.
   - Persist detected section `barBpm` into `omr_grid.json` during both OMR (`run_pipeline`) and ADT (`run_adt_pipeline`) while preserving human `annotated_grid.json` precedence.
   - Add `/api/auto-tempo-map`, MCP `align_song_tempo`, and a one-click "按音频自动对齐分段速度" / "Auto-Align Section Tempo" action in `BackingOffsetModal` so existing songs can also be aligned on demand.
