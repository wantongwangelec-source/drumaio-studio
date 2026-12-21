# Design: Lossless Shuffle-to-Tuplet Compatibility Export & Workbench Hardening

## 1. Exact Rational Expansion (`scripts/studio/shuffle_expand.py`)
Given a score dictionary with `grooveFeel == "shuffle-8"`:
- If `grooveFeel != "shuffle-8"`, return a deep copy unchanged.
- Compute each drum row's roll spans (`state == 14`) across the entire bar *before* touching any beat, so rolls spanning a beat boundary preserve every covered cell's exact attack timing (`base_q`, `base_q + half_q`).
- Process each bar in beat slices `start = 0, 4, 8, ...` with `length = min(4, width - start)`:
  - If every attack in the slice falls only on cell `start + 0` with single non-32nd/non-roll states `(1, 2, 3, 10)`, leave the beat on the straight grid (timing is identical in both straight and shuffle).
  - Otherwise:
    - Refuse if any existing tuplet in `bar["tuplets"]` overlaps `[start, start + length)`.
    - Refuse if any entry in `bar["cellTechniques"]` falls within `start <= cell < start + length` (because `barTuplets` cannot carry `cellTechniques` per slot).
    - Refuse if any expanded attack lands at `q >= Fraction(width, 4)` (e.g. a trailing 32nd on the last cell of a `7/8` bar reaching the barline).
    - Find the smallest integer `count` in `2..12` such that every attack's normalized offset `((q - Fraction(start, 4)) * 4 / length) * count` is an exact integer.
      - Standard 4-cell beats using only `{0, 2}` (non-32nd/roll) yield `count = 3`.
      - Using `{1, 3}` or first-half 32nds on `{0, 1}` yields `count = 6`.
      - Using second-half 32nds/rolls on `{2, 3}` yields `count = 12`.
      - Trailing 2-cell half-beats in `7/8` yield `count = 3` (`0`, `1/6`, `1/3`).
    - Preserve `graceDrums` (for `state == 3`, `kind == 1`), `sticking` (non-`Kick`, mapping single/32nd 2-char masks onto attack slots and skipping `"-"`), and dynamics (unchanged global cell ranges).
    - Zero the covered straight grid slice, remove moved `sticking` keys from `bar["sticking"]`, insert the sorted tuplet, and validate via `normalize_tuplet_beats`.
- Set `grooveFeel` to `"straight"` on the expanded copy (and omit `grooveFeel` when serializing `pattern.json` for DMO/ZIP/JSON).
- Also provide `expand_shuffle_backup(backup)` to expand a DMO/ZIP/JSON backup dictionary in memory without modifying `music/<name>/annotated_grid.json` or `document_source.json`.

## 2. Compatibility Export & LAN Broadcast
- `score_formats.export_score(studio, name, format, *, expand_shuffle=False)`:
  - `expand_shuffle=False` keeps existing paths and behavior completely unchanged.
  - `expand_shuffle=True` writes to `<name>.compat.<format>` (never overwriting `<name>.<format>` or source JSON), transforms in memory, validates lossy rules against the expanded score, and updates `studio.json` `score` payload inside `.compat.dmo` so re-importing agrees with `pattern.json`.
- `/api/convert` accepts optional boolean query param `expandShuffle` (`1`/`true`); `/api/export-file` accepts optional boolean JSON field `expandShuffle`.
- `lan_share.LanBroadcaster.start` and `POST /api/lan/broadcast/start` accept optional `expand_shuffle` / `expandShuffle`. When `True`, `LanBroadcaster.start` exports the compat ZIP to a temporary copy while preserving the user's song name and leaving the library file untouched.

## 3. UI Controls
- `SplitExportButton`: when `grooveFeel === "shuffle-8"`, show a checkbox/toggle item at the bottom of the dropdown (`展开 Shuffle 为连音（兼容导出）` / `Expand shuffle to tuplets (compat)`). Default is off so standard lossless `.dmo` stays one click away.
- `#lanBroadcastModal`: for straight songs, clicking `#broadcastLanBtn` starts broadcasting immediately (unchanged). For `shuffle-8` songs, open `#lanBroadcastModal` with a compatibility checkbox (default checked for current Drummer compatibility) and a `开始发送` / `Start Send` button, displaying any expansion refusal error cleanly inside the modal.
- `PerformanceScoreHeader`: show a subtle `Shuffle` badge next to `♩ = bpm` when `song.grooveFeel === "shuffle-8"`.

## 4. Odd-Eighth Shuffle Playback Alignment
- Use `barQuarterNotes = barCells[bi] / 4` instead of `cellOffsetInBeats(barCells[bi], feel)` in `engine.ts` (`startSec`, `scheduleAhead`, `playbackPosition`) and `performanceRecording.ts`.
- Clamp `cellDurSec` and `cellFraction` at the bar end so trailing half-beat cells never overrun the next barline.
