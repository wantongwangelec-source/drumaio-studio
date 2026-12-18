"""Within-stem tom disambiguation: split toms.wav onsets into Tom 1/2/3.

The Jarredou MDX23C drum-kit separator emits one `toms.wav` containing
all tom hits (rack toms + floor toms) of the song. The previous per-stem
transcriber mapped every tom onset to a single GM pitch (47) → all toms
collapsed into Drummer's Tom 1 slot.

This module looks at each onset's local spectrum on the toms stem and
assigns Tom 1 (high rack), Tom 2 (mid rack), or Tom 3 (low / floor) by
spectral centroid. Physically: small high-tuned toms have higher
centroids (~300-500 Hz region), large floor toms lower (~80-200 Hz),
mid toms in between.

Strategy:
  1. For each onset, measure spectral centroid in the 150 ms window
     after the hit.
  2. If all onsets land in a narrow band (< 40 % relative spread),
     assume the song uses a single tom and label them all Tom 1.
  3. Otherwise split by terciles — top third = Tom 1, middle = Tom 2,
     bottom = Tom 3. Terciles are robust to outliers (one stray bleed
     onset can't shift the boundaries the way k-means can on small N).

Robust to:
  * single-tom songs (all hits identical centroid → all Tom 1)
  * very short onset lists (< 3 hits → all Tom 1)
  * stem bleed peaks (clamped via window; outliers get the extreme
    cluster but don't pollute the others)

Returns a list of class labels parallel to the input `onset_times`.
"""

from __future__ import annotations

import logging
from pathlib import Path

import librosa
import numpy as np

log = logging.getLogger(__name__)


# Empirical fallback thresholds in Hz. Used when there are too few
# onsets to do percentile clustering reliably. Calibrated against a
# typical pop/rock drum kit at 22050 Hz sample rate.
_TOM1_MIN_HZ = 230.0
_TOM2_MIN_HZ = 140.0

# Centroid spread (max-min)/max below this → treat as single-tom song.
# 0.40 means the centroids of all hits fit within 60 % of the max
# centroid — a single drum's overtone variance, not different drums.
_SINGLE_TOM_SPREAD = 0.40

# Window after onset to measure spectral centroid.
_WINDOW_SEC = 0.15


def _onset_centroids(
    toms_wav: str | Path,
    onset_times: list[float],
    *,
    sr: int = 22050,
) -> list[float]:
    """Return the spectral centroid (Hz) at each onset.

    On any error returns 0.0 for that onset — callers should expect
    occasional zeros (they end up in the lowest tier).
    """
    if not onset_times:
        return []
    try:
        y, sr_loaded = librosa.load(str(toms_wav), sr=sr, mono=True)
    except Exception as exc:  # noqa: BLE001
        log.warning("disambiguate_toms: load %s failed: %s", toms_wav, exc)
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


def split_tom_onsets_by_pitch(
    toms_wav: str | Path,
    onset_times: list[float],
    *,
    sr: int = 22050,
) -> list[str]:
    """Return ['Tom 1' | 'Tom 2' | 'Tom 3', ...] parallel to onset_times.

    See module docstring for the algorithm.
    """
    n = len(onset_times)
    if n == 0:
        return []
    if n < 3:
        # Too few to cluster — default to Tom 1 (most common in pop fills).
        return ["Tom 1"] * n

    centroids = _onset_centroids(toms_wav, onset_times, sr=sr)
    valid = [c for c in centroids if c > 0]
    if len(valid) < 3:
        return ["Tom 1"] * n

    spread = (max(valid) - min(valid)) / max(valid)
    if spread < _SINGLE_TOM_SPREAD:
        # Single-tom song — all the same drum.
        return ["Tom 1"] * n

    # Tercile split — robust to a few outlier centroids.
    sorted_valid = sorted(valid)
    p33 = sorted_valid[len(sorted_valid) // 3]
    p67 = sorted_valid[2 * len(sorted_valid) // 3]

    # Hybrid: if the auto-terciles happen to land in obviously wrong
    # bands (e.g. p33 > 400 Hz means everything is high), fall back to
    # the empirical Hz thresholds — keeps the system stable on
    # one-tom-dominant songs where the spread > 40 % comes from a
    # single outlier in the other direction.
    if p67 < _TOM2_MIN_HZ:
        # Almost all toms are low — call them Tom 3, but spread the
        # top quintile to Tom 2 so fills still get some variation.
        thresholds = (sorted_valid[int(0.8 * len(sorted_valid))], 0.0)
        labels_by_rank = ("Tom 2", "Tom 3", "Tom 3")
    elif p33 > _TOM1_MIN_HZ:
        # Almost all toms are high.
        thresholds = (_TOM1_MIN_HZ, sorted_valid[int(0.2 * len(sorted_valid))])
        labels_by_rank = ("Tom 1", "Tom 1", "Tom 2")
    else:
        thresholds = (max(p67, _TOM1_MIN_HZ), max(p33, _TOM2_MIN_HZ))
        labels_by_rank = ("Tom 1", "Tom 2", "Tom 3")

    high_thr, mid_thr = thresholds
    out: list[str] = []
    for c in centroids:
        if c >= high_thr:
            out.append(labels_by_rank[0])
        elif c >= mid_thr:
            out.append(labels_by_rank[1])
        else:
            out.append(labels_by_rank[2])
    return out


def _cli() -> None:
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    ap = argparse.ArgumentParser(description="Tom 1/2/3 split via spectral centroid")
    ap.add_argument("toms_wav")
    ap.add_argument(
        "onset_times_csv",
        help='comma-separated onset times in seconds (e.g. "1.2,1.5,1.8")',
    )
    args = ap.parse_args()

    times = [float(s) for s in args.onset_times_csv.split(",") if s.strip()]
    labels = split_tom_onsets_by_pitch(args.toms_wav, times)
    for t, lbl in zip(times, labels):
        print(f"  t={t:.3f}s → {lbl}")


if __name__ == "__main__":
    _cli()
