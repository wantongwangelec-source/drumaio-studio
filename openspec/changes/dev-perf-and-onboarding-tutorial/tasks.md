# Tasks: Dev Server / Workbench Responsiveness & Interactive Onboarding Tutorial

- [x] 1. Verify macOS baseline (`npm ci`, `uv sync`, `runtime:prepare`, `npm run build`, `npm test`, `pytest`, isolated Electron smoke & dev startup)
- [x] 2. Write TDD tests for dev server / UI render performance & backend caching (`tests/dev-perf.test.mjs`, `web/src/workbench/perf.test.tsx`, `tests/test_studio_modules.py`, `tests/desktop-shell.test.mjs`)
- [x] 3. Implement Vite dev proxy keep-alive & pre-bundling (`vite.config.ts`), React memoization & `DrumGrid`/`GridCell`/`VexFlowStave`/`App` render isolation, `/api/videos` stat cache & `/api/sound` cache headers (`scripts/omr_studio.py`), audio schedule cache (`engine.ts`), and macOS Edit menu (`desktop/main.cjs`)
- [x] 4. Write TDD tests for first-launch & Help-triggered step-by-step Onboarding Tutorial (`web/src/workbench/onboarding.test.tsx`, `tests/desktop-shell.test.mjs`)
- [x] 5. Implement `onboardingCompleted` preference IPC (`desktop/main.cjs`, `desktopBridge.ts`), `OnboardingTour` & starter demo groove (`web/src/workbench/onboarding/steps.ts`, `web/src/workbench/components/OnboardingTour.tsx`), TopBar Help menu (`TopBar.tsx`), `ShortcutsModal` replay trigger, `i18n/index.ts`, `workbench.css`, and `App.tsx` integration
- [x] 6. Run full `npm run build`, `npm test`, `pytest`, and real first-launch / second-launch isolated macOS verification
