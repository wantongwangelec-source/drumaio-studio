# Change: Fix Tuplet Slot Right-Click & Re-Selection UX and Sync Latest Drummer Enhancements

## Why
1. **Tuplet slots broke desktop right-click and marquee re-selection**:
   - `.tuplet-row-overlay` sits above covered `<GridCell>` elements at `z-index: 4`, while `.tuplet-slot` buttons lacked `data-bar-idx` / `data-drum-idx` / `data-cell-idx` attributes and `onPointerDown` marquee handlers. As a result, once cells were converted into a tuplet, users could neither drag-select across them nor Shift+click them to re-select and cancel/switch the tuplet.
   - Right-clicking a `.tuplet-slot` silently cycled hit kinds and called `stopPropagation()` instead of opening the desktop context menu, leaving no way to right-click a tuplet cell for hit states, sticking, or removing/changing the tuplet.
   - Pressing `T` on a selected cell covered by a non-4-cell tuplet defaulted to a 4-cell beat window rather than the covering tuplet's range.
   - Canceling a populated tuplet prompted to wipe its notes instead of cleanly restoring hits to the grid (undoable via Undo/Redo).
2. **Latest Drummer shared improvements ready to sync into Drumaio Studio**:
   - **Tuplet flams (`PatternTupletHit.graceDrums`)**: Drummer now preserves `CELL_GRACE` (flam) hits inside tuplets across grid↔tuplet migration, notation (`vexflowTuplets`), playback, DMO validation, hi-hat exclusion, and built-in rudiment packs (`ex03-01`, `ex03-05`).
   - **Kick tuplet visual contrast under sticking**: Dim only the lower-voice (Kick) tuplet bracket/number (`#999999`) when sticking letters sit beneath it so sticking marks remain sharp and legible.
   - **Updated bundled rhythm packs (`scripts/studio/rhythm_packs.json`)**: Syncs Drummer's latest rudiment refinements (tuplet flams on `ex03-01` & `ex03-05`, ghost-double-32nd drags on `ex03-06..08` & `sb03-07..08`, dynamic uppercase/lowercase `R`/`L`/`r`/`l` sticking, `es02-03` hi-hat backbeat fix, and clarified bilingual exercise names).

## What Changes
1. **Tuplet Grid Interaction & Context Menu (`DrumGrid.tsx`, `DrumGrid.css`, `BarCard.tsx`, `App.tsx`)**:
   - Add `data-bar-idx`, `data-drum-idx`, `data-cell-idx`, `data-tuplet-idx`, `data-tuplet-slot`, and `onPointerDown` drag/Shift-select handlers to `.tuplet-slot` so users can drag-select across tuplet overlays (or Shift+click any slot to select the entire tuplet span) and toggle/cancel via `#marqueeActionBar`, `T`, or right-click.
   - Add `onTupletSlotContextMenu` so right-clicking any `.tuplet-slot` opens the desktop context menu (slot Normal / Ghost / Flam / Accent / Clear, per-slot Sticking `R/L/r/l`, Select Tuplet Range, Switch 3/5/6/7-tuplet, and direct Remove Tuplet; or marquee batch + Remove Tuplet when inside an active marquee).
   - Update `applyTupletSelection` to respect row overlap, resolve the covering tuplet when pressing `T` without a marquee, and restore tuplet hits cleanly onto the grid via `tupletCellState` when removing a tuplet.
   - Style `.tuplet-slot.grace` and optional `.tuplet-slot .cell-sticking-mark`.
2. **Drummer Sync (`pattern.ts`, `specialNotes.ts`, `sticking.ts`, `vexflowRenderer.ts`, `history.ts`, `hiHatEditing.ts`, `engine.ts`, `scripts/studio/notation_data.py`, `scripts/studio/rhythm_packs.json`, `DMO-FORMAT.md`)**:
   - Add `graceDrums?: string[]` to `PatternTupletHit`, plus `tupletCellState` & `cleanTupletGrace` helpers; preserve `CELL_GRACE` losslessly through grid↔tuplet conversion, undo/redo cloning, hi-hat mutual exclusion, VexFlow tuplet engraving, WebAudio flam playback, and Python/DMO validation.
   - Dim lower-voice (Kick) VexFlow tuplet brackets/numbers (`#999999`) when sticking sits beneath that tuplet.
   - Refresh the static bundled `scripts/studio/rhythm_packs.json` snapshot using `tools/sync-rhythm-packs.mjs` (Studio keeps zero runtime dependency on sibling Drummer).
