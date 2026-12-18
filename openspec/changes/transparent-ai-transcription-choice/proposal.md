# Proposal: Transparent Transcription Engine Choice, Informed Consent & Smart Video AI Vision

## Problem / Motivation
1. **No choice or informed consent for PDF and video imports**:
   - Uploading or dropping a PDF in `ImportHub` silently forces rule-based Audiveris OMR (`run_pdf_omr_pipeline`). Users cannot opt into AI Vision directly from the upload flow, nor are they informed about local vs cloud trade-offs.
   - Uploading or dropping a video silently submits `route="auto"`, hiding whether rule-based OMR or local ADT will be used and giving no option to choose AI Vision.
2. **Silent OMR override inside `AIImportModal`**:
   - Even when a user explicitly opens **AI Transcribe (`AIImportModal`)** and selects a drum-sheet video, `scripts/desktop_api.py` runs `choose_ai_strategy` and, if the model returns `"omr"`, the frontend silently closes the modal and launches rule-based OMR without user confirmation or even showing the reason.
3. **Naive uniform sampling and missing audio on AI Vision video imports**:
   - `_sample_video_frames` takes 24 uniform timestamps regardless of whether a drum-sheet video holds static pages or scrolls, wasting frames on duplicates and omitting backing audio extraction.

## Goals
1. **Choice & Informed Consent on PDF / Video Upload & Drop**:
   - When uploading or dropping a PDF or video file (unless the user saved a remembered preference), open a concise **Choose Transcription Engine** confirmation modal (`TranscriptionChoiceModal`) showing explicit cards for available engines (**AI Vision**, **Local Rule-Based OMR**, and for video **Local Audio ADT** / **Local Auto**) with transparent badges and explanations (local offline & free vs sending frames/pages to configured AI endpoint & token cost, page/frame limits, manual review requirement, audio & source preview support).
   - Include a **"Remember my choice"** checkbox persisted in `preferences.json` / `localStorage` (`pdfImportMode`, `videoImportMode`) and editable anytime in **Settings → General**.
2. **Explicit AI Strategy Control (No Silent OMR Switching)**:
   - Default `/api/ai/analyze` and `AIImportModal` to **Direct AI Vision (`strategy="vision"`)** so choosing AI Transcribe never silently falls back to rule-based OMR.
   - Provide an optional **"Ask AI to recommend first (`strategy="suggest"`)"** mode that returns an explicit `omr_suggested` recommendation with `reason` without starting OMR automatically; the user must explicitly confirm whether to switch to local OMR or proceed with AI Vision.
   - Support preloading `AIImportModal` with a file selected via `TranscriptionChoiceModal`.
3. **Smart Change-Detection Frame Deduplication + Audio Extraction for Video AI Vision**:
   - Scan video frames in a fast single-pass bundled FFmpeg grayscale thumbnail pipeline, deduplicate static/near-identical frames (filtering tiny scrolling cursor motion while preserving real page turns / new bar lines), select up to `max_frames` (24) distinct keyframes, and return explicit `sampling` metadata (`candidateFrames`, `distinctFrames`, `selectedFrames`, `maxFrames`, `durationSec`, `truncated`) plus honest coverage warnings when truncated.
   - Automatically extract the video's backing audio track (`.audio.mp3`, tolerant of silent videos) during video AI analysis and attach it cleanly upon `/api/ai/import` so imported AI video scores play with synchronized backing audio.

## Non-Goals
- Do not bypass manual review status (`reviewStatus: "candidate"`) or weaken DMO exact-time/tuplet validation (`DMO-FORMAT.md`).
- Do not change direct score-file imports (`.dmo`, `.mid`, `.musicxml`, `.gp*`, `.zip`, `.json`) or pure audio uploads (`.mp3`, `.wav`, etc.).
