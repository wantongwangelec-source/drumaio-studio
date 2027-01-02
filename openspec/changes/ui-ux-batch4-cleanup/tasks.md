# Tasks

- [x] Migrate tests from `AISettingsModal`, `UpdateModal`, `DrumSoundsModal`, hidden `#desktopTheme`, and `.wb-status-pill` onto live `SettingsModal` / UI checks.
- [x] Delete `AISettingsModal`, `UpdateModal`, `DrumSoundsModal` from `WorkbenchModals.tsx`.
- [x] Remove unused `handleSaveExportDmo`, `onOpenScoreInfo`, `wb-agent-tabs` className, and unread hidden probes (`#desktopTheme`, `#aiSettings`, `#drumSoundBtn`).
- [x] Remove confirmed dead and test-only CSS rules from `workbench.css`.
- [x] Run `npm run typecheck`, `npm run build`, `npm test`, `pytest tests scripts`, and macOS arm64 packaged smoke test.
