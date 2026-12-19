---
name: drum-score-review
description: Systematic bar-by-bar review and repair workflow for OMR, ADT, or AI-imported drum scores while preserving DMO lossless rational-time and tuplet invariants.
tags: [review, omr, adt, ai-candidate, tuplets, tempo, dmo]
recommendedTools: [get_workbench_state, get_song, get_capabilities, align_song_tempo, edit_cells, edit_bar_bpm, edit_tuplet, edit_techniques, edit_sticking, set_playback, restore_song_original, save_current_song, undo_editor]
---

# Drum Score Review Workflow

Use this skill when auditing or fixing an OMR, ADT, or AI-transcribed drum score in Drumaio Studio.

## Rules
1. Start with `get_workbench_state` and `get_song` (songs > 24 bars return compact lossless `sparseBars`; pass 0-based `startBar`/`endBar` for dense slices). Check `warnings`, `copiedBars`, `rhythmBroken`, `barBpm`, `offsetMs`, and per-bar `tuplets`.
2. For OMR scores, optionally call `get_capabilities({ songName })` to inspect multi-frame consensus diagnostics.
3. **Tempo & Backing Drift Check**: If playback starts aligned on early bars but drifts later (common on live/no-click rock recordings), run `align_song_tempo({ name, apply: true })` to align piecewise section tempo (`barBpm`) before manually nudging individual bars.
4. **DMO Invariants**: Never overwrite tuplet-covered cells via `edit_cells`, and never round rational tuplets. Use `edit_tuplet` (supporting `graceDrums` and `restoreNotes: true` on removal).
5. Keep edits incremental and undoable (`edit_cells` supports multi-bar `barEdits`; `restore_song_original` reverts back to raw OMR/ADT output if needed).
6. Audition suspect bars with `set_playback({ auditionBar })` and save validated edits via `save_current_song`.
