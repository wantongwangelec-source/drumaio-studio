# Proposal: Lossless Tuplet ×2 Subdivision & Tuplet Context Menu Fix

## Context
1. When editing a tuplet (e.g., a triplet `count: 3`), users want to split a single slot into two 32nd-like hits (or shift it to the second half), and access per-slot variants (Ghost, Flam/Grace, Accent, Sticking) from the right-click menu.
2. Today, `openTupletSlotContextMenu` redirects to the straight-grid `openCellContextMenu` whenever a marquee covers the clicked tuplet slot — hiding Ghost/Flam/Accent/Sticking behind straight-grid batch actions that cannot edit tuplet overlays.
3. Changing a tuplet's count to an exact integer multiple (e.g. `3 → 6`) via `editTupletByIndex` currently routes through `restoreTupletsToGrid` + `migrateRangeGridToTuplet`, which quantizes triplet hits to the 16th grid and can drop sticking/ratio accuracy.
4. `PatternTuplet` supports `2 <= count <= 12` natively in both DMO and Drummer without any schema change, so doubling any `count <= 6` tuplet (`3→6`, `4→8`, `5→10`, `6→12`) encodes single-slot double/second-half hits losslessly.

## Goals
1. Add a pure lossless helper `web/src/workbench/editor/tupletSubdivide.ts` (`subdivideTupletSlot`, `scaleTupletExact`) for `count * 2 <= 12` doubling and exact integer scaling (`n → k*n <= 12`).
2. Fix `openTupletSlotContextMenu` so right-clicking a tuplet slot inside a marquee always opens the tuplet slot menu (Ghost / Flam / Accent / Clear / Sticking / Subdivide ×2 / Select Range / Count / Remove) instead of falling back to straight-grid batch actions.
3. Add `Subdivide ×2 (Double)`, `Subdivide ×2 (Second half)`, and `Double Tuplet Grid` actions when `tuplet.count <= 6`, and a disabled max-12 explanation when `tuplet.count >= 7`.
4. Update `editTupletByIndex` to scale hit slots losslessly via `scaleTupletExact` whenever `nextCount % target.count === 0`.

## Non-Goals
- Do not change the DMO schema or modify the sibling `drummer` repository.
- Do not fake `cellTechniques`, `roll`, or `count > 12` subdivisions inside `PatternTuplet`.
