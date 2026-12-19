# Tasks

- [x] Add macOS `mac-zip` `update-install` test in `tests/update-manager.test.mjs`.
- [x] Fix `launchMacHelper({ root, helper, job: value })` in `desktop/update-manager.cjs` and guard payload in `desktop/update-launcher.cjs`.
- [x] Open Settings directly to `updates` tab when `updateState.status === "ready"`, update `#desktopSettings` tooltip, and add prominent ready banner in `SettingsModal`.
- [x] Hide startup log pane by default in `desktop/setup.html` / `desktop/setup.js`, remove visible log title, wire `#heading` click/keyboard toggle, and update `tests/setup-view.test.mjs` & `tests/desktop-preload-setup.test.mjs`.
- [x] Run `npm run build`, `npm test`, and Python `pytest`.
