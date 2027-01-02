# Proposal: UI/UX Batch 4 Dead-Code & Legacy Shell Cleanup

## Why
Batches 1–3 replaced legacy single-purpose modals with unified tabs inside `SettingsModal`, consolidated the status/header chrome, and split `AgentDock.tsx`. Three unreachable modal wrappers (`AISettingsModal`, `UpdateModal`, `DrumSoundsModal`), an unused `handleSaveExportDmo` callback, an unused `onOpenScoreInfo` prop, three unused hidden runtime probe elements (`#desktopTheme`, `#aiSettings`, `#drumSoundBtn`), and dead/test-only rules in `workbench.css` remain in production code.

## Goals
1. Migrate remaining unit tests from `AISettingsModal`, `UpdateModal`, and `DrumSoundsModal` onto `SettingsModal`, then delete those three unreachable wrappers.
2. Remove dead `handleSaveExportDmo`, unused `onOpenScoreInfo` prop, unused `wb-agent-tabs` className, and unused hidden probes (`#desktopTheme`, `#aiSettings`, `#drumSoundBtn`) while preserving the Electron readiness/update handshake (`#drumaio-spa-ready`, `#desktopLanguage`, `#desktopUpdates`, `#agentToggle`, `window.drumaioPrepareRestart`) and `PROTECTED_CONTROLS`.
3. Remove confirmed dead and test-only CSS selectors from `workbench.css` without changing any live UI styles or removing user-facing features.
