"""Post-process ADTOF hi-hat onsets into open vs closed.

ADTOF is a 5-class model — it emits a generic "HH" (GM pitch 42) and
can't tell open from closed. But songs like Jump use mostly Hi-Hat Open,
and dumping every HH onset into the closed slot trashes both recall on
open and precision on closed.

Two-step fix:

1.  **Sustain-based split**. A *closed* hi-hat is a short 50–80 ms
    transient; an *open* hi-hat sustains for 200–500 ms because the
    cymbals stay open and ring. We measure the high-band energy
    sustain ratio in a window around each ADTOF HH onset.

2.  **Optional low-energy drop**. There's a `low_energy_fraction`
    knob: onsets whose high-band peak is below this fraction of the
    song's median peak can be dropped. We default it to 0 because
    every non-zero value tried (1–5%) cost more recall than it
    saved in precision on the 4-fixture set — the false positives
    we care about share an amplitude range with the song's quietest
    real hi-hat hits. Left as a tunable for future per-song
    calibration.

Adaptive thresholding (Otsu on the per-song sustain-ratio histogram)
was tried in an intermediate revision; it over-clustered on songs
with a heavily skewed open/closed split (Jump is 90% open in the
reference) and regressed every fixture vs the static threshold. The
static 0.18 cut from spike-tuning is what stuck.
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

import librosa
import numpy as np


GM_HH_CLOSED = 42
GM_HH_OPEN = 46

# Spectral window used to score sustain. The 4–12 kHz band catches the
# cymbal partials without picking up snare/kick body. The peak is read in
# the first 80 ms after the onset; the tail is averaged over 180–380 ms.
_HIGH_BAND_HZ: tuple[float, float] = (4000.0, 12000.0)
_PEAK_WINDOW_SEC = 0.08
_TAIL_START_SEC = 0.18
_TAIL_END_SEC = 0.38
_DEFAULT_SUSTAIN_THRESHOLD = 0.18
# 0 = no dropping. Empirically every non-zero value tried (0.01–0.05)
# cost more recall than it saved precision on the spike fixtures.
_LOW_ENERGY_PEAK_FRACTION = 0.0
_DECAY_WINDOW_SEC = 0.15
_DECAY_RMS_FRAME = 1024
_DECAY_RMS_HOP = 256


def _peak_and_sustain(
    y: np.ndarray,
    sr: int,
    onset_sec: float,
    *,
    n_fft: int = 1024,
    hop_length: int = 128,
    next_onset_sec: float | None = None,
) -> tuple[float, float]:
    """Return (peak_energy, sustain_ratio) for the high-band STFT around an onset.

    peak_energy is the maximum of the high-band power within ~80 ms of
    the onset. sustain_ratio is tail_energy / peak_energy — higher means
    longer ring, more likely an OPEN hi-hat. Returns (0, 0) on missing
    or too-short windows.

    `next_onset_sec` caps the measurement at the NEXT hi-hat hit: a fixed
    180–380 ms tail on a fast song (16ths at 144 BPM = 104 ms apart) would
    read the following hits' attacks as "sustain" and misclassify dense
    closed-hat runs as open. When the inter-onset interval is shorter than
    the default window, both tail bounds shrink proportionally into the
    gap that actually belongs to this hit.
    """
    tail_start_sec = _TAIL_START_SEC
    tail_end_sec = _TAIL_END_SEC
    if next_onset_sec is not None:
        ioi = next_onset_sec - onset_sec
        if ioi > 0.04:  # ignore duplicate/jittered onsets
            # Leave a small guard before the next attack.
            tail_end_sec = min(tail_end_sec, ioi * 0.85)
            tail_start_sec = min(tail_start_sec, tail_end_sec * 0.55)

    start_sample = int(onset_sec * sr)
    end_sample = start_sample + int(tail_end_sec * sr) + 1
    if start_sample < 0 or start_sample >= len(y):
        return 0.0, 0.0
    window = y[start_sample : min(end_sample, len(y))]
    if len(window) < int((tail_start_sec + 0.02) * sr):
        return 0.0, 0.0

    stft = librosa.stft(window, n_fft=n_fft, hop_length=hop_length)
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
    band_mask = (freqs >= _HIGH_BAND_HZ[0]) & (freqs <= _HIGH_BAND_HZ[1])
    if not band_mask.any():
        return 0.0, 0.0
    power = np.mean(np.abs(stft[band_mask, :]) ** 2, axis=0)

    peak_window_sec = min(_PEAK_WINDOW_SEC, tail_start_sec)
    peak_frames = max(1, int(peak_window_sec * sr / hop_length))
    tail_start_frames = int(tail_start_sec * sr / hop_length)
    tail_end_frames = int(tail_end_sec * sr / hop_length)
    if len(power) < tail_start_frames + 2:
        return 0.0, 0.0

    peak_energy = float(np.max(power[: min(peak_frames, len(power))]))
    if peak_energy <= 1e-12:
        return 0.0, 0.0
    tail = power[tail_start_frames : min(tail_end_frames + 1, len(power))]
    if len(tail) == 0:
        return peak_energy, 0.0
    tail_energy = float(np.mean(tail))
    return peak_energy, tail_energy / peak_energy


def _scan_hh_onsets(
    drums_wav_path: str | Path,
    onset_times_sec: Sequence[float],
    *,
    sr: int = 22050,
) -> tuple[list[float], list[float]]:
    """Return parallel (peaks, sustain_ratios) lists for the supplied onsets.

    Each onset's sustain window is capped at the next HH onset so dense
    runs don't leak the following attack into this hit's tail.
    """
    y, sr_loaded = librosa.load(str(drums_wav_path), sr=sr, mono=True)
    times = [float(t) for t in onset_times_sec]
    ordered = sorted(times)
    # next-onset lookup; bisect over the sorted copy keeps the original order.
    import bisect as _bisect

    peaks: list[float] = []
    sustains: list[float] = []
    for onset in times:
        pos = _bisect.bisect_right(ordered, onset)
        next_onset = ordered[pos] if pos < len(ordered) else None
        peak, ratio = _peak_and_sustain(
            y, sr_loaded, onset, next_onset_sec=next_onset
        )
        peaks.append(peak)
        sustains.append(ratio)
    return peaks, sustains


def rewrite_midi_hh(
    midi_path: str | Path,
    drums_wav_path: str | Path,
    *,
    threshold: float | None = None,
    low_energy_fraction: float = _LOW_ENERGY_PEAK_FRACTION,
) -> dict:
    """Re-tag pitch-42 HH notes via per-song sustain analysis + low-energy filter.

    When `threshold` is None (default) we pick a per-song Otsu cutoff on
    the sustain-ratio histogram. Pass an explicit value to bypass.

    Onsets with peak high-band energy below `low_energy_fraction × median
    peak` get dropped entirely — they're typically the model mis-firing
    on snare/kick bleed and pollute precision on both HH slots.
    """
    import pretty_midi  # local — heavy import

    pm = pretty_midi.PrettyMIDI(str(midi_path))
    hh_notes: list[tuple[object, float]] = []
    for inst in pm.instruments:
        for note in inst.notes:
            if int(note.pitch) == GM_HH_CLOSED:
                hh_notes.append((note, float(note.start)))

    effective_threshold = threshold if threshold is not None else _DEFAULT_SUSTAIN_THRESHOLD
    if not hh_notes:
        return {
            "hh_total": 0, "promoted_to_open": 0, "kept_closed": 0, "dropped": 0,
            "threshold": round(effective_threshold, 3), "median_peak": 0.0, "energy_floor": 0.0,
        }

    peaks, sustains = _scan_hh_onsets(
        drums_wav_path, [t for _, t in hh_notes]
    )

    # Low-energy floor: median over the song-level distribution. A FP
    # snare/kick bleed event has tiny high-band energy, while a real HH
    # hit is at or near the median.
    active_peaks = [p for p in peaks if p > 0]
    median_peak = float(np.median(active_peaks)) if active_peaks else 0.0
    energy_floor = low_energy_fraction * median_peak if median_peak > 0 else 0.0

    promoted = 0
    dropped = 0
    drop_set: list[object] = []
    for (note, _), peak, sustain in zip(hh_notes, peaks, sustains):
        if peak < energy_floor:
            drop_set.append(note)
            dropped += 1
            continue
        if sustain > effective_threshold:
            note.pitch = GM_HH_OPEN
            promoted += 1

    if drop_set:
        drop_ids = {id(n) for n in drop_set}
        for inst in pm.instruments:
            inst.notes = [n for n in inst.notes if id(n) not in drop_ids]

    pm.write(str(midi_path))
    return {
        "hh_total": len(hh_notes),
        "promoted_to_open": promoted,
        "kept_closed": len(hh_notes) - promoted - dropped,
        "dropped": dropped,
        "threshold": round(effective_threshold, 3),
        "median_peak": median_peak,
        "energy_floor": energy_floor,
    }


def _loudness_decay_ratio(
    y: np.ndarray,
    sr: int,
    onset_sec: float,
    next_onset_sec: float | None = None,
    *,
    max_window_sec: float = _DECAY_WINDOW_SEC,
) -> float:
    """Return min RMS / max RMS from onset to next onset or 150 ms.

    Open hi-hats decay slowly, so their short-window loudness floor stays
    closer to the peak. This mirrors the stem-based ADT method from Riley &
    Dixon's 2024 LBD paper, but works on quantized cell candidates.
    """
    end_sec = onset_sec + max_window_sec
    if next_onset_sec is not None:
        end_sec = min(end_sec, next_onset_sec)
    start = int(max(0, onset_sec * sr))
    end = int(min(len(y), end_sec * sr))
    if end <= start + 16:
        return 0.0

    segment = y[start:end]
    if len(segment) < _DECAY_RMS_FRAME:
        rms = float(np.sqrt(np.mean(segment * segment)))
        return 1.0 if rms > 1e-9 else 0.0

    values: list[float] = []
    for idx in range(0, len(segment) - _DECAY_RMS_FRAME + 1, _DECAY_RMS_HOP):
        frame = segment[idx : idx + _DECAY_RMS_FRAME]
        values.append(float(np.sqrt(np.mean(frame * frame))))
    if not values:
        return 0.0
    peak = max(values)
    if peak <= 1e-9:
        return 0.0
    return min(values) / peak


def split_hh_cells_by_stem_decay(
    hh_stem_path: str | Path,
    cell_times_sec: Sequence[float],
    candidate_cells: Sequence[int] | set[int],
    *,
    threshold: float = 0.35,
    dense_cells: set[int] | None = None,
    sr: int = 22050,
) -> dict:
    """Split quantized HH candidate cells into open/closed via HH stem decay."""
    cells = sorted({int(c) for c in candidate_cells if 0 <= int(c) < len(cell_times_sec)})
    if not cells:
        return {
            "open_cells": set(),
            "closed_cells": set(),
            "hh_total": 0,
            "threshold": threshold,
            "open_count": 0,
            "closed_count": 0,
            "ratio_median": 0.0,
        }

    y, sr_loaded = librosa.load(str(hh_stem_path), sr=sr, mono=True)
    open_cells: set[int] = set()
    closed_cells: set[int] = set()
    ratios: list[float] = []

    for idx, cell in enumerate(cells):
        onset = float(cell_times_sec[cell])
        next_onset = (
            float(cell_times_sec[cells[idx + 1]])
            if idx + 1 < len(cells)
            else None
        )
        ratio = _loudness_decay_ratio(y, sr_loaded, onset, next_onset)
        ratios.append(ratio)
        # A truncated decay window in a fast run is biased toward open.
        cutoff = max(threshold, 0.50) if dense_cells and cell in dense_cells else threshold
        if ratio > cutoff:
            open_cells.add(cell)
        else:
            closed_cells.add(cell)

    return {
        "open_cells": open_cells,
        "closed_cells": closed_cells,
        "hh_total": len(cells),
        "threshold": threshold,
        "open_count": len(open_cells),
        "closed_count": len(closed_cells),
        "ratio_median": float(np.median(ratios)) if ratios else 0.0,
    }
