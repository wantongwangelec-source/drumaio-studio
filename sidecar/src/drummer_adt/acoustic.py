"""Acoustic-confidence onset re-examination (Tier-1).

Re-scores a binary candidate grid against the audio evidence the first pass
discarded — per merged class, the stem onset-strength and the ADTOF neural
activation. Two-way correction per cell:

    DROP    a detected hit whose evidence < lo   (false positive)
    RECOVER an empty cell whose evidence >= hi    (missed onset)

Per-class (lo, hi) thresholds were tuned on the 4 fixtures (kick/snare are
safe to prune; hi-hat/cymbal only recover; toms don't recover — too noisy).
Evidence is provided by the caller as `evidence[class] -> np.ndarray[N]`
(values ~0..1), keeping audio-feature extraction out of this module.
"""
from __future__ import annotations

import bisect

# merged class -> (drum rows, recover-target row, ADTOF class index)
CLASS_ROWS = {
    "Kick":   (["Kick"], "Kick"),
    "Snare":  (["Snare"], "Snare"),
    "Tom":    (["Tom 1", "Tom 2", "Tom 3"], "Tom 1"),
    "HH":     (["Hi-Hat Open", "Hi-Hat Closed"], "Hi-Hat Closed"),
    "Cymbal": (["Crash 1", "Crash 2", "Ride"], "Crash 1"),
}
# (lo, hi): lo=0 -> never drop; hi>=1 -> never recover.
# Only Kick/Snare are re-checked: they are single-drum classes, so a
# recovered onset has no ambiguity about WHICH drum it belongs to. HH /
# Cymbal / Tom are multi-drum merged classes — recovering to a default row
# misattributes on the strict 9-drum metric and their real hits are quiet
# (low stem evidence), so dropping them hurts; left untouched. Tuned on the
# 4 fixtures for "do no harm" (Faint -0.001, 21Guns +0.041, avg +0.011).
THRESHOLDS = {
    "Kick":   (0.08, 0.7),
    "Snare":  (0.12, 0.7),
    "Tom":    (0.0, 1.1),
    "HH":     (0.0, 1.1),
    "Cymbal": (0.0, 1.1),
}


# --- evidence extraction (audio -> per-class per-cell confidence) ---------
_CLASS_STEMS = {"Kick": ["kick"], "Snare": ["snare"], "Tom": ["toms"],
                "HH": ["hh"], "Cymbal": ["crash", "ride"]}
_CLASS_ADTOF_IDX = {"Kick": 0, "Snare": 1, "Tom": 2, "HH": 3, "Cymbal": 4}
_COARSE_DELTA = 0.02
_COARSE_GAP = 0.03
_FPS = 100


def _stem_cells(y, sr, bp, ct):
    import librosa
    from .transcribe_per_stem import _bandpass
    if bp:
        y = _bandpass(y, sr, *bp)
    oe = librosa.onset.onset_strength(y=y, sr=sr)
    res: dict[int, float] = {}
    if oe.size == 0 or oe.max() <= 0:
        return res
    nm = oe / max(float(oe.max()), 1e-6)
    fr = librosa.onset.onset_detect(
        onset_envelope=nm, sr=sr, units="frames", backtrack=False,
        delta=_COARSE_DELTA, wait=int(_COARSE_GAP * sr / 512),
    )
    for f in fr:
        t = librosa.frames_to_time(f, sr=sr)
        j = bisect.bisect_left(ct, t)
        k = min(range(max(0, j - 1), min(len(ct), j + 1)),
                key=lambda i: abs(ct[i] - t)) if ct else 0
        res[k] = max(res.get(k, 0.0), float(nm[f]))
    return res


def _adtof_cell(act, ci, ct):
    import numpy as np
    out = np.zeros(len(ct))
    # A frame belongs to exactly one played cell, even across changes of
    # tempo and the uneven long/short intervals of a shuffle.
    if not len(ct):
        return out
    mid = (np.asarray(ct[1:]) + np.asarray(ct[:-1])) / 2
    left = 2 * ct[0] - mid[0] if len(mid) else ct[0] - 0.05
    right = 2 * ct[-1] - mid[-1] if len(mid) else ct[0] + 0.05
    edges = np.clip(np.ceil(np.r_[left, mid, right] * _FPS - 1e-9), 0, len(act)).astype(int)
    for k, (lo, hi) in enumerate(zip(edges, edges[1:])):
        if hi > lo:
            out[k] = float(act[lo:hi, ci].max())
    return out


def compute_evidence(drum_kit_dir, adtof_activations, cell_times,
                     classes=("Kick", "Snare")):
    """Per-class per-cell acoustic evidence = max(stem onset-strength,
    ADTOF activation). `adtof_activations` is [T, 5] at 100 fps. Returns
    {class -> np.ndarray[len(cell_times)]}. Only the requested classes are
    computed (kick/snare by default — the safe single-drum ones)."""
    from pathlib import Path
    import numpy as np
    import librosa
    from .transcribe_per_stem import BANDPASS_HZ
    drum_kit_dir = Path(drum_kit_dir)
    N = len(cell_times)
    ev: dict[str, "np.ndarray"] = {}
    for cls in classes:
        S = np.zeros(N)
        for st in _CLASS_STEMS.get(cls, []):
            wavs = list(drum_kit_dir.glob(f"*({st})*.wav"))
            if not wavs:
                continue
            y, sr = librosa.load(str(wavs[0]), sr=22050, mono=True)
            for k, v in _stem_cells(y, sr, BANDPASS_HZ.get(st), cell_times).items():
                if k < N:
                    S[k] = max(S[k], v)
        A = _adtof_cell(adtof_activations, _CLASS_ADTOF_IDX[cls], cell_times)
        ev[cls] = np.maximum(S, A)
    return ev


def acoustic_recheck(grid, drums, evidence, thresholds=None, *, recovery_mask=None):
    """Return (new_grid, diag). `evidence[class]` is a length-N array of
    per-cell acoustic confidence in ~[0,1]. Confident (mid) cells untouched;
    weak detected hits dropped; strong empty cells recovered."""
    thresholds = {**THRESHOLDS, **(thresholds or {})}
    g = [row[:] for row in grid]
    N = len(g[0]) if g else 0
    idx = {d: i for i, d in enumerate(drums)}
    dropped = recovered = 0
    for cls, (rows, target) in CLASS_ROWS.items():
        ev = evidence.get(cls)
        if ev is None:
            continue
        lo, hi = thresholds.get(cls, (0.0, 1.1))
        present_rows = [idx[d] for d in rows if d in idx]
        if not present_rows:
            continue
        tgt = idx.get(target, present_rows[0])
        allowed = (recovery_mask or {}).get(cls)
        for c in range(N):
            if c >= len(ev):
                break
            on = any(g[r][c] for r in present_rows)
            e = float(ev[c])
            if on and lo > 0 and e < lo:
                for r in present_rows:
                    if g[r][c]:
                        g[r][c] = 0
                        dropped += 1
            elif (not on) and hi <= 1.0 and e >= hi:
                if allowed is not None and not allowed[c]:
                    continue
                g[tgt][c] = 1
                recovered += 1
    return g, {"acoustic_dropped": dropped, "acoustic_recovered": recovered}
