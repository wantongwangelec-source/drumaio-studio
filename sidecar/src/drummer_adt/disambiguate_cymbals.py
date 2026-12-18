"""Within-stem cymbal disambiguation: split crash.wav onsets into Crash 1 / Crash 2.

Jarredou MDX23C's crash.wav contains all crash-cymbal hits — the
previous per-stem transcriber mapped every hit to GM 49 (Crash 1) →
Drummer's Crash 2 slot was always empty.

Most drum kits have two crashes pitched differently (one bigger /
darker, one smaller / brighter). The brighter has a higher spectral
centroid; the darker has more low-frequency body. We classify each
crash onset by centroid in the 200 ms after the hit:

  * higher half of centroid range → Crash 1 (brighter / smaller)
  * lower half → Crash 2 (darker / heavier)

When the song uses essentially one crash (spread < 35 %), everything
collapses to Crash 1.

Ride.wav is left alone — Jarredou separates ride bell from ride bow
within a single stem, but the in-the-mix variation is small and
genre conventions handle the bell-vs-bow distinction during postprocessing
layer rather than audio-physics.
"""

from __future__ import annotations

import logging
from pathlib import Path

import librosa
import numpy as np

log = logging.getLogger(__name__)


# Centroid spread below this → treat as single-crash song.
_SINGLE_CRASH_SPREAD = 0.35

# Window after onset to measure spectral centroid. Cymbal sustain
# pollutes too long a window with the next onset's energy on dense
# crash patterns, so we keep this short (~200 ms which is one
# 16th-note at 75 BPM, plenty of cymbal-onset signal).
_WINDOW_SEC = 0.20


def _onset_centroids(
    crash_wav: str | Path,
    onset_times: list[float],
    *,
    sr: int = 22050,
) -> list[float]:
    """Return the spectral centroid (Hz) at each crash onset."""
    if not onset_times:
        return []
    try:
        y, sr_loaded = librosa.load(str(crash_wav), sr=sr, mono=True)
    except Exception as exc:  # noqa: BLE001
        log.warning("disambiguate_cymbals: load %s failed: %s", crash_wav, exc)
        return [0.0] * len(onset_times)
    if y.size == 0:
        return [0.0] * len(onset_times)

    centroids: list[float] = []
    window_n = int(_WINDOW_SEC * sr_loaded)
    for t in onset_times:
        start = max(0, int(t * sr_loaded))
        end = min(len(y), start + window_n)
        if end - start < 256:
            centroids.append(0.0)
            continue
        seg = y[start:end]
        try:
            c = librosa.feature.spectral_centroid(y=seg, sr=sr_loaded)
        except Exception:  # noqa: BLE001
            centroids.append(0.0)
            continue
        if c.size == 0:
            centroids.append(0.0)
        else:
            centroids.append(float(np.mean(c)))
    return centroids


def split_crash_onsets(
    crash_wav: str | Path,
    onset_times: list[float],
    *,
    sr: int = 22050,
) -> list[str]:
    """Return ['Crash 1' | 'Crash 2', ...] parallel to onset_times."""
    n = len(onset_times)
    if n == 0:
        return []
    if n < 3:
        return ["Crash 1"] * n

    centroids = _onset_centroids(crash_wav, onset_times, sr=sr)
    valid = [c for c in centroids if c > 0]
    if len(valid) < 3:
        return ["Crash 1"] * n

    spread = (max(valid) - min(valid)) / max(valid)
    if spread < _SINGLE_CRASH_SPREAD:
        return ["Crash 1"] * n

    # Two-class split at the median centroid of valid onsets.
    median = sorted(valid)[len(valid) // 2]
    return ["Crash 1" if c >= median else "Crash 2" for c in centroids]


# Bimodality gate for the adaptive split: 1-D 2-means must separate the
# centroids cleanly (between-cluster gap large vs within-cluster spread).
_BIMODAL_MIN_SEPARATION = 0.55  # silhouette-like ratio in [0,1]
_BIMODAL_MIN_MINORITY_FRAC = 0.12  # smaller cluster must hold ≥12% of hits


def _kmeans_1d_2(values: list[float], *, iters: int = 25) -> tuple[float, float, list[int]]:
    """Minimal 1-D 2-means. Returns (low_center, high_center, labels)."""
    import numpy as np

    arr = np.asarray(values, dtype=float)
    lo, hi = float(arr.min()), float(arr.max())
    c0, c1 = lo, hi
    labels = np.zeros(len(arr), dtype=int)
    for _ in range(iters):
        labels = (np.abs(arr - c1) < np.abs(arr - c0)).astype(int)
        if labels.all() or not labels.any():
            break
        nc0 = float(arr[labels == 0].mean())
        nc1 = float(arr[labels == 1].mean())
        if abs(nc0 - c0) < 1e-6 and abs(nc1 - c1) < 1e-6:
            c0, c1 = nc0, nc1
            break
        c0, c1 = nc0, nc1
    return c0, c1, labels.tolist()


def split_crash_onsets_adaptive(
    crash_wav: str | Path,
    onset_times: list[float],
    *,
    sr: int = 22050,
) -> tuple[list[str], dict]:
    """Crash 1/2 split via 1-D 2-means on onset spectral centroids.

    Improvement over `split_crash_onsets`: instead of a fixed 35%-spread
    gate + forced-median (≈50/50) split — which collapses to single-crash
    on dense punk mixes (21Guns: ref has 38 Crash 2, heuristic produced 0)
    — this clusters the centroids and keeps the two-class split ONLY when
    the clusters are genuinely bimodal (clean separation AND a non-trivial
    minority cluster). The split ratio is whatever the audio supports, not
    forced 50/50. Falls back to all-Crash 1 otherwise.

    Returns (labels, diag).
    """
    n = len(onset_times)
    if n < 3:
        return ["Crash 1"] * n, {"mode": "too-few"}
    centroids = _onset_centroids(crash_wav, onset_times, sr=sr)
    valid_idx = [i for i, c in enumerate(centroids) if c > 0]
    valid = [centroids[i] for i in valid_idx]
    if len(valid) < 3:
        return ["Crash 1"] * n, {"mode": "no-centroids"}

    c0, c1, labels = _kmeans_1d_2(valid)
    import numpy as np

    arr = np.asarray(valid)
    lab = np.asarray(labels)
    n0, n1 = int((lab == 0).sum()), int((lab == 1).sum())
    if n0 == 0 or n1 == 0:
        return ["Crash 1"] * n, {"mode": "unimodal"}
    # between-cluster gap vs within-cluster spread (silhouette-ish)
    within = float(np.std(arr[lab == 0])) + float(np.std(arr[lab == 1])) + 1e-9
    between = abs(c1 - c0)
    separation = between / (between + within)
    minority_frac = min(n0, n1) / len(valid)
    diag = {
        "mode": "split", "sep": round(separation, 3),
        "minority_frac": round(minority_frac, 3),
        "c_low": round(c0, 1), "c_high": round(c1, 1),
    }
    if separation < _BIMODAL_MIN_SEPARATION or minority_frac < _BIMODAL_MIN_MINORITY_FRAC:
        diag["mode"] = "unimodal-weak"
        return ["Crash 1"] * n, diag
    # higher centroid → Crash 1 (brighter), lower → Crash 2 (darker)
    threshold = (c0 + c1) / 2.0
    out = ["Crash 1"] * n
    for i, c in zip(valid_idx, valid):
        out[i] = "Crash 1" if c >= threshold else "Crash 2"
    return out, diag


def _cli() -> None:
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    ap = argparse.ArgumentParser(description="Crash 1/2 split via spectral centroid")
    ap.add_argument("crash_wav")
    ap.add_argument(
        "onset_times_csv",
        help='comma-separated onset times in seconds (e.g. "1.2,2.5,3.8")',
    )
    args = ap.parse_args()
    times = [float(s) for s in args.onset_times_csv.split(",") if s.strip()]
    labels = split_crash_onsets(args.crash_wav, times)
    for t, lbl in zip(times, labels):
        print(f"  t={t:.3f}s → {lbl}")


if __name__ == "__main__":
    _cli()
