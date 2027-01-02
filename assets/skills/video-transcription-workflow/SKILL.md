---
name: video-transcription-workflow
description: End-to-end workflow for downloading Bilibili/YouTube drum videos, tracking asynchronous OMR/ADT transcription to completion, resolving clean song titles, and aligning live tempo drift.
tags: [transcription, bilibili, youtube, omr, adt, tempo, workflow]
recommendedTools: [get_capabilities, fetch_video_url, get_job_status, list_songs, open_song, get_song, check_score, align_song_tempo, rename_song]
---

# Video & Audio Transcription Workflow

Use this skill whenever the user provides a Bilibili or YouTube link (or asks to re-transcribe an existing library video).

## Step-by-Step Procedure
1. **Clean Song Title**:
   - If the user gave a song name, pass it as `name`.
   - If the user only gave a URL (e.g. `https://www.bilibili.com/video/BV...`), **omit `name`** so Drumaio Studio automatically resolves the real video title. Never pass a raw BV/video ID as the song name unless explicitly asked.
2. **Start Download & Transcription**:
   - Call `fetch_video_url({ url, name?, route: "auto" | "omr" | "adt" })`. Record the returned `name` (the resolved clean title).
   - If the user wants audio-only ADT, confirm ADT availability first with `get_capabilities()` if uncertain.
3. **Monitor Progress Patiently (1–3 minutes)**:
   - Call `get_job_status({ name, waitSeconds: 15, sinceStage, sincePct })` in a loop until `done === true`.
   - Do **not** spam `list_songs` every second, do **not** call `get_song` before `done === true`, and do **not** abandon an active job while `pct` or `stage` is advancing.
4. **Post-Transcription Quality Check**:
   - Once `done === true` and `error === null`, call `open_song({ name })` and `get_song({ name })`.
   - Run `check_score()`. Summarize bar count, BPM, unplayable bars, any `warnings` / `copiedBars` / `rhythmBroken` bars, and whether section tempo alignment (`barBpm`) was applied. Do **not** apply suggested sections or `systemBreaks` (never pass `applySections: true`) unless the user explicitly asks.
   - If the user reports backing drift on a live or no-click recording, call `align_song_tempo({ name, apply: true })` and report the before/after max drift in milliseconds.
   - A finished job is a draft. If the user wants it corrected, continue with `drum-transcription-method`. Do not edit notes just to clear findings.
