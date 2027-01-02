# Tasks

## Batch 1
- [x] Add/update tests for pure Save (`Ctrl+S` / `#save` / `cmd-save`), keyboard traps & IME guards, modal Esc/busy guards, WCAG contrast tokens, `DrumGrid` `6/8` alt-beat shading, `WheelSelect` trigger `aria-label`, `tPair` homographs, `OverlayRenderer` dark-theme `srcDoc` & locale error boundary, and `setup.js` theme sync.
- [x] Implement core shell fixes (`App.tsx`, `TopBar.tsx`, `LibrarySidebar.tsx`, `EditorToolbar.tsx`, `BarCard.tsx`, `CommandPalette.tsx`, `ContextMenu.tsx`, `SplitExportButton.tsx`, `BarSourceVideo.tsx`, `ChannelVolume.tsx`).
- [x] Implement modal/panel/guard fixes (`PerformanceModal.tsx`, `BackingOffsetModal.tsx`, `AgentDock.tsx`, `ScoreCheckPanel.tsx`, `WheelSelect.tsx`, `MeterPopover.tsx`, `OnboardingTour.tsx`, `ShortcutsModal.tsx`, `WorkbenchModals.tsx`, `LibraryBackupModal.tsx`).
- [x] Delete unreachable `ScoreInfoModal` and `LibraryBackupModal` modal branches (keeping `LibraryBackupPanel`).
- [x] Implement contrast, undefined CSS variable, `OverlayRenderer`, `DrumGrid`, `setup.js`/`main.cjs`, and i18n/terminology fixes.
- [x] Verify Batch 1 build, typecheck, web/node tests, and pytest.

## Batch 2
- [x] Add canonical CSS tokens (`--wb-header-h: 48px`, `--z-*`, `--ui-radius-*`, `--ui-backdrop-*`, `--score-playhead`, `--ui-focus-ring`).
- [x] Upgrade `web/src/workbench/ui/` primitives (`Tabs`, `Input`, `Button`, `Dialog`, `Switch`, `Slider`, `Badge`, `Textarea`, `Checkbox`, `ProgressBar`) and swap raw controls in `OverlayRenderer`, `ScoreCheckPanel`, `BackingOffsetModal`, `SampleRecorder`, and `App.tsx`.
- [x] Clean dead CSS, broken selectors, duplicate properties, `.wb-score-check details` double gap, `.wb-error` color, and sub-11px text (`8.5px` → `10px`, badges/kbd → `11px`).
- [x] Align `desktop/setup.html` and `desktop/setup-view.mjs` with workbench tokens and button states.
- [x] Enforce mutual panel resize budget, portal `SplitExportButton` menu, and prevent statusbar error squeezing (`wb-hud-focus`).
- [x] Add `ghostNoteStyle` appearance preference (default `small` matching Drumaio App, plus `paren` and `paren-gray`) in `SettingsModal`, `vexflowRenderer.ts`, `VexFlowStave.tsx`, `PerformanceScore.tsx`, `desktopBridge.ts`, and `desktop/main.cjs`.
- [x] Run full checks (`npm run build`, `npm run typecheck`, `npm test`, `pytest tests scripts`) and macOS arm64 packaged temp-dir smoke test.
