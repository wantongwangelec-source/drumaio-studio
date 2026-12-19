# Tasks: Live Kit Switching, Agent Job Sync & Naming, and Section Tempo Alignment

- [x] Verify how `barBpm` is displayed on `BarCard` and notation (avoid repetitive BPM badges on consecutive bars sharing the same section BPM)
- [x] Write/update failing tests first (TDD):
  - `web/src/workbench/audio/engine.test.ts`: live drum kit & single-drum variant switches during active playback never fall back to oscillators and preload new samples seamlessly
  - `tests/mcp-server.test.mjs`: `get_job_status` MCP tool, optional `name` on `fetch_video_url`, `align_song_tempo` tool, and `notifyLibraryChanged` emission on library-mutating/job-starting tools
  - `scripts/test_omr_studio_fetch.py` & `scripts/test_omr_studio_tempo.py`: `detect_section_bar_bpm` (click-track steady guard, sustained 2–3 BPM drift like *Smells Like Teen Spirit*, large tempo jump, outlier downbeat resilience), `resolve_video_title` & optional `/api/fetch-url` naming, `/api/song` `409 processing` during active job, `/api/auto-tempo-map`
- [x] Implement live drum sound switching fix in `web/src/workbench/audio/engine.ts`
- [x] Implement `get_job_status`, `/api/song` processing status, `library-changed` IPC propagation, and video title resolution across `scripts/studio/fetch.py`, `scripts/omr_studio.py`, `desktop/tool-registry.cjs`, `desktop/main.cjs`, `desktop/agent-runtime.cjs`, `web/src/workbench/api/desktopBridge.ts`, `web/src/App.tsx`
- [x] Implement piecewise-linear section tempo alignment in `scripts/studio/tempo_map.py`, wire into OMR/ADT pipelines, `/api/auto-tempo-map`, MCP `align_song_tempo`, `BackingOffsetModal.tsx`, and transition-only `bpmChange` engraving in `scoreSystems.ts`
- [x] Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
