# Design: Lossless Tuplet-to-Shuffle Collapse & Shuffle-Aware Tuplet Removal

## 1. Exact Inverse Mapping (`web/src/workbench/editor/shuffleCollapse.ts`)
In quarter-note twelfths (`1/12` beat), `shuffle-8` positions within a 4-cell beat are:
- `0` → `(cellOffset: 0, half: 0)`
- `2` (`1/6`) → `(cellOffset: 0, half: 1)`
- `4` (`1/3`) → `(cellOffset: 1, half: 0)`
- `6` (`1/2`) → `(cellOffset: 1, half: 1)`
- `8` (`2/3`) → `(cellOffset: 2, half: 0)`
- `9` (`3/4`) → `(cellOffset: 2, half: 1)`
- `10` (`5/6`) → `(cellOffset: 3, half: 0)`
- `11` (`11/12`) → `(cellOffset: 3, half: 1)`

For a tuplet with `range.start % 4 === 0` and `range.len` in `{2, 4}`:
- Check every hit's `num = hit.slot * range.len * 3` is divisible by `tuplet.count`, yielding integer `t = num / tuplet.count`.
- Map `t` through the lookup table above; verify `cellOffset < range.len` and target straight grid cell is `0` (no overwrite).
- Reject (return `null`) if any `(drum, cell)` combines two different kinds, attaches a flam to `half=1` or paired with `half=1` or non-normal kind, or has a sticking key conflict.
- Encode exact `CellState` (`0–13`):
  - Single `half=0`: `grace ? 3 : kind === 2 ? 2 : kind === 3 ? 10 : 1`
  - Both halves: `kind === 2 ? 7 : kind === 3 ? 11 : 4`
  - Single `half=1`: `kind === 2 ? 9 : kind === 3 ? 13 : 6`
- Reconstruct `bar.sticking` for non-`Kick` drums (`h0`, `-${h1}`, or `${h0 || "-"}${h1 || "-"}`).

## 2. Public API & UI Wiring
- `tryCollapseTupletToShuffle(tuplet, grid, drums, barIdx, cpb, existingSticking)`: single-tuplet lossless check/plan.
- `collapseSongTupletsToShuffle(song)`: folds all compatible tuplets across all bars, sets `grooveFeel: "shuffle-8"`, returns `{ song, collapsed, kept }`.
- `restoreTupletsToGrid`: when `grooveFeel === "shuffle-8"`, tries `tryCollapseTupletToShuffle` per tuplet before falling back to straight rounding.
- Command Palette (`cmd-collapse-shuffle`): enabled when a song has tuplets; pushes undo snapshot and reports `{ collapsed, kept }`.
- Tuplet slot right-click menu (`tp-collapse-shuffle`): shown when the clicked tuplet can be losslessly collapsed into `shuffle-8` cells.
