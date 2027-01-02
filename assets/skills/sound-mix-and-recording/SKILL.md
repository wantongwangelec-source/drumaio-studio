---
name: sound-mix-and-recording
description: Customize drum kit presets, per-drum sample variants, per-drum volume/color mixing, backing balance, and prepare performance score printing or 1080p dynamic score video recording.
tags: [sounds, drum-kit, mix, audio, recording, performance]
recommendedTools: [get_workbench_state, configure_drum_kit, set_playback, manage_stems, edit_score_structure, control_workbench_view]
---

# Drum Sound Mixing & Performance Recording

Use this skill when the user wants to tailor drum tones, balance individual drums/backing audio, or prepare a score for printing or dynamic video recording.

## Available Drum Kit Presets (`configure_drum_kit`)
- `rock`, `rock-studio`, `rock-metal`, `jazz`, `jazz-brush`, `jazz-club`, `vintage`, `funk`
- Call `configure_drum_kit({ listCatalog: true })` to inspect custom uploaded user samples alongside built-in kits.
- Switch the whole kit (`drumKit`), override individual drums (`drumVariants`), or tune per-drum mix (`drumMix`: `{ "Hi-Hat Closed": { volume: 65 }, "Kick": { volume: 120 } }`, where `0` mutes, `100` is unity, `200` is +6 dB).
- Live kit and variant changes swap cleanly without interrupting playback or falling back to oscillator tones.
- Audition tones via `previewDrum` or `previewKitGroove: true`.

## Performance Print & 1080p Recording Prep
1. Balance `drumVolume` and `backingVolume` via `set_playback` (and select `no_drums` stem via `manage_stems` if recording over drumless backing).
2. Polish score header metadata (`scoreTitle`, `subtitle`, `author`) and `systemBreaks` via `edit_score_structure({ op: "layout" })` so phrases fit cleanly on 6 stave rows at 1920x1080.
3. Open the Performance modal via `control_workbench_view({ openModal: "performance" })` for PDF printing or dynamic score MP4 recording.
