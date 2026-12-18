# Design: Recording Layout & Drumaio 1.8.7 Studio Sync

## 1. Recording Modal & 1920×1080 6-Row Geometry
- `PerformanceModal` creates two footer portal containers: `statusHost` inside `.wb-performance-foot-left` (bottom-left footer, right beside `.wb-performance-meta`) and `controlsHost` inside `.wb-performance-record-controls` (bottom-right footer).
- `PerformanceVideo` portals `.wb-performance-status` into `statusHost` when provided and adds `.is-media-view` while `state === "recording"` or `video` is available.
- CSS centers `.wb-performance-video.is-media-view` both horizontally and vertically inside `.wb-performance-body` and frames `<canvas>` / `<video>` with `border-radius: 14px`, crisp hairline border, and soft elevation shadow.
- `performanceRecording.ts` exports `getPerformanceRecordingLayout()`:
  - `width = 1920`, `height = 1080`, `left = Math.round(1920 * 0.035) = 67`, `scoreWidth = 1786`.
  - `scale = 1786 / 1188 ≈ 1.5034`, `verticalAspect = 0.875`.
  - `staveHeight = Math.round(130 * scale * verticalAspect) = 171`, `rowHeight = 176`.
  - `Math.floor(1080 / 176) === 6` complete stave rows visible simultaneously with 24px total margin.

## 2. Sticking (`R` / `L` / `r` / `l`)
- Data shape mirrors `cellTechniques` across the stack:
  - DMO / external `pattern.json`: flat `pattern.sticking: Record<string, string>` keyed by `"${drum}:${globalCol}"`; values are 1-char (`R|L|r|l`) for single-attack cells or 2-char (`[RLrl-]{2}`) for 32nd-note cells (e.g., `RL`, `R-`, `-L`). Tuplet hits carry optional `hit.sticking: Record<string, "R"|"L"|"r"|"l">`.
  - Studio internal per-bar representation: `bar.sticking: Record<string, string>` keyed by `"${drum}:${localCell}"`.
- Validation (`web/src/drummer-shared/domain/sticking.ts` & `scripts/studio/sticking.py`):
  - Disallowed on `"Kick"`, `"hihat-pedal"`, empty cells, and out-of-meter padding cells.
  - `handMask(cellState, value)` normalizes sticking masks so switching a double-32nd cell to single or half-32nd drops only vanished attacks.
  - Editing intensity (normal/ghost/accent/grace/roll) preserves sticking; clearing a cell or switching to `hihat-pedal` removes sticking.
- Rendering (`vexflowRenderer.ts`):
  - Portable SVG stroke paths for `R`, `L`, `r`, `l` placed strictly beneath lower-voice stems/beams, lower accents, lower tuplets, and hairpins (`Math.max(staveBottom + 16, lowerBottom + 8, hairpinBottom + 6)`).
  - Grace notes (`CELL_GRACE`) draw the opposite-hand lowercase prefix (`l` before `R`/`r`, `r` before `L`/`l`) at 0.72× scale to the left of the main hand.
  - Multiple simultaneous hand markings on one chord stack vertically in pitch order.
  - Zero vertical expansion when a bar/system has no sticking.

## 3. Per-Drum Volume Mix & Colors (`drumMix`)
- Schema matches Drummer 1.8.7: `Record<string, { volume: number; color: number }>`, where `volume ∈ [0, 200]` in steps of 5 (default 100) and `color ∈ -1 | 0..6` indexing `["#fb923c", "#34d399", "#60a5fa", "#f87171", "#facc15", "#22d3ee", "#a78bfa"]`.
- Omitted when at defaults (`volume === 100 && color === -1`).
- `WorkbenchAudioEngine.triggerDrum` scales by `volume / 100` (0 skips playback completely; >100% boosts that drum linearly up to 2.0× without altering other drums, clicks, or BGM).
- `DrumSoundsPanel` exposes color swatch picker + volume slider/display + reset per drum and globally; `DrumGrid` applies `getDrumColor(drumMix, drum)` to `--drum-color`.
- Stored in Electron `preferences.json` (`desktop/main.cjs`), `localStorage`, and `scripts/studio/library_backup.py` `ALLOWED_PREFS`.

## 4. Played-Note Cursor (`note`)
- `CursorStepMode = "sixteenth" | "beat" | "note"`.
- `collectBarNoteOnsets(barGrid, cellsPerBar, tuplets)` extracts sorted unique bar-local onset positions (handling single 16ths, first/second/double 32nds, and rational tuplet slots); inserts `0` if a bar has no notes so whole-bar rests are still tracked.
- `snapCursorCell(cell, cellsPerBeat, mode, onsets)` snaps to the active beat (`beat`), latest printed onset `<= cell` (`note`), or 16th cell (`sixteenth`).
