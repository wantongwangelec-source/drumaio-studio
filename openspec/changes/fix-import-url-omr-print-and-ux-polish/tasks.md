# Tasks: Fix Windows Unicode OMR Crops, Unified ImportHub Analysis Flow, Print Highlight Height, NSIS Shortcut Preservation & WheelSelect Descenders

- [x] Author OpenSpec `proposal.md`, `design.md`, and `tasks.md`.
- [x] Add regression test & implement Windows Unicode-safe OpenCV I/O, bracket-safe globbing, and UTF-8 stdio in `scripts/studio/cv_io.py`, `scripts/omr_crops.py`, `scripts/omr_bars.py`, and `scripts/omr_studio.py`.
- [x] Update frontend tests & implement unified ImportHub flow (`#fetchRoute` before `#aiImportBtn`「开始分析」), persist `ai` in `defaultRoute`, and remove `TranscriptionChoiceModal` popup flow.
- [x] Add test & fix `.wb-print-measures button` highlight height (`inset-block: 0`).
- [x] Add test & update `desktop/nsis-update.ps1` to pass `--updated` and `--no-desktop-shortcut` when desktop shortcut was removed.
- [x] Fix `WheelSelect` and native `select` `line-height`/vertical padding for English descenders.
- [x] Run `npm run build`, `npm test`, full pytest suite, start `npm run dev:web`, and open `http://127.0.0.1:5173` in the built-in browser for live testing.
