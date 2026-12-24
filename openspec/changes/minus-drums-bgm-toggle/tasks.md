# Tasks

- [x] Write failing Python tests for `separate_drums(..., no_drums_output_path=...)`, `/api/stem-status`, `/api/separate-stems` (`stem="no_drums"`), `/api/stem?stem=no_drums`, `removeDrumsFromBgm` save/load, and `build_zip` / `export_score` BGM switching.
- [x] Write failing JS/Vitest tests for `EditorToolbar` `#removeBgmDrumsBtn` placement & toggling, `client.ts` `separateStems("no_drums")` & `convertDownload` `bgm` query, `PerformanceModal` default `no_drums` stem, and `App.tsx` playback/export wiring.
- [x] Implement `no_drums_output_path` in `separate_drums.py` and pass it from `pipeline.py`.
- [x] Implement `no_drums` stem APIs, `removeDrumsFromBgm` persistence, and minus-drums embedding in `omr_studio.py`, `desktop_api.py`, and `score_formats.py`.
- [x] Wire `#removeBgmDrumsBtn`, playback, `PerformanceModal` / `PerformanceVideo`, and export in `client.ts`, `EditorToolbar.tsx`, `PerformanceModal.tsx`, `PerformanceVideo.tsx`, and `App.tsx`.
- [x] Run full `npm run build`, `npm test`, and `pytest` suites.
