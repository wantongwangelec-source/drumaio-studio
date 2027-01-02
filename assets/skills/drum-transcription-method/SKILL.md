---
name: drum-transcription-method
description: Staged method for turning a recording, video or OMR/ADT draft into a chart one drummer can play, built on local deterministic checks, targeted listening and minimal undoable edits.
tags: [transcription, method, playability, structure, sticking, proofreading, arrangement]
recommendedTools: [get_workbench_state, get_capabilities, get_song, get_song_media, get_bar_images, get_song_media_excerpt, manage_stems, check_score, compare_score_audio, get_bar_spectrogram, analyze_timbre, match_groove, review_layers, suggest_sticking, simplify_score, align_song_tempo, set_playback, configure_practice, edit_cells, copy_bars, edit_tuplet, edit_techniques, edit_sticking, edit_score_layout, save_current_song, undo_editor]
---

# Drum Transcription Method

This is a proven default for a whole song, not a script. Scale it to the request, skip what is already settled, change the order when the material calls for it, and use any other tool that helps. For a one-bar question, go straight to that bar.

Work is split in three levels. The machine level runs at import. `arrangement-proofreading` checks the chart as music. `exact-restoration` settles every disputed stroke. Read the one the request asks for. This skill explains the shared method and tools.

Transcribe what the drummer did, not every sound in the recording. Each note needs a limb, a surface and a way to play it. Settle the structure first, then work in layers. Finish one layer across the whole song before starting the next.

## Evidence rules
- Rank evidence: printed notation and visible hands, then an isolated stem, then the full mix, then style habit.
- Change a note only with evidence for that note. A rule violation says a bar is suspect. It does not say which note is wrong.
- Style habit may fill an inaudible spot, but say so in your report. Never present it as heard. `match_groove` shows the closest known patterns and the exact strokes that differ.
- `check_score` and `compare_score_audio` locate places to look. You decide after looking or listening. If you cannot process audio, `get_bar_spectrogram` shows the same bar as an image with the written strokes marked. If neither look nor listen is possible, report the bar.
- Bar numbers are 1-based in `check_score`, `compare_score_audio`, `suggest_sticking`, `get_bar_images` and `sectionMarks`. They are 0-based (`barIndex`) in the editing tools.

## 1. Prepare
1. `get_workbench_state`, then `get_song({ name, source: "live" })` for the open song, so unsaved edits are included. Note meter, groove feel, tempo, `warnings`, `copiedBars` and `rhythmBroken`.
2. `get_song_media({ name })` to see what evidence exists. If stems are missing and the user wants an audio check, run `manage_stems({ action: "separate", name })` and wait with `get_job_status`.
3. Fix the clock before any note. Compare the first and last sections. For drift use `align_song_tempo`, which needs saved edits. A constant lag appears as `timing.suggestedOffsetMs` in `compare_score_audio`.
4. Decide straight, shuffle or tuplet feel now. A wrong feel makes every later layer look wrong.

## 2. Structure
1. `check_score()` returns rough suggested groupings, repeats (`like`), fills and landings as a reading aid only — automatic bar grouping is often wrong. Verify repeats directly against the source.
2. Do **not** write `sectionMarks`, `systemBreaks`, or pass `applySections: true` to `check_score` unless the user explicitly asks to add section marks or line breaks.
3. Settle one typical bar for each groove, then compare its repeats.

## 3. Layers, each across the whole song
`review_layers()` counts strokes per layer. `show` highlights one for the user, `solo` plays only it, and `done` records progress. A finished layer is flagged if its notes change later. Long results are paged: use a bar range, or pass `nextOffset` as `offset`.

| Layer | Settle | Listen with |
|---|---|---|
| Skeleton | Backbeat first, then kick. Check kicks against bass notes and reverb tails | `listenFocus: "kick"`, stems `kick`, `snare` |
| Timeline | 8ths or 16ths, closed, half-open or open, hat to ride changes, bow or bell, pedal chick | `listenFocus: "cymbals"`, stems `hh`, `ride` |
| Fills and crashes | Start beat, drum order, landing cymbal. Keep the tom count consistent | stems `toms`, `crash` |
| Ornaments | Ghosts, flams, rolls, rimshot, cross-stick, chokes | `snare` stem at `playRate: 0.5` |
| Dynamics | Accents and section-level crescendos | full mix at normal speed |

### Telling similar sounds apart
- **Kick or not:** a kick has a click at 2–5 kHz above the 50–100 Hz body. A low band without the click is usually bass, and a slow fade after a stroke is reverb. Check `stem: "kick"` against `stem: "no_drums"` in the spectrogram.
- **Crash, china, splash:** crash has a broad attack and long fade, china a rough upper-mid noise, splash a short bright burst.
- **Ride bow, bell, crash-ride:** a defined ping, a pitched ring, or a wash that covers the pulse.
- **Ghost or noise:** ghosts sit on weak sixteenths and recur with the groove.
- `analyze_timbre()` lists strokes unlike the others with the same name in this song. It finds chokes, cross-sticks and swapped cymbals well, and bells only on some kits. An empty result does not prove that all strokes match.

Loop one bar with `set_playback({ auditionBar, playRate })`, or one beat by adding `auditionBeat`. Slow playback creates illusions, so confirm shuffle and triplets again at `playRate: 1`, then restore `listenFocus: ""` and end the loop with `auditionBar: null`.

## 4. Playability
Run `check_score()` again after each layer.
- `hands`: more than two hand strokes. Under a crash the hat or ride is usually the false note. With toms or two drums, inspect the source.
- `pedal-hat`: ride plus another stroke with a closed hat. Usually the left foot.
- `hat-both`, `flam`: one voice is misread or the second hand is not free.
- `timeline`: fast sixteenths use both hands, so the cymbal yields where the snare plays.
- `double-kick`, `left-foot`: the left foot cannot play double bass and move the hat.
- `hand-rate`, `foot-rate`: suspect doubled detections, layered takes or a programmed part. Ask whether the user wants the recording as heard or a version one person can play.
- `not-in-kit`: the drummer set in the app lacks that piece. Move it only if the chart is for that drummer.
- `variation`: keep it if the source clearly plays it. Unify it only when the difference is a detection error or the user wants a cleaner chart.

Speed limits, pedal, handedness and kit come from the drummer set in the app. Pass `player` to test another one.

Apply `applyFixes` only for findings you have verified. Check fills with `suggest_sticking({ startBar, endBar })`, including the bar after the fill. If `playable` is false, the transcription of that fill is probably wrong.

## 5. Verify and hand over
1. `compare_score_audio()` when stems exist. Review `missing` and `extra` by family. Start with reports where `second` is true and `repeats` is high: a soft stroke missing at the same place in many bars is usually a part the transcriber did not hear. Both listeners use the same separated stem, so confirm by ear or spectrogram. Kick and snare results are strong. Hats are useful hints. Crash, ride and toms are often separated into another stem: the family is then `unreliable` and you should use the spectrogram or the mix. `unclear` strokes are neither confirmed nor wrong.
2. For disputed bars, get `get_bar_images` or `get_song_media_excerpt({ startBar, endBar, stem })` and decide one bar at a time.
3. Re-run `check_score()`. No `error` should remain unless the source really is layered. Say which.
4. `save_current_song()`, then report: what changed by bar, what was inferred, what stays uncertain, and the remaining findings.

## Arranging from a transcription
- Keep the kick and snare skeleton and the signature figures. Reduce in this order: ghosts, ornaments, fill density, double bass. `simplify_score` previews and applies these reductions.
- For a band part, lock the kick to the bass, leave room for the vocal, and let the timeline grow between sections (closed hat, open hat, ride or crash).
- Match fill length to the section change: one beat, two beats or a bar.
- Export or copy the original before applying an easier version.
