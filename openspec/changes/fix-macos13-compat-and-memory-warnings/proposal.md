# Change: macOS 13 Compatibility, Friendly Platform Errors, and Low-Memory Notices

## Why
1. A diagnostics report from an Apple M1 Mac running macOS 13 Ventura (`darwin arm64`, OS release `22.6.0`, 8.0 GiB RAM) showed Drumaio Studio `0.5.5` failing on both boot attempts during `uv sync --frozen --no-dev` because `backend/uv.lock` locked `torch==2.15.0` (only `macosx_14_0_arm64`, no sdist). Auditing the entire lockfile showed four affected packages with macOS 14+-only `arm64` wheels:
   - `torch==2.15.0`
   - `torchaudio==2.11.1`
   - `torchvision==0.29.2`
   - `onnxruntime==1.32.0`
   Furthermore, `audio-separator>=0.46.0` requires `torch>=2.13` on `darwin arm64`.
2. `package.json` did not declare `build.mac.minimumSystemVersion`, and `setup.html` surfaced only a generic failure message with the raw `uv` traceback tucked inside the collapsed log pane.
3. The same 8.0 GiB report showed `free 0.1 GiB`. While v0.5.5 added chunked Demucs separation and single-shot SIGKILL auto-recovery, users receive no proactive warning when total or available memory is low at startup, before starting audio transcription/separation, or after an automatic OOM safe-mode recovery.

## What Changes
1. **macOS 13 `arm64` dependency compatibility (`backend/pyproject.toml`, `backend/uv.lock`).**
   - Unify on macOS 13-compatible stable releases: `torch>=2.3,<=2.11.0`, `torchaudio>=2.3,<=2.11.0`, `audio-separator[cpu]>=0.45,<0.46`, and `[tool.uv]` `constraint-dependencies` capping `torchvision<=0.26.0` and `onnxruntime<=1.23.2`.
   - Declare `[tool.uv]` `required-environments` for `darwin/arm64`, `win32/AMD64`, and `linux/x86_64`.
   - Regenerate `backend/uv.lock` so every macOS `arm64` wheel supports macOS 13.0 or older.
2. **Minimum macOS version & friendly platform/wheel errors (`package.json`, `desktop/runtime.cjs`, `desktop/main.cjs`, `desktop/setup-copy.mjs`, `desktop/setup-view.mjs`, `desktop/setup.js`, `desktop/setup.html`).**
   - Set `build.mac.minimumSystemVersion` to `"13.0"` (matching `onnxruntime==1.23.2`'s floor).
   - Detect macOS `< 13.0` before running `uv sync` and classify `uv` wheel/platform incompatibility errors into structured reasons (`unsupported-macos`, `wheel-platform-mismatch`), preserving the raw technical error in logs.
   - Render localized, actionable error text on `setup.html` when those reasons occur.
3. **Proactive low-memory and OOM-recovery notices (`desktop/runtime.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/setup-*`, `web/src/workbench/api/desktopBridge.ts`, `web/src/workbench/components/ImportHub.tsx`, `web/src/App.tsx`).**
   - Read total and *available* system memory (using `vm_stat` free + inactive + speculative pages on macOS so aggressive file caching does not trigger false positives; `/proc/meminfo` `MemAvailable` on Linux; `os.freemem()` fallback).
   - Flag low memory when `total <= 8.5 GiB` (`low-total`) or `available < 2.0 GiB` (`low-available`).
   - Expose read-only `readSystemStatus` IPC returning memory status, OS metadata, and `safeModeRecovered`.
   - Show dismissible, non-blocking notices:
     - On `setup.html` during first-time setup or OOM recovery.
     - On workbench startup when low memory is detected.
     - In `ImportHub` before audio transcription/separation when low memory is detected and route is `auto` or `adt`.
     - On workbench startup after an automatic OOM safe-mode relaunch (`safeModeRecovered === true`).

## Impact
- Affected packages/files: `package.json`, `backend/pyproject.toml`, `backend/uv.lock`, `desktop/runtime.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/setup-copy.mjs`, `desktop/setup-view.mjs`, `desktop/setup.js`, `desktop/setup.html`, `web/src/workbench/api/desktopBridge.ts`, `web/src/workbench/components/ImportHub.tsx`, `web/src/App.tsx`, and their unit tests.
- Out of scope: Changing Demucs chunking heuristics, bundling Python wheels offline, or altering macOS Intel (`x86_64`) exclusions.
