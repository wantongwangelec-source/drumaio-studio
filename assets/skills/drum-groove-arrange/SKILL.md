---
name: drum-groove-arrange
description: Compose, arrange, and refine complete drum grooves, fills, meters, tuplets, articulations, dynamics, and multi-bar structures in Drumaio Studio.
tags: [groove, fills, arrangement, editing, composition]
recommendedTools: [get_workbench_state, create_draft_song, list_rhythm_packs, edit_cells, copy_bars, edit_tuplet, edit_bar_meter, edit_techniques, edit_sticking, edit_dynamics, set_tempo, set_groove_feel, undo_editor]
---

# Drum Groove & Fill Arrangement

Use this skill when creating a new drum score from scratch or built-in rhythm packs, or arranging grooves, fills, and song sections on the active score.

## CellState Reference (0–14)
- `0`: Off
- `1`: Normal hit
- `2`: Ghost note
- `3`: Flam / grace note
- `4`: Double 32nd, `5`: First 32nd, `6`: Second 32nd
- `7`: Ghost double 32nd, `8`: Ghost first 32nd, `9`: Ghost second 32nd
- `10`: Accent, `11`: Accent double 32nd, `12`: Accent first 32nd, `13`: Accent second 32nd
- `14`: Roll (32nd buzz/drag)

## Workflow & Best Practices
1. Inspect `get_workbench_state` first to confirm `drums`, `meter`, `cellsPerBar`, `grooveFeel`, and existing `tuplets`.
2. To start fresh, use `create_draft_song` (custom `bars`, `meter`, `bpm`, `grooveFeel`) or browse built-in rudiments/grooves via `list_rhythm_packs`.
3. Use multi-bar `edit_cells({ barEdits: [...] })` (up to 128 cells per call) to write dense grooves cleanly in one undoable step, then use `copy_bars` to duplicate verses/choruses instead of rewriting identical bars.
4. Layer musical nuance:
   - `edit_tuplet` for triplets/quintuplets/sextuplets/septuplets (with `graceDrums` for tuplet flams).
   - `edit_techniques` for `snare-rimshot`, `snare-cross-stick`, `ride-bell`, `hihat-pedal`, `hihat-half`, `cymbal-choke`.
   - `edit_sticking` for `R`/`L`/`r`/`l` hand patterns and `edit_dynamics` for crescendo/diminuendo build-ups.
   - `edit_bar_meter` for odd/compound meters (`6/8`, `7/8`, `5/4`, `12/8`) and `set_groove_feel("shuffle-8")` for triplet swing.
5. Respect existing `tuplets` overlays—never try to overwrite tuplet-covered cells via `edit_cells`.
