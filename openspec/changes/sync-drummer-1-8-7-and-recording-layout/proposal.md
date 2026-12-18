# Change: Recording Modal Polish (6-Row 1080p) & Drumaio 1.8.7 Sync

## Why
1. In the dynamic score recording modal, status notices ("Recording at 1920×1080", "Attach audio before recording...") currently appear at the top-left of the score canvas, competing with the score view, while the recording preview canvas/video sits top-aligned without a clear rounded frame. At 1920×1080, the current stave scale fits only ~5.2 rows instead of 6 full stave systems.
2. Drumaio 1.8.7 introduced sticking notation (`R`, `L`, `r`, `l` with grace lowercase prefixes), sticking metadata across all 471 built-in rhythm packs, per-drum volume mix (0–200% in 5% steps) and preset color customization, and a played-note playback cursor mode (`note`) with whole-bar rest following. Syncing all desktop-applicable 1.8.7 capabilities into Drumaio Studio keeps scores, DMO files, rhythm packs, and user expectations consistent across platforms while keeping `drumaio-desktop` 100% standalone.

## What Changes
1. **Dynamic Score Recording Modal & 6-Row 1080p Layout**:
   - Move `.wb-performance-status` out of the top-left score body into the bottom-left footer alongside `.wb-performance-meta`.
   - Center the recording preview `<canvas>` and recorded `<video>` horizontally and vertically in the modal stage with rounded borders and subtle framing.
   - Tune 1920×1080 recording layout constants (with a slight ~0.875 vertical aspect factor that avoids noticeable distortion) so 6 complete stave rows fit cleanly inside 1920×1080 (`Math.floor(1080 / rowHeight) === 6`), and tune modal preview width/spacing accordingly.
2. **Sticking Notation & Editing (`R`, `L`, `r`, `l`)**:
   - Add sparse `sticking` support to `BarMeta`, `PatternTupletHit`, `meterReflow`, bar history/copy/insert/delete, Python backend validation (`scripts/studio/sticking.py` + `notation_data.py`), and lossless DMO/ZIP/JSON roundtrip.
   - Render portable vector sticking marks below the staff in `vexflowRenderer.ts` (clearing lower voice, tuplets, and hairpins; showing opposite-hand lowercase grace prefixes like `lR`, stacking simultaneous chords, and leaving scores without sticking pixel-identical).
   - Provide right-click cell sticking editing for hand drums (supporting single attacks and double-32nd first/second hits; disallowed on Kick, hihat-pedal, and rests).
   - Regenerate static bundled snapshot `scripts/studio/rhythm_packs.json` from Drummer 1.8.7's 471 rhythm packs (with sticking metadata) and trim bar-0 sticking for 1-bar previews.
3. **Per-Drum Volume Mix (0–200%) & Per-Drum Colors**:
   - Add Drummer 1.8.7's 7-swatch color palette and per-drum volume (0–200%, 5% steps, 100% default, 0% mute) preference map (`drumMix`).
   - Apply linear per-drum gain in `WorkbenchAudioEngine` (including live playback, audition, and 1080p video recording, excluding metronome clicks and BGM).
   - Add per-drum color swatch & volume controls + reset in `DrumSoundsPanel`, propagate custom lane colors to `DrumGrid`, persist via Electron preferences & `localStorage`, and include `drumMix` in full library ZIP backup (`ALLOWED_PREFS`) without overwriting preferences on single-song DMO import.
4. **Played-Note Cursor Mode (`note`) & Whole-Bar Rest Following**:
   - Extend `CursorStepMode` to `"sixteenth" | "beat" | "note"` with Drummer 1.8.7's `NoteCursor` onset collection (including 32nds, tuplets, and bar-start entries for whole-bar rests).
   - Wire `"note"` through Settings, Electron preferences, `VexFlowStave`, `DrumGrid`, and `PerformanceScore`.

## Impact
- Standalone `drumaio-desktop` remains completely independent of any sibling `../drummer` checkout at build and runtime.
- Backward-compatible with existing scores, DMO v1 files, and saved preferences.
- `DMO-FORMAT.md` updated to document `pattern.sticking` and `PatternTupletHit.sticking`.
