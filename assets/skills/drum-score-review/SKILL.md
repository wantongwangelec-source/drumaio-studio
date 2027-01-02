---
name: drum-score-review
description: Systematic review and repair of OMR, ADT, or AI-imported drum scores using local playability, structure and audio checks while preserving DMO rational time and tuplets.
tags: [review, omr, adt, ai-candidate, playability, tuplets, tempo, dmo]
recommendedTools: [get_workbench_state, get_song, check_score, compare_score_audio, get_bar_spectrogram, analyze_timbre, review_layers, get_bar_images, get_song_media_excerpt, get_capabilities, align_song_tempo, edit_score_notes, edit_score_structure, set_playback, restore_song_original, manage_score_history]
---

# Drum Score Review Workflow

Use this skill to audit or fix an OMR, ADT, or AI-transcribed score. For a full transcription from a recording, read `drum-transcription-method` as well.

## Order of work
Use the steps that fit the request. A single disputed bar needs only steps 4 to 6.

1. **Read the live score.** `get_workbench_state`, then `get_song({ name, source: "live" })`. Songs over 24 bars return lossless `sparseBars`; pass 0-based `startBar`/`endBar` for dense slices. Note `warnings`, `copiedBars`, `rhythmBroken`, `barBpm`, `offsetMs` and `tuplets`.
2. **Clock before notes.** If playback starts aligned and drifts later, save and run `align_song_tempo({ name })`. If it reports `applied: false`, the tempo map was left alone; read `reason`.
3. **Locate problems.** `check_score()` lists conflicts, one-off variations and structure. With separated stems, `compare_score_audio()` lists strokes that may be missing or unsupported. For OMR scores, `get_capabilities({ songName })` adds consensus diagnostics.
4. **Look or listen before editing.** Use `get_bar_images` for printed sources (it includes each bar's time range) `get_song_media_excerpt({ startBar, endBar, stem, includeAudioBase64: true })` for audio, and `get_bar_spectrogram({ startBar, stem })` to see audio with the written strokes marked. A finding marks a suspect bar, not a wrong note.
5. **Edit in small undoable steps.** Work through skeleton, timeline, fills, ornaments, then dynamics. Use `check_score({ applyFixes: [ids] })` only for findings you verified.
6. **Re-check, audition, save.** Run `check_score()` again, loop changed bars with `set_playback({ auditionBar })` at normal speed, then `manage_score_history({ action: "save" })`.

## Invariants
- Never overwrite tuplet-covered cells with `edit_score_notes({ op: "cells" })`, and never round rational tuplets. Use `edit_score_notes({ op: "tuplet" })`. One tuplet fits a time range, and replacing one that has notes requires explicit `hits`.
- Techniques and sticking need an existing note in the cell.
- `restore_song_original` discards manual work. Use it only when the user asks for the raw OMR/ADT result.
- Report bars you could not verify instead of guessing.
