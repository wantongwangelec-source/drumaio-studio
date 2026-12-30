# Tasks: Polish Update Settings UX, Official Release Link, and Minimal Localized Startup Splash

- [x] 1. Update unit tests first (TDD) in `tests/update-manager.test.mjs`, `tests/updater.test.mjs`, `web/src/workbench/components/modals/WorkbenchModals.test.tsx`, `tests/setup-language.test.mjs`, `tests/setup-view.test.mjs`, `tests/desktop-preload-setup.test.mjs`, and `tests/runtime.test.mjs`.
- [x] 2. Update `desktop/updater.cjs` to default `RELEASES` and `releaseURL` to the official website Desktop download page (`https://wantongwang-elec.com/drummer/download/studio/`).
- [x] 3. Update `web/src/workbench/components/modals/WorkbenchModals.tsx` so Updates settings auto-saves preference changes, provides a clear manual **Check for updates** (`检测更新`) button, and uses **Restart to update** (`重启更新`) for `#updateRestart`.
- [x] 4. Fix BCP-47 locale normalization & saved language support in `desktop/setup-copy.mjs` and `desktop/setup.js`.
- [x] 5. Separate normal `launch` mode from first-run `setup` mode in `desktop/runtime.cjs`, `desktop/main.cjs`, `desktop/setup-view.mjs`, `desktop/setup.html`, and `desktop/setup.js` so regular startups show a clean minimal centered progress bar without 79% jump or dependency-install copy.
- [x] 6. Render Agent Dock connection config full-height above the composer without squishing the transcript, tuck optional custom CLI args behind Advanced toggle, and disable `#barVideoBtn` when the score has no source image/video.
- [x] 7. Constrain library inline rename row within sidebar bounds at fixed 24px height, hide "Open Score" for the already-active song, align BPM `<>` & click-to-cycle rate with Drummer, and merge offset icon + label into one clickable trigger.
- [x] 8. Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`.
- [x] 9. Show the ready status and target version once beside the restart button. Check both languages, download progress and restart refusal.
