# Tasks

- [x] Write failing unit tests for macOS version parsing, wheel mismatch classification, memory status calculation, setup UI warnings/errors, `readSystemStatus` IPC, lockfile/package.json assertions, and workbench/ImportHub notices.
- [x] Update `backend/pyproject.toml`, regenerate `backend/uv.lock`, and verify no macOS `arm64` wheel requires macOS 14+.
- [x] Set `build.mac.minimumSystemVersion` to `"13.0"` in `package.json`.
- [x] Implement platform compatibility checks, error classification, and memory status helpers in `desktop/runtime.cjs`.
- [x] Wire `system-status-read` IPC, preflight macOS check, and setup/OOM status metadata in `desktop/main.cjs` and `desktop/preload.cjs`.
- [x] Update `desktop/setup-copy.mjs`, `desktop/setup-view.mjs`, `desktop/setup.js`, and `desktop/setup.html` for friendly platform/wheel errors and dismissible low-memory notices.
- [x] Update `web/src/workbench/api/desktopBridge.ts`, `web/src/workbench/components/ImportHub.tsx`, and `web/src/App.tsx` for startup, pre-transcription, and OOM-recovery notices.
- [x] Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`.
