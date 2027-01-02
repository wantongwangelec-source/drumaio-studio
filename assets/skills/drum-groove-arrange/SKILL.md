---
name: drum-groove-arrange
description: Compose, arrange, and simplify complete drum parts with playable limbs, sensible sticking, section growth, fills, meters, tuplets, articulations and dynamics.
tags: [groove, fills, arrangement, editing, composition, simplify]
recommendedTools: [get_workbench_state, create_draft_song, list_rhythm_packs, edit_score_notes, edit_score_structure, check_score, suggest_sticking, simplify_score, export_song, manage_score_history]
---

# Drum Groove & Fill Arrangement

Use this skill to write a part from scratch or built-in patterns, extend an existing score, or produce an easier version.

## CellState Reference (0–14)
- `0`: Off
- `1`: Normal hit
- `2`: Ghost note
- `3`: Flam / grace note
- `4`: Double 32nd, `5`: First 32nd, `6`: Second 32nd
- `7`: Ghost double 32nd, `8`: Ghost first 32nd, `9`: Ghost second 32nd
- `10`: Accent, `11`: Accent double 32nd, `12`: Accent first 32nd, `13`: Accent second 32nd
- `14`: Roll (32nd buzz/drag)

## Workflow
1. Inspect `get_workbench_state` for `drums`, `meter`, `cellsPerBar`, `grooveFeel` and existing `tuplets`. To start fresh, use `create_draft_song` or browse `list_rhythm_packs`.
2. Plan the song flow before notes (groove, timeline voice and energy level for each bar range). Write `sectionMarks` or `systemBreaks` only if the user explicitly asks to label sections or insert line breaks.
3. Write the skeleton (kick and snare) for one typical bar, then the timeline. Use multi-bar `edit_score_notes({ op: "cells", barEdits: [...] })` (up to 128 cells per call) and `edit_score_structure({ op: "copy_bars", ... })` for repeats.
4. Add fills at section changes: one beat, two beats or a bar, by importance. Land on a crash with a kick, and drop the timeline stroke under the crash.
5. Add nuance last: ghosts on weak sixteenths, `edit_score_notes` (`op: "techniques"`, `"dynamics"`, `"tuplet"`), and `edit_score_structure({ op: "groove_feel" })`.
6. Run `check_score()`. A part you wrote should have no `error` or `warning`. Then run `suggest_sticking({ startBar, endBar })` on each fill and its landing bar. Rewrite a fill that is not playable. Apply sticking only if the user wants it printed.

## Playability while writing
- At most two hand strokes at once. A flam uses both hands. Pedal hi-hat is a foot.
- Above about 125 BPM, steady sixteenth hats use both hands, so leave the hat out where the snare plays.
- Double bass occupies the left foot: no pedal hats or open/close changes inside it.
- Move around the toms high to low unless the music asks otherwise.

## Easier versions
1. Export or save the original first.
2. `simplify_score({ options })` previews ghosts, ornaments, double-kick and timeline reductions. Set `apply: true` to write them in one undoable edit.
3. Shorten or rewrite fills by hand, and keep the figures that make the song recognizable.

Respect existing `tuplets` overlays. Never overwrite tuplet-covered cells via `edit_score_notes({ op: "cells" })`.
