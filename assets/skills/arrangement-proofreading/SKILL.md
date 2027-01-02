---
name: arrangement-proofreading
description: Second proofreading level. Judge a drum chart as a drummer and arranger would - groove consistency, section growth, fills, landings and playable limbs - and fix what is musically wrong with evidence.
tags: [proofreading, arrangement, playability, groove, fills, level-2]
recommendedTools: [check_score, get_song, compare_score_audio, get_bar_evidence, get_bar_spectrogram, match_groove, suggest_sticking, edit_score_notes, edit_score_structure, judge_strokes, manage_score_history]
---

# Level 2: Arrangement Proofreading

The machine level has already fixed limb conflicts and restored clear snares. Your job is what rules cannot decide: does this chart make sense as one drummer playing this song? Aim for a chart a band can rehearse. Leave single uncertain details to level 3.

Choose your own order. This one works well:
1. **Map.** `check_score()` lists rough groupings, repeats, fills and one-off bars as a reading aid only (do not treat suggested sections as authoritative). Read typical repeated bars with `get_song({ source: "live" })`.
2. **Groove identity.** State each section's pattern in words. Compare its bars. A stroke that appears in two of eight bars is either a detection error or a variation: `get_bar_evidence` for a bar with it and one without settles most cases.
3. **Timeline.** One hand normally keeps one voice through a phrase. Isolated switches between open hat, closed hat, ride and crash are usually detection errors. Real changes fall on section borders.
4. **Fills and landings.** A fill has a direction and a landing. Check that toms are not split between snare and kick, and that the crash on the next downbeat is written. Crashes are often lost by detection.
5. **Growth.** Later choruses are rarely emptier than the first. A bare bar in a full section is suspicious.
6. **Notation.** Keep the tom count consistent. Do **not** write `sectionMarks`, `systemBreaks`, or pass `applySections: true` unless the user explicitly asks for section marks or line breaks.

## Deciding
- Change a note when the recording and the musical reading agree, or when the recording is clear by itself. When only the musical reading speaks, change it only if every similar bar in the section agrees, and say it was inferred.
- Do not make bars identical for tidiness. Real drummers vary, and those variations matter.
- Families listed as `unreliable` have no usable stem. Use structure, `get_bar_spectrogram` on the mix, or leave them.

## Finish
`check_score()` without errors, `manage_score_history({ action: "save" })`, then report by bar range: what changed and why, what was inferred, what you left for level 3.
