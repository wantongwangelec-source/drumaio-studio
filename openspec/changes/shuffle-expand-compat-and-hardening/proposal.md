# Proposal: Lossless Shuffle-to-Tuplet Compatibility Export & Workbench Hardening

## Context
1. Drumaio Studio supports `grooveFeel: "shuffle-8"` (exact rational offsets `0, 1/3, 2/3, 5/6` per quarter beat), while the companion Drummer mobile app does not yet interpret `grooveFeel`. Today users working on shuffle songs must manually rewrite entire charts into straight-mode triplets.
2. Third-party score exports (`musicxml`, `mxl`, `gtp`, `gp*`) refuse `grooveFeel: "shuffle-8"` because they cannot carry the global swing flag without losing timing.
3. In `web/src/workbench/audio/engine.ts`, `beatSec`, `startSec`, and `playbackPosition` divide bar duration by `cellOffsetInBeats(barCells, feel)`, which slightly skews odd-eighth meters (e.g. `7/8`, 14 cells = 3.5 quarter notes, where `cellOffsetInBeats(14, "shuffle-8") = 3 + 2/3`).
4. The performance score header does not display a `Shuffle` feel cue when `grooveFeel === "shuffle-8"`.

## Goals
1. Add a pure, lossless `shuffle-8` → `barTuplets` expander (`scripts/studio/shuffle_expand.py`) without modifying the `drummer` repository or mutating the user's source score.
2. Allow explicit compatibility export (`expandShuffle=true` on `/api/convert` and `/api/export-file`, plus a toggle in the export dropdown for `shuffle-8` scores) writing to a separate `<name>.compat.<ext>` file so the canonical source score stays `grooveFeel: "shuffle-8"`.
3. Allow explicit compatibility LAN broadcast (`expandShuffle` on `/api/lan/broadcast/start` and `lan_share.Broadcaster.start`, plus a toggle inside `#lanBroadcastModal` for `shuffle-8` scores, defaulting to checked for current Drummer compatibility).
4. Fix odd-eighth `shuffle-8` beat scaling in `engine.ts` and `performanceRecording.ts` to use true quarter-note bar length (`cells / 4`).
5. Display a `Shuffle` cue in `PerformanceScoreHeader` when `grooveFeel === "shuffle-8"`.

## Non-Goals
- Do not modify the sibling `drummer` repository or introduce cross-repo imports.
- Do not silently drop `cellTechniques`, overlapping `barTuplets`, or barline-overflowing 32nd notes; fail explicitly with actionable errors.
- Do not change default lossless `.dmo` export or default `refuse_lossy` rejection behavior.
