# Design: Fix Windows Unicode OMR Crops, Unified ImportHub Analysis Flow, Print Highlight Height, NSIS Shortcut Preservation & WheelSelect Descenders

## 1. Windows Unicode OpenCV I/O (`scripts/studio/cv_io.py`, `scripts/omr_crops.py`, `scripts/omr_bars.py`, `scripts/omr_studio.py`)
- `imread_unicode(path, flags=cv2.IMREAD_COLOR)`: reads raw bytes via `Path(path).read_bytes()`, wraps with `np.frombuffer(..., dtype=np.uint8)`, decodes via `cv2.imdecode(buf, flags)`. Returns `None` if missing, empty, or unreadable.
- `imwrite_unicode(path, img, params=None)`: creates parent directories, encodes via `cv2.imencode(suffix, img, params or [])`, writes raw bytes to `Path(path)`.
- `scripts/omr_crops.py`: reconfigure `sys.stdout`/`sys.stderr` to UTF-8 (`errors="replace"`), use `Path(frames_dir).glob("f[0-9]*.png")` instead of `glob.glob`, replace all `cv2.imread`/`cv2.imwrite` calls with Unicode-safe helpers and guard `None` images.
- `scripts/omr_bars.py`: reconfigure stdio to UTF-8 and replace all `cv2.imread` calls with `imread_unicode`.
- `scripts/omr_studio.py`: replace `cv2.imread`/`cv2.imwrite` calls with Unicode-safe helpers and pass `PYTHONUTF8="1"`, `PYTHONIOENCODING="utf-8"` inside `_run_cancellable_subprocess`.

## 2. Unified ImportHub Analysis Flow (`desktop/main.cjs`, `desktopBridge.ts`, `ImportHub.tsx`, `App.tsx`, `WorkbenchModals.tsx`)
- Extend `TranscriptionRoute = "auto" | "omr" | "adt" | "ai"` and persist as `defaultRoute` in `desktop/main.cjs` + `localStorage["drumaio.defaultRoute"]`.
- `ImportHub.tsx`:
  - Top row keeps `#fetchUrl` and `#fetchName` (Enter triggers unified `handleStartAnalysis`).
  - Bottom row places `WheelSelect` (`#fetchRoute`: `自动 / OMR / ADT / AI`) immediately before primary button `#aiImportBtn`（「开始分析」/「Start Analysis」）.
  - Clicking `#aiImportBtn`:
    - When `url.trim()` is non-empty: invokes `onFetchUrl(url, name, activeRoute === "ai" ? "auto" : activeRoute, step)`.
    - When `url.trim()` is empty: if `activeRoute === "ai"`, triggers `#aiFileIn` (when configured) or `onOpenAIImport()`; otherwise triggers `#fileIn` so picking a file immediately uploads/analyzes with `activeRoute`.
- `App.tsx`:
  - Removes `TranscriptionChoiceModal` rendering, `pendingMediaChoice` state, and `handleConfirmMediaChoice`.
  - Routes image uploads or `effectiveRoute === "ai"` directly to `AIImportModal` (`forceVision: false`); routes PDF/video directly to `executeUploadFile` (mapping `adt` -> `omr` for PDF, `omr` -> `adt` for audio).
- `SettingsModal`: removes the obsolete `PDF/Video default mode` dropdown rows from General tab.

## 3. Performance Print Preview Highlight Height (`web/src/workbench/styles/workbench.css`)
- Change `.wb-print-measures button` from `inset-block: 14% 18%` to `inset-block: 0` so the blue selection rectangle matches both `.wb-performance-cursor` and each `.wb-print-system` row height.

## 4. Windows NSIS Auto-Update Shortcut Preservation (`desktop/nsis-update.ps1`)
- Check User Desktop and Common Desktop for `Drumaio Studio*.lnk`.
- Build `$installerArgs = @('/S', '--updated')`, append `'--no-desktop-shortcut'` when no shortcut exists, and keep `$dirArg` (`/D=...`) strictly as the last argument.

## 5. WheelSelect Descender Fix (`web/src/workbench/styles/workbench.css`, `web/src/workbench/styles/ui.css`)
- Set `line-height: 1.4` on `.wb-wheel-sizer`, `.wb-wheel-trigger`, `.wb-wheel-trigger-label` (with `padding-block: 1px`), `.wb-wheel-option` (with `display: flex; align-items: center; flex-shrink: 0;`), and native `select:not(.wb-wheel-native-proxy)`.
