"""Groove / swing feel detection (straight 16th vs 2:1 triplet shuffle-8).

Pure NumPy + librosa implementation with zero PyTorch dependency so it runs
cleanly everywhere (including macOS Intel CI without optional heavy wheels).
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

import numpy as np


def detect_groove_feel_from_onset_env(
    oenv: np.ndarray,
    times: np.ndarray,
    beat_times: Sequence[float] | np.ndarray,
) -> str:
    """Classify groove feel as ``'shuffle-8'`` or ``'straight'`` from beat-relative onset energy.

    Checks both:
      1. 8th-note swing: offbeat triplet slot (2/3 of beat) vs straight offbeat (1/2)
      2. 16th-note shuffle: triplet 16th slots (1/3 and 5/6) vs straight 16ths (1/4 and 3/4)
    """
    bt = np.asarray(beat_times, dtype=float)
    if bt.size < 4 or oenv.size < 8 or times.size != oenv.size:
        return "straight"

    e50: list[float] = []
    e67: list[float] = []
    e25: list[float] = []
    e33: list[float] = []
    e75: list[float] = []
    e83: list[float] = []

    for idx in range(len(bt) - 1):
        a = float(bt[idx])
        b = float(bt[idx + 1])
        dur = b - a
        if dur < 0.25 or dur > 1.35:
            continue
        e50.append(float(np.interp(a + 0.50 * dur, times, oenv)))
        e67.append(float(np.interp(a + (2.0 / 3.0) * dur, times, oenv)))
        e25.append(float(np.interp(a + 0.25 * dur, times, oenv)))
        e33.append(float(np.interp(a + (1.0 / 3.0) * dur, times, oenv)))
        e75.append(float(np.interp(a + 0.75 * dur, times, oenv)))
        e83.append(float(np.interp(a + (5.0 / 6.0) * dur, times, oenv)))

    if len(e50) < 3:
        return "straight"

    m50 = float(np.mean(e50))
    m67 = float(np.mean(e67))
    swing8_ratio = m67 / (m50 + 1e-6)
    if swing8_ratio >= 1.35 and m67 >= 0.35:
        return "shuffle-8"

    m_str16 = float(np.mean(e25) + np.mean(e75))
    m_swg16 = float(np.mean(e33) + np.mean(e83))
    swing16_ratio = m_swg16 / (m_str16 + 1e-6)
    if swing16_ratio >= 1.30 and m_swg16 >= 0.70:
        return "shuffle-8"

    return "straight"


def detect_groove_feel(
    audio_path: str | Path,
    beat_times: Sequence[float] | np.ndarray | None = None,
) -> str:
    """Load an audio/drum file and classify its groove feel."""
    import librosa

    path = Path(audio_path)
    if not path.is_file():
        return "straight"
    try:
        dur = float(librosa.get_duration(path=str(path)))
    except Exception:
        dur = 0.0
    offset = 15.0 if dur > 50.0 else 0.0
    load_dur = min(90.0, max(10.0, dur - offset)) if dur > 0 else 90.0
    y, sr = librosa.load(str(path), sr=22050, mono=True, offset=offset, duration=load_dur)
    if y.size < sr * 2:
        return "straight"
    _, yp = librosa.effects.hpss(y)
    oenv = librosa.onset.onset_strength(y=yp, sr=sr)
    times = librosa.times_like(oenv, sr=sr)
    if beat_times is not None and len(beat_times) >= 4:
        bt = np.asarray(beat_times, dtype=float)
        # Keep beat timestamps within the loaded window and shift to window-relative time.
        bt_win = bt[(bt >= offset) & (bt <= offset + load_dur)] - offset
        if bt_win.size >= 4:
            return detect_groove_feel_from_onset_env(oenv, times, bt_win)
    _, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=sr)
    bt_auto = librosa.frames_to_time(beats, sr=sr)
    return detect_groove_feel_from_onset_env(oenv, times, bt_auto)
