"""Auto-route a song to the better transcriber (ADTOF vs Jarredou).

We pick based on **peak kick density** measured directly on the drum stem.
The hypothesis (from the 4-fixture experiment):
  - ADTOF wins on songs with ordinary kick density (Faint 0.90, Jump 0.79)
  - Jarredou wins on songs with bursts of dense double-bass that ADTOF
    under-detects (Rumbling +13%)

Implementation:
  1. Band-pass the drum stem at the kick frequency band (50-130 Hz)
  2. Run librosa onset detection on the filtered signal
  3. Slide a 1-second window with 0.25s hop; count onsets per window
  4. If p95 of that count ≥ DENSE_KICK_THRESHOLD, route to Jarredou

Threshold tuned on Faint/21Guns/Jump/Rumbling — known to be over-fit. With
more songs we'd train a small classifier or expose this to the user.

Diagnostic dict is returned alongside the decision so the choice is
auditable.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
from scipy.signal import butter, filtfilt


DENSE_KICK_THRESHOLD: int = 6  # p95 of 1-sec kick onsets — bumps to Jarredou


@dataclass
class RoutingDecision:
    transcriber: str
    p95_density: int
    p99_density: int
    max_density: int
    score: float

    def as_dict(self) -> dict:
        return {
            "transcriber": self.transcriber,
            "p95_density": self.p95_density,
            "p99_density": self.p99_density,
            "max_density": self.max_density,
            "score": round(self.score, 3),
            "threshold": DENSE_KICK_THRESHOLD,
        }


def _kick_band_onsets(drums_wav: Path, *, sr: int = 22050) -> np.ndarray:
    y, sr_loaded = librosa.load(str(drums_wav), sr=sr, mono=True)
    if len(y) == 0:
        return np.array([])
    # Band-pass 50-130 Hz to isolate kick fundamentals (above sub-bass rumble,
    # below snare body & low toms)
    nyq = sr_loaded / 2
    bb, aa = butter(4, [50 / nyq, 130 / nyq], btype="band")
    yk = filtfilt(bb, aa, y)
    yk = np.nan_to_num(yk).astype(np.float32)
    o_env = librosa.onset.onset_strength(y=yk, sr=sr_loaded, hop_length=256)
    if o_env.size == 0 or float(o_env.max()) <= 0.0:
        return np.array([])
    norm = o_env / max(float(o_env.max()), 1e-6)
    return librosa.onset.onset_detect(
        onset_envelope=norm,
        sr=sr_loaded,
        hop_length=256,
        units="time",
        delta=0.10,
        wait=int(0.04 * sr_loaded / 256),
    )


def route(drums_wav: str | Path) -> RoutingDecision:
    """Inspect the drum stem and return the recommended transcriber."""
    drums_wav = Path(drums_wav).resolve()
    onsets = _kick_band_onsets(drums_wav)

    if onsets.size == 0:
        return RoutingDecision(
            transcriber="adtof",
            p95_density=0,
            p99_density=0,
            max_density=0,
            score=0.0,
        )

    duration_sec = float(librosa.get_duration(path=str(drums_wav)))
    starts = np.arange(0, max(duration_sec - 1.0, 0) + 1e-6, 0.25)
    densities = np.array([
        int(((onsets >= t) & (onsets < t + 1.0)).sum()) for t in starts
    ])
    p95 = int(np.percentile(densities, 95))
    p99 = int(np.percentile(densities, 99))
    pmax = int(densities.max()) if densities.size else 0

    score = p95 / DENSE_KICK_THRESHOLD if DENSE_KICK_THRESHOLD > 0 else 0.0
    transcriber = "jarredou" if p95 >= DENSE_KICK_THRESHOLD else "adtof"
    return RoutingDecision(
        transcriber=transcriber,
        p95_density=p95,
        p99_density=p99,
        max_density=pmax,
        score=float(score),
    )


if __name__ == "__main__":
    import argparse, json

    parser = argparse.ArgumentParser(description="Auto-route song to ADTOF or Jarredou")
    parser.add_argument("drums_wav")
    args = parser.parse_args()
    decision = route(args.drums_wav)
    print(json.dumps(decision.as_dict(), indent=2))
