"""End-to-end pipeline: MP3 -> drum stem -> beats -> drum MIDI -> 16th grid JSON.

Output is a candidate pattern JSON in the same shape as Drummer's reference
ZIPs, ready to be fed to evaluate.py.
"""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

from .complexity_router import route as route_transcriber
from . import playing
from .disambiguate_hh import rewrite_midi_hh, split_hh_cells_by_stem_decay
from .drum_mapping import ADTOF_PITCH_TO_DRUMMER, MT3_PITCH_TO_DRUMMER, STEM_FIRST_PITCH_TO_DRUMMER
from .quantize import (
    build_cell_times,
    build_grid_from_midi,
    write_candidate_pattern,
)
from .separate_drum_kit import separate_drum_kit
from .separate_drums import separate_drums
from .subdivisions import refine_subdivisions
from .timing import resolve_timing, timing_review_bars
from .track_beats import track_beats
from .transcribe_drums import TUNED_THRESHOLDS, transcribe_drum_stem
from .transcribe_per_stem import transcribe_from_stems


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUTS = REPO_ROOT / "outputs"
HYBRID_HH_DISAGREE_JACCARD = 0.30
HYBRID_SNARE_DENSITY_RATIO = 1.15
HYBRID_HH_DENSE_RATIO = 1.50
HYBRID_HH_OPEN_THRESHOLD = 0.35
HYBRID_HH_CLOSED_THRESHOLD = 0.50
HYBRID_HH_JARREDOU_OPEN_THRESHOLD = 0.20
HYBRID_SNARE_SPARSE_RATIO = 0.55
HYBRID_SNARE_BALANCED_RATIO = 0.60
HYBRID_SNARE_DENSE_RATIO = 1.20
HYBRID_SNARE_RECALL_THRESHOLD = 0.04
HYBRID_SNARE_BALANCED_THRESHOLD = 0.20
HYBRID_SNARE_PRECISION_THRESHOLD = 0.40
HYBRID_DENSE_SNARE_EDGE_CELLS = {1, 15}
HYBRID_HH_FILL_WINDOW_CELLS = 8
HYBRID_HH_FILL_DENSE_MIN_NEIGHBORS = 1
HYBRID_HH_FILL_STABLE_MIN_NEIGHBORS = 3
HYBRID_OPEN_HH_FILL_WINDOW_CELLS = 16
HYBRID_OPEN_HH_FILL_MIN_NEIGHBORS = 4
HYBRID_OPEN_HH_FILL_CELLS = {2, 6, 10, 14}
HYBRID_JARREDOU_OPEN_DOMINANT_RATIO = 8.0
HYBRID_JARREDOU_OPEN_DOMINANT_MIN_CELLS = 32
HYBRID_TOM_DENSE_MIN_CELLS = 40
HYBRID_TOM3_FILL_CELLS = {8, 10, 12, 14, 15}
HYBRID_TOM_ENERGY_KEEP_FRACTION = 0.60
HYBRID_TOM_ENERGY_MIN_PEAK = 0.12
HYBRID_CRASH_OPEN_HH_CELLS = {2, 6, 10, 14}
HYBRID_DENSE_CRASH_OPEN_HH_DUP_CELLS = {4, 12}
HYBRID_SPARSE_CRASH_MAX_CELLS = 80
HYBRID_SPARSE_CRASH2_CELLS = {0, 4, 12}
HYBRID_JARREDOU_CRASH1_KEEP_CELLS = {0, 14}
HYBRID_SPARSE_CRASH_OUTRO_BARS = 12
# Odd-16th deletion safety gate: the "drop everything on odd cells" cleanup
# rules were tuned on straight-8th fixtures. A row whose odd-cell occupancy
# is above this ratio carries genuine 16th-note syncopation — deleting its
# odd cells would erase real notes, so the rules stand down.
HYBRID_ODD_DROP_MAX_RATIO = 0.25
STEM_FIRST_HH_DECAY_THRESHOLD = 0.35


# Marker written into the Jarredou drum-kit dir once all 6 stems have
# been fully separated. The audio-separator package writes its stems
# non-atomically, so a glob() existence check can match a half-written
# file from a crashed run. We gate cache reuse on this marker instead:
# it is written last, so its presence implies a complete, valid stem set.
_JARREDOU_COMPLETE_MARKER = ".jarredou-complete"


def _separate_drum_kit_cached(
    drums_wav: Path,
    drum_kit_dir: Path,
    *,
    skip_separation: bool,
) -> dict[str, Path]:
    """Run Jarredou 6-stem separation, reusing a prior complete result.

    Reuse requires BOTH the completion marker and all 6 stem files — the
    marker alone guards against partial writes from a killed run. On a
    miss we re-separate (overwriting any partial files) and re-stamp the
    marker.
    """
    from .separate_drum_kit import STEM_LABELS

    marker = drum_kit_dir / _JARREDOU_COMPLETE_MARKER
    if (
        skip_separation
        and marker.exists()
        and all(list(drum_kit_dir.glob(f"*({label})*.wav")) for label in STEM_LABELS)
    ):
        print(f"  reuse cached drum-kit stems at {drum_kit_dir}")
        return {
            label: next(drum_kit_dir.glob(f"*({label})*.wav"))
            for label in STEM_LABELS
        }

    # Stale/partial cache — drop the marker before re-separating so a
    # crash mid-run can't leave the marker pointing at a broken set.
    marker.unlink(missing_ok=True)
    stem_paths = separate_drum_kit(drums_wav, drum_kit_dir)
    marker.touch()
    return stem_paths


def _maybe_fix_bar_phase(
    kick_onsets: list[float],
    snare_onsets: list[float],
    first_downbeat_sec: float,
    downbeats: list[float],
    bar_dur_sec: float,
    *,
    numerator: int = 4,
    crash_onsets: list[float] | None = None,
    tom_onsets: list[float] | None = None,
) -> tuple[float, list[float], int]:
    """Fix half-bar (+2 beats) or quarter-bar (+1/+3 beats) downbeat phase inversions in 4/4.

    Uses composition-aware drum roles:
      - Half-bar (+2 beats): half-time lock with Snare on beat 1 and Kick on beat 3.
      - Quarter-bar (+1/+3 beats): backbeat flip with Snare on beats 1 & 3 and Kick on
        beats 2 & 4. Between +1 and +3, beat 1 is selected by Kick + Crash weight
        minus Snare and Tom fill presence.

    When shifting forward would orphan real pickup hits in ``[first_downbeat_sec,
    shifted_downbeat)`` and there is room for a preceding bar, one pickup bar is
    prepended so no intro/anacrusis note is dropped.

    Returns ``(new_first_downbeat_sec, new_downbeats, shift_beats)`` where
    ``shift_beats`` is in ``{0, 1, 2, 3}``.
    """
    if numerator != 4 or bar_dur_sec <= 0 or not kick_onsets or not snare_onsets:
        return first_downbeat_sec, list(downbeats), 0

    tol = 0.03
    beat_tol = tol * bar_dur_sec
    min_t = first_downbeat_sec - beat_tol

    def _beat_counts(onsets: list[float] | None) -> list[int]:
        counts = [0, 0, 0, 0]
        if not onsets:
            return counts
        for t in onsets:
            if t < min_t:
                continue
            pos = ((t - first_downbeat_sec) / bar_dur_sec + tol) % 1.0
            counts[min(3, int(pos * 4))] += 1
        return counts

    kick_b = _beat_counts(kick_onsets)
    snare_b = _beat_counts(snare_onsets)
    crash_b = _beat_counts(crash_onsets)
    tom_b = _beat_counts(tom_onsets)

    total_kick = sum(kick_b)
    total_snare = sum(snare_b)
    if total_kick < 8 or total_snare < 8:
        return first_downbeat_sec, list(downbeats), 0

    shift_beats = 0

    # 1) Existing half-time inversion check (+2 beats / +0.5 bar):
    # Snare dominates the first half (beats 1–2) while Kick dominates the second half (beats 3–4).
    kick_h1, kick_h2 = kick_b[0] + kick_b[1], kick_b[2] + kick_b[3]
    snare_h1, snare_h2 = snare_b[0] + snare_b[1], snare_b[2] + snare_b[3]
    if (
        snare_h1 >= max(4, int(1.5 * kick_h1))
        and (snare_h1 - kick_h1) >= 4
        and kick_h2 >= max(4, int(1.5 * snare_h2))
        and (kick_h2 - snare_h2) >= 4
        and (kick_b[2] + snare_b[0]) >= max(8, int(1.5 * (kick_b[0] + snare_b[2])))
    ):
        shift_beats = 2
    else:
        # 2) Quarter-bar backbeat inversion check (+1 or +3 beats):
        # Snare dominates beats 1 & 3 while Kick dominates beats 2 & 4.
        kick_odd, kick_even = kick_b[0] + kick_b[2], kick_b[1] + kick_b[3]
        snare_odd, snare_even = snare_b[0] + snare_b[2], snare_b[1] + snare_b[3]
        if (
            snare_odd >= max(4, int(1.5 * kick_odd))
            and (snare_odd - kick_odd) >= 4
            and kick_even >= max(4, int(1.5 * snare_even))
            and (kick_even - snare_even) >= 4
            and (kick_even + snare_odd) >= max(8, int(1.5 * (kick_odd + snare_even)))
        ):
            def _downbeat_score(k: int) -> float:
                return 2.0 * kick_b[k] + 1.5 * crash_b[k] - 1.0 * snare_b[k] - 0.5 * tom_b[k]

            shift_beats = 1 if _downbeat_score(1) >= _downbeat_score(3) else 3

    if shift_beats == 0:
        return first_downbeat_sec, list(downbeats), 0

    shift = (shift_beats / 4.0) * bar_dur_sec
    new_first = first_downbeat_sec + shift
    new_downbeats = [d + shift for d in downbeats]

    # Preserve intro/anacrusis hits between the old and shifted downbeat for
    # quarter-bar corrections by prepending one bar when a full bar fits.
    # Half-bar (+2 beat) corrections keep their historical forward shift.
    if shift_beats in (1, 3):
        all_intro = list(kick_onsets) + list(snare_onsets)
        if crash_onsets:
            all_intro.extend(crash_onsets)
        if tom_onsets:
            all_intro.extend(tom_onsets)
        has_pickup = any(
            first_downbeat_sec - beat_tol <= t < new_first - beat_tol
            for t in all_intro
        )
        if has_pickup and (new_first - bar_dur_sec) >= -0.05:
            prepended = max(0.0, new_first - bar_dur_sec)
            new_first = prepended
            new_downbeats = [prepended, *new_downbeats]

    return new_first, new_downbeats, shift_beats


def _maybe_fix_half_bar_phase(
    kick_onsets: list[float],
    snare_onsets: list[float],
    first_downbeat_sec: float,
    downbeats: list[float],
    bar_dur_sec: float,
    *,
    numerator: int = 4,
) -> tuple[float, list[float], bool]:
    """Backward-compatible wrapper around ``_maybe_fix_bar_phase``."""
    new_first, new_downbeats, shift_beats = _maybe_fix_bar_phase(
        kick_onsets,
        snare_onsets,
        first_downbeat_sec,
        downbeats,
        bar_dur_sec,
        numerator=numerator,
    )
    return new_first, new_downbeats, shift_beats != 0


def _apply_physical_cleanup(grid: list[list[int]]) -> dict[str, int]:
    """Transcriber-agnostic physical-plausibility cleanup on the final grid.

    Two conservative, genre-independent rules. Both were validated on the
    committed fixtures (21Guns / Faint / Jump / Rumbling) to never lower
    the allActive F1 and to nudge it up where they fire:

      1. Hat exclusivity — a single cell cannot be both an open and a
         closed hi-hat. When the transcription lights both, keep the one
         with more same-type neighbours (the one that belongs to the
         surrounding run) and drop the other.
      2. Isolated-crash removal — except for the chart-opening hit, a crash
         with no Kick or Snare within ±1 cell is almost always cross-stem
         cymbal bleed, not a real hit. The first cell is protected because a
         song may open with an unaccompanied crash before the groove enters.

    Mutates `grid` in place; returns a small diag dict.
    """
    from .drum_mapping import drummer_index

    if not grid or not grid[0]:
        return {"hat_conflicts_resolved": 0, "isolated_crashes_dropped": 0}

    open_idx = drummer_index("Hi-Hat Open")
    closed_idx = drummer_index("Hi-Hat Closed")
    kick_idx = drummer_index("Kick")
    snare_idx = drummer_index("Snare")
    crash_idxs = [drummer_index("Crash 1"), drummer_index("Crash 2")]
    n = len(grid[0])

    def support(row: list[int], i: int) -> int:
        s = 0
        for d in (-2, -1, 1, 2):
            j = i + d
            if 0 <= j < n and row[j]:
                s += 1
        return s

    hat_fixed = 0
    o_row, c_row = grid[open_idx], grid[closed_idx]
    for i in range(n):
        if o_row[i] and c_row[i]:
            if support(o_row, i) >= support(c_row, i):
                c_row[i] = 0
            else:
                o_row[i] = 0
            hat_fixed += 1

    crash_dropped = 0
    for ci in crash_idxs:
        row = grid[ci]
        for i in range(n):
            if not row[i]:
                continue
            if i == 0:
                continue
            accent = False
            for d in (-1, 0, 1):
                j = i + d
                if 0 <= j < n and (grid[kick_idx][j] or grid[snare_idx][j]):
                    accent = True
                    break
            if not accent:
                row[i] = 0
                crash_dropped += 1

    return {
        "hat_conflicts_resolved": hat_fixed,
        "isolated_crashes_dropped": crash_dropped,
    }


def _prune_short_crash_bleed(
    grid: list[list[int]],
    audio_path: str | Path,
    cell_times_sec: list[float],
    *,
    crash_stem_path: str | Path | None = None,
) -> dict[str, int]:
    """Drop physically implausible Crash 1/2 detections that lack cymbal sustain.

    Always runs the decay-ratio check on the full ``drums.wav`` (never on the
    isolated ``crash.wav``, where near-zero residue makes ``d1/atk`` ratios
    explode). When an isolated ``crash.wav`` stem is also supplied, applies a
    conservative relative-energy floor against the song's strongest crash
    sustain (``< 15%`` sustain and ``< 25%`` attack).

      * Dry snare transient on ``drums.wav``: energy collapses sharply after the
        attack (``+100..200ms < 15%`` and ``+380..520ms < 15%``, or a brief
        mid-spike with ``+220..340ms < 25%`` and ``+380..520ms < 10%``).
      * Pure kick click on ``drums.wav``: no snare active and HF decays below
        ``45%`` of attack across all three sustain windows.

    Near-EOF hits (< 520 ms remaining), silent buffers, and sample rates below
    16 kHz are left untouched.
    """
    from .drum_mapping import drummer_index

    if not grid or not grid[0] or not cell_times_sec:
        return {"short_crashes_dropped": 0, "crash_stem_bleed_dropped": 0}

    crash_idxs = [drummer_index("Crash 1"), drummer_index("Crash 2")]
    kick_idx = drummer_index("Kick")
    snare_idx = drummer_index("Snare")

    targets = [
        (ci, i)
        for ci in crash_idxs
        for i, v in enumerate(grid[ci])
        if v and i < len(cell_times_sec)
    ]
    if not targets:
        return {"short_crashes_dropped": 0, "crash_stem_bleed_dropped": 0}

    import numpy as np
    import soundfile as sf

    def _load_mono(path: str | Path):
        data, sample_rate = sf.read(str(path), dtype="float32", always_2d=False)
        if getattr(data, "ndim", 1) > 1:
            data = np.mean(data, axis=1)
        return data, sample_rate

    def _band_rms(y, sr: int, t0: float, t1: float) -> float:
        fmin = 6000.0
        fmax = min(14000.0, float(sr) * 0.45)
        if fmax <= fmin + 500.0:
            return 0.0
        i0 = max(0, int(t0 * sr))
        i1 = min(len(y), int(t1 * sr))
        seg = y[i0:i1]
        if len(seg) < 64:
            return 0.0
        spectrum = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) / np.sqrt(len(seg))
        freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
        mask = (freqs >= fmin) & (freqs <= fmax)
        return float(np.sqrt(np.mean(spectrum[mask] ** 2))) if np.any(mask) else 0.0

    dropped = 0
    stem_dropped = 0

    try:
        y, sr = _load_mono(audio_path)
    except Exception:  # noqa: BLE001
        y, sr = None, 0

    if y is not None and sr >= 16000 and len(y) > 0:
        duration = len(y) / float(sr)
        for ci, i in targets:
            t = float(cell_times_sec[i])
            if t + 0.52 > duration:
                continue
            atk = _band_rms(y, sr, t - 0.01, t + 0.08)
            if atk <= 1e-6:
                continue
            d1 = _band_rms(y, sr, t + 0.10, t + 0.20)
            d2 = _band_rms(y, sr, t + 0.22, t + 0.34)
            d3 = _band_rms(y, sr, t + 0.38, t + 0.52)
            r1, r2, r3 = d1 / atk, d2 / atk, d3 / atk

            has_snare = i < len(grid[snare_idx]) and bool(grid[snare_idx][i])
            has_kick = i < len(grid[kick_idx]) and bool(grid[kick_idx][i])

            snare_bleed = has_snare and ((r1 < 0.15 and r3 < 0.15) or (r2 < 0.25 and r3 < 0.10))
            kick_bleed = has_kick and not has_snare and (r1 < 0.45 and r2 < 0.45 and r3 < 0.45)

            if snare_bleed or kick_bleed:
                grid[ci][i] = 0
                dropped += 1

    # Optional isolated crash-stem absolute-energy gate (safe against residue ratio blow-up).
    if crash_stem_path is not None:
        remaining = [(ci, i) for ci, i in targets if grid[ci][i]]
        if remaining:
            try:
                cy, csr = _load_mono(crash_stem_path)
            except Exception:  # noqa: BLE001
                cy, csr = None, 0
            if cy is not None and csr >= 16000 and len(cy) > 0:
                cdur = len(cy) / float(csr)
                measured: list[tuple[int, int, float, float]] = []
                for ci, i in remaining:
                    t = float(cell_times_sec[i])
                    if t + 0.34 > cdur:
                        continue
                    atk = _band_rms(cy, csr, t - 0.01, t + 0.08)
                    d1 = _band_rms(cy, csr, t + 0.10, t + 0.20)
                    d2 = _band_rms(cy, csr, t + 0.22, t + 0.34)
                    measured.append((ci, i, atk, max(d1, d2)))
                peak_sustain = max((s for _, _, _, s in measured), default=0.0)
                if peak_sustain >= 0.20:
                    for ci, i, atk, sustain in measured:
                        if sustain < 0.15 * peak_sustain and atk < 0.25 * peak_sustain:
                            # A loud accent elsewhere cannot veto a quiet, distinct
                            # attack with a sustained tail. Reject late-rising
                            # residue and continuation of the previous wash.
                            t = cell_times_sec[i]
                            pre = _band_rms(cy, csr, t - 0.12, t - 0.03)
                            tail = _band_rms(cy, csr, t + 0.22, t + 0.34)
                            if (atk > max(1e-5, 2 * pre) and tail > 0.3 * atk
                                    and sustain < 1.6 * atk):
                                continue
                            grid[ci][i] = 0
                            dropped += 1
                            stem_dropped += 1

    return {
        "short_crashes_dropped": dropped,
        "crash_stem_bleed_dropped": stem_dropped,
    }


def _snap_eighth_dominant_drums(
    grid: list[list[int]],
    *,
    cells_per_bar: int = 16,
    odd_occupancy_max: float = 0.30,
    min_hits: int = 8,
) -> dict[str, int]:
    """Snap 8th-note-dominant drum rows back onto the 8th grid.

    Half-time / blast-beat songs (e.g. Rumbling, transcribed at the
    declared full tempo) make the onset detector split genuine 8th-note
    hits into spurious 16th-note doublets and add lone 16ths on the
    off-cells. The reference for such songs lives almost entirely on the
    even (8th-note) cells.

    Self-contained signal (no reference peeking): the snap fires only when
    the WHOLE pattern is overwhelmingly 8th-note (global odd-cell occupancy
    < `global_odd_max`) — the signature of a half-time song transcribed at
    full tempo. This song-level gate keeps genuine 16th-note songs (e.g.
    Jump, whose kick has real 16ths just under the per-row threshold) from
    being collapsed. Within a qualifying song, only rows that are
    themselves 8th-dominant (odd occupancy < `odd_occupancy_max`) are
    snapped; their rare odd hits move onto the preceding even cell.

    Mutates `grid`; returns a diag dict.
    """
    # Song-level gate: total odd-cell occupancy across all drums.
    g_even = g_odd = 0
    for row in grid:
        for idx, v in enumerate(row):
            if v:
                if (idx % cells_per_bar) % 2 == 0:
                    g_even += 1
                else:
                    g_odd += 1
    g_total = g_even + g_odd
    global_odd_max = 0.15
    if g_total < min_hits or (g_odd / g_total) > global_odd_max:
        return {"eighth_snap_rows": 0, "eighth_snap_moved": 0, "eighth_snap_gated": 1}

    snapped = 0
    rows_snapped = 0
    for row in grid:
        even = odd = 0
        for idx, v in enumerate(row):
            if v:
                if (idx % cells_per_bar) % 2 == 0:
                    even += 1
                else:
                    odd += 1
        total = even + odd
        if total < min_hits or odd == 0:
            continue
        if odd / total > odd_occupancy_max:
            continue  # genuine 16th-note part — leave alone
        rows_snapped += 1
        for idx in range(len(row)):
            if not row[idx]:
                continue
            in_bar = idx % cells_per_bar
            if in_bar % 2 == 0:
                continue
            target = idx - 1  # preceding 8th
            row[idx] = 0
            row[target] = 1
            snapped += 1
    return {"eighth_snap_rows": rows_snapped, "eighth_snap_moved": snapped}


def _active_cells(row: list[int]) -> set[int]:
    return {idx for idx, value in enumerate(row) if value}


def _row_odd_ratio(row: list[int]) -> float:
    """Fraction of a row's active cells that sit on odd 16th positions."""
    even = odd = 0
    for idx, value in enumerate(row):
        if not value:
            continue
        if idx % 2:
            odd += 1
        else:
            even += 1
    total = even + odd
    return (odd / total) if total else 0.0


def _replace_row_from_cells(grid: list[list[int]], row_idx: int, cells: set[int]) -> None:
    row_len = len(grid[row_idx])
    grid[row_idx] = [0] * row_len
    for cell in cells:
        if 0 <= cell < row_len:
            grid[row_idx][cell] = 1


def _prune_dense_snare_edge_flams(
    grid: list[list[int]],
    row_idx: int,
    *,
    cells_per_bar: int = 16,
) -> int:
    # HYBRID_DENSE_SNARE_EDGE_CELLS are 4/4 16-cell positions; in any other
    # meter the prior is meaningless, so the rule stands down entirely.
    if cells_per_bar != 16:
        return 0
    row = grid[row_idx]
    dropped = 0
    for idx, value in enumerate(row):
        if value and idx % cells_per_bar in HYBRID_DENSE_SNARE_EDGE_CELLS:
            row[idx] = 0
            dropped += 1
    return dropped


def _fill_closed_hh_grid_gaps(
    grid: list[list[int]],
    closed_idx: int,
    open_idx: int,
    *,
    min_neighbors: int,
    supported: set[int],
) -> int:
    """Fill isolated 8th-note closed-hat holes inside stable HH runs."""
    closed = _active_cells(grid[closed_idx])
    open_cells = _active_cells(grid[open_idx])
    row_len = len(grid[closed_idx])
    additions: set[int] = set()
    for cell in range(0, row_len, 2):
        if cell not in supported or cell - 2 not in closed or cell + 2 not in closed:
            continue
        if cell in closed or cell in open_cells:
            continue
        neighbors = 0
        for delta in range(-HYBRID_HH_FILL_WINDOW_CELLS, HYBRID_HH_FILL_WINDOW_CELLS + 1, 2):
            if delta == 0:
                continue
            other = cell + delta
            if 0 <= other < row_len and other in closed:
                neighbors += 1
        if neighbors >= min_neighbors:
            additions.add(cell)

    for cell in additions:
        grid[closed_idx][cell] = 1
    return len(additions)


def _suppress_tom_bleed(
    grid: list[list[int]],
    tom1_idx: int,
    snare_idx: int,
    tom3_idx: int,
    *,
    dense_min_cells: int = HYBRID_TOM_DENSE_MIN_CELLS,
    cells_per_bar: int = 16,
    tom_stem_path: str | Path | None = None,
    cell_times_sec: list[float] | None = None,
    enable_dense_floor_move: bool = True,
) -> dict[str, int]:
    """Clean ADTOF's single tom row before mapping it to Drummer toms."""
    tom1 = grid[tom1_idx]
    snare = grid[snare_idx]
    tom3 = grid[tom3_idx]
    dense = sum(1 for value in tom1 if value) > dense_min_cells
    snare_shadow_dropped = 0
    floor_tom_moved = 0
    low_energy_dropped = 0
    # HYBRID_TOM3_FILL_CELLS is a 4/4 position prior — only valid at 16 cells.
    dense_floor_move = enable_dense_floor_move and cells_per_bar == 16

    for idx, value in enumerate(list(tom1)):
        if not value:
            continue
        if dense_floor_move and dense and idx % cells_per_bar in HYBRID_TOM3_FILL_CELLS:
            tom1[idx] = 0
            tom3[idx] = 1
            floor_tom_moved += 1
        elif idx < len(snare) and snare[idx]:
            tom1[idx] = 0
            snare_shadow_dropped += 1

    if not dense and tom_stem_path is not None and cell_times_sec is not None:
        try:
            import numpy as np
            import soundfile as sf

            y, sr = sf.read(str(tom_stem_path), dtype="float32", always_2d=False)
            if getattr(y, "ndim", 1) > 1:
                y = np.mean(y, axis=1)

            rms_by_cell: dict[int, float] = {}
            for idx, value in enumerate(tom1):
                if not value or idx >= len(cell_times_sec):
                    continue
                center = float(cell_times_sec[idx])
                start = max(0, int((center - 0.05) * sr))
                end = min(len(y), int((center + 0.05) * sr))
                if end <= start:
                    continue
                segment = y[start:end]
                rms_by_cell[idx] = float(np.sqrt(np.mean(segment * segment)) + 1e-9)

            peak = max(rms_by_cell.values(), default=0.0)
            if peak >= HYBRID_TOM_ENERGY_MIN_PEAK:
                floor = peak * HYBRID_TOM_ENERGY_KEEP_FRACTION
                for idx, rms in rms_by_cell.items():
                    if rms < floor:
                        tom1[idx] = 0
                        low_energy_dropped += 1
        except Exception:  # noqa: BLE001
            low_energy_dropped = 0

    return {
        "tom_snare_shadow_dropped": snare_shadow_dropped,
        "tom_floor_moved": floor_tom_moved,
        "tom_low_energy_dropped": low_energy_dropped,
    }


def _split_crash_by_centroid(
    grid: list[list[int]],
    crash1_idx: int,
    crash2_idx: int,
    crash_stem,
    cell_times_sec: list[float],
) -> dict[str, int]:
    """Re-split the detected crash cells into Crash 1 / Crash 2 by the
    audio's spectral centroid on the isolated crash stem.

    The position-based heuristic in `_reclassify_crash_bleed` never moves
    anything to Crash 2 when Crash 1 is dense (>80 cells) and the hat
    source is ADTOF — so a kit's second (brighter/darker) crash collapses
    entirely into Crash 1 (21Guns: ref has 38 Crash 2, heuristic produced
    0). This replaces the 1/2 LABELLING with the audio-grounded split
    (`disambiguate_cymbals.split_crash_onsets`), which keys off the actual
    cymbal timbre and falls back to a single crash when the two are
    spectrally indistinguishable.
    """
    from .disambiguate_cymbals import split_crash_onsets

    cells = sorted(
        {i for i, v in enumerate(grid[crash1_idx]) if v}
        | {i for i, v in enumerate(grid[crash2_idx]) if v}
    )
    if len(cells) < 3:
        return {"crash_centroid_to_c2": 0}
    times = [cell_times_sec[c] for c in cells if c < len(cell_times_sec)]
    if len(times) != len(cells):
        return {"crash_centroid_to_c2": 0}
    labels = split_crash_onsets(crash_stem, times)
    for c in cells:
        grid[crash1_idx][c] = 0
        grid[crash2_idx][c] = 0
    moved = 0
    for c, lab in zip(cells, labels):
        if lab == "Crash 2":
            grid[crash2_idx][c] = 1
            moved += 1
        else:
            grid[crash1_idx][c] = 1
    return {"crash_centroid_to_c2": moved}


def _reclassify_crash_bleed(
    grid: list[list[int]],
    crash1_idx: int,
    crash2_idx: int,
    hh_open_idx: int,
    *,
    hh_source: str,
    snare_idx: int | None = None,
    cells_per_bar: int = 16,
) -> dict[str, int]:
    """Move stable offbeat ADTOF cymbal hits out of Crash 1.

    Two safety gates added after the fixture-overfit review:
      * odd-cell deletion only fires when the crash row is overwhelmingly
        even-aligned (odd ratio < HYBRID_ODD_DROP_MAX_RATIO) — a row with
        genuine 16th-note syncopated crashes keeps its odd hits;
      * the bar-position priors (HYBRID_*_CELLS sets) are 4/4 16-cell
        positions and stand down in any other meter.
    """
    crash1 = grid[crash1_idx]
    crash2 = grid[crash2_idx]
    hh_open = grid[hh_open_idx]
    sparse_crash = sum(1 for value in crash1 if value) < HYBRID_SPARSE_CRASH_MAX_CELLS
    outro_start = max(0, len(crash1) - HYBRID_SPARSE_CRASH_OUTRO_BARS * cells_per_bar)
    drop_odd = _row_odd_ratio(crash1) < HYBRID_ODD_DROP_MAX_RATIO
    four_four = cells_per_bar == 16
    odd_dropped = 0
    open_hat_moved = 0
    open_hat_duplicated = 0
    crash2_moved = 0
    outro_crash1_added = 0
    crash2_backbeat_bleed_dropped = 0

    for idx, value in enumerate(list(crash1)):
        if not value:
            continue
        if idx % 2 == 1:
            if drop_odd:
                crash1[idx] = 0
                odd_dropped += 1
            continue
        if (
            four_four
            and hh_source == "adtof"
            and idx % cells_per_bar in HYBRID_CRASH_OPEN_HH_CELLS
        ):
            crash1[idx] = 0
            hh_open[idx] = 1
            open_hat_moved += 1
            continue
        if (
            four_four
            and hh_source == "adtof"
            and not sparse_crash
            and idx % cells_per_bar in HYBRID_DENSE_CRASH_OPEN_HH_DUP_CELLS
        ):
            if not hh_open[idx]:
                open_hat_duplicated += 1
            hh_open[idx] = 1
        if four_four and (
            (
                sparse_crash
                and idx % cells_per_bar in HYBRID_SPARSE_CRASH2_CELLS
            ) or (
                hh_source == "jarredou"
                and idx % cells_per_bar not in HYBRID_JARREDOU_CRASH1_KEEP_CELLS
            )
        ):
            crash1[idx] = 0
            crash2[idx] = 1
            crash2_moved += 1
            if sparse_crash and idx >= outro_start and idx % cells_per_bar == 0:
                crash1[idx] = 1
                outro_crash1_added += 1

    if snare_idx is not None and four_four:
        snare = grid[snare_idx]
        for idx, value in enumerate(list(crash2)):
            if not value:
                continue
            if (
                idx % cells_per_bar == 12
                and idx < len(snare)
                and snare[idx]
                and idx < len(hh_open)
                and hh_open[idx]
            ):
                crash2[idx] = 0
                crash2_backbeat_bleed_dropped += 1

    return {
        "crash_odd_dropped": odd_dropped,
        "crash_open_hat_moved": open_hat_moved,
        "crash_open_hat_duplicated": open_hat_duplicated,
        "crash2_moved": crash2_moved,
        "outro_crash1_added": outro_crash1_added,
        "crash2_backbeat_bleed_dropped": crash2_backbeat_bleed_dropped,
    }


def _prune_open_hh_noise(
    grid: list[list[int]],
    hh_open_idx: int,
    *,
    hh_source: str,
    cells_per_bar: int = 16,
    hh_closed_idx: int | None = None,
    crash1_idx: int | None = None,
    crash2_idx: int | None = None,
    kick_idx: int | None = None,
    protected: set[int] | None = None,
) -> dict[str, int]:
    """Drop quantization and downbeat bleed from the open-hat row.

    Odd-cell deletion is density-gated: it only fires when the open-hat
    row is overwhelmingly even-aligned, so genuine 16th-note open-hat
    syncopation survives.
    """
    row = grid[hh_open_idx]
    jarredou_open_dominant = False
    if hh_source == "jarredou" and hh_closed_idx is not None:
        closed_count = sum(1 for value in grid[hh_closed_idx] if value)
        open_count = sum(1 for value in row if value)
        jarredou_open_dominant = (
            open_count >= HYBRID_JARREDOU_OPEN_DOMINANT_MIN_CELLS
            and open_count > closed_count * HYBRID_JARREDOU_OPEN_DOMINANT_RATIO
        )
    drop_odd = _row_odd_ratio(row) < HYBRID_ODD_DROP_MAX_RATIO
    odd_dropped = 0
    downbeat_dropped = 0
    crash_with_kick_dropped = 0
    jarredou_kick_dropped = 0
    for idx, value in enumerate(list(row)):
        if not value or (protected and idx in protected):
            continue
        if idx % 2 == 1:
            if drop_odd:
                row[idx] = 0
                odd_dropped += 1
            continue
        elif hh_source == "jarredou" and idx % cells_per_bar == 0:
            row[idx] = 0
            downbeat_dropped += 1
        elif (
            kick_idx is not None
            and idx < len(grid[kick_idx])
            and grid[kick_idx][idx]
            and (
                (
                    crash1_idx is not None
                    and idx < len(grid[crash1_idx])
                    and grid[crash1_idx][idx]
                )
                or (
                    crash2_idx is not None
                    and idx < len(grid[crash2_idx])
                    and grid[crash2_idx][idx]
                )
            )
        ):
            row[idx] = 0
            crash_with_kick_dropped += 1
        elif (
            jarredou_open_dominant
            and kick_idx is not None
            and idx < len(grid[kick_idx])
            and grid[kick_idx][idx]
        ):
            row[idx] = 0
            jarredou_kick_dropped += 1
    return {
        "hh_open_odd_dropped": odd_dropped,
        "hh_open_downbeat_dropped": downbeat_dropped,
        "hh_open_crash_kick_dropped": crash_with_kick_dropped,
        "hh_open_jarredou_kick_dropped": jarredou_kick_dropped,
    }


def _prune_closed_hh_noise(
    grid: list[list[int]],
    hh_closed_idx: int,
) -> dict[str, int]:
    """Drop isolated off-grid closed-hat hits left by HH splitting.

    A closed-hat on an odd cell (the off-beat 8th/16th) is only "isolated
    noise" if BOTH its immediate even neighbors AND its adjacent off-beat
    neighbors are silent. A run of odd-cell closed hats (straight 8th-note
    hi-hats landing on 1,5,7,9,11,13...) is a real groove, not noise — the
    previous check (even neighbors only) wiped those out entirely (Lies
    bar 9-16 lost all 6 closed hats even though ADTOF + Jarredou agreed).
    """
    row = grid[hh_closed_idx]
    isolated_odd_dropped = 0
    for idx in range(1, len(row), 2):
        if not row[idx]:
            continue
        # immediate even neighbors
        left = row[idx - 1] if idx - 1 >= 0 else 0
        right = row[idx + 1] if idx + 1 < len(row) else 0
        # adjacent off-beat (odd) neighbors — if present, this is a run
        odd_left = row[idx - 2] if idx - 2 >= 0 else 0
        odd_right = row[idx + 2] if idx + 2 < len(row) else 0
        if not left and not right and not odd_left and not odd_right:
            row[idx] = 0
            isolated_odd_dropped += 1
    return {"hh_closed_isolated_odd_dropped": isolated_odd_dropped}


def _suppress_fill_kick_bleed(
    grid: list[list[int]],
    kick_idx: int,
    snare_idx: int,
    tom3_idx: int,
) -> dict[str, int]:
    """Drop kick hits masked by simultaneous snare + floor-tom fills."""
    kick = grid[kick_idx]
    snare = grid[snare_idx]
    tom3 = grid[tom3_idx]
    dropped = 0
    for idx, value in enumerate(list(kick)):
        if (
            value
            and idx < len(snare)
            and snare[idx]
            and idx < len(tom3)
            and tom3[idx]
        ):
            kick[idx] = 0
            dropped += 1
    return {"kick_fill_bleed_dropped": dropped}


def _fill_open_hh_grid_gaps(
    grid: list[list[int]],
    open_idx: int,
    closed_idx: int,
    *,
    hh_source: str,
    supported: set[int],
    cells_per_bar: int = 16,
) -> dict[str, int]:
    """Fill stable offbeat open-hat holes for Jarredou-HH material."""
    # HYBRID_OPEN_HH_FILL_CELLS is a 4/4 16-cell position prior.
    if hh_source != "jarredou" or cells_per_bar != 16:
        return {"hh_open_filled": 0}

    open_cells = _active_cells(grid[open_idx])
    closed_cells = _active_cells(grid[closed_idx])
    row_len = len(grid[open_idx])
    additions: set[int] = set()
    for cell in range(row_len):
        if cell % cells_per_bar not in HYBRID_OPEN_HH_FILL_CELLS:
            continue
        if cell not in supported or cell - 4 not in open_cells or cell + 4 not in open_cells:
            continue
        if cell in open_cells or cell in closed_cells:
            continue
        neighbors = 0
        for delta in range(
            -HYBRID_OPEN_HH_FILL_WINDOW_CELLS,
            HYBRID_OPEN_HH_FILL_WINDOW_CELLS + 1,
            4,
        ):
            if delta == 0:
                continue
            other = cell + delta
            if 0 <= other < row_len and other in open_cells:
                neighbors += 1
        if neighbors >= HYBRID_OPEN_HH_FILL_MIN_NEIGHBORS:
            additions.add(cell)

    for cell in additions:
        grid[open_idx][cell] = 1
    return {"hh_open_filled": len(additions)}


def _count_midi_pitches(midi_path: str | Path, pitches: set[int]) -> dict[int, int]:
    import pretty_midi

    counts = {pitch: 0 for pitch in pitches}
    pm = pretty_midi.PrettyMIDI(str(midi_path))
    for inst in pm.instruments:
        for note in inst.notes:
            pitch = int(note.pitch)
            if pitch in counts:
                counts[pitch] += 1
    return counts


def _select_hybrid_adtof_thresholds(adtof_midi: str | Path) -> tuple[list[float], str | None]:
    """Pick a second-pass ADTOF snare threshold from the first-pass density.

    ADTOF's fixed snare threshold has opposite failure modes:
      * sparse snare relative to kick => missed backbeats / ghost notes
      * very dense snare relative to kick => bleed and over-firing

    The kick row is the most stable ADTOF output, so the snare/kick ratio
    is a useful song-level signal without depending on song names.
    """
    counts = _count_midi_pitches(adtof_midi, {35, 38})
    kick_count = counts.get(35, 0)
    snare_count = counts.get(38, 0)
    if kick_count <= 0:
        return list(TUNED_THRESHOLDS), None

    ratio = snare_count / kick_count
    thresholds = list(TUNED_THRESHOLDS)
    if ratio < HYBRID_SNARE_SPARSE_RATIO:
        thresholds[1] = HYBRID_SNARE_RECALL_THRESHOLD
        return thresholds, f"sparse snare/kick={ratio:.2f}"
    if ratio > HYBRID_SNARE_DENSE_RATIO:
        thresholds[1] = HYBRID_SNARE_PRECISION_THRESHOLD
        return thresholds, f"dense snare/kick={ratio:.2f}"
    if ratio > HYBRID_SNARE_BALANCED_RATIO:
        thresholds[1] = HYBRID_SNARE_BALANCED_THRESHOLD
        return thresholds, f"balanced snare/kick={ratio:.2f}"
    return thresholds, None


def _pick_hh_source(
    adtof_hh: set[int],
    jarredou_hh: set[int],
) -> tuple[set[int], str, float, float]:
    """Pick which model's HH onsets to trust + which decay threshold to use.

    Two independent decisions:

    1. **Which cell set?** Jaccard agreement. When ADTOF and Jarredou agree
       on most cells (Jaccard ≥ HYBRID_HH_DISAGREE_JACCARD) ADTOF wins by
       default — it's the more accurate baseline. When they disagree
       sharply, ADTOF is probably wrong about HH (this happens on songs
       with heavy ride / open-hat mixing) and Jarredou's drum-kit stem
       evidence is the safer bet.

    2. **Which decay threshold?** Applied SYMMETRICALLY to whichever set
       won step 1: when the winning source detected significantly more
       HH cells than the other (ratio > HYBRID_HH_DENSE_RATIO), use the
       low "open-friendly" threshold (0.35) so the decay analysis can
       split aggressive HH detections into open vs closed. When the two
       sources roughly agree on count, use the conservative high
       threshold (0.50) and keep most cells closed.

       The previous implementation only applied density-aware threshold
       selection on the ADTOF branch; the Jarredou branch always used
       the open-friendly threshold, which on Jaccard-disagree songs
       (21Guns, Jump) leaves no headroom for "the disagreement was
       because Jarredou hallucinated extra HHs". Symmetric application
       gives the open/closed F1 a real chance to climb on those songs.

    Returns (cells, source_name, threshold, jaccard).
    """
    union = adtof_hh | jarredou_hh
    jaccard = len(adtof_hh & jarredou_hh) / len(union) if union else 1.0

    if jaccard < HYBRID_HH_DISAGREE_JACCARD:
        cells, source, other = jarredou_hh, "jarredou", adtof_hh
    else:
        cells, source, other = adtof_hh, "adtof", jarredou_hh

    if source == "jarredou" and jaccard < HYBRID_HH_DISAGREE_JACCARD:
        # When ADTOF and the isolated HH stem sharply disagree, the
        # Jarredou path is usually carrying an open-hat / ride-heavy
        # passage. A conservative split turns those sustained hats into
        # false closed-hat hits, so bias the decay classifier toward open.
        threshold = HYBRID_HH_JARREDOU_OPEN_THRESHOLD
    else:
        threshold = (
            HYBRID_HH_OPEN_THRESHOLD
            if len(cells) > len(other) * HYBRID_HH_DENSE_RATIO
            else HYBRID_HH_CLOSED_THRESHOLD
        )
    return cells, source, threshold, jaccard


def _hat_review_bars(adtof, jarredou, cells_per_bar):
    """Flag the start of substantial density disagreements, once per passage."""
    starts = []
    previous = False
    for first in range(0, max(adtof | jarredou, default=-1) + 1, cells_per_bar):
        cells = set(range(first, first + cells_per_bar))
        low, high = sorted((len(adtof & cells), len(jarredou & cells)))
        differs = high >= cells_per_bar / 2 and high >= 4 * low
        if differs and not previous:
            starts.append(first // cells_per_bar + 1)
        previous = differs
    return starts


def _local_hat_cells(adtof, jarredou, *, cells_per_bar):
    """Preserve regular faster phrases the stem detector cannot separate.

    In ambiguous bars keep the song-level routing. Override it only for
    observed runs, never generate notes from an expected subdivision.
    """
    primary, _, _, _ = _pick_hh_source(adtof, jarredou)
    if not jarredou:
        return set(adtof), set()
    selected, protected = set(primary), set()
    for start in range(0, max(adtof | jarredou) + 1, cells_per_bar):
        bar = set(range(start, start + cells_per_bar))
        a, j = adtof & bar, jarredou & bar
        # Short inter-onset intervals are easy to lose when a stem detector
        # enforces a minimum gap. Demand both density and adjacent attacks.
        dense = len(a) >= 0.7 * cells_per_bar and sum(c + 1 in a for c in a) >= cells_per_bar / 2
        if dense and len(a) > len(j):
            selected.difference_update(bar)
            selected.update(a)
            protected.update(a)
        elif len(j) >= 3 and len(a) <= 1 and sum(c + 4 in j for c in j) >= 2:
            selected.difference_update(bar)
            selected.update(j)
    return selected, protected


def _apply_hybrid_corrections(
    grid: list[list[int]],
    hybrid_aux: dict,
    jarredou_grid: list[list[int]],
    *,
    bpm: float,
    bars: int,
    first_downbeat_sec: float,
    numerator: int,
    forward_downbeats: list[float] | None = None,
    cell_times_sec: list[float] | None = None,
    hat_evidence=None,
) -> dict:
    """Mutate `grid` in place with hybrid ADTOF + Jarredou refinements.

    Two refinement passes, both gated by simple density / Jaccard rules
    (no song-name special cases):

      * **Snare**: keep ADTOF's row. The per-stem snare detector has
        higher recall but consistently over-fires on these fixtures;
        ADTOF is the more precise backbone for exact-grid F1.
      * **Hi-Hat open/closed**: pick the cell source via Jaccard
        (see `_pick_hh_source`), then split open vs closed by
        analysing the Jarredou HH stem's loudness decay around each
        cell time.

    Returns a diagnostic dict for `_meta.hybrid` in the output payload.
    The caller also gets a clear `[hybrid] …` line printed for terminal
    debugging.
    """
    from .drum_mapping import drummer_index

    # All position-based cleanup below must use the song's REAL bar length;
    # the 4/4-specific cell-set priors additionally stand down when it isn't 16.
    cells_per_bar = numerator * 4

    # --- Snare pass --------------------------------------------------
    snare_idx = drummer_index("Snare")
    adtof_snare = _active_cells(grid[snare_idx])
    jarredou_snare = _active_cells(jarredou_grid[snare_idx])
    snare_source = "adtof"
    snare_edge_flams_dropped = 0
    if str(hybrid_aux.get("adtof_threshold_reason") or "").startswith("dense"):
        snare_edge_flams_dropped = _prune_dense_snare_edge_flams(
            grid, snare_idx, cells_per_bar=cells_per_bar
        )
        adtof_snare = _active_cells(grid[snare_idx])

    # --- Hi-Hat pass -------------------------------------------------
    hh_open_idx = drummer_index("Hi-Hat Open")
    hh_closed_idx = drummer_index("Hi-Hat Closed")
    adtof_hh = _active_cells(grid[hh_open_idx]) | _active_cells(grid[hh_closed_idx])
    jarredou_hh = (
        _active_cells(jarredou_grid[hh_open_idx])
        | _active_cells(jarredou_grid[hh_closed_idx])
    )

    _, hh_source, hh_threshold, hh_jaccard = _pick_hh_source(
        adtof_hh, jarredou_hh
    )

    hh_cells, protected = _local_hat_cells(adtof_hh, jarredou_hh, cells_per_bar=cells_per_bar)
    # Interpolate only within a run, with stem/activation corroboration.
    # Never extend a pattern through a break or a tom/cymbal transition.
    supported = adtof_hh | jarredou_hh
    if hat_evidence is not None:
        supported.update(c for c, score in enumerate(hat_evidence) if score >= TUNED_THRESHOLDS[3])
    for drum in ("Tom 1", "Tom 2", "Tom 3", "Crash 1", "Crash 2", "Ride"):
        supported.difference_update(_active_cells(grid[drummer_index(drum)]))

    cell_times_sec = cell_times_sec or build_cell_times(
        bpm=bpm,
        bars=bars,
        first_downbeat_sec=first_downbeat_sec,
        time_signature_numerator=numerator,
        downbeats_sec=forward_downbeats,
    )
    hh_diag = split_hh_cells_by_stem_decay(
        hybrid_aux["hh_stem"],
        cell_times_sec,
        hh_cells,
        threshold=hh_threshold,
        dense_cells=protected,
    )
    _replace_row_from_cells(grid, hh_open_idx, hh_diag["open_cells"])
    _replace_row_from_cells(grid, hh_closed_idx, hh_diag["closed_cells"])
    hh_closed_filled = 0
    if hh_source == "adtof":
        fill_neighbors = (
            HYBRID_HH_FILL_DENSE_MIN_NEIGHBORS
            if len(hh_cells) > len(jarredou_hh) * HYBRID_HH_DENSE_RATIO
            else HYBRID_HH_FILL_STABLE_MIN_NEIGHBORS
        )
        hh_closed_filled = _fill_closed_hh_grid_gaps(
            grid,
            hh_closed_idx,
            hh_open_idx,
            min_neighbors=fill_neighbors,
            supported=supported,
        )

    # --- Tom / cymbal bleed cleanup --------------------------------
    tom_cleanup = _suppress_tom_bleed(
        grid,
        drummer_index("Tom 1"),
        snare_idx,
        drummer_index("Tom 3"),
        cells_per_bar=cells_per_bar,
        tom_stem_path=hybrid_aux.get("toms_stem"),
        cell_times_sec=cell_times_sec,
        enable_dense_floor_move=hh_source == "jarredou",
    )
    crash_cleanup = _reclassify_crash_bleed(
        grid,
        drummer_index("Crash 1"),
        drummer_index("Crash 2"),
        hh_open_idx,
        hh_source=hh_source,
        snare_idx=snare_idx,
        cells_per_bar=cells_per_bar,
    )
    # NOTE: tried wiring _split_crash_by_centroid here (both unconditional
    # and gated on an empty Crash 2). Unconditional regressed Faint
    # (single-crash fallback wiped its correct Crash 2); the gated version
    # left Faint intact but didn't recover 21Guns either — in the pipeline
    # context split_crash_onsets falls back to single-crash (centroid
    # spread < 35%). Needs a per-song centroid threshold, not a median.
    # Helper kept above for that future work; not in the default path.
    #
    # DRUMMER_CRASH_SPLIT=1 opts into the adaptive 2-means split
    # (split_crash_onsets_adaptive): when the post-heuristic Crash 2 is
    # near-empty but the crash stem's onset centroids are genuinely
    # bimodal, re-label the crash cells by cluster instead of leaving
    # everything in Crash 1. Gated on bimodality so single-crash songs
    # (Faint) are untouched.
    import os as _os
    if _os.environ.get("DRUMMER_CRASH_SPLIT") == "1" and hybrid_aux.get("crash_stem"):
        c1_idx = drummer_index("Crash 1")
        c2_idx = drummer_index("Crash 2")
        c1_cells = _active_cells(grid[c1_idx])
        c2_cells = _active_cells(grid[c2_idx])
        if len(c2_cells) < 0.15 * max(1, len(c1_cells)):
            from .disambiguate_cymbals import split_crash_onsets_adaptive
            all_cells = sorted(c1_cells | c2_cells)
            times = [cell_times_sec[c] for c in all_cells if c < len(cell_times_sec)]
            if len(times) == len(all_cells) and len(all_cells) >= 3:
                labels, cdiag = split_crash_onsets_adaptive(
                    hybrid_aux["crash_stem"], times
                )
                if cdiag.get("mode") == "split":
                    for c in all_cells:
                        grid[c1_idx][c] = 0
                        grid[c2_idx][c] = 0
                    moved = 0
                    for c, lab in zip(all_cells, labels):
                        if lab == "Crash 2":
                            grid[c2_idx][c] = 1
                            moved += 1
                        else:
                            grid[c1_idx][c] = 1
                    print(f"[hybrid] adaptive crash split: {cdiag}, moved {moved} → Crash 2")
    open_hh_cleanup = _prune_open_hh_noise(
        grid,
        hh_open_idx,
        hh_source=hh_source,
        cells_per_bar=cells_per_bar,
        hh_closed_idx=hh_closed_idx,
        crash1_idx=drummer_index("Crash 1"),
        crash2_idx=drummer_index("Crash 2"),
        kick_idx=drummer_index("Kick"),
        protected=protected,
    )
    open_hh_fill = _fill_open_hh_grid_gaps(
        grid,
        hh_open_idx,
        hh_closed_idx,
        supported=supported,
        hh_source=hh_source,
        cells_per_bar=cells_per_bar,
    )
    closed_hh_cleanup = _prune_closed_hh_noise(grid, hh_closed_idx)
    kick_cleanup = _suppress_fill_kick_bleed(
        grid,
        drummer_index("Kick"),
        snare_idx,
        drummer_index("Tom 3"),
    )

    diag = {
        "snare_source": snare_source,
        "adtof_snare_cells": len(adtof_snare),
        "jarredou_snare_cells": len(jarredou_snare),
        "snare_edge_flams_dropped": snare_edge_flams_dropped,
        "hh_source": hh_source,
        "hh_dense_protected": len(protected),
        "review_bars": _hat_review_bars(adtof_hh, jarredou_hh, cells_per_bar),
        "hh_jaccard": round(hh_jaccard, 3),
        "adtof_hh_cells": len(adtof_hh),
        "jarredou_hh_cells": len(jarredou_hh),
        "hh_open_cells": len(_active_cells(grid[hh_open_idx])),
        "hh_closed_cells": len(_active_cells(grid[hh_closed_idx])),
        "hh_closed_filled": hh_closed_filled,
        "hh_threshold": hh_diag["threshold"],
        "hh_ratio_median": round(hh_diag["ratio_median"], 3),
        "adtof_threshold_reason": hybrid_aux.get("adtof_threshold_reason"),
        "adtof_snare_threshold": hybrid_aux.get("adtof_snare_threshold"),
        **tom_cleanup,
        **crash_cleanup,
        **open_hh_cleanup,
        **open_hh_fill,
        **closed_hh_cleanup,
        **kick_cleanup,
    }
    print(
        "[hybrid] "
        f"snare={snare_source} ({len(adtof_snare)}→{len(jarredou_snare)}), "
        f"hh={hh_source} jaccard={hh_jaccard:.3f} "
        f"open={len(_active_cells(grid[hh_open_idx]))} "
        f"closed={len(_active_cells(grid[hh_closed_idx]))} "
        f"thr={hh_diag['threshold']} "
        f"snare_pruned={snare_edge_flams_dropped} hh_filled={hh_closed_filled} "
        f"tom_shadow={tom_cleanup['tom_snare_shadow_dropped']} "
        f"tom_floor={tom_cleanup['tom_floor_moved']} "
        f"tom_energy={tom_cleanup['tom_low_energy_dropped']} "
        f"crash_odd={crash_cleanup['crash_odd_dropped']} "
        f"crash_to_hho={crash_cleanup['crash_open_hat_moved']} "
        f"crash_dup_hho={crash_cleanup['crash_open_hat_duplicated']} "
        f"crash2={crash_cleanup['crash2_moved']} "
        f"outro_c1={crash_cleanup['outro_crash1_added']} "
        f"crash2_backbeat={crash_cleanup['crash2_backbeat_bleed_dropped']} "
        f"hho_odd={open_hh_cleanup['hh_open_odd_dropped']} "
        f"hho_down={open_hh_cleanup['hh_open_downbeat_dropped']} "
        f"hho_crash_kick={open_hh_cleanup['hh_open_crash_kick_dropped']} "
        f"hho_jarr_kick={open_hh_cleanup['hh_open_jarredou_kick_dropped']} "
        f"hho_fill={open_hh_fill['hh_open_filled']} "
        f"hhc_iso_odd={closed_hh_cleanup['hh_closed_isolated_odd_dropped']} "
        f"kick_fill={kick_cleanup['kick_fill_bleed_dropped']}"
    )
    return diag


def _compute_bar_bpm_overrides(
    bar_starts: list[float],
    bars: int,
    numerator: int,
    base_bpm: float,
    *,
    max_local_deviation_ratio: float = 0.18,
    min_emit_deviation_bpm: float = 4.0,
    min_emit_deviation_ratio: float = 0.04,
    min_run_bars: int = 4,
) -> dict[int, int]:
    """Compute a sparse {bar_index: bpm} map for bars whose tempo
    diverges from `base_bpm` (after smoothing + outlier rejection).

    Steps:
      1. Per-bar raw BPM from downbeat-to-downbeat duration.
      2. Reject single-bar outliers against a LOCAL (±3 bar) median —
         these are almost always caused by beat_this dropping/adding a
         downbeat, producing absurd readings like 42 or 158. A local
         baseline (rather than a global ±N BPM clamp on `base_bpm`)
         lets genuine section-level tempo changes through: a song that
         moves 72 → 144 between sections shifts its local median with
         it, while a lone spike still gets rejected.
      3. 3-bar centered median smoothing to absorb residual jitter.
      4. Suppress ±1 BPM tracker jitter. Emit only bars that deviate
         materially from the base tempo and persist for at least a short
         run, which keeps constant-tempo songs from inheriting beat_this
         downbeat noise while preserving real section-level tempo moves.

    Index is 0-based to match Drummer's `Pattern.barBpmOverrides` schema.
    """
    if not bar_starts or len(bar_starts) < 2 or bars <= 0 or numerator <= 0:
        return {}

    rounded_base = int(round(base_bpm))
    # `bar_starts` are the robust, audio-anchored bar boundaries that ALSO
    # build the grid (build_bar_starts). Deriving per-bar bpm from them —
    # rather than from raw beat_this downbeat intervals — keeps the playback
    # tempo consistent with the grid and free of the missed/extra-downbeat
    # spikes (40 / 158 bpm) that plagued the raw-interval estimate.
    n = min(bars, len(bar_starts) - 1)
    measured: list[float | None] = [None] * n
    for i in range(n):
        bar_dur = bar_starts[i + 1] - bar_starts[i]
        if bar_dur <= 0:
            continue
        per_bar_bpm = 60.0 * numerator / bar_dur
        if per_bar_bpm < 40 or per_bar_bpm > 240:
            continue
        measured[i] = per_bar_bpm

    # Local-median outlier rejection (step 2).
    raw: list[float | None] = [None] * n
    for i in range(n):
        if measured[i] is None:
            continue
        window = [
            measured[j]
            for j in range(max(0, i - 3), min(n, i + 4))
            if measured[j] is not None
        ]
        med = sorted(window)[len(window) // 2]
        if med > 0 and abs(measured[i] - med) <= max_local_deviation_ratio * med:
            raw[i] = measured[i]

    # 3-bar centered median smoothing — removes single-bar spikes
    # without erasing genuine 2+ bar tempo shifts (most ritardandos
    # and chorus pushes span at least 2 bars).
    smoothed: list[float | None] = [None] * n
    for i in range(n):
        window = [raw[j] for j in (i - 1, i, i + 1) if 0 <= j < n and raw[j] is not None]
        if not window:
            continue
        smoothed[i] = sorted(window)[len(window) // 2]

    material_deviation = max(
        min_emit_deviation_bpm,
        abs(base_bpm) * min_emit_deviation_ratio,
    )
    candidates: dict[int, int] = {}
    for i, b in enumerate(smoothed):
        if b is None:
            continue
        rounded = int(round(b))
        if rounded != rounded_base and abs(b - base_bpm) >= material_deviation:
            candidates[i] = rounded

    if min_run_bars <= 1 or not candidates:
        return candidates

    out: dict[int, int] = {}
    run: list[int] = []
    last_sign = 0
    for idx in sorted(candidates):
        sign = 1 if candidates[idx] > rounded_base else -1
        if run and (idx != run[-1] + 1 or sign != last_sign):
            if len(run) >= min_run_bars:
                out.update((j, candidates[j]) for j in run)
            run = []
        run.append(idx)
        last_sign = sign
    if len(run) >= min_run_bars:
        out.update((j, candidates[j]) for j in run)
    return out


def _select_pattern_start(
    *,
    stable_downbeats: list[float],
    any_onsets: list[float],
    kick_onsets: list[float],
    bar_duration_sec: float,
    boundary_tolerance_sec: float = 0.08,
) -> float:
    """Choose the first stable bar containing a detected drum hit.

    A real intro crash or hi-hat is part of the chart even when the first kick
    arrives several bars later.  Assign attacks within a small tolerance before
    a downbeat to that next bar, so an onset exactly on the following downbeat
    cannot make the preceding empty bar look active.
    """
    stable = sorted(float(value) for value in stable_downbeats)
    onsets = sorted(float(value) for value in any_onsets)
    kicks = sorted(float(value) for value in kick_onsets)

    for index, downbeat in enumerate(stable):
        nominal_end = downbeat + bar_duration_sec
        if index + 1 < len(stable):
            next_downbeat = stable[index + 1]
            if next_downbeat <= downbeat + bar_duration_sec * 1.5:
                nominal_end = next_downbeat
        start = downbeat - boundary_tolerance_sec
        end = nominal_end - boundary_tolerance_sec
        if any(start <= onset < end for onset in onsets):
            return downbeat

    anchor = kicks[0] if kicks else (onsets[0] if onsets else 0.0)
    if not stable:
        return anchor

    half_bar = bar_duration_sec / 2 + 0.1
    candidates = [downbeat for downbeat in stable if abs(downbeat - anchor) <= half_bar]
    return min(candidates) if candidates else stable[0]


def _select_song_start(
    *,
    stable_downbeats: list[float],
    bar_duration_sec: float,
    boundary_tolerance_sec: float = 0.08,
) -> float:
    """Preserve full-bar rests before the first detected drum event.

    Beat trackers commonly start their stable downbeat chain several bars into
    an intro.  Keep its musical phase, but extrapolate it backwards until the
    first bar begins as close to the audio's start as possible.
    """
    stable = sorted(float(value) for value in stable_downbeats)
    if not stable or bar_duration_sec <= 0:
        return 0.0
    first = stable[0]
    bars_back = max(
        0,
        int((first + boundary_tolerance_sec) // bar_duration_sec),
    )
    return round(max(0.0, first - bars_back * bar_duration_sec), 6)


def _finish_grid(grid, evidence, events, clock, transcriber, *, recovery_mask=None):
    """Run the release finish on one independent grid. Masks are for review only."""
    from .drum_mapping import DRUMMER_DRUM_ORDER

    diag = {}
    if evidence:
        from .acoustic import acoustic_recheck
        grid, recheck = acoustic_recheck(grid, DRUMMER_DRUM_ORDER, evidence, recovery_mask=recovery_mask)
        diag.update(recheck)
        if recovery_mask is None:
            print(f"[3/3] acoustic recheck: +{recheck['acoustic_recovered']} recovered, "
                  f"-{recheck['acoustic_dropped']} dropped (kick/snare)")

    if os.environ.get("DRUMMER_EIGHTH_SNAP") == "1":
        snap = _snap_eighth_dominant_drums(grid, cells_per_bar=clock.numerator * 4)
        diag.update(snap)
        if recovery_mask is None:
            print(f"[3/3] 8th-snap: {snap['eighth_snap_moved']} hits on "
                  f"{snap['eighth_snap_rows']} rows snapped to 8th grid")

    if transcriber == "hybrid":
        from .consensus import safe_consensus_arrangement
        out, consensus = safe_consensus_arrangement(
            {"grid": grid, "drums": DRUMMER_DRUM_ORDER, "bars": len(clock.starts) - 1},
            evidence=evidence, recovery_mask=recovery_mask,
        )
        grid = out["grid"]
        diag["structural_consensus"] = consensus
        if recovery_mask is None:
            print(f"[3/3] structural consensus: {'applied' if consensus['applied'] else 'skipped'} "
                  f"(auto={consensus.get('automatic', 0)}, contested={consensus.get('contested', 0)})")

    tuplets = refine_subdivisions(grid, events, clock)
    return grid, tuplets, diag


def run_pipeline(
    audio_path: str | Path,
    grid_out: str | Path,
    *,
    skip_separation: bool = False,
    transcriber: str = "adtof",
    workdir: str | Path | None = None,
    progress_cb=None,
    trim_to_drums: bool = False,
) -> dict:
    """Run the full pipeline.

    Args:
        transcriber: "adtof"      — ADTOF Frame-RNN (5 classes, K/S/H/T/Crash+Ride)
                     "jarredou"   — MDX23C drum kit split + librosa onset (6 classes)
                     "mt3"        — Google Magenta MT3 via mt3-infer mr_mt3 backend
                                    (14+ GM drum classes; CUDA required — see
                                    docs/WINDOWS-SETUP.md). HH disambiguation is
                                    skipped because MT3 emits 42/46 directly.
                     "hybrid"     — ADTOF primary + Jarredou stem evidence for
                                    dense snare and hi-hat open/closed routing.
                     "stem-first" — Jarredou 6-stem split + per-stem onset detection
                                    + within-stem audio-physics disambiguation
                                    (Tom 1/2/3 via spectral centroid, Crash 1/2
                                    via spectral centroid, HH Open/Closed via the
                                    existing decay-ratio rewrite). Best per-drum
                                    classification when stem separation is clean.
                     "auto"       — inspect the drum stem and pick automatically
                                    (never selects mt3; mt3 is always opt-in)
        workdir: where to place intermediate stems/midi/beats (defaults to repo OUTPUTS)
        progress_cb: optional callable(phase, progress) for progress events
    """
    audio_path = Path(audio_path).resolve()
    song = audio_path.stem
    grid_out = Path(grid_out).resolve()
    outputs = Path(workdir).resolve() if workdir else DEFAULT_OUTPUTS

    def _emit(phase: str, progress: float) -> None:
        if progress_cb is not None:
            try:
                progress_cb(phase, progress)
            except Exception:
                pass

    stems_dir = outputs / "stems" / song
    drums_wav = stems_dir / "drums.wav"
    no_drums_wav = stems_dir / "no_drums.wav"
    beats_json = outputs / "beats" / f"{song}.json"
    drum_kit_dir = outputs / "stems" / song / "drum_kit"
    (outputs / "midi").mkdir(parents=True, exist_ok=True)
    beats_json.parent.mkdir(parents=True, exist_ok=True)

    timings: dict[str, float] = {}
    routing: dict | None = None

    # 1) Drum source separation (saves both drums.wav and no_drums.wav in one pass)
    t0 = time.time()
    _emit("separating", 0.0)
    if skip_separation and drums_wav.exists():
        print(f"[1/3] reuse existing drums.wav at {drums_wav}")
    else:
        print(f"[1/3] Demucs separating drums from {audio_path.name} ...")
        if os.environ.get("DRUMAIO_ADT_SAFE") == "1":
            # Restarted by the shell after an out-of-memory kill: bound the peak to one chunk.
            print("  memory-safe mode requested by the shell")
            separate_drums(audio_path, drums_wav, safe=True, no_drums_output_path=no_drums_wav)
        else:
            separate_drums(audio_path, drums_wav, no_drums_output_path=no_drums_wav)
    _emit("separating", 1.0)
    timings["separate"] = round(time.time() - t0, 2)

    # Auto-route to the better transcriber based on kick-band density.
    if transcriber == "auto":
        decision = route_transcriber(drums_wav)
        routing = decision.as_dict()
        print(
            f"[router] kick density p95={decision.p95_density} "
            f"(threshold={decision.threshold if hasattr(decision, 'threshold') else 6}) "
            f"-> using {decision.transcriber}"
        )
        transcriber = decision.transcriber

    suffix = "" if transcriber == "adtof" else f".{transcriber}"
    midi_out = outputs / "midi" / f"{song}{suffix}.mid"
    hybrid_aux: dict | None = None

    # 2a) Beat / downbeat tracking on the DRUM STEM (cleaner pulse than full mix —
    # avoids beat_this latching onto intro decoration before drums kick in)
    t0 = time.time()
    _emit("detecting-beats", 0.0)
    print(f"[2a/3] beat_this tracking beats on drum stem ...")
    beats = track_beats(drums_wav, beats_json)
    _emit("detecting-beats", 1.0)
    timings["beats"] = round(time.time() - t0, 2)

    # 2b) Drum transcription
    t0 = time.time()
    _emit("classifying", 0.0)
    if transcriber == "adtof":
        print(f"[2b/3] ADTOF transcribing drums to MIDI ...")
        transcribe_drum_stem(drums_wav, midi_out)
        # ADTOF emits a single "HH" class; split into open/closed via
        # high-band sustain analysis on the drum stem.
        hh_diag = rewrite_midi_hh(midi_out, drums_wav)
        print(
            f"[2b/3] hi-hat disambiguation: {hh_diag['promoted_to_open']} open / "
            f"{hh_diag['kept_closed']} closed / {hh_diag.get('dropped', 0)} dropped "
            f"(total {hh_diag['hh_total']}, thr={hh_diag['threshold']})"
        )
    elif transcriber == "jarredou":
        print(f"[2b/3] Jarredou splitting drum kit into 6 stems ...")
        stem_paths = _separate_drum_kit_cached(
            drums_wav, drum_kit_dir, skip_separation=skip_separation
        )
        print(f"  per-stem librosa onset detection -> MIDI ...")
        transcribe_from_stems(stem_paths, midi_out)
    elif transcriber == "hybrid":
        print(f"[2b/3] Hybrid transcribing: ADTOF primary + Jarredou drum-kit stems ...")
        adtof_midi = outputs / "midi" / f"{song}.hybrid.adtof.mid"
        jarredou_midi = outputs / "midi" / f"{song}.hybrid.jarredou.mid"
        transcribe_drum_stem(drums_wav, adtof_midi)
        hybrid_thresholds, hybrid_threshold_reason = _select_hybrid_adtof_thresholds(
            adtof_midi
        )
        if hybrid_threshold_reason is not None:
            print(
                "[hybrid] re-running ADTOF with adaptive snare threshold: "
                f"{hybrid_threshold_reason}, snare_threshold={hybrid_thresholds[1]}"
            )
            transcribe_drum_stem(
                drums_wav,
                adtof_midi,
                thresholds=hybrid_thresholds,
            )

        stem_paths = _separate_drum_kit_cached(
            drums_wav, drum_kit_dir, skip_separation=skip_separation
        )

        # The hybrid path uses a stricter HH onset detector than the standalone
        # Jarredou path; it trades some recall for much better precision on
        # dense cymbal sections, then combines that with ADTOF when they agree.
        transcribe_from_stems(
            stem_paths,
            jarredou_midi,
            deltas={"hh": 0.12},
            min_gaps={"hh": 0.15},
        )
        midi_out = adtof_midi
        hybrid_aux = {
            "jarredou_midi": jarredou_midi,
            "hh_stem": stem_paths["hh"],
            "toms_stem": stem_paths["toms"],
            "crash_stem": stem_paths["crash"],
            "adtof_threshold_reason": hybrid_threshold_reason,
            "adtof_snare_threshold": hybrid_thresholds[1],
        }
    elif transcriber == "mt3":
        # MT3 via mt3-infer. Requires CUDA — the helper raises with a
        # clear error if no GPU is available. We skip the ADTOF-style HH
        # disambiguation because MT3 emits GM 42 and 46 (closed / open)
        # as distinct pitches directly.
        #
        # Backend is selectable via DRUMMER_MT3_MODEL so the stronger
        # backends can be A/B tested on the CUDA box without code edits:
        #   * mr_mt3      (default) — fastest, but on the committed
        #                  fixtures it OVER-detects ~2x and emits noise
        #                  pitches (60-82) with no velocity info → weak
        #                  for drums (allActive ~0.14-0.22).
        #   * mt3_pytorch — official Magenta MT3 baseline (slower).
        #   * yourmt3     — multi-task, typically the strongest; note the
        #                  cache_position bug on transformers 4.57.
        import os as _os
        from .transcribe_mt3 import transcribe_drum_stem as transcribe_mt3
        mt3_model = _os.environ.get("DRUMMER_MT3_MODEL", "mr_mt3")
        print(f"[2b/3] MT3 ({mt3_model}) transcribing drums to MIDI ...")
        transcribe_mt3(drums_wav, midi_out, model=mt3_model)
    elif transcriber == "stem-first":
        # Jarredou per-stem onset detection + within-stem audio-physics
        # disambiguation for Tom 1/2/3 (spectral-centroid tercile on
        # toms.wav) and Crash 1/2 (spectral-centroid median on
        # crash.wav). Followed by an HH decay rewrite against the
        # isolated hh.wav stem, so ride/crash/snare high-frequency tails
        # do not bias the open/closed split. This gives the
        # quantizer layer the full GM pitch range without
        # requiring CUDA (MT3) or the ADTOF 5-class collapse.
        from .transcribe_stem_first import transcribe_stem_first

        print(f"[2b/3] stem-first: Jarredou 6-stem split + per-stem onset ...")
        stem_paths = _separate_drum_kit_cached(
            drums_wav, drum_kit_dir, skip_separation=skip_separation
        )
        transcribe_stem_first(stem_paths, midi_out)
        # Run the hh decay-split rewrite — promotes sustained hh hits
        # from 42 to 46 (Open). The stem-first emitter leaves all hh
        # onsets at 42; this is where they get the open/closed split.
        hh_diag = rewrite_midi_hh(
            midi_out,
            stem_paths["hh"],
            threshold=STEM_FIRST_HH_DECAY_THRESHOLD,
        )
        print(
            f"[2b/3] hi-hat disambiguation: {hh_diag['promoted_to_open']} open / "
            f"{hh_diag['kept_closed']} closed / {hh_diag.get('dropped', 0)} dropped"
        )
    else:
        raise ValueError(f"unknown transcriber: {transcriber}")
    _emit("classifying", 1.0)
    timings["transcribe"] = round(time.time() - t0, 2)

    # 3) Pick a robust pattern start. Stable beat_this downbeats reject the
    # half-bar phantom chains seen in some intros. By default retain complete
    # silent/arrangement bars back to the song beginning. The workbench's
    # optional trim mode instead starts at the first bar with a detected drum
    # hit (including a real crash/hat before the first kick, as in Funny).
    import pretty_midi
    pm = pretty_midi.PrettyMIDI(str(midi_out))
    kick_onsets = sorted(
        n.start for inst in pm.instruments for n in inst.notes if int(n.pitch) == 35
    )
    any_onsets = sorted(n.start for inst in pm.instruments for n in inst.notes)
    bpm = beats["bpm"] if beats["bpm"] > 0 else 120.0
    numerator = beats["time_signature_numerator"] or 4
    bar_dur_sec = (60.0 / bpm) * numerator

    if beats["downbeats"]:
        downs = list(beats["downbeats"])
        # Filter out "phantom" downbeats — beat_this often emits half-bar-spaced
        # downbeats during intros (Jump: 1.92, 2.8, 3.66, 4.52 are all reported
        # as downbeats, but really 5.4 is the song's first bar). A real downbeat
        # has its IMMEDIATE neighbor at ~bar_dur away (not just *some* neighbor
        # 2 positions over — that lets phantom chains pass).
        stable: list[float] = []
        for i, d in enumerate(downs):
            ok = False
            for j in (i - 1, i + 1):
                if 0 <= j < len(downs):
                    gap = abs(downs[j] - d)
                    if abs(gap - bar_dur_sec) <= 0.3 * bar_dur_sec:
                        ok = True
                        break
            if ok:
                stable.append(d)
        if not stable:
            stable = downs

        if trim_to_drums:
            first_downbeat_sec = _select_pattern_start(
                stable_downbeats=stable,
                any_onsets=any_onsets,
                kick_onsets=kick_onsets,
                bar_duration_sec=bar_dur_sec,
            )
        else:
            first_downbeat_sec = _select_song_start(
                stable_downbeats=stable,
                bar_duration_sec=bar_dur_sec,
            )
    else:
        stable = []
        first_downbeat_sec = (
            _select_pattern_start(
                stable_downbeats=stable,
                any_onsets=any_onsets,
                kick_onsets=kick_onsets,
                bar_duration_sec=bar_dur_sec,
            )
            if trim_to_drums
            else 0.0
        )

    # Refine BPM from beats inside the active drum range using the same
    # mode-anchored approach as track_beats (median + ±20% inlier mean).
    active_beats = [b for b in beats["beats"] if first_downbeat_sec - 0.5 <= b]
    if len(active_beats) > 6:
        diffs = sorted(
            active_beats[i + 1] - active_beats[i] for i in range(len(active_beats) - 1)
        )
        med = diffs[len(diffs) // 2] if diffs else 0.0
        if med > 0:
            inliers = [d for d in diffs if abs(d - med) <= 0.2 * med]
            avg_ibi = sum(inliers) / len(inliers) if inliers else med
            if avg_ibi > 0:
                bpm = 60.0 / avg_ibi
    bar_dur_sec = (60.0 / bpm) * numerator

    kick_all_onsets = sorted(
        n.start for inst in pm.instruments for n in inst.notes if int(n.pitch) in (35, 36)
    )
    snare_all_onsets = sorted(
        n.start for inst in pm.instruments for n in inst.notes if int(n.pitch) in (38, 40)
    )
    crash_all_onsets = sorted(
        n.start for inst in pm.instruments for n in inst.notes if int(n.pitch) in (49, 52, 55, 57)
    )
    tom_all_onsets = sorted(
        n.start for inst in pm.instruments for n in inst.notes if int(n.pitch) in (41, 43, 45, 47, 48, 50)
    )
    first_downbeat_sec, _, bar_phase_shift_beats = _maybe_fix_bar_phase(
        kick_all_onsets,
        snare_all_onsets,
        first_downbeat_sec,
        stable,
        bar_dur_sec,
        numerator=numerator,
        crash_onsets=crash_all_onsets,
        tom_onsets=tom_all_onsets,
    )
    half_bar_phase_fixed = bar_phase_shift_beats != 0
    if bar_phase_shift_beats:
        print(
            f"[3/3] phase-fix: detected inverted 4/4 phase (+{bar_phase_shift_beats} beat); "
            f"first_downbeat -> {first_downbeat_sec:.3f}s"
        )

    # Pick the GM-pitch → Drummer-slot map matching the transcriber.
    # MT3 emits ~14 distinct drum pitches; ADTOF/Jarredou emit a 5-class
    # GM subset. Without this branch MT3's tom/ride/splash pitches would
    # be silently dropped by `build_grid_from_midi`.
    if transcriber == "mt3":
        pitch_map = MT3_PITCH_TO_DRUMMER
    elif transcriber == "stem-first":
        pitch_map = STEM_FIRST_PITCH_TO_DRUMMER
    else:
        pitch_map = None

    _emit("quantizing", 0.0)
    mapping = pitch_map if pitch_map is not None else ADTOF_PITCH_TO_DRUMMER
    events = sorted((float(n.start), mapping[n.pitch]) for inst in pm.instruments
                    for n in inst.notes if n.pitch in mapping)
    # Tracker downbeats are hypotheses only. Serialize tempo and phase first,
    # then use the exact same attack times for both models and the kit stems.
    shift_sec = bar_phase_shift_beats * 60 / bpm
    clock = resolve_timing(
        events=events, bpm=bpm, tracker_bpm=beats["bpm"], anchor=first_downbeat_sec,
        downbeats=[t + shift_sec for t in beats["downbeats"]],
        end_sec=pm.get_end_time(), numerator=numerator, trim=trim_to_drums,
    )
    bpm, first_downbeat_sec, bars = clock.bpm, clock.starts[0], len(clock.starts) - 1
    print(f"[3/3] quantize: BPM={bpm:.2f}, numerator={numerator}, bars={bars}, "
          f"first_downbeat={first_downbeat_sec:.3f}s, feel={clock.groove}, "
          f"tempo overrides={len(clock.overrides)}")
    grid = build_grid_from_midi(
        midi_out,
        bpm=bpm,
        bars=bars,
        first_downbeat_sec=first_downbeat_sec,
        time_signature_numerator=numerator,
        cell_times_sec=clock.cells,
        pitch_map=pitch_map,
    )

    evidence, kit = {}, {}
    if drum_kit_dir.exists() and any(drum_kit_dir.glob("*(kick)*.wav")):
        try:
            import tempfile
            import numpy as np
            from adtof_pytorch import transcribe_to_midi
            from .acoustic import compute_evidence
            with tempfile.TemporaryDirectory() as td:
                activations = np.asarray(transcribe_to_midi(
                    str(drums_wav), os.path.join(td, "a.mid"), return_activations=True, fps=100,
                ))[0]
            evidence = compute_evidence(drum_kit_dir, activations, clock.cells,
                                        classes=("Kick", "Snare", "HH"))
            if transcriber == "hybrid":
                kit = playing.measure_kit(drum_kit_dir, activations, clock.cells)
        except Exception as exc:  # Optional acoustic recheck. Keep the raw detections.
            print(f"[3/3] acoustic recheck skipped: {type(exc).__name__}: {exc}")

    hybrid_diag: dict | None = None
    if transcriber == "hybrid" and hybrid_aux is not None:
        raw_grid = [row[:] for row in grid]
        secondary_grid = build_grid_from_midi(
            hybrid_aux["jarredou_midi"], bpm=bpm, bars=bars,
            first_downbeat_sec=first_downbeat_sec, time_signature_numerator=numerator,
            cell_times_sec=clock.cells,
        )
        hybrid_diag = _apply_hybrid_corrections(
            grid,
            hybrid_aux,
            secondary_grid,
            bpm=bpm,
            bars=bars,
            first_downbeat_sec=first_downbeat_sec,
            numerator=numerator,
            cell_times_sec=clock.cells,
            hat_evidence=evidence.get("HH"),
        )

    # Final transcriber-agnostic physical-plausibility cleanup (hat
    # exclusivity + isolated-crash removal). Runs last so it also tidies
    # whatever the hybrid corrections produced.
    physical_diag = _apply_physical_cleanup(grid)
    print(
        f"[3/3] physical cleanup: {physical_diag['hat_conflicts_resolved']} hat "
        f"conflicts, {physical_diag['isolated_crashes_dropped']} isolated crashes dropped"
    )

    # Acoustic crash-sustain cleanup: always evaluate decay ratios on drums.wav
    # (never on crash.wav where near-zero residue blows up ratios), and also
    # apply a conservative crash-stem energy floor when Jarredou stems exist.
    _crash_stem_path = None
    if drum_kit_dir.exists():
        _crash_candidates = list(drum_kit_dir.glob("*(crash)*.wav"))
        if _crash_candidates:
            _crash_stem_path = _crash_candidates[0]
    _before_crash_cleanup = [row[:] for row in grid]
    _crash_sustain_diag = _prune_short_crash_bleed(
        grid, drums_wav, clock.cells, crash_stem_path=_crash_stem_path,
    )
    physical_diag.update(_crash_sustain_diag)
    if _crash_sustain_diag["short_crashes_dropped"]:
        print(
            f"[3/3] crash sustain cleanup: {_crash_sustain_diag['short_crashes_dropped']} "
            f"short transient crash false-positives dropped"
        )

    # Never pass expert vetoes or playing edits into the emitted score. Both
    # paths start before recovery, since masking can also alter consensus.
    candidate = [row[:] for row in grid] if hybrid_diag is not None and kit else None
    grid, bar_tuplets, finish_diag = _finish_grid(grid, evidence, events, clock, transcriber)
    physical_diag.update(finish_diag)
    changes = []
    if candidate is not None:
        try:
            mask = playing.recovery_mask(kit, raw_grid, candidate)
            candidate, spans, _ = _finish_grid(candidate, evidence, events, clock, transcriber,
                                               recovery_mask=mask)
            diagnostics = playing.apply_performance(
                candidate, raw_grid, secondary_grid, kit, numerator * 4, spans,
            )
            changes = playing.review_changes(grid, candidate, numerator * 4, bar_tuplets, spans)
            physical_diag["playing"] = {**diagnostics, "suggested_positions": len(changes), "applied": False}
        except Exception as exc:
            print(f"[3/3] expert review skipped: {type(exc).__name__}: {exc}")
    if transcriber == "hybrid":
        restored = playing.dropped_crashes(_before_crash_cleanup, grid, numerator * 4, bar_tuplets, changes)
        changes.extend(restored)
        physical_diag["crash_review"] = {"suggested_positions": len(restored), "applied": False}
        try:
            from .practice import propose
            arrangements = propose(drums_wav, clock, grid, bar_tuplets, changes)
            changes.extend(arrangements)
            physical_diag["practice"] = {"suggested_positions": len(arrangements), "applied": False}
        except Exception as exc:  # Auxiliary percussion must never block a transcription.
            print(f"[3/3] practice review skipped: {type(exc).__name__}: {exc}")
    bgm_offset_ms = -int(round(first_downbeat_sec * 1000))
    out_path = write_candidate_pattern(
        out_path=grid_out,
        bpm=bpm,
        bars=bars,
        bgm_offset_ms=bgm_offset_ms,
        grid=grid,
        time_signature=[numerator, 4],
        name=f"{song} (ADT MVP)",
        bar_bpm_overrides=clock.overrides,
    )

    payload = json.loads(out_path.read_text())
    if clock.groove != "straight":
        payload["pattern"]["grooveFeel"] = clock.groove
    if bar_tuplets:
        payload["pattern"]["barTuplets"] = bar_tuplets
    payload["_meta"] = {
        "audio_path": str(audio_path),
        "drums_wav": str(drums_wav),
        "midi_path": str(midi_out),
        "beats_json": str(beats_json),
        "timings_sec": timings,
        "first_downbeat_sec": first_downbeat_sec,
        "bar_starts_sec": clock.starts,
        "review": {
            "timing": timing_review_bars(clock, events, beats["downbeats"]),
            "hats": (hybrid_diag or {}).get("review_bars", []),
            **({"expert": changes} if changes else {}),
        },
        "half_bar_phase_fixed": half_bar_phase_fixed,
        "bar_phase_shift_beats": bar_phase_shift_beats,
        "trim_to_drums": trim_to_drums,
        "transcriber_used": transcriber,
        "routing": routing,
        "hybrid": hybrid_diag,
        "cleanup": physical_diag,
    }
    out_path.write_text(json.dumps(payload, indent=2))
    _emit("quantizing", 1.0)
    print(
        f"  -> {out_path}    "
        f"(separate={timings['separate']}s, beats={timings['beats']}s, transcribe={timings['transcribe']}s)"
    )
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="ADT MVP end-to-end pipeline")
    parser.add_argument("audio", help="input audio file (mp3/wav)")
    parser.add_argument("grid_out", help="output candidate grid JSON")
    parser.add_argument(
        "--skip-separation",
        action="store_true",
        help="reuse cached drums.wav and drum-kit stems if present",
    )
    parser.add_argument(
        "--transcriber",
        choices=["adtof", "jarredou", "mt3", "hybrid", "stem-first", "auto"],
        default="adtof",
        help=(
            "adtof | jarredou | mt3 | hybrid | stem-first | auto. mt3 requires a CUDA GPU "
            "(see docs/WINDOWS-SETUP.md); auto never picks mt3 — it's opt-in."
        ),
    )
    parser.add_argument(
        "--trim-to-drums",
        action="store_true",
        help="start the chart at the first bar containing a detected drum hit",
    )
    args = parser.parse_args()

    run_pipeline(
        args.audio, args.grid_out,
        skip_separation=args.skip_separation,
        transcriber=args.transcriber,
        trim_to_drums=args.trim_to_drums,
    )


if __name__ == "__main__":
    main()
