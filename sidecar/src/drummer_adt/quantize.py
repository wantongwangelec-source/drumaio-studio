"""Quantize ADTOF MIDI onsets onto Drummer's 16th-note grid.

A Drummer pattern grid is a (10 drums) x (bars * 16) integer matrix where
non-zero values mean "this drum is on at this 16th". The exact CellState values
in Drummer have richer semantics (ghost notes, accents, etc.), but for
evaluation we collapse to 0 / 1.
"""

from __future__ import annotations

import bisect
import json
from pathlib import Path
from typing import Iterable, Sequence

import pretty_midi

from .drum_mapping import (
    ADTOF_PITCH_TO_DRUMMER,
    DRUMMER_DRUM_ORDER,
    MT3_PITCH_TO_DRUMMER,
    STEM_FIRST_PITCH_TO_DRUMMER,
    drummer_index,
)


# Pre-built pitch maps the caller picks by name.
# ADTOF & Jarredou both emit the ADTOF 5-class GM subset; MT3 emits
# the wider GM kit (14+ pitches). stem-first emits a curated subset
# from disambiguated per-stem onsets.
PITCH_MAPS: dict[str, dict[int, str]] = {
    "adtof": ADTOF_PITCH_TO_DRUMMER,
    "jarredou": ADTOF_PITCH_TO_DRUMMER,  # same 5-class GM subset
    "mt3": MT3_PITCH_TO_DRUMMER,
    "stem-first": STEM_FIRST_PITCH_TO_DRUMMER,
}


def _midi_to_events(midi_path: str | Path) -> list[tuple[float, int, float]]:
    """Return list of (time_sec, pitch, velocity) for every drum hit in the MIDI."""
    pm = pretty_midi.PrettyMIDI(str(midi_path))
    events: list[tuple[float, int, float]] = []
    for inst in pm.instruments:
        for note in inst.notes:
            events.append((float(note.start), int(note.pitch), float(note.velocity)))
    events.sort()
    return events


def _build_bar_starts(
    first_downbeat_sec: float,
    bars: int,
    fallback_bar_dur: float,
    downbeats_sec: Sequence[float] | None,
) -> list[float]:
    """Build a bars+1 length list of bar boundaries.

    Prefer real beat-tracker downbeats; fall back to constant-BPM
    extrapolation only when downbeats run out. We require monotonically
    increasing entries — if a real downbeat slips backward (rare, but
    happens around silence) we splice in the extrapolated time instead.
    """
    anchors: list[float] = [first_downbeat_sec]
    candidates = sorted(
        d for d in (downbeats_sec or []) if d > first_downbeat_sec + 1e-3
    )
    for d in candidates:
        prev = anchors[-1]
        # Reject anchors that imply a bar shorter than 60% of expected — a
        # symptom of phantom downbeats that survived the upstream filter.
        gap = d - prev
        if gap < 0.6 * fallback_bar_dur:
            continue
        # How many whole bars does this downbeat sit ahead of the last
        # anchor? Snapping to the nearest INTEGER bar count and spreading
        # the gap EVENLY across those bars keeps the grid phase-locked to
        # real downbeats across long gaps. beat_this routinely drops a run
        # of downbeats (e.g. 21Guns has a ~39 s hole); fixed-step
        # extrapolation there accumulates a whole-bar phase error that
        # misaligns every later bar. Even interpolation lands `d` at
        # exactly bar (prev_index + n) with no drift.
        n = max(1, int(round(gap / fallback_bar_dur)))
        step = gap / n
        # If the implied per-bar duration is absurd, `d` is downbeat noise
        # rather than a real (possibly distant) bar line — extrapolate one
        # fallback bar and ignore `d` instead of anchoring to it.
        if step < 0.6 * fallback_bar_dur or step > 1.6 * fallback_bar_dur:
            if len(anchors) < bars + 1:
                anchors.append(prev + fallback_bar_dur)
            continue
        for k in range(1, n):
            if len(anchors) >= bars + 1:
                break
            anchors.append(prev + k * step)
        if len(anchors) >= bars + 1:
            break
        anchors.append(d)

    # Fill remaining slots with extrapolation.
    while len(anchors) < bars + 1:
        anchors.append(anchors[-1] + fallback_bar_dur)
    return anchors[: bars + 1]


def build_bar_starts(
    *,
    bpm: float,
    bars: int,
    first_downbeat_sec: float,
    time_signature_numerator: int = 4,
    downbeats_sec: Sequence[float] | None = None,
) -> list[float]:
    """Public wrapper: robust per-bar start times (bars+1 anchors).

    Same logic the grid uses, exposed so the pipeline can derive
    barBpmOverrides from the IDENTICAL bar boundaries — keeping playback
    tempo consistent with the quantized grid and anchored to the audio.
    """
    sixteenth_per_bar = time_signature_numerator * 4
    fallback_bar_dur = sixteenth_per_bar * (60.0 / bpm / 4.0) if bpm > 0 else 1.0
    return _build_bar_starts(
        first_downbeat_sec, bars, fallback_bar_dur, downbeats_sec
    )


def build_cell_times(
    *,
    bpm: float,
    bars: int,
    first_downbeat_sec: float,
    time_signature_numerator: int = 4,
    downbeats_sec: Sequence[float] | None = None,
) -> list[float]:
    """Return absolute seconds for every 16th-note cell in the pattern grid."""
    sixteenth_per_bar = time_signature_numerator * 4
    fallback_bar_dur = (
        sixteenth_per_bar * (60.0 / bpm / 4.0) if bpm > 0 else 1.0
    )
    bar_starts = _build_bar_starts(
        first_downbeat_sec, bars, fallback_bar_dur, downbeats_sec
    )
    times: list[float] = []
    for bar_idx in range(bars):
        bar_start = bar_starts[bar_idx]
        bar_end = bar_starts[bar_idx + 1]
        bar_dur = bar_end - bar_start
        if bar_dur <= 0:
            bar_dur = fallback_bar_dur
        for col in range(sixteenth_per_bar):
            times.append(bar_start + (bar_dur * col / sixteenth_per_bar))
    return times


def build_grid_from_midi(
    midi_path: str | Path,
    *,
    bpm: float,
    bars: int,
    first_downbeat_sec: float,
    time_signature_numerator: int = 4,
    downbeats_sec: Sequence[float] | None = None,
    pitch_map: dict[int, str] | None = None,
) -> list[list[int]]:
    """Build a (10 drums x bars*16) grid from an ADTOF MIDI file.

    Args:
        midi_path: ADTOF MIDI file
        bpm: tempo to use for quantization (fallback when downbeats run out)
        bars: total number of bars to fill (extra MIDI events are dropped)
        first_downbeat_sec: time of bar 1, beat 1 in the audio
        time_signature_numerator: usually 4
        downbeats_sec: optional per-bar anchors from the beat tracker. When
            provided, each MIDI onset is quantized relative to ITS bar's
            downbeat — eliminating the cumulative drift you get when the
            global BPM is off by 1-2 from the song's actual tempo.
        pitch_map: GM-pitch → Drummer-slot table. Defaults to the
            ADTOF 5-class table; pass `MT3_PITCH_TO_DRUMMER` (or any other
            entry from `PITCH_MAPS`) when the MIDI was produced by a model
            emitting the full GM drum kit.
    """
    sixteenth_per_bar = time_signature_numerator * 4
    total_cells = bars * sixteenth_per_bar
    fallback_bar_dur = sixteenth_per_bar * (60.0 / bpm / 4.0) if bpm > 0 else 1.0
    bar_starts = _build_bar_starts(
        first_downbeat_sec, bars, fallback_bar_dur, downbeats_sec
    )

    if pitch_map is None:
        pitch_map = ADTOF_PITCH_TO_DRUMMER

    grid = [[0] * total_cells for _ in DRUMMER_DRUM_ORDER]
    velocities: dict[tuple[int, int], float] = {}

    for time_sec, pitch, vel in _midi_to_events(midi_path):
        if pitch not in pitch_map:
            continue
        drum_label = pitch_map[pitch]
        # Rescue onsets that land slightly BEFORE the detected first
        # downbeat (within half a 16th-note). The beat tracker has a
        # ±20ms downbeat error budget; without this snap the first kick
        # of bar 1 frequently gets dropped.
        bar0_start = bar_starts[0]
        bar0_dur = bar_starts[1] - bar0_start
        sixteenth0 = bar0_dur / sixteenth_per_bar if bar0_dur > 0 else fallback_bar_dur / sixteenth_per_bar
        if time_sec < bar0_start:
            if bar0_start - time_sec <= sixteenth0 * 0.5:
                col = 0
                bar_idx = 0
            else:
                continue
        else:
            # Locate the bar this onset falls into and quantize WITHIN it.
            # bisect_right returns the index of the first start > time_sec;
            # the bar is the one just before that.
            bar_idx = bisect.bisect_right(bar_starts, time_sec) - 1
            if bar_idx < 0:
                continue
            if bar_idx >= bars:
                # Past the last bar — skip.
                continue
            bar_start = bar_starts[bar_idx]
            bar_end = (
                bar_starts[bar_idx + 1]
                if bar_idx + 1 < len(bar_starts)
                else bar_start + fallback_bar_dur
            )
            bar_dur = bar_end - bar_start
            if bar_dur <= 0:
                continue
            within = (time_sec - bar_start) / bar_dur * sixteenth_per_bar
            col = round(within)
            if col >= sixteenth_per_bar:
                # Spill onto the next bar's downbeat (cell 0).
                if bar_idx + 1 < bars:
                    bar_idx += 1
                    col = 0
                else:
                    continue
            if col < 0:
                col = 0

        absolute_col = bar_idx * sixteenth_per_bar + col
        if absolute_col < 0 or absolute_col >= total_cells:
            continue
        row = drummer_index(drum_label)
        prev = velocities.get((row, absolute_col), 0.0)
        if vel >= prev:
            grid[row][absolute_col] = 1
            velocities[(row, absolute_col)] = vel
    return grid


def write_candidate_pattern(
    *,
    out_path: str | Path,
    bpm: float,
    bars: int,
    bgm_offset_ms: int,
    grid: list[list[int]],
    time_signature: list[int] = [4, 4],
    name: str = "ADT MVP candidate",
    bar_bpm_overrides: dict[int, int] | None = None,
) -> Path:
    """Write a pattern.json-shaped JSON for evaluate.py to consume.

    Mirrors the structure inside Drummer's reference ZIPs:
        { pattern: { bpm, bars, drums, grid, timeSignature, barBpmOverrides? }, bgmConfig: { offsetMs } }

    `bar_bpm_overrides` (sparse {bar_idx: bpm}) lets songs with variable
    tempo encode per-bar BPM swings without requiring a different base
    BPM. The key is camelCased to `barBpmOverrides` in the JSON to match
    Drummer's `Pattern` type. JSON object keys are always strings, so the
    bar index is stringified — that's also what Drummer's exporter does.
    """
    out_path = Path(out_path).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pattern: dict = {
        "name": name,
        "bpm": int(round(bpm)),
        "timeSignature": list(time_signature),
        "bars": int(bars),
        "drums": list(DRUMMER_DRUM_ORDER),
        "grid": grid,
    }
    if bar_bpm_overrides:
        pattern["barBpmOverrides"] = {
            str(k): int(v) for k, v in sorted(bar_bpm_overrides.items())
        }
    payload = {
        "pattern": pattern,
        "bgmConfig": {
            "offsetMs": int(bgm_offset_ms),
        },
    }
    out_path.write_text(json.dumps(payload, indent=2))
    return out_path
