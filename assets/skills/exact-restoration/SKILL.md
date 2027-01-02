---
name: exact-restoration
description: Third proofreading level. Work through every disputed stroke of a recording, bar by bar, until each is corrected, confirmed or explicitly left open - ghosts, dynamics, tuplets, pushes, open and half-open hats, articulations.
tags: [transcription, detail, ghosts, dynamics, tuplets, restoration, level-3]
recommendedTools: [compare_score_audio, get_bar_evidence, get_bar_spectrogram, get_song_media_excerpt, analyze_timbre, edit_score_notes, judge_strokes, check_score, set_playback, manage_score_history]
---

# Level 3: Exact Restoration

The target is what the drummer played, stroke for stroke. Work until nothing disputed is left undecided. There is no limit on tool calls, so do not sample a few bars and stop.

`compare_score_audio()` returns `coverage`: strokes written, `confirmed` by the recording, `disputed`, and `unjudged`, plus `bars` with the most disputes first. That list is your work queue. Finished means `disputed` is 0, by correcting or judging each one.

## Reading evidence
`get_bar_evidence({ startBar, endBar })` lists, for each stem, every attack heard and every stroke written, with the exact beat, the strength relative to this drum's usual stroke, and whether a second detector heard it.
- `written` with strength near 0: the stroke is probably not there, or it belongs to another drum. Look at the same beat in the other stems before removing it. A snare at 0 with a kick at 0.9 is a misread kick.
- No `written` with strength above 0.35 and `second: true`: probably missing.
- Snare strength below about 0.6 is usually a ghost (state 2), well above 1.2 an accent (state 10). Compare with neighbours in the same groove.
- Weak sounds in several stems at one beat are one stroke with bleed. Keep the strongest explanation.
- Beats such as 3.33 and 3.67 are triplets, not sixteenths. Use `edit_score_notes({ op: "tuplet" })`.
- `unreliable` stems prove nothing in either direction.

## Work in parts, not in notes
Reports with high `repeats` are one part that is missing everywhere. Check two of its bars, then correct all of them in one `edit_score_notes({ op: "cells", barEdits: [...] })` call. Treat a repeated groove as one question.

## Decide every dispute
- **Correct it** with an edit when the evidence points one way.
- **Judge it** with `judge_strokes` when the chart is right and the report is wrong, giving a short reason. It will not be raised again.
- **Leave it open** when the evidence conflicts, and list it in the report. Do not judge a stroke only to reach zero. An honest open question is worth more than a false confirmation.

Repeat `compare_score_audio()` after each batch. Then use `analyze_timbre()` for bells, chokes and cross-sticks, and `get_song_media_excerpt({ includeAudioBase64: true })` if you can process audio.

## Finish
Run `check_score()`: an exact transcription is still played by one person, so an error means a misread or a layered recording. Save with `manage_score_history({ action: "save" })` during long work and at the end. Report coverage before and after, the parts you restored, and every open question with its bar and beat. Never claim 100% while disputed or unjudged strokes remain.
