# Change: Recover Orphaned Audio Intake After Backend Crash & Add "Export Logs" to Settings

## Why
1. On macOS a user uploaded an MP3. Progress reached ~25% ("分离鼓轨（Demucs）"), the backend
   process died (no Python traceback can surface: `except Exception` would have written an
   `ADT 失败` job status instead), and the shell swapped to `setup.html` with
   "后台服务意外退出，请重试。". After "重新加载", the library showed **0** entries, but
   re-uploading the same file returned 409 "曲库中已存在", and every retry failed the same way.
   This loop is a bug: `/api/upload` treats *any* `music/<name>/` directory as an existing song,
   while `/api/videos` only lists directories that reached `omr_grid.json` **or** still have a
   live `JOBS` entry. `JOBS` is in-memory, so a backend crash erases the orphan from the list
   while leaving its directory behind.
2. Nothing about such a crash is recoverable after the fact: backend stderr is kept only as the
   last 4000 bytes in a shell variable that is read **only while `booting`**, no log is ever
   written to disk, and macOS has no crash reporter. Users cannot send us anything useful.

## What Changes
1. **Orphan recovery (backend).** `/api/videos` lists every `music/<name>/` directory that has a
   source (audio / pdf / grid) but no completed result, as a failed entry
   (`job.error = "上次分析未完成…", job.pct` = last known or 0). The UI then shows the song with
   the existing Retry / Delete affordances instead of an empty library.
2. **Orphan recovery (upload).** `/api/upload` with `replace=true` (the existing "开启覆盖"
   switch) restarts ADT on the already-stored audio even when `omr_grid.json` is absent. The
   renderer's conflict check keeps working because the name is now listed.
3. **Crash-safe job state.** Job status is persisted to `music/<name>/job_state.json` and
   removed on success, so the failure survives a restart (the entry above uses it).
4. **Persistent logs.** The shell tees backend stdout+stderr to `<dataRoot>/logs/backend.log`
   (rotated at 5 MB, 3 copies) and writes its own `main.log`. `crashReporter` is enabled on
   macOS/Windows. Renderer errors are forwarded over the existing bridge.
   The backend is spawned with `PYTHONUNBUFFERED=1`: Python block-buffers piped stdio, so
   without it the lines right before a SIGKILL (exactly the ones a crash report needs) never
   leave the process. The backend itself logs a handful of one-line lifecycle events to stderr
   (`backend-start`, `upload`, `adt-start`, `adt-done`/`adt-failed`/`adt-cancelled`, `adt-resume`) — never
   per-request access logs, and never the uploaded file's original name (only the library name,
   byte size, duration and the device Demucs runs on). `backend-exit` records the decoded signal
   and a free/total memory snapshot: 137 = SIGKILL = the macOS memory-pressure killer, the
   leading theory for the Demucs crash.
5. **Memory-bounded Demucs & automatic safe-mode recovery.**
   - `sidecar/src/drummer_adt/separate_drums.py` forecasts the whole-song Demucs peak from song
     duration, sample rate, channels, stem count and shifts. When the forecast exceeds 60% of
     available system memory (or `safe=True` / `--safe` / `DRUMAIO_ADT_SAFE=1` is requested), it
     separates in overlapping 60 s chunks with a 1 s linear cross-fade so the peak is bounded by
     one chunk. Unknown memory stays on the single-pass fast path.
   - When the backend is killed by `SIGKILL` (signal 9) after becoming ready, `desktop/main.cjs`
     relaunches it once with `DRUMAIO_ADT_SAFE=1`, shows a "recovering" status instead of the
     "backend stopped" page, and `resume_interrupted_adt()` automatically resumes orphaned audio
     jobs whose saved state has no error. A second kill stops on the error page to avoid loops.
     Once triggered, safe mode remains active for the rest of the app session.
6. **Export Logs.** New `diagnostics` tab in Settings → "导出日志" shows a native save dialog
   and writes a **single Markdown file** (`drumaio-logs-<date>.md`): a System table (versions,
   platform, runtime device), a Library table (names + job states), then every `logs/*.log*`
   oldest-first inside fenced code blocks (the fence grows longer than any backtick run in the
   log, so backend output cannot break out). Readable as-is and pasteable into a chat — no unzip
   step for the user. No song audio, API keys, or preferences are included; song names are
   escaped so user text cannot alter the report's structure.
7. **Interrupted-job banner & retry (renderer).** After a backend restart, the renderer surfaces
   the first orphaned failed song in the import hub with a Retry button that calls `/api/process`
   directly on the stored media without re-uploading.

## Impact
- Affected specs: `workbench-audio` (library listing / intake / Demucs memory safety), new `desktop-diagnostics`.
- Affected code: `scripts/omr_studio.py`, `sidecar/src/drummer_adt/separate_drums.py`,
  `sidecar/src/drummer_adt/pipeline.py`, `desktop/diagnostics.cjs`, `desktop/main.cjs`,
  `desktop/preload.cjs`, `desktop/setup.html`, `desktop/setup.js`, `desktop/setup-copy.mjs`,
  `desktop/setup-view.mjs`, `web/src/workbench/api/desktopBridge.ts`,
  `web/src/workbench/components/ImportHub.tsx`,
  `web/src/workbench/components/modals/WorkbenchModals.tsx`, `web/src/App.tsx`, tests in `tests/`,
  `tests/*.py`, `web/src/**/*.test.tsx`.
