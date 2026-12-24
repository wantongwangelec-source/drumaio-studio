# Change: Composition-Aware 4/4 Bar-Phase Auto-Correction & Barline Shift Control

## Why
1. Inspecting a real ADT-imported pop/rock chart ("也许不应该", `98 BPM`, 4/4, 110 bars) revealed a classic **1-beat (+4 cell) phase inversion**:
   - Snare locked to beats 1 & 3 (`cell 0: 96`, `cell 8: 99`)
   - Kick locked to beat 2 (`cell 4: 100`) and 4-and (`cell 14: 92`)
   - Crash 2 locked to beat 2 (`cell 4: 8`)
   - Tom fills spanned `cell 11..15` across barlines into `cell 0..3`, resolving onto Crash + Kick at `cell 4`.
   The existing `_maybe_fix_half_bar_phase` only tests `+0.5 bar` (`+2 beats` / half-time), so it missed quarter-bar (`±1 beat`) backbeat inversions entirely.
2. In addition, intro wash/cymbal attacks can still mislead ADTOF into emitting consecutive `Crash 2` hits in early bars (`bars 2–5`), which sound especially jarring when shifted onto backbeats. Rather than deleting consecutive crashes globally (which would harm genuine rock crash-riding sections), fixing bar-phase alignment places crashes and grooves on the true metric grid, while users also need a fast manual control to nudge barlines when a song has an intentional anacrusis/pickup or ambiguous intro.

## What Changes
1. **Quarter-bar & half-bar composition-aware phase fix (`sidecar/src/drummer_adt/pipeline.py`).**
   - Generalize `_maybe_fix_half_bar_phase` into `_maybe_fix_bar_phase` checking beat phases `k ∈ {1, 2, 3}` in 4/4:
     - `k = 2` keeps the existing half-time gate (Snare on 1, Kick on 3).
     - `k = 1` / `k = 3` fire only when Kick overwhelmingly occupies `{beat 2, beat 4}` and Snare overwhelmingly occupies `{beat 1, beat 3}`.
     - Between `k = 1` and `k = 3`, beat 1 is selected using composition-aware scoring: strong Kick + Crash presence on beat 1, penalizing Snare and Tom fills on beat 1.
     - Intro/pickup hits between the old and shifted downbeat are never orphaned: when present and the shifted downbeat is ≥ 1 bar into the audio, prepend one pickup bar so the anacrusis stays intact.
   - Keep `_maybe_fix_half_bar_phase` as a backward-compatible wrapper.
   - Record `bar_phase_shift_beats` in `_meta`.
2. **Acoustic crash-sustain false-positive filter (`sidecar/src/drummer_adt/pipeline.py`).**
   - In sparse dry intros, ADTOF can mistake sharp snare transients or kick clicks for `Crash 2` hits (in "也许不应该", all 15 intro crashes dropped >90% in `6–14 kHz` within 120–400 ms, while all 4 real chorus/verse crashes bloomed with `+250ms / atk >= 1.16`).
   - Add `_prune_short_crash_bleed(grid, audio_path, cell_times_sec)` measuring the `6–14 kHz` cymbal band after each detected `Crash 1/2` hit and dropping only physically implausible non-sustaining transients (leaving real crashes and chorus crash-riding untouched).
3. **Manual Barline Shift control (`web/src/workbench/editor/barlineShift.ts`, `BarlineShiftPopover.tsx`, `EditorToolbar.tsx`, `App.tsx`).**
   - Place a compact **Barline Shift** popover button immediately after the Offset field in `EditorToolbar`.
   - Supports shifting barlines forward/backward by **1 beat** (`±1`) or **half a beat** (`±½`) (disabling half-beat automatically if a beat is not divisible into integer 16th cells).
   - Pure `shiftSongBarlines(song, barlineDeltaCells)` compensates `offsetMs` so every note stays at the exact same audio timestamp, preserves all pickup/trailing notes by padding bars as needed (and trimming a newly empty leading bar when reversible), and shifts `grid`, `tuplets`, `dynamics`, `bars[].cellTechniques`, `bars[].sticking`, `barBpm`, `sourceTempo.barBpmOverrides`, `systemBreaks`, and `loopRange` in one undoable `mutateSong` step.

## Impact
- Affected code: `sidecar/src/drummer_adt/pipeline.py`, `web/src/workbench/editor/barlineShift.ts`, `web/src/workbench/components/BarlineShiftPopover.tsx`, `web/src/workbench/components/EditorToolbar.tsx`, `web/src/App.tsx`, and unit/integration tests.
- Out of scope: Aggressively deleting repeated quarter-note crashes across all songs, or changing non-4/4 phase heuristics.
