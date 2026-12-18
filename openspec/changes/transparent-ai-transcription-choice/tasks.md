# Tasks: Transparent Transcription Engine Choice & Smart Video AI Vision

- [x] 1. Write OpenSpec `proposal.md`, `design.md`, and `tasks.md`
- [x] 2. Write/update TDD tests:
  - `tests/test_ai.py`: smart keyframe dedup on static/page-flip videos, truncation metadata & coverage warning, automatic backing audio extraction attached on `/api/ai/import`, explicit `strategy="vision"` (default, no `choose_ai_strategy` / no silent OMR) and `strategy="suggest"` (`omr_suggested` without silently starting OMR)
  - `tests/desktop-shell.test.mjs`: `pdfImportMode` & `videoImportMode` preference validation and persistence
  - `web/src/workbench/transcriptionChoice.test.tsx`: PDF & video upload/drop choice modal, informed-consent badges, remember-preference persistence & Settings reset, preloading `AIImportModal`, forced AI Vision vs explicit `omr_suggested` confirmation without silent close
  - Update `web/src/workbench/workbench.test.tsx` and `web/src/workbench/components/modals/WorkbenchModals.test.tsx` to match the new transparent choice and non-silent AI strategy contract
- [x] 3. Implement backend smart video keyframe dedup, audio extraction & explicit AI strategy (`scripts/desktop_api.py`, `scripts/omr_studio_import.py`)
- [x] 4. Implement `pdfImportMode` / `videoImportMode` persistence (`desktop/main.cjs`, `web/src/workbench/api/desktopBridge.ts`, `web/src/workbench/api/client.ts`)
- [x] 5. Implement `TranscriptionChoiceModal.tsx`, upgrade `AIImportModal` & `SettingsModal` (`WorkbenchModals.tsx`), integrate into `App.tsx`, update `workbench.css` and `onboarding/steps.ts`
- [x] 6. Run full `npm run build`, `npm test`, `pytest`, and macOS isolated first-launch + packaged smoke verification
