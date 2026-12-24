# Tasks

- [x] Write failing Python tests for `_maybe_fix_bar_phase` (quarter-bar flip, beat-1 crash/kick tiebreak, pickup bar preservation, half-bar backward compat, no-op on aligned 4/4).
- [x] Write failing Vitest tests for `shiftSongBarlines` (audio sync invariance, pickup preservation, leading empty-bar trim, tuplets/dynamics/cellTechniques/sticking/barBpm/systemBreaks/loopRange) and toolbar `#barlineShiftBtn`.
- [x] Implement `_maybe_fix_bar_phase` in `sidecar/src/drummer_adt/pipeline.py` and wire crash/tom onsets into `run_pipeline`.
- [x] Implement `web/src/workbench/editor/barlineShift.ts` and `web/src/workbench/components/BarlineShiftPopover.tsx`.
- [x] Mount `BarlineShiftPopover` right after `.wb-offset-field` in `EditorToolbar.tsx` and wire `onShiftBarlines` in `App.tsx`.
- [x] Verify `_maybe_fix_bar_phase` against the real "也许不应该" grid distribution (read-only) and run full build + JS/Vitest + pytest suites.
- [x] Write failing synthetic-audio tests for `_prune_short_crash_bleed` (drops dry snare-leak and kick-leak crashes, preserves sustained crashes and silent/edge hits).
- [x] Implement `_prune_short_crash_bleed` in `sidecar/src/drummer_adt/pipeline.py` and wire into `run_pipeline`.
- [x] Verify `_prune_short_crash_bleed` against the real "也许不应该" audio (read-only) and re-run `pytest`.
