---
name: audio-stem-analysis
description: Model-assisted audio stem separation (Demucs), ADTOF stroke comparison, bar-by-bar evidence, timbre outlier detection, and piecewise tempo drift alignment. All ML outputs are hints only and must be verified against raw audio or spectrograms.
tags: [audio, stems, demucs, adtof, compare, timbre, tempo, model-assisted]
recommendedTools: [manage_stems, compare_score_audio, get_bar_evidence, judge_strokes, analyze_timbre, align_song_tempo, get_bar_spectrogram, get_song_media_excerpt]
---

# Audio Stem & Model-Assisted Analysis

Use these tools only as **secondary hints**, especially when the model cannot hear raw audio directly or needs fast triage across a long song.

> **Important caveat:** Source separation models (such as Demucs) bleed across cymbals, toms, and snares, and onset detectors (such as ADTOF) produce both false positives and missed ghost notes. Never treat a stem or detector report as ground truth.

## Tools Unlocked
- `manage_stems`: inspect status, start drum stem separation, or select a stem for playback. Poll completion with `get_job_status`.
- `compare_score_audio`: compare written notes against separated drum stems on the backing clock. Treat `unreliable` families as unusable — switch to raw audio or `get_bar_spectrogram` on `mix`.
- `get_bar_evidence`: numeric beat-by-beat stem attack list for 1–8 bars. Useful for triaging when you cannot hear audio.
- `judge_strokes`: record verified `missing` / `extra` disputes where the written score is right so they are not flagged again.
- `analyze_timbre`: flag strokes whose spectrum diverges from other strokes on the same drum (chokes, cross-sticks, swapped cymbals). Empty results do not prove uniformity.
- `align_song_tempo` (also always enabled as a core mix-level beat ruler): estimate piecewise `barBpm` directly from mix downbeats without Demucs stems; pass `apply: false` for read-only drift inspection.

## Verification Rule
Whenever possible, cross-check disputed bars with objective evidence: `get_bar_spectrogram`, raw `get_song_media_excerpt`, or `get_bar_images`. Report clearly what came from model hints vs direct inspection, and never add `sectionMarks` or `systemBreaks` unless explicitly asked.
