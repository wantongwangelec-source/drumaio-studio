# Design: UI/UX Batch 4 Cleanup

## Decisions
- **Preserve Electron readiness/updater contract:** `desktop/main.cjs:698` and `desktop/update-manager.cjs:114` check `#drumaio-spa-ready`, `#desktopLanguage`, `#desktopUpdates`, `#agentToggle`, and `window.drumaioPrepareRestart`, and `tests/workspace-ui.test.mjs` enforces `PROTECTED_CONTROLS = ['#desktopLanguage', '#desktopUpdates', '#agentToggle']`. Only the three unread probes (`#desktopTheme`, `#aiSettings`, `#drumSoundBtn`) are removed from `App.tsx`.
- **Keep `updateStatusText` & `DrumSoundsPanel`:** Both are actively used by `SettingsModal`; only the outer legacy modal wrappers (`AISettingsModal`, `UpdateModal`, `DrumSoundsModal`) are deleted.
- **No coverage loss:** Tests previously targeting `AISettingsModal` and `UpdateModal` are migrated onto `SettingsModal` (`initialTab="ai"` and `initialTab="updates"`). `workbench.test.tsx` exercises `#desktopTheme` via the real `SettingsModal` UI instead of the removed hidden select.
- **CSS safety:** Only selectors with zero non-test references in `web/src/` and `desktop/` are deleted; existing `.toBeNull()` regression checks in tests stay intact.
