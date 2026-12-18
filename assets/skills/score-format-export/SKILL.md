---
name: score-format-export
description: Guide lossless DMO archiving and exact-time conversion to MIDI, MusicXML, and Guitar Pro formats without silent tuplet rounding.
tags: [dmo, export, formats, midi, musicxml, guitarpro]
recommendedTools: [list_songs, get_song, convert_song_info, save_current_song]
---

# Score Format & DMO Export Guide

Use this skill when inspecting or preparing scores for export or conversion.

## Rules
1. `.dmo` is the lossless workbench archive format containing exact rational timing, tuplets, dynamics, and optional evidence.
2. Never silently round rational tuplets or alter file extensions to pretend one format is another.
3. Before exporting, check `convert_song_info` or warn if the score contains unsupported time denominators or unrepresentable instruments for target formats like GP3/GP4/GP5/MIDI.
4. Always save pending workbench edits (`save_current_song`) before exporting a score from disk.
