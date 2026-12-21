# Design: Lossless Tuplet ×2 Subdivision & Tuplet Context Menu Fix

## 1. Pure Helper (`web/src/workbench/editor/tupletSubdivide.ts`)
- `scaleTupletExact(tuplet, nextCount)`:
  - Validates `nextCount >= 2 && nextCount <= 12`, `nextCount % tuplet.count === 0`.
  - Multiplies every hit's `slot` by `scale = nextCount / tuplet.count`, preserving `drums`, `graceDrums`, and `sticking` via deep copy.
- `subdivideTupletSlot(tuplet, slot, drum, mode)`:
  - Validates `tuplet.count >= 2 && tuplet.count <= 6` (`nextCount = tuplet.count * 2 <= 12`) and `0 <= slot < tuplet.count`.
  - Calls `scaleTupletExact(tuplet, tuplet.count * 2)`.
  - For `mode === "expand"`: returns the doubled tuplet unchanged (all existing hits on even slots `slot * 2`).
  - Let `baseKind = existingDrumKind ?? 1`.
  - For `mode === "double"`: ensures `drums[drum] = baseKind` on both `slot * 2` and `slot * 2 + 1` (keeping any `graceDrums` / `sticking` strictly on `slot * 2`).
  - For `mode === "first"`: ensures `drums[drum] = baseKind` on `slot * 2`.
  - For `mode === "second"`: removes `drum` (plus its `graceDrums` / `sticking`) from `slot * 2` (dropping that hit entry if no drums remain) and sets `drums[drum] = baseKind` on `slot * 2 + 1`.
  - Keeps `hits` sorted ascending by `slot`.

## 2. Workbench Handlers (`web/src/App.tsx`)
- `handleTupletSubdivide(barIdx, tupletIdx, slot, drum, mode)`: updates the targeted tuplet inside `mutateSong` (undoable via `BoundedHistory`).
- `editTupletByIndex(barIdx, tupletIdx, nextCount)`: when `nextCount >= 2 && nextCount % target.count === 0 && nextCount <= 12`, use `scaleTupletExact(target, nextCount)` directly so triplet positions, `graceDrums`, and `sticking` are preserved losslessly.
- `openTupletSlotContextMenu`:
  - Remove the `if (inMarquee) { openCellContextMenu(...); return; }` redirect so right-clicking a tuplet slot ALWAYS shows per-slot variants (Ghost, Flam, Accent, Sticking) and subdivision actions.
  - When `tuplet.count <= 6`, expose:
    - `拆分为双击 (3→6)` / `Split Double (3→6)` (`mode: "double"`)
    - `移至后半 (3→6)` / `Move to Second Half (3→6)` (`mode: "second"`)
    - `翻倍细分 (3→6)` / `Double Tuplet Grid (3→6)` (`mode: "expand"`)
  - When `tuplet.count >= 7`, render a disabled informational item (`已达上限，无法再翻倍细分（最多 12 连音）` / `Cannot double further (max 12-tuplet)`).
