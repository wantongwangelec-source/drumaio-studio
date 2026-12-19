---
name: practice-coach-setup
description: Design and activate tailored drum practice sessions using A-B bar loops, slow-down playback, speed ladders, metronome subdivisions, gap-click training, practice queues, and drumless stems.
tags: [practice, loop, metronome, speed-ladder, stems, coaching]
recommendedTools: [get_workbench_state, get_song, configure_practice, set_playback, manage_stems, get_job_status, configure_drum_kit]
---

# Smart Drum Practice Session Setup

Use this skill when the user wants to practice a hard fill, chorus, groove, or song section effectively.

## Capabilities
- **A-B Section Loop**: `configure_practice({ loopRange: [startBar, endBar] })` (0-based inclusive; `null` clears).
- **Slow-Down & Progressive Speed Ladder**:
  - Set starting speed with `set_playback({ playRate: 0.7 })` (0.25–2.0x).
  - Auto-ramp tempo across loop passes with `configure_practice({ speedLadder: { step: 0.05, every: 2, target: 1.0 } })`.
- **Metronome, Count-In & Gap-Click**:
  - `configure_practice({ metronome: true, clickLevel: 0.9, subdivisions: 2, countIn: 1 })`.
  - Internal-clock gap training: `configure_practice({ gap: [3, 1] })` (3 bars audible, 1 bar muted).
- **Drumless Backing Track (Demucs Stems)**:
  - Check stems via `manage_stems({ action: "status", name })`.
  - If `no_drums` is not ready, trigger `manage_stems({ action: "separate", name })` and wait with `get_job_status`.
  - Activate drumless backing via `manage_stems({ action: "select", stem: "no_drums" })` and balance levels with `set_playback({ drumVolume, backingVolume })`.
- **Practice Queue**: Chain multiple songs via `configure_practice({ queue: [...], repeatQueue: true })`.

## Workflow
1. Read `get_workbench_state` to locate the song's structure, BPM, and audio/stem availability.
2. Configure loop, count-in, metronome, speed ladder, and playback rate in one or two clean tool calls.
3. Start playback immediately with `set_playback({ action: "play", barIndex: startBar })` when the user asks to begin practicing.
