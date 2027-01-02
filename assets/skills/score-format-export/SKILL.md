---
name: score-format-export
description: Lossless DMO archiving, exact-time interchange export (GP3/GP4/GP5/GPX/GP/MIDI/MusicXML/ZIP/JSON), score layout prep, performance print/video recording, and LAN sharing.
tags: [dmo, export, formats, midi, musicxml, guitarpro, pdf, mp4, lan]
recommendedTools: [list_songs, get_song, convert_song_info, edit_score_structure, manage_score_history, export_song, control_workbench_view, manage_lan_share]
---

# Score Format, Export & Sharing Guide

Use this skill when preparing, exporting, printing, recording, or sharing a drum score.

## Rules
1. Always save pending workbench edits (`manage_score_history({ action: "save" })`) before exporting so disk output matches the editor.
2. Check compatibility first with `convert_song_info({ name, format })`. `.dmo` is the lossless archive format preserving rational tuplets, techniques, sticking, dynamics, source tempo, and optional evidence.
3. Never silently round rational tuplets or rename suffixes to fake another format—Drumaio refuses lossy conversions by design.
4. Use `export_song({ name, format })` to write validated files (`dmo`, `zip`, `json`, `midi`, `musicxml`, `gp3`, `gp4`, `gp5`, `gpx`, `gp`) directly into `DRUMAIO_DATA_DIR/exports/`.
5. For visual **PDF printing** or **1080p MP4 dynamic score video recording**:
   - First polish `scoreTitle`, `subtitle`, `author`, and `systemBreaks` via `edit_score_structure({ op: "layout" })`.
   - Then open the Performance modal via `control_workbench_view({ openModal: "performance" })`.
6. To send or receive scores with Drummer mobile/desktop on the same Wi-Fi, use `manage_lan_share`.
