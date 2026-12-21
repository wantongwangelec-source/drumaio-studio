# Proposal: Lossless Tuplet-to-Shuffle Collapse & Shuffle-Aware Tuplet Removal

## Context
1. Users who previously worked around missing Shuffle support in Drummer mobile manually entered `3-tuplet` overlays in straight mode.
2. Today, `restoreTupletsToGrid` in `web/src/App.tsx` restores tuplet hits via straight rounding (`Math.round(hit.slot * len / count)`), which places triplet `slot 2` (`2/3` beat) onto cell `3` (`5/6` beat under `shuffle-8`) instead of cell `2` (`2/3` beat) and drops sticking annotations.
3. There is no reverse helper to cleanly fold exact `3 / 6 / 12` shuffle-compatible tuplets back into `grooveFeel: "shuffle-8"` straight grid cells while keeping incompatible tuplets (`5`, `7`, cross-beat, mixed-kind 32nd pairs) intact.

## Goals
1. Add `web/src/workbench/editor/shuffleCollapse.ts` (`tryCollapseTupletToShuffle`, `collapseSongTupletsToShuffle`) using exact integer arithmetic over twelfths of a quarter note (`offset_twelfths = slot * len * 3 / count`).
2. Make `restoreTupletsToGrid` shuffle-aware: when `grooveFeel === "shuffle-8"`, try `tryCollapseTupletToShuffle` first so triplet `slot 2` restores cleanly to cell `2` (plus 32nds, flams, and sticking), falling back to straight rounding only when not exact on `shuffle-8`.
3. Add an undoable command palette action (`cmd-collapse-shuffle`) and a single-tuplet right-click action (`tp-collapse-shuffle`) to fold compatible tuplets into clean `shuffle-8` cells while leaving incompatible tuplets untouched and reporting exact `{ collapsed, kept }` counts.

## Non-Goals
- Do not modify the sibling `drummer` repository or change the DMO schema.
- Do not round or drop incompatible tuplets (e.g., `5`, `7`, cross-beat, or mixed-kind 32nd pairs).
