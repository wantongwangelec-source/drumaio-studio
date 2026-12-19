---
name: drum-notation-articulation
description: Authoritative guide for professional drum notation in Drumaio Studio: odd/compound meters, rational tuplets with flams, articulation techniques, hand sticking, dynamic hairpins, and score layout.
tags: [notation, meter, tuplets, techniques, sticking, dynamics, layout]
recommendedTools: [get_workbench_state, edit_bar_meter, edit_tuplet, edit_techniques, edit_sticking, edit_dynamics, edit_score_layout, save_current_song]
---

# Professional Drum Notation & Articulation

Use this skill when engraving detailed drum sheet music, rudiment exercises, or complex rock/jazz/prog passages.

## Supported Features & Exact Identifiers
1. **Meters (`edit_bar_meter`)**:
   - Omit `barIndex` to change the global song time signature (e.g. `[6, 8]`, `[5, 4]`, `[7, 8]`, `[12, 8]`); pass `barIndex` for a single-bar meter change. All bar lines, strides, tuplets, and dynamics reflow losslessly.
2. **Rational Tuplets & Tuplet Flams (`edit_tuplet`)**:
   - Supports counts `2..12` across any contiguous cell range (`start`, `len`), optionally row-scoped (`rows`).
   - Each hit supports `drums: { Drum: 1|2|3 }` (normal/ghost/accent), `graceDrums: ["Snare"]` (tuplet flam), and `sticking: "R"|"L"|"r"|"l"`.
   - Pass `count: 0, restoreNotes: true` to dissolve a tuplet while preserving its hits on the straight grid.
3. **Drum Techniques (`edit_techniques`)**:
   - `Snare`: `snare-rimshot`, `snare-cross-stick`
   - `Ride`: `ride-bell`
   - `Hi-Hat Closed`: `hihat-pedal`
   - `Hi-Hat Open`: `hihat-half`
   - `Crash 1`, `Crash 2`, `China`: `cymbal-choke`
4. **Sticking (`edit_sticking`)**:
   - Valid hands: `R`, `L` (primary/accented), `r`, `l` (soft/ghost), or two-character masks (`RL`, `rr`) for double-32nd cells. Not allowed on `Kick` or `hihat-pedal`.
   - Supports both straight grid cells and tuplet slots (`tupletIndex`, `slot`).
5. **Dynamics & Layout (`edit_dynamics`, `edit_score_layout`)**:
   - Add `crescendo` / `diminuendo` hairpins across bar/cell spans (full-kit or row-scoped).
   - Set `systemBreaks` (1-based bar numbers), `scoreTitle`, `subtitle`, `author`, and `sourceTempo`.
