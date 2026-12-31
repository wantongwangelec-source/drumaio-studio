"""Local playing evidence for Hybrid. All indices refer to the emitted clock."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .acoustic import _CLASS_ADTOF_IDX, _adtof_cell
from .drum_mapping import DRUMMER_DRUM_ORDER as DRUMS


@dataclass(frozen=True)
class StemEvidence:
    attack: np.ndarray       # Stereo RMS, comparable across stems
    level: np.ndarray        # Relative to loud attacks on this instrument
    rise: np.ndarray         # Attack / preceding level
    tail: np.ndarray         # Early sustain / attack
    activation: np.ndarray   # Detector probability, kept separate from amplitude


def _envelope(path):
    """Five-ms RMS frames. Stream the file and keep opposing channels audible."""
    import soundfile as sf

    chunks = []
    with sf.SoundFile(path) as wav:
        hop = max(1, round(wav.samplerate * 0.005))
        seconds = hop / wav.samplerate
        for block in wav.blocks(blocksize=hop * 4096, dtype="float32", always_2d=True):
            count = len(block) // hop
            if count:
                frames = block[:count * hop].reshape(count, -1)
                chunks.append(np.sqrt(np.mean(np.square(frames), axis=1)))
    return np.concatenate(chunks) if chunks else np.zeros(0), seconds


def _measure(path, times, activation):
    env, step = _envelope(path)
    if not len(env) or not np.isfinite(env).all():
        return None
    # Each attack frame belongs to at most one cell. A detector can peak
    # late on a decaying drum, so measure the rise separately from the peak.
    t = np.asarray(times)
    mid = (t[:-1] + t[1:]) / 2
    left = np.maximum(t - 0.025, np.r_[-np.inf, mid])
    right = np.minimum(t + 0.045, np.r_[mid, np.inf])
    tail_end = np.minimum(t + 0.100, np.r_[t[1:] - 0.015, np.inf])

    def frame(x):
        return np.clip(np.ceil(x / step - 0.5).astype(int), 0, len(env))

    lo, hi = frame(left), frame(right)
    sums = np.r_[0.0, np.cumsum(env, dtype=float)]

    def mean(a, b):
        return (sums[b] - sums[a]) / np.maximum(b - a, 1)

    pre = mean(frame(left - 0.040), lo)
    attack = np.array([env[a:b].max(initial=0) for a, b in zip(lo, hi)], dtype=float)
    tail = mean(hi, np.maximum(hi, frame(tail_end)))
    # A sparse instrument can have fewer than 2% occupied cells.
    scale = max(float(np.quantile(attack, 0.98)), 0.25 * attack.max(), 1e-6)
    floor = scale * 0.01
    return StemEvidence(attack, attack / scale, attack / np.maximum(pre, floor),
                        tail / np.maximum(attack, floor), activation)


def measure_kit(directory, activations, cells):
    """Missing stems leave the corresponding rule disabled."""
    import soundfile as sf

    kit = {}
    if not len(cells):
        return kit
    for name, cls in (("kick", "Kick"), ("snare", "Snare"), ("toms", "Tom"), ("hh", "HH"),
                      ("crash", "Cymbal"), ("ride", "Cymbal")):
        paths = sorted(Path(directory).glob(f"*({name})*.wav"))
        if len(paths) != 1:
            continue
        prob = _adtof_cell(activations, _CLASS_ADTOF_IDX[cls], cells)
        try:
            stem = _measure(paths[0], cells, prob)
        except (OSError, sf.LibsndfileError):
            continue
        if stem is not None and np.isfinite(prob).all():
            kit[name] = stem
    return kit


def _snare_clear(kit):
    """A louder tom, including its decay, can leak into the snare stem."""
    tom = kit.get("toms")
    if tom is None:
        return np.ones(len(kit["snare"].attack), dtype=bool)
    return tom.attack < kit["snare"].attack


def recovery_mask(kit, raw, grid=None):
    """Limit only proposed additions. Never veto an original detector hit."""
    masks = {}
    for drum in ("Kick", "Snare"):
        stem = kit.get(drum.lower())
        if stem is not None:
            fresh = (stem.rise >= 2) & (stem.level >= 0.12)
            if drum == "Snare":
                clear = _snare_clear(kit)
                if grid is not None:
                    # A confirmed tom already explains the louder stem. The
                    # high-confidence acoustic pass may still hear the other hand.
                    clear |= np.any([r for d, r in zip(DRUMS, grid) if d.startswith("Tom")], axis=0)
                    hands = np.count_nonzero([r for d, r in zip(DRUMS, grid) if d != "Kick"], axis=0)
                    fresh &= hands < 2
                fresh &= clear
            masks[drum] = np.logical_or(raw[DRUMS.index(drum)], fresh)
    return masks


def _recurs(row, i, width):
    """Learn the local drum position from the other bars, including syncopations."""
    votes = [0 <= j < len(row) and bool(row[j])
             for j in (i - 2 * width, i - width, i + width, i + 2 * width)]
    return (votes[1] and votes[2]) or sum(votes) >= 3


def _on_pulse(seeds, i, step):
    """Require at least two other witnesses on a contiguous local pulse."""
    def at(delta):
        j = i + delta * step
        return 0 <= j < len(seeds) and seeds[j]

    return (at(-1) and at(1)) or (at(-1) and at(-2)) or (at(1) and at(2))


def _ride_pulse(kit, aux):
    if not {"ride", "hh", "crash"} <= kit.keys():
        return None
    r, h, c = kit["ride"], kit["hh"], kit["crash"]
    # A regular open hat can leak into ride. Shared kit detections do
    # not count as independent witnesses for a ride pattern.
    shared = np.logical_or(aux["Hi-Hat Closed"], aux["Hi-Hat Open"])
    return ((r.rise >= 2) & (r.level >= 0.25) & (r.attack >= 0.5 * h.attack)
            & (r.attack > c.attack) & ~shared
            & (np.asarray(aux["Ride"], bool) | (r.activation >= 0.15)))


def apply_performance(grid, raw, secondary, kit, cells_per_bar, tuplets):
    """Use a frozen snapshot for musical votes, the live grid for hand occupancy."""
    diag = dict(kick_recovered=0, snare_recovered=0, ride_recovered=0,
                ride_revoiced=0, crash_recovered=0, hat_recovered=0)
    if not kit:
        return diag
    rows = dict(zip(DRUMS, grid))
    source = {d: row[:] for d, row in rows.items()}
    primary = dict(zip(DRUMS, raw))
    aux = dict(zip(DRUMS, secondary))
    width = cells_per_bar
    n = len(rows["Kick"])
    locked = set()
    for b, spans in tuplets.items():
        for span in spans:
            start = int(b) * width + span["start"]
            locked.update(range(start, start + span["len"]))
    snare, kick = kit.get("snare"), kit.get("kick")
    clear = _snare_clear(kit) if snare is not None else None
    crash, hh = kit.get("crash"), kit.get("hh")
    ride = _ride_pulse(kit, aux)
    # Replacing an existing voice needs a whole pulse of ride-specific
    # detections. The neural cymbal class alone also includes crashes.
    dominant_ride = None
    if ride is not None:
        dominant_ride = ride & np.asarray(aux["Ride"], bool) & (kit["ride"].attack > hh.attack)
    hats = ("Hi-Hat Closed", "Hi-Hat Open")
    toms = ("Tom 1", "Tom 2", "Tom 3")
    crashes = ("Crash 1", "Crash 2")
    active = [any(column) for column in zip(*grid)]
    tom = [any(source[d][i] for d in toms) for i in range(n)]
    for i in range(n):
        if i in locked or any(row[i] not in (0, 1) for row in grid):
            continue
        start = i // width * width
        if not any(active[start:start + width]):
            continue
        hands = sum(row[i] for d, row in rows.items() if d != "Kick")
        # The pedal is independent of the two sticks. A floor tom can
        # contaminate the kick stem, so insist on a sharply separate attack.
        if kick is not None and not rows["Kick"][i] and aux["Kick"][i]:
            if (primary["Kick"][i] and kick.activation[i] >= 0.5 and kick.level[i] >= 0.45
                    and kick.rise[i] >= 6):
                rows["Kick"][i] = 1
                diag["kick_recovered"] += 1
        if tom[i]:
            continue
        if hands < 2 and snare is not None and not rows["Snare"][i] and aux["Snare"][i]:
            if (clear[i] and snare.level[i] >= 0.25 and snare.rise[i] >= 2
                    and (snare.activation[i] >= 0.12 or _recurs(source["Snare"], i, width))):
                rows["Snare"][i] = 1
                diag["snare_recovered"] += 1
                hands += 1
        if any(rows[d][i] for d in (*crashes, "Ride")):
            continue
        hat = next((d for d in hats if rows[d][i]), None)
        pulse = dominant_ride if hat else ride
        if pulse is not None and pulse[i] and any(_on_pulse(pulse, i, step) for step in (2, 4)):
            if hat:
                rows[hat][i] = 0
                rows["Ride"][i] = 1
                diag["ride_revoiced"] += 1
            elif hands < 2:
                rows["Ride"][i] = 1
                diag["ride_recovered"] += 1
            continue
        if hat or hands >= 2:
            continue
        # A downbeat after a rest or a tom fill is a plausible accent only
        # with a real cymbal attack, a tail and a concurrent bass drum.
        if (crash is not None and i == start and source["Kick"][i]
                and (not any(active[max(0, i - 4):i]) or any(tom[max(0, i - 4):i]))
                and crash.rise[i] >= 2 and crash.level[i] >= 0.25 and crash.tail[i] >= 0.2
                and crash.activation[i] >= 0.15
                and (aux["Crash 1"][i] or primary["Crash 1"][i])):
            rows["Crash 1"][i] = 1
            diag["crash_recovered"] += 1
            continue
        if (hh is not None and hh.level[i] >= 0.25 and hh.rise[i] >= 2
                and hh.activation[i] >= 0.15 and any(aux[d][i] for d in hats)):
            for d in hats:
                if any(i >= 2 * s and i + 2 * s < n
                       and all(source[d][i + j * s] for j in (-2, -1, 1, 2))
                       for s in (1, 2)):
                    rows[d][i] = 1
                    diag["hat_recovered"] += 1
                    break
    return diag


def review_changes(baseline, proposed, width, tuplets, proposed_tuplets):
    """Diff simultaneous hits as a unit. Tuplet bar keys are zero-based in Pattern."""
    changes = []
    for index, (before, after) in enumerate(zip(zip(*baseline), zip(*proposed))):
        if before == after or any(x not in (0, 1) for x in before + after):
            continue
        bar, cell = divmod(index, width)
        spans = tuplets.get(str(bar), [])
        if spans != proposed_tuplets.get(str(bar), []):
            continue
        if any(t["start"] <= cell < t["start"] + t["len"] for t in spans):
            continue
        changes.append({
            "bar": bar + 1, "cell": cell,
            "before": [d for d, hit in zip(DRUMS, before) if hit],
            "after": [d for d, hit in zip(DRUMS, after) if hit],
        })
    return changes


def dropped_crashes(before, final, width, tuplets, reserved):
    """Offer back crashes that the sustain cleanup removed from a downbeat with a kick.

    A crash cut short by the next accent fails that cleanup. On corrected charts most removals at this
    position were real, but not enough of them to restore without asking.
    """
    taken = {(c["bar"], c["cell"]) for c in reserved}
    names = ("Crash 1", "Crash 2")
    changes = []
    for bar in range(len(final[0]) // width):
        i = bar * width
        lost = [d for d in names if before[DRUMS.index(d)][i] and not final[DRUMS.index(d)][i]]
        column = [d for d, row in zip(DRUMS, final) if row[i]]
        if (not lost or "Kick" not in column or (bar + 1, 0) in taken or any(row[i] not in (0, 1) for row in final)
                or any(d in column for d in (*names, "Hi-Hat Closed", "Hi-Hat Open", "Ride"))
                or len(column) > 2 or any(t["start"] == 0 for t in tuplets.get(str(bar), []))):
            continue
        after = {*column, lost[0]}
        changes.append({"bar": bar + 1, "cell": 0, "before": column, "after": [d for d in DRUMS if d in after]})
    return changes
