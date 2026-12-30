"""Resolve the playback clock before assigning hits to score positions."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .tempo_map import detect_section_bar_bpm


@dataclass(frozen=True)
class PlaybackClock:
    bpm: float
    numerator: int
    overrides: dict[int, float]
    starts: list[float]  # Includes the end boundary.
    cells: list[float]
    groove: str


def _boundaries(anchor, bpm, numerator, overrides, end_sec):
    starts = [round(anchor, 3)]  # DMO offsets are integer milliseconds.
    while len(starts) == 1 or starts[-1] < end_sec - 1e-8:
        rate = overrides.get(len(starts) - 1, bpm)
        starts.append(starts[-1] + 60 * numerator / rate)
    return starts


def _positions(times, starts, numerator):
    """Continuous beat coordinate, evaluated on the serialized tempo map."""
    bounds = np.asarray(starts)
    bars = np.clip(np.searchsorted(bounds, times, "right") - 1, 0, len(bounds) - 2)
    beats = (bounds[bars + 1] - bounds[bars]) / numerator
    return bars * numerator + (times - bounds[bars]) / beats, beats


def _fit(positions, durations):
    """Score pulse and subdivision separately so double-time grids don't win by density."""
    def closeness(n):
        err = np.abs(positions * n - np.rint(positions * n))
        return np.maximum(0, 1 - err / np.minimum(0.45, 0.05 * n / durations))

    return 0.5 * closeness(1) + 0.5 * np.maximum(closeness(4), closeness(3))


def _pulse_anchor(times, names, bpm, anchor, numerator, trim):
    """Robust circular phase, followed by a meter-aware choice of bar one."""
    beat = 60 / bpm
    q = (times - anchor) / beat
    core = (names == "Kick") | (names == "Snare")
    # On-beat kick/snare anchors survive both straight and swung accompaniments.
    # A dense sixteenth or triplet part may cancel the fundamental.
    votes = q[core] if core.sum() >= 16 else q
    fundamental = np.mean(np.exp(2j * np.pi * votes))
    if abs(fundamental) >= 0.25:
        phase = np.angle(fundamental) / (2 * np.pi)
    else:
        # An nth harmonic identifies a subdivision, leaving n possible
        # positions for the quarter. Compare them on the original attacks
        # before applying the backbeat test. Prefer the tracker on ties.
        phases = []
        for n in (3, 4):
            harmonic = np.mean(np.exp(2j * np.pi * q * n))
            if abs(harmonic) < 0.35:
                continue
            first = np.angle(harmonic) / (2 * np.pi * n)
            for i in range(n):
                offset = (first + i / n + 0.5) % 1 - 0.5
                score = _fit(q - offset, beat).mean()
                phases.append((round(float(score), 6), -abs(offset), offset))
        if not phases:
            return anchor
        phase = max(phases)[2]
    residual = (q - phase + 0.5) % 1 - 0.5
    close = np.abs(residual) < 0.10
    if close.sum() < 12:
        return anchor
    phase += float(np.median(residual[close]))
    if numerator == 4 and core.sum() >= 16:
        slots = np.rint(q - phase).astype(int) % 4

        def counts(mask):
            return np.bincount(slots[mask & close], minlength=4)

        kick = counts(names == "Kick")
        snare = counts(names == "Snare")
        crash = counts(np.char.startswith(names, "Crash"))
        # Keep half-time and ambiguous grooves in their original phase.
        if min(kick.sum(), snare.sum()) >= 4:
            strength = 2 * kick + crash - snare
            scores = strength + np.roll(kick - snare, 2) + np.roll(snare - kick, 1) + np.roll(snare - kick, 3)
            winner = int(np.argmax(scores))
            if scores[winner] - scores[0] > max(3, 0.08 * core.sum()):
                phase += winner
    start = (anchor + phase * beat) % (numerator * beat)
    if start > numerator * beat - 0.04:
        start -= numerator * beat
    if trim:
        start += round((anchor - start) / (numerator * beat)) * numerator * beat
    return round(float(start), 3)


def _steady(times, names, bpm, tracker_bpm, anchor, numerator, trim):
    """Prefer the tracker's clock on ties. Require pulse support throughout the track."""
    base = round(bpm)
    prior = (times - anchor) * base / 60
    best = _fit(prior, 60 / base)
    selected = base, anchor
    # Include decimal tempos without allowing arbitrary rescaling of a song.
    candidates = dict.fromkeys((base, round(tracker_bpm), round(bpm, 1), round(tracker_bpm, 1)))
    for rate in candidates:
        if not 30 <= rate <= 300:
            continue
        a = _pulse_anchor(times, names, rate, anchor, numerator, trim)
        score = _fit((times - a) * rate / 60, 60 / rate)
        # A clear phase inversion can be exactly one beat (same timing score).
        phase_fix = rate == base and abs((a - anchor) * rate / 60) > 0.9
        difference = score - best
        if (difference.mean() > 0.01 or (phase_fix and difference.mean() >= -0.002)) and all(
            part.mean() >= -0.04 for part in np.array_split(difference, 4)
        ):
            selected, best = (rate, a), score
    return selected


def _live_map(times, names, downbeats, anchor, bpm, numerator, end_sec, steady):
    """Accept only a material improvement on the actual emitted bar boundaries."""
    if len(downbeats) < 5:
        return {}
    period = 60 * numerator / bpm
    downs = [t for t in downbeats if t >= anchor - 0.35 * period]
    if len(downs) < 5:
        return {}
    before = round((downs[0] - anchor) / period)
    if abs(downs[0] - anchor - before * period) > 0.15 * period:
        return {}
    fit = detect_section_bar_bpm(downs, before + len(downs) - 1, bpm,
                                 first_bar=before + 1, numerator=numerator, anchor_sec=downs[0])
    changes = {int(k) - 1: v for k, v in fit["barBpm"].items()}
    if not changes:
        return {}
    starts = _boundaries(anchor, bpm, numerator, changes, end_sec)
    core = (names == "Kick") | (names == "Snare")
    changed = core & (times >= starts[min(min(changes), len(starts) - 1)])
    if changed.sum() < 12:
        return {}
    qs, ds = _positions(times, starts, numerator)
    fixed, dur = _positions(times, steady, numerator)
    delta = _fit(qs, ds) - _fit(fixed, dur)
    # Tracker half-bars can double the apparent resolution without improving
    # the underlying beat. Check the quarter pulse as well as local precision.
    gain = (np.abs(qs - np.rint(qs)) * ds < 0.04).astype(float)
    gain -= (np.abs(fixed - np.rint(fixed)) * dur < 0.04)
    if (delta[changed].mean() < 0.06 or gain[changed].mean() < 0.05
            or any(part.mean() < -0.06 for part in np.array_split(delta, 4))):
        return {}
    return {i: v for i, v in changes.items() if i < len(starts) - 1}


def _feel(q, beats):
    # Vote once per beat. Require recurring swung eighths in several parts
    # of the song. A triplet fill in a straight part is handled locally.
    phase = q % 1
    tol = np.minimum(0.065, 0.028 / beats)
    swung = np.abs(phase - 2 / 3) <= tol
    binary = np.abs(phase * 4 - np.rint(phase * 4)) <= 4 * tol
    binary &= (phase >= 0.18) & (phase <= 0.82)
    swung_beats = np.unique(np.floor(q[swung]))
    binary_beats = np.unique(np.floor(q[binary]))
    # Split by active beats, so stacks and silence cannot dominate a vote.
    groups = np.array_split(np.union1d(swung_beats, binary_beats), 4)
    if (len(swung_beats) >= 12 and len(swung_beats) > 2 * len(binary_beats)
            and sum(np.isin(g, swung_beats).sum() > np.isin(g, binary_beats).sum()
                    for g in groups) >= 3):
        return "shuffle-8"
    return "straight"


def resolve_timing(*, events, bpm, tracker_bpm, anchor, downbeats, end_sec, numerator, trim):
    """Select only from audio-derived hypotheses, with a conservative sparse fallback."""
    events = sorted(events)
    anchor = round(anchor, 3)
    rate = round(bpm)
    if len(events) >= 32 and events[-1][0] - events[0][0] >= 4 * numerator * 60 / rate:
        times = np.array([t for t, _ in events])
        names = np.array([d for _, d in events])
        rate, start = _steady(times, names, bpm, tracker_bpm, anchor, numerator, trim)
        steady = _boundaries(start, rate, numerator, {}, end_sec)
        changes = _live_map(times, names, downbeats, anchor, rate, numerator, end_sec, steady)
        if changes:
            start = anchor
        starts = _boundaries(start, rate, numerator, changes, end_sec)
        q, beats = _positions(times, starts, numerator)
        groove = _feel(q, beats)
    else:
        start, changes, groove = anchor, {}, "straight"
    # Preserve an early pickup and a hit quantizing onto the next downbeat.
    if events and events[0][0] < start - 7.5 / rate and (
        not trim or events[0][0] >= anchor - 7.5 / rate
    ):
        start -= numerator * 60 / rate
        changes = {i + 1: v for i, v in changes.items()}
    starts = _boundaries(start, rate, numerator, changes, end_sec)
    if events and starts[-1] - events[-1][0] <= (starts[-1] - starts[-2]) / (numerator * 8):
        starts.append(starts[-1] + 60 * numerator / rate)
    fractions = (0, 1 / 3, 2 / 3, 5 / 6) if groove == "shuffle-8" else (0, 0.25, 0.5, 0.75)
    cells = [a + (b - a) * (i + f) / numerator for a, b in zip(starts, starts[1:])
             for i in range(numerator) for f in fractions]
    return PlaybackClock(rate, numerator, changes, starts, cells, groove)

def timing_review_bars(clock, events, downbeats):
    """One-based starts of sustained tracker disagreements or poorly fitted passages."""
    suspect = set()
    bounds = np.asarray(clock.starts)
    if len(downbeats) > 1:
        indices = np.searchsorted(bounds, np.asarray(downbeats[:-1]) + 0.05) - 1
        run = []
        for bar, span in zip(indices, np.diff(downbeats)):
            if 0 <= bar < len(bounds) - 1 and abs(span / (bounds[bar + 1] - bounds[bar]) - 1) > 0.15:
                run.append(int(bar))
                if len(run) == 4:
                    suspect.add(run[0])
            else:
                run.clear()
    times = np.array([t for t, d in events if d in ("Kick", "Snare")])
    if len(times):
        q, beat = _positions(times, clock.starts, clock.numerator)
        n = 6 if clock.groove == "shuffle-8" else 4
        residual = np.abs(q - np.rint(q * n) / n) * beat
        indices = np.clip(np.floor((q + 0.06) / clock.numerator).astype(int), 0, len(bounds) - 2)
        counts = np.bincount(indices)
        poor = np.bincount(indices, weights=(residual > 0.05))
        suspect.update(int(i) for i in np.flatnonzero((counts >= 4) & (2 * poor >= counts)))
    return [i + 1 for i in sorted(suspect) if i - 1 not in suspect]
