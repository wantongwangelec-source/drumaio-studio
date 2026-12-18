# Design: Transparent Transcription Engine Choice & Smart Video AI Vision

## 1. Backend Smart Video Keyframe Deduplication, Strategy Control & Audio Extraction (`scripts/desktop_api.py`, `scripts/omr_studio_import.py`)
- **Single-Pass Change-Detection Sampling (`_sample_video_frames_smart`)**:
  - Probe video duration & fps via bundled `ffmpeg` (same as before).
  - Compute scan grid up to `96` candidate timestamps across `[0, max(0, duration - 1 / fps)]` (at least `24` positions for short clips so short test videos cover `[0, end]` densely).
  - Run one bundled `ffmpeg` pass outputting `160×90` 8-bit grayscale frames (`-vf "fps=...,scale=160:90" -f rawvideo -pix_fmt gray -`).
  - Keep frame 0, then mark a candidate frame as **distinct** when the fraction of pixels with `|curr - prev_kept| > 22` exceeds `0.035` (3.5% of the frame — ignores a thin moving playhead bar while catching every page flip or new scrolled staff row). Always evaluate the final frame as well.
  - If `len(distinct) <= max_frames` (24), extract high-res JPEGs (`scale=w='min(2400,iw)':h=-2`) for all distinct keyframes (`truncated = False`).
  - If `len(distinct) > max_frames`, evenly subsample `max_frames` indices from `distinct` (always anchoring first and last) and set `truncated = True`.
  - If the fast thumbnail pass yields fewer than 1 frame (e.g., unusual stream), fall back cleanly to uniform `_sample_video_frames(..., count=max_frames)` with `mode = "uniform_fallback"`.
  - Return `(images, sampling_meta)` from `vision_images_with_meta(...)` while keeping `vision_images(...) -> list[tuple[str, str]]` backwards compatible.
  - Warnings:
    - When `sampling_meta["truncated"]` is true, append an explicit warning naming `distinctFrames` vs `selectedFrames` and noting that unobserved intervals may contain additional bars.
    - When not truncated (`distinctFrames <= maxFrames`), still note that frames were change-detected from video and require manual bar-by-bar review.
- **Automatic Backing Audio Extraction (`_extract_video_audio_mp3`)**:
  - When analyzing a video in `/api/ai/analyze`, run bundled `ffmpeg -v error -y -i <src> -vn -acodec libmp3lame -q:a 4 <dst.mp3>` (timeout 60s). If the video has no audio stream or extraction yields `< 128` bytes, return `None` gracefully (never failing vision transcription).
  - Store `audio` bytes in `PENDING[token]` and return `hasAudio: bool(audio)` in `/api/ai/analyze`.
  - On `/api/ai/import`, pass `extractedAudio` into `create_score(...)` (`scripts/omr_studio_import.py`), writing `<name>.audio.mp3` and capturing first audio via `capture_first_audio(...)` so the imported score immediately has working backing audio playback and restore provenance.
- **Explicit Strategy Parameter on `/api/ai/analyze`**:
  - Accept `strategy: str = Form("vision")` with allowed values `"vision"` (default) and `"suggest"` (plus legacy `"auto"` mapped to `"suggest"` only when explicitly sent? Wait: check tests — `"vision"` skips `choose_ai_strategy` and runs `analyze` directly; `"suggest"` runs `choose_ai_strategy` first and if it chooses `"omr"` returns `{ ok: True, strategy: "omr_suggested", reason }` **without** starting OMR automatically; and `"omr"` is rejected or handled via `/api/upload` with `route="omr"`).
  - For backwards safety, `/api/ai/analyze` never mutates `music/` or starts background pipelines without explicit user action!

## 2. Persistence (`desktop/main.cjs`, `web/src/workbench/api/desktopBridge.ts`)
- Extend `DesktopPreferences` with:
  - `pdfImportMode?: "ask" | "ai-vision" | "local-omr"` (default `"ask"`)
  - `videoImportMode?: "ask" | "ai-vision" | "local-omr" | "local-adt" | "local-auto"` (default `"ask"`)
- Validate and persist both in `desktop/main.cjs` (`preferences-read` / `preferences-write`) and mirror in `localStorage` (`drumaio.pdfImportMode`, `drumaio.videoImportMode`).

## 3. UI & Informed Consent Flow (`TranscriptionChoiceModal.tsx`, `WorkbenchModals.tsx`, `App.tsx`)
- **`TranscriptionChoiceModal`** (`id="transcriptionChoiceModal"`):
  - Opens when uploading or dropping a PDF or video file if the matching preference (`pdfImportMode` / `videoImportMode`) is `"ask"`.
  - Displays filename, file type badge, selectable flat radio cards with explicit offline/cloud/cost/limit disclosures, AI configuration status badge, a **"Remember my choice"** checkbox, Cancel, and Start button.
  - Selecting **Local OMR / Local ADT / Local Auto** immediately calls `uploadMedia(file, step, route)` with explicit status text naming the engine (`本地规则 OMR` / `本地音频 ADT` / `本地自动分类`).
  - Selecting **AI Vision** opens `AIImportModal` preloaded with `initialFile={file}` and `strategy="vision"`.
- **`AIImportModal`**:
  - Accepts `initialFile?: File | null` and `onSwitchToLocalOMR?: (file: File, name: string) => Promise<void> | void`.
  - When a video file is chosen, renders an explicit 2-option strategy picker:
    1. **直接用 AI 视觉识谱 (`vision`, default)** — never switches to rule-based OMR.
    2. **先由 AI 评估建议 (`suggest`)** — if backend returns `strategy === "omr_suggested"`, shows an explicit confirmation callout inside the modal with the AI's `reason` and two buttons: **「采纳建议：改用本地规则 OMR」** and **「仍强制用 AI 视觉识谱」**.
  - Displays transparent sampling stats (`sampling.distinctFrames`, `sampling.selectedFrames`, `sampling.truncated`, `hasAudio`) in the analysis result summary.
- **`SettingsModal` → General tab**:
  - Adds two `WheelSelect` rows (`#settingsPdfImportMode`, `#settingsVideoImportMode`) so users can change or reset their remembered PDF / Video transcription engine choice back to "Ask every time" anytime.
- **Onboarding Step 1 (`web/src/workbench/onboarding/steps.ts`)**:
  - Update Step 1 bullet copy to mention choosing between AI Vision, local OMR, and local ADT transparently when importing PDFs or videos.
