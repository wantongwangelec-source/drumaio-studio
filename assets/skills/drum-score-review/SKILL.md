---
name: drum-score-review
description: Systematic bar-by-bar review workflow for AI-imported or OMR drum scores while preserving DMO tuplet and rational-time invariants.
tags: [review, omr, ai-candidate, tuplets, dmo]
recommendedTools: [get_workbench_state, get_song, edit_cells, edit_bar_bpm, set_playback, undo_editor]
---

# Drum Score Review Workflow

Use this skill when reviewing an AI candidate or OMR-transcribed drum score in Drumaio Studio.

## Rules
1. Always call `get_workbench_state` or `get_song` first to inspect `reviewStatus`, `warnings`, `drums`, `cellsPerBar`, and per-bar `tuplets`.
2. Never overwrite or ignore tuplet-covered cells (`bar.tuplets`); straight grid edits on tuplet-covered cells are rejected to preserve lossless rational timing.
3. Verify `bpm`, `barBpm`, and `offsetMs` before editing dense fills.
4. Keep edits incremental and reversible (every `edit_cells` / `edit_bar_bpm` call pushes onto the workbench Undo stack).
5. Point out ambiguous ghost notes, flams, double-32nds, or incomplete source bars clearly in your final summary.
