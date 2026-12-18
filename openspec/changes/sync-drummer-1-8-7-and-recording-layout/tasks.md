# Tasks

## Recording Modal & 6-Row 1080p Layout
- [x] Add tests asserting recording status renders in bottom-left footer, media preview adds centered frame class, and `getPerformanceRecordingLayout()` fits 6 full stave rows in 1920×1080 with gentle vertical aspect ratio.
- [x] Update `PerformanceModal.tsx`, `PerformanceVideo.tsx`, `performanceRecording.ts`, and `workbench.css`.

## Updates Panel Cleanup & Local CLI Detection
- [x] Remove redundant long CDN/rollback description and public-repo GitHub Token input from Updates settings UI.
- [x] Fix local CLI detection (`desktop/agent-runtime.cjs`) to search login shell `PATH` and standard user/package-manager CLI directories (macOS/Linux/Windows) even under bare GUI `PATH`, and pass enriched `PATH` to spawned CLIs.

## Sticking (`R`, `L`, `r`, `l`) & Rhythm Packs 1.8.7 Sync
- [x] Add unit tests for sticking domain helpers, meter reflow, VexFlow rendering (including grace prefixes, double 32nds, tuplets, and clearance below lower voice & hairpins), Python validation + DMO roundtrip, and bundled rhythm pack sticking.
- [x] Implement `web/src/drummer-shared/domain/sticking.ts`, update `pattern.ts`, `meterReflow.ts`, `history.ts`, `techniques.ts`, `client.ts`, and `vexflowRenderer.ts`.
- [x] Wire sticking display & editing through `VexFlowStave`, `BarCard`, `DrumGrid`, `PerformanceScore`, `scoreSystems`, `DraftModal`, and `App.tsx` cell context menu.
- [x] Implement `scripts/studio/sticking.py`, update `notation_data.py`, `omr_studio_import.py`, `omr_studio.py`, `rhythm_packs.py`, and `DMO-FORMAT.md`.
- [x] Regenerate `scripts/studio/rhythm_packs.json` snapshot via `node tools/sync-rhythm-packs.mjs`.

## Per-Drum Volume Mix & Colors (`drumMix`)
- [x] Add unit tests for `drumMix` sanitization/colors/gain, `WorkbenchAudioEngine` per-drum gain & mute, `DrumSoundsPanel` controls, `DrumGrid` custom row colors, and `library_backup.py` preference roundtrip.
- [x] Implement `web/src/drummer-shared/domain/drumMix.ts`, update `engine.ts`, `performanceMix.ts`, `performanceRecording.ts`, `desktopBridge.ts`, `desktop/main.cjs`, `library_backup.py`, `WorkbenchModals.tsx`, `DrumGrid.tsx`, `BarCard.tsx`, and `App.tsx`.

## Played-Note Cursor (`note`) & Whole-Bar Rest Following
- [x] Add unit tests for `collectBarNoteOnsets`, `snapCursorCell(..., "note", ...)`, whole-bar rest cursor following, `VexFlowStave`, `DrumGrid`, and `SettingsModal`.
- [x] Update `cursor.ts`, `VexFlowStave.tsx`, `DrumGrid.tsx`, `PerformanceScore.tsx`, `WorkbenchModals.tsx`, `desktop/main.cjs`, and `App.tsx`.

## Verification
- [x] Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`.
