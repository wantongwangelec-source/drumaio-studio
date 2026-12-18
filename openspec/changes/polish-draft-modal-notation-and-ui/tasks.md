# Tasks

- [x] Audit `DraftModal`, VexFlow drum notation SVG coordinates across all note states/combinations, and all UI component styles/hover/chevron issues.
- [x] Write TDD tests first for:
  - [x] VexFlow notation: Starter Groove accents & ghosts, all single/chord note types (normal, ghost, accent, grace/flam, roll, 32nd variants), open hi-hat + accent stacking, above-staff technique marks, tuplet + accent clearance, dynamics hairpin clearance, `renderScoreLegend`, and `renderScoreSystem`.
  - [x] `DraftModal`: two-zone layout (top single-row blank score controls without native `<select>`, bottom Pack -> Chapter tabs -> Rhythm list -> live VexFlow preview + Play/Stop audition + create).
  - [x] UI component & stylesheet regressions: `TopBar` Help menu classes, `ui.css` hover rules (`:where(button)`, `accent`, `active-toggle`, `switch`, `tabs`, `primary`), `WheelSelect` / `SplitExportButton` chevron padding.
- [x] Implement VexFlow drum notation fixes in `web/src/drummer-shared/utils/vexflowRenderer.ts`.
- [x] Redesign `web/src/workbench/components/modals/DraftModal.tsx`, wire live preview loop/cursor in `web/src/App.tsx`, and add modal styles in `web/src/workbench/styles/workbench.css`.
- [x] Fix UI button hover contrast, specificity, chevron padding, `TopBar` Help menu / brand button, and modal markup in `ui.css`, `workbench.css`, `TopBar.tsx`, `LibraryBackupModal.tsx`, `BackingOffsetModal.tsx`, and `SampleRecorder.tsx`.
- [x] Run full verification: `npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`, and isolated macOS packaged smoke check.
