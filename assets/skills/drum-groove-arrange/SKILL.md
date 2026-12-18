---
name: drum-groove-arrange
description: Design and edit idiomatic drum grooves, fills, dynamics, and bar structures in the active Drumaio Studio score.
tags: [groove, fills, arrangement, editing]
recommendedTools: [get_workbench_state, edit_cells, insert_bar, delete_bar, set_tempo, undo_editor]
---

# Drum Groove & Fill Arrangement

Use this skill when composing, refining, or varying drum patterns on the active score.

## CellState Reference (0-14)
- `0`: Off
- `1`: Normal hit
- `2`: Ghost note
- `3`: Flam
- `4`: Double 32nd, `5`: First 32nd, `6`: Second 32nd
- `7`: Ghost double 32nd, `8`: Ghost first 32nd, `9`: Ghost second 32nd
- `10`: Accent, `11`: Accent double 32nd, `12`: Accent first 32nd, `13`: Accent second 32nd
- `14`: Roll

## Guidelines
1. Inspect the active song's `drums` list and `cellsPerBar` before writing cell indices.
2. Anchor Kick and Snare backbeats first, then layer Hi-Hat / Ride dynamics (`1`, `2`, `10`) for musical feel.
3. Use `insert_bar` / `delete_bar` carefully—Wait for user approval if requested and explain bar index shifts clearly.
4. Respect all existing `tuplets` overlays; never attempt to overwrite tuplet-covered slots via `edit_cells`.
