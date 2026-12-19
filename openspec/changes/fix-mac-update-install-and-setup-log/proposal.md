# Change: Fix macOS In-App Update Install, Ready Settings Entry & Collapsible Startup Log

## Why
1. Clicking "Save and restart" (`update-install`) on macOS threw `TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined` because `desktop/update-manager.cjs` passed the job file path string (`job`) instead of the job payload object (`job: value`) to `launchMacHelper`.
2. When an update finished downloading (`status === "ready"`), the top-bar Settings button turned green, but clicking it opened Settings on the General tab with no prompt to restart and update.
3. On first launch and subsequent startups, the setup/startup splash always showed the raw log panel and a "Log / 运行日志" heading. Users prefer a clean minimal startup screen with the log area hidden by default, toggled by clicking the main title above it, and without a separate "Log" heading.

## What Changes
1. Pass `job: value` to `launchMacHelper` in `desktop/update-manager.cjs`, validate `job` payload shape in `desktop/update-launcher.cjs`, and add an end-to-end macOS `update-install` test in `tests/update-manager.test.mjs`.
2. Open Settings directly on the `updates` tab when clicking the green `status === "ready"` Settings button, show an update indicator on the Updates nav tab, and highlight the update-ready restart card at the top of the Updates tab.
3. Hide the startup log area (`#logWrap`) by default in `desktop/setup.html` / `desktop/setup.js`, remove the visible `#logsLabel` heading, and make clicking (or Enter/Space on) `#heading` toggle the log pane open/closed.
