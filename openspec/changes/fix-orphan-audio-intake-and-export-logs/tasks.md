## 1. Tests first
- [x] 1.1 `tests/test_studio_media.py`: orphan `music/<name>/` with audio but no grid is listed by `/api/videos` with `job.error`; orphan without any source is ignored; completed songs unchanged.
- [x] 1.2 `tests/test_studio_media.py`: `POST /api/upload` with `replace=true` for an orphaned audio name succeeds and re-queues ADT (no 409).
- [x] 1.3 `tests/test_studio_media.py`: job state file is written on status change and removed when the job completes at 100%.
- [x] 1.4 `tests/desktop-shell.test.mjs`: backend stdout/stderr are appended to `<dataRoot>/logs/backend.log`; a crash after boot writes a `crash` record to `main.log`; `diagnostics-export` rejects untrusted frames and produces a single Markdown report with a System table, a Library table and the logs, without audio or key material.
- [x] 1.5 `web/src/workbench/components/modals/WorkbenchModals.test.tsx`: Settings exposes a Diagnostics tab with an "Export logs" button that calls the bridge.

## 2. Backend (Python)
- [x] 2.1 Persist job state (`set_status` → `job_state.json`, delete on `pct >= 100 and not error`); load it in `videos()` for names without a live `JOBS` entry.
- [x] 2.2 List orphaned song directories in `videos()`.
- [x] 2.3 Allow `replace=true` to re-run ADT for an audio-only song without a grid.

## 3. Desktop shell
- [x] 3.1 `desktop/diagnostics.cjs`: rolling log writer (`appendLog`), `collectSystemInfo`, `exportDiagnostics` (single Markdown report), size-capped renderer log forwarding.
- [x] 3.2 `desktop/main.cjs`: tee backend pipes to `logs/backend.log`, write `main.log` records for boot/exit/retry, `crashReporter.start`, handle `uncaughtException`/`render-process-gone`.
- [x] 3.3 `desktop/preload.cjs` + `desktopBridge.ts`: `exportDiagnostics`, `readDiagnosticsInfo`, `logRendererError`.
- [x] 3.4 Keep the "stopped" page: add an "导出日志" button there too (the crash page is exactly when users need it).

## 4. Renderer
- [x] 4.1 Settings → Diagnostics tab (Export logs button, path hint, brief note about what is included).
- [x] 4.2 Forward `window.onerror` / `unhandledrejection` to the bridge.
- [x] 4.3 Surface interrupted orphan jobs in `ImportHub` with a Retry button calling `/api/process` directly.

## 5. Demucs memory safety & SIGKILL recovery
- [x] 5.1 `sidecar/src/drummer_adt/separate_drums.py`: memory forecast, overlapping 60 s chunked separation with 1 s linear cross-fade, and `safe=True` / `--safe` override (`tests/test_adt_stems.py`).
- [x] 5.2 `sidecar/src/drummer_adt/pipeline.py`: forward `DRUMAIO_ADT_SAFE=1` as `safe=True` (`tests/test_adt_pipeline.py`).
- [x] 5.3 `desktop/main.cjs` + `scripts/omr_studio.py`: relaunch once with `DRUMAIO_ADT_SAFE=1` after a post-ready `SIGKILL`, show "recovering" status, and resume orphaned audio jobs without errors (`tests/desktop-shell.test.mjs`, `tests/test_studio_media.py`). Keep safe mode active for the rest of the session once triggered.
- [x] 5.4 Remove temporary profiling/verification scripts under `scripts/`.

## 6. Bug fixes from review
- [x] 6.1 Pipe backend `stdout` and `stderr` to separate log streams (or `{ end: false }`) so one closing early cannot truncate the other before exit (`tests/desktop-shell.test.mjs`).
- [x] 6.2 Preserve `reason` in `setup-view.mjs` / `setup.js` so `applyCopy()` keeps the `recovering` status text (`tests/desktop-preload-setup.test.mjs`).
- [x] 6.3 Report and reset `rendererDropped` when the rate-limit window rolls in `desktop/diagnostics.cjs` (`tests/desktop-diagnostics.test.mjs`).

## 7. Verify
- [x] 7.1 `npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
- [x] 7.2 Packaged smoke test with a temporary user directory (Windows `dist/win-unpacked` passed; macOS unverified).
