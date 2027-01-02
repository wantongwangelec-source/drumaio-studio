---
name: drum-notation-articulation
description: Authoritative guide for professional drum notation in Drumaio Studio: odd/compound meters, rational tuplets with flams, articulation techniques, hand sticking, dynamic hairpins, and score layout.
tags: [notation, meter, tuplets, techniques, sticking, dynamics, layout]
recommendedTools: [get_workbench_state, edit_score_structure, edit_score_notes, suggest_sticking, check_score, manage_score_history]
---

# Professional Drum Notation & Articulation

Use this skill when engraving detailed drum sheet music, rudiment exercises, or complex rock/jazz/prog passages.

## Supported Features & Exact Identifiers
1. **Meters (`edit_score_structure`, `op: "bar_meter"`)**:
   - Omit `barIndex` to change the global song time signature (e.g. `[6, 8]`, `[5, 4]`, `[7, 8]`, `[12, 8]`); pass `barIndex` for a single-bar meter change. All bar lines, strides, tuplets, and dynamics reflow losslessly.
2. **Rational Tuplets & Tuplet Flams (`edit_score_notes`, `op: "tuplet"`)**:
   - Supports counts `2..12` across any contiguous cell range (`start`, `len`), optionally row-scoped (`rows`).
   - Each hit supports `drums: { Drum: 1|2|3 }` (normal/ghost/accent), `graceDrums: ["Snare"]` (tuplet flam), and `sticking: "R"|"L"|"r"|"l"`.
   - One tuplet fits a time range. Combine simultaneous rows in one tuplet, and pass `hits` to replace one that has notes.
   - Pass `count: 0, restoreNotes: true` to dissolve a tuplet onto the straight grid. Strokes between sixteenths move to the nearest cell, and `movedStrokes` reports how many.
3. **Drum Techniques (`edit_score_notes`, `op: "techniques"`)**:
   - `Snare`: `snare-rimshot`, `snare-cross-stick`
   - `Ride`: `ride-bell`
   - `Hi-Hat Closed`: `hihat-pedal`
   - `Hi-Hat Open`: `hihat-half`
   - `Crash 1`, `Crash 2`, `China`: `cymbal-choke`
4. **Sticking (`edit_score_notes`, `op: "sticking"`)**:
   - Valid hands: `R`, `L` (primary/accented), `r`, `l` (soft/ghost), or two-character masks (`RL`, `rr`) for double-32nd cells. Not allowed on `Kick` or `hihat-pedal`.
   - Supports both straight grid cells and tuplet slots (`tupletIndex`, `slot`). The cell must hold a note.
   - `suggest_sticking({ startBar, endBar })` works out a playable assignment. Print sticking for fills and rudiments, not for every groove bar.
5. **Dynamics & Layout (`edit_score_notes` `op: "dynamics"`, `edit_score_structure` `op: "layout"`)**:
   - Add `crescendo` / `diminuendo` hairpins across bar/cell spans (full-kit or row-scoped).
   - Write `sectionMarks` (1-based bars, e.g. `{ "1": "Intro", "9": "A" }`) or `systemBreaks` (1-based bars that open a system) **only** when the user explicitly asks for rehearsal marks or line breaks. Do not apply automatic section splits during transcription or proofreading.
   - Aim for four bars per line. Set `scoreTitle`, `subtitle`, `author`, and `sourceTempo`.

## Readability check
- Turn on the drum legend in the performance view before printing.
- Write one typical bar for a repeated groove and keep only the variations that matter. `check_score()` lists bars that differ once.
- Keep the number of toms consistent. `check_score()` reports kit use.
