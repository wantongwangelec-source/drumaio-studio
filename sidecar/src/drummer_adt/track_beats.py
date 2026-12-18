"""Robust beat / downbeat tracking via beat_this + librosa ensemble.

beat_this gives reliable DOWNBEAT positions (it has a dedicated head for them)
but its raw beats can be very noisy on rhythmically complex songs (Rumbling
had IBI stdev = 0.43 s; Faint = 0.009 s).

librosa.beat.beat_track does a tempogram + dynamic-programming beat search
that's far more stable (stdev ~0.01s on every fixture), but it does NOT
predict downbeats and frequently picks half- or double-time.

Strategy:
  1. Run beat_this for downbeats (always trust these)
  2. Run librosa for tempo + beats
  3. Octave-normalize librosa BPM to be the ~same multiple as beat_this
     (so if librosa says 162 and beat_this says 81, halve librosa beats)
  4. Use whichever beat sequence has lower IBI stdev — librosa wins on
     rhythmically complex songs, beat_this wins on straight 4/4 pop
"""

from __future__ import annotations

import json
from pathlib import Path
from statistics import median

import librosa
import numpy as np


_F2B_CACHE: dict[tuple[str, str, bool], object] = {}


def _pick_device() -> str:
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def _get_tracker(
    checkpoint: str = "final0",
    device: str | None = None,
    dbn: bool = False,
) -> "File2Beats":
    """Get a cached File2Beats tracker.

    DBN postprocessing is OFF by default — empirically it didn't help on our
    fixtures (mode-anchored BPM in this module already does what DBN tries
    to do, and DBN over-corrected on 21Guns).
    """
    from beat_this.inference import File2Beats

    if dbn:
        device = "cpu"  # madmom DBN forces float64, MPS doesn't support it
    else:
        device = device or _pick_device()
    key = (checkpoint, device, dbn)
    if key in _F2B_CACHE:
        return _F2B_CACHE[key]
    tracker = File2Beats(checkpoint_path=checkpoint, device=device, dbn=dbn)
    _F2B_CACHE[key] = tracker
    return tracker


def _stable_bpm_from_ibi(ibi: list[float]) -> float:
    """Mode-anchored BPM: median IBI then average of ±20% inliers."""
    if not ibi:
        return 0.0
    sorted_ibi = sorted(ibi)
    med = sorted_ibi[len(sorted_ibi) // 2]
    if med <= 0:
        return 0.0
    inliers = [d for d in sorted_ibi if abs(d - med) <= 0.2 * med]
    if not inliers:
        return 60.0 / med
    avg = sum(inliers) / len(inliers)
    return 60.0 / avg if avg > 0 else 0.0


def _ibi_stdev(beats: np.ndarray) -> float:
    if len(beats) < 3:
        return float("inf")
    return float(np.std(np.diff(beats)))


def _octave_normalize(
    candidate_beats: np.ndarray,
    candidate_bpm: float,
    anchor_bpm: float,
) -> tuple[np.ndarray, float]:
    """Halve/double librosa's beat sequence so its tempo matches beat_this's octave."""
    if anchor_bpm <= 0 or candidate_bpm <= 0:
        return candidate_beats, candidate_bpm

    beats = candidate_beats
    bpm = candidate_bpm
    # If librosa is ~2x beat_this, take every other beat
    while bpm > 1.5 * anchor_bpm and len(beats) > 4:
        beats = beats[::2]
        bpm = bpm / 2
    # If librosa is ~half beat_this, interpolate midpoints
    while bpm < 0.7 * anchor_bpm and len(beats) > 1:
        midpoints = (beats[:-1] + beats[1:]) / 2
        merged = np.empty(len(beats) + len(midpoints))
        merged[0::2] = beats
        merged[1::2] = midpoints
        beats = merged
        bpm = bpm * 2
    return beats, bpm


def _onset_alignment_score(
    beats: np.ndarray, onset_env: np.ndarray, env_times: np.ndarray
) -> float:
    """Mean normalized onset strength at the beat times.

    Measures whether a beat sequence actually lands on attacks. A
    constant-tempo grid scores high on a constant-tempo song but drifts
    off the attacks (and scores low) on a song with section-level tempo
    changes — exactly the case where the IBI-stdev criterion alone would
    wrongly prefer it.
    """
    if len(beats) < 2 or onset_env.size == 0:
        return 0.0
    nm = onset_env / max(float(onset_env.max()), 1e-9)
    idx = np.searchsorted(env_times, beats)
    vals: list[float] = []
    for i in idx:
        lo = max(0, int(i) - 1)
        hi = min(len(nm), int(i) + 2)
        if hi > lo:
            vals.append(float(nm[lo:hi].max()))
    return float(np.mean(vals)) if vals else 0.0


def _time_signature_numerator(beats: np.ndarray, downbeats: np.ndarray) -> int:
    """Strong 4/4 prior — only return 3 with overwhelming evidence."""
    if len(downbeats) < 4 or len(beats) < 4:
        return 4
    counts: list[int] = []
    for d0, d1 in zip(downbeats[:-1], downbeats[1:]):
        n = int(((beats >= d0 - 1e-3) & (beats < d1 - 1e-3)).sum())
        if 1 <= n <= 12:
            counts.append(n)
    if not counts:
        return 4
    n_three = sum(1 for c in counts if c == 3)
    n_four = sum(1 for c in counts if c == 4)
    if n_three / len(counts) >= 0.7 and n_four / len(counts) < 0.15:
        return 3
    return 4


def _downbeats_from_beats(beats: np.ndarray, ref_downbeats: np.ndarray, numerator: int):
    """Re-anchor downbeats onto a chosen beat grid: keep the first reference
    downbeat's PHASE (which beat-of-bar the grid starts on), then mark every
    `numerator`-th beat from the nearest beat to that phase."""
    if len(beats) == 0 or numerator < 1:
        return ref_downbeats
    phase = 0
    if len(ref_downbeats):
        phase = int(np.argmin(np.abs(beats - ref_downbeats[0])))
    return beats[phase % numerator::numerator]


def track_beats(
    audio_path: str | Path,
    json_out: str | Path | None = None,
    *,
    checkpoint: str = "final0",
    device: str | None = None,
    dbn: bool = False,
) -> dict:
    audio_path = Path(audio_path).resolve()

    # 1) beat_this for downbeats and a baseline tempo
    tracker = _get_tracker(checkpoint=checkpoint, device=device, dbn=dbn)
    bt_beats, bt_downbeats = tracker(str(audio_path))
    bt_beats = np.asarray(bt_beats, dtype=np.float64)
    bt_downbeats = np.asarray(bt_downbeats, dtype=np.float64)
    bt_bpm = _stable_bpm_from_ibi(np.diff(bt_beats).tolist())
    bt_stdev = _ibi_stdev(bt_beats)

    # 2) librosa for a stable beat sequence and tempogram tempo
    y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
    lr_tempo, lr_beats = librosa.beat.beat_track(y=y, sr=sr, units="time")
    if hasattr(lr_tempo, "__len__") and len(lr_tempo) > 0:
        lr_tempo = float(lr_tempo[0])
    else:
        lr_tempo = float(lr_tempo)
    lr_beats = np.asarray(lr_beats, dtype=np.float64)
    lr_beats, lr_tempo = _octave_normalize(lr_beats, lr_tempo, bt_bpm)
    lr_stdev = _ibi_stdev(lr_beats)
    lr_bpm = _stable_bpm_from_ibi(np.diff(lr_beats).tolist())

    # 3) Pick the more stable beat sequence.
    # librosa wins when beat_this is noisy — BUT only when it doesn't lose
    # contact with the actual attacks. On a song with real section-level
    # tempo changes, beat_this follows the tempo (high IBI stdev, beats on
    # the attacks) while librosa's near-constant grid drifts off them; the
    # stdev criterion alone would pick the wrong one.
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    env_times = librosa.times_like(onset_env, sr=sr)
    bt_align = _onset_alignment_score(bt_beats, onset_env, env_times)
    lr_align = _onset_alignment_score(lr_beats, onset_env, env_times)
    use_librosa = (
        len(lr_beats) > 8
        and lr_stdev * 1.5 < bt_stdev
        and lr_align >= bt_align - 0.05
    )
    chosen_beats = lr_beats if use_librosa else bt_beats
    chosen_bpm = lr_bpm if use_librosa else bt_bpm
    chosen_source = "librosa" if use_librosa else "beat_this"

    # When the two trackers basically agree (<1.5 BPM apart) the choice is a
    # coin flip on noise — prefer whichever lands closer to a whole BPM.
    # Charts are written at integer tempos; DL measured 127.05 (beat_this)
    # vs 127.78 (librosa) and the fractional pick drifted the grid ~1.3s by
    # the last bar even though the true tempo was 127.
    if abs(lr_bpm - bt_bpm) < 1.5 and len(lr_beats) > 8:
        def _int_dist(x: float) -> float:
            return abs(x - round(x))
        if _int_dist(bt_bpm) < _int_dist(lr_bpm) and use_librosa:
            use_librosa = False
        elif _int_dist(lr_bpm) < _int_dist(bt_bpm) and not use_librosa:
            use_librosa = True
        chosen_beats = lr_beats if use_librosa else bt_beats
        chosen_bpm = lr_bpm if use_librosa else bt_bpm
        chosen_source = "librosa" if use_librosa else "beat_this"

    # derive downbeats from the CHOSEN beat grid when librosa won: walk the
    # beats with the beat_this-derived meter so downbeats stay phase-locked
    # to the beats actually used downstream (mixed-source grids produced
    # first_downbeat offsets).
    if use_librosa:
        chosen_downbeats = _downbeats_from_beats(
            chosen_beats, bt_downbeats, _time_signature_numerator(chosen_beats, bt_downbeats))
    else:
        chosen_downbeats = bt_downbeats

    payload = {
        "source": chosen_source,
        "beats": chosen_beats.tolist(),
        "downbeats": np.asarray(chosen_downbeats).tolist(),
        "bpm": chosen_bpm,
        "time_signature_numerator": _time_signature_numerator(chosen_beats, bt_downbeats),
        "first_downbeat_ms": (
            int(round(float(chosen_downbeats[0]) * 1000)) if len(chosen_downbeats) else 0
        ),
        "_diag": {
            "beat_this_bpm": round(bt_bpm, 2),
            "beat_this_ibi_stdev": round(bt_stdev, 4),
            "librosa_bpm": round(lr_bpm, 2),
            "librosa_ibi_stdev": round(lr_stdev, 4),
            "beat_this_onset_align": round(bt_align, 3),
            "librosa_onset_align": round(lr_align, 3),
        },
    }

    if json_out is not None:
        json_out = Path(json_out).resolve()
        json_out.parent.mkdir(parents=True, exist_ok=True)
        json_out.write_text(json.dumps(payload, indent=2))
    return payload


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Run beat_this+librosa ensemble beat/downbeat tracker")
    parser.add_argument("audio")
    parser.add_argument("json_out")
    parser.add_argument("--checkpoint", default="final0")
    parser.add_argument("--device", default=None)
    parser.add_argument("--dbn", action="store_true")
    args = parser.parse_args()

    payload = track_beats(args.audio, args.json_out, checkpoint=args.checkpoint, device=args.device, dbn=args.dbn)
    diag = payload["_diag"]
    print(
        f"source={payload['source']} BPM={payload['bpm']:.2f} numer={payload['time_signature_numerator']} "
        f"#beats={len(payload['beats'])} #downbeats={len(payload['downbeats'])} "
        f"first_downbeat_ms={payload['first_downbeat_ms']}\n"
        f"  diag: beat_this BPM={diag['beat_this_bpm']} stdev={diag['beat_this_ibi_stdev']} | "
        f"librosa BPM={diag['librosa_bpm']} stdev={diag['librosa_ibi_stdev']}"
    )
