# Tasks

- [x] Audit local environment (`gh`, Apple Keychain, `ssh aliyun`, `wantongwang` build pipeline, bundled `uv` env vars).
- [x] Write TDD tests for `tools/generate-release-manifest.mjs`, dual-channel signed manifest `desktop/updater.cjs` & `desktop/update-manager.cjs`, and CN mirror `desktop/runtime.cjs`.
- [x] Implement `tools/generate-release-manifest.mjs` (manifest generation + Ed25519 keygen/sign/verify).
- [x] Upgrade `desktop/updater.cjs`, `desktop/update-manager.cjs`, `web/src/workbench/api/desktopBridge.ts`, and `web/src/workbench/components/modals/WorkbenchModals.tsx` for dual-channel manifest updates and mirror selector.
- [x] Upgrade `desktop/runtime.cjs` for automatic Mainland China mirror acceleration with upstream fallback.
- [x] Migrate repository metadata to `wantongwangelec-source/drumaio-studio` across `package.json`, `tools/generate-homebrew-cask.mjs`, `tools/local-release.mjs`, `.github/workflows/release.yml`, `README.md`, `docs/RELEASE.md`, `LICENSE`, `schema/performance-v1.schema.json`, and existing tests.
- [x] Add Drumaio Studio download page (`download/studio/`) and homepage CTA entry to `../wantongwang/drummer/` and rebuild its static output.
- [x] Run `npm run build`, `npm test`, Python `pytest`, and verify `wantongwang` build output.
