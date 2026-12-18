"""Audio-only hi-hat state refinement for the OMR pipeline.

The visual OMR determines hi-hat rhythm; this module uses cached audio energy
only to distinguish open and closed state when the visual labels are degenerate.
It never calls a remote model.
"""
from __future__ import annotations

import hashlib
import json
import zipfile
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent.parent

from musicxml_to_grid import DRUMS  # noqa: E402

CPB = 16
CACHE_DIR = ROOT / ".cache" / "omr_audio_hh"


def _hh_indices() -> tuple[int, int]:
    return DRUMS.index("Hi-Hat Open"), DRUMS.index("Hi-Hat Closed")


def _candidate_hh_slots(grid: list[list[int]], bar0: int) -> set[int]:
    oi, ci = _hh_indices()
    base = bar0 * CPB
    return {
        c
        for c in range(CPB)
        if base + c < len(grid[0]) and (grid[oi][base + c] or grid[ci][base + c])
    }


def _song_audio_path(song: str) -> Path | None:
    for mp3 in (
        ROOT / "music" / song / f"{song}.audio.mp3",
        ROOT / "music" / f"{song}.mp3",
    ):
        if mp3.exists():
            return mp3
    return None


def _song_audio_hash(song: str) -> str | None:
    existing = [
        p for p in (
            ROOT / "music" / song / f"{song}.audio.mp3",
            ROOT / "music" / f"{song}.mp3",
        )
        if p.exists()
    ]
    for mp3 in existing:
        h = hashlib.sha256(mp3.read_bytes()).hexdigest()[:16].lower()
        if _find_hh_stem(h) is not None:
            return h
    if existing:
        return hashlib.sha256(existing[0].read_bytes()).hexdigest()[:16].lower()
    return None


def _load_reference_meta(song: str) -> dict[str, Any]:
    zpath = ROOT / "music" / f"{song}.zip"
    if zpath.exists():
        with zipfile.ZipFile(zpath) as z:
            payload = json.loads(z.read("pattern.json"))
        pat = payload.get("pattern", payload)
        return {
            "bpm": pat.get("bpm"),
            "bars": pat.get("bars"),
            "timeSignature": pat.get("timeSignature", [4, 4]),
            "barBpmOverrides": pat.get("barBpmOverrides") or {},
            "backgroundMusicOffset": pat.get("backgroundMusicOffset"),
        }

    # Studio projects no longer keep the legacy music/<song>.zip fixture.  Read
    # timing from the non-label metadata beside the grid instead of disabling
    # audio-state calibration merely because that archive is absent.
    #
    # NOTE: this branch reads a numerator only and assumes an x/4 meter, and the
    # caller times cells with the fixed 16-cell stride (CPB). That holds for every
    # grid this calibration runs on today, because OMR output is always a 16-wide
    # x/4 grid (it never runs on `source: "score"` documents). A non-x/4 OMR grid
    # would need the real meter from `studio.meter` and per-bar widths here.
    song_dir = ROOT / "music" / song
    manifest: dict[str, Any] = {}
    beats: dict[str, Any] = {}
    for path, target in (
        (song_dir / "omr_manifest.json", manifest),
        (song_dir / "beats.json", beats),
    ):
        if path.exists():
            try:
                target.update(json.loads(path.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                pass
    bars = manifest.get("bars")
    ts = beats.get("time_signature_numerator") or 4
    return {
        "bpm": manifest.get("bpm") or beats.get("bpm"),
        "bars": bars,
        "timeSignature": [int(ts), 4],
        "barBpmOverrides": {},
        "backgroundMusicOffset": manifest.get("offsetMs"),
    }


def _cell_times(*, bars: int, cpb: int, bpm: float, beats_per_bar: int,
                start_sec: float, bar_bpm_overrides: dict[str, Any] | None = None) -> list[float]:
    ov = {int(k): float(v) for k, v in (bar_bpm_overrides or {}).items()}
    out: list[float] = []
    t = start_sec
    for b in range(bars):
        bbpm = ov.get(b, bpm)
        cell = beats_per_bar * 60.0 / bbpm / cpb
        for c in range(cpb):
            out.append(t + c * cell)
        t += beats_per_bar * 60.0 / bbpm
    return out


def _two_means(values: list[float]) -> tuple[float, float, float]:
    """Return (low_center, high_center, threshold) for a 1D two-cluster split."""
    if not values:
        return 0.0, 0.0, 0.0
    lo, hi = min(values), max(values)
    if hi <= lo:
        return lo, hi, hi
    c0, c1 = lo, hi
    for _ in range(30):
        g0 = [v for v in values if abs(v - c0) <= abs(v - c1)]
        g1 = [v for v in values if abs(v - c0) > abs(v - c1)]
        if g0:
            c0 = sum(g0) / len(g0)
        if g1:
            c1 = sum(g1) / len(g1)
    low, high = sorted((c0, c1))
    return low, high, (low + high) / 2.0


def _find_hh_stem(audio_hash: str | None) -> Path | None:
    if not audio_hash:
        return None
    kit = ROOT / "src-tauri" / "sidecar" / "audio-cache" / audio_hash / "stems" / audio_hash / "drum_kit"
    if not kit.exists():
        return None
    return next(iter(kit.glob("*(hh)*.wav")), None)


def _cache_first_downbeat(audio_hash: str | None) -> float | None:
    if not audio_hash:
        return None
    meta = ROOT / "src-tauri" / "sidecar" / "audio-cache" / audio_hash / f"{audio_hash}.json"
    if not meta.exists():
        return None
    try:
        return float(json.loads(meta.read_text(encoding="utf-8", errors="ignore"))["_meta"]["first_downbeat_sec"])
    except Exception:
        return None


def should_use_audio_hh_state(
    *, open_hits: int, closed_hits: int, min_hits: int = 8, edge_fraction: float = 0.05
) -> bool:
    """Whether audio may replace the score's open/closed labels.

    Audio-state clustering is useful when the printed/parsed score contains no
    usable articulation distinction (all or almost all hits landed in one HH
    row).  When visual OMR already found both states, song-section loudness can
    masquerade as open/closed clusters and overwrite correct notation; keep the
    visual labels in that case.
    """
    total = int(open_hits) + int(closed_hits)
    if total < min_hits:
        return False
    open_fraction = open_hits / total
    return open_fraction <= edge_fraction or open_fraction >= 1.0 - edge_fraction


def count_leading_empty_bars(grid: list[list[int]], total: int, cpb: int = CPB) -> int:
    """Count score-heading/rest bars before the first printed drum event."""
    for bar0 in range(max(0, int(total))):
        lo, hi = bar0 * cpb, (bar0 + 1) * cpb
        if any(any(row[lo:hi]) for row in grid):
            return bar0
    return max(0, int(total))


def apply_audio_hh_state(
    grid: list[list[int]],
    total: int,
    *,
    song: str,
    bpm: float | None,
    beats_per_bar: int | None,
    start_sec: float | None,
    leading_bars: int | None,
    audio_hash: str | None,
) -> tuple[list[list[int]], dict[str, Any]]:
    """Classify HH open/closed state from the separated HH stem.

    The visual OMR provides the HH rhythm. Audio only picks the state per bar by
    clustering per-bar HH-stem energy; this avoids asking audio to find note
    placement, which is the harder/noisier task.
    """
    oi, ci = _hh_indices()
    open_hits = sum(bool(value) for value in grid[oi])
    closed_hits = sum(bool(value) for value in grid[ci])
    if not should_use_audio_hh_state(open_hits=open_hits, closed_hits=closed_hits):
        total_hh = open_hits + closed_hits
        return grid, {
            "enabled": False,
            "reason": "visual HH state is already non-degenerate",
            "open_hits": open_hits,
            "closed_hits": closed_hits,
            "open_fraction": open_hits / total_hh if total_hh else 0.0,
        }
    try:
        import librosa
        import numpy as np
        from drummer_adt.transcribe_per_stem import BANDPASS_HZ, _bandpass
    except Exception as exc:  # noqa: BLE001
        return grid, {"enabled": False, "reason": f"audio deps unavailable: {type(exc).__name__}: {exc}"}

    meta = _load_reference_meta(song)
    if bpm is None:
        bpm = float(meta.get("bpm") or 0)
    if beats_per_bar is None:
        beats_per_bar = int((meta.get("timeSignature") or [4, 4])[0])
    if leading_bars is None:
        archived_leading = (
            max(0, total - int(meta["bars"])) if meta.get("bars") else 0
        )
        # Studio metadata often records the full OMR bar count, unlike the old
        # reference archive which excluded heading rests.  The visual grid can
        # supply that offset without consulting annotation labels.
        leading_bars = max(archived_leading, count_leading_empty_bars(grid, total))
    if audio_hash is None:
        audio_hash = _song_audio_hash(song)
    if start_sec is None:
        start_sec = _cache_first_downbeat(audio_hash)
    if not bpm or start_sec is None:
        return grid, {"enabled": False, "reason": "missing bpm/start_sec"}
    stem = _find_hh_stem(audio_hash)
    if stem is None:
        return grid, {"enabled": False, "reason": "missing HH stem cache", "audio_hash": audio_hash}

    sr = 22050
    hop = 512
    y, sr = librosa.load(str(stem), sr=sr, mono=True)
    yb = _bandpass(y, sr, *BANDPASS_HZ["hh"])
    spec = abs(librosa.stft(yb, n_fft=1024, hop_length=hop))
    freq = librosa.fft_frequencies(sr=sr, n_fft=1024)
    env = spec[(freq >= 5000) & (freq <= 16000)].mean(axis=0)
    env = env / max(float(env.max()), 1e-9)

    ref_bars = total - leading_bars
    times = _cell_times(
        bars=ref_bars,
        cpb=CPB,
        bpm=float(bpm),
        beats_per_bar=int(beats_per_bar),
        start_sec=float(start_sec),
        bar_bpm_overrides=meta.get("barBpmOverrides"),
    )
    features: dict[int, float] = {}
    for bar in range(1, total + 1):
        slots = _candidate_hh_slots(grid, bar - 1)
        ref_bar0 = bar - 1 - leading_bars
        if not slots or not (0 <= ref_bar0 < ref_bars):
            continue
        vals = []
        for c in slots:
            idx = ref_bar0 * CPB + c
            if idx >= len(times):
                continue
            fr = int(times[idx] * sr / hop)
            if 2 <= fr + 22 < len(env):
                peak = float(env[max(0, fr - 2):fr + 3].max())
                tail = float(env[fr + 8:fr + 22].mean())
                # Absolute tail is the most stable separator on Faint; peak helps
                # when the stem is quieter but still sustained.
                vals.append(max(tail, 0.55 * peak))
        if vals:
            features[bar] = float(np.median(vals))
    if len(features) < 4:
        return grid, {"enabled": False, "reason": "not enough HH audio features", "audio_hash": audio_hash}

    low, high, thr = _two_means(list(features.values()))
    # If the two clusters are not strongly separated, do not rewrite state. A weak
    # split often means "same hi-hat state, different loudness" (Jump), not
    # open-vs-closed state.
    min_ratio = 2.5
    if high < max(0.03, low * min_ratio):
        return grid, {"enabled": False, "reason": "weak open/closed separation",
                      "low": low, "high": high, "threshold": thr,
                      "min_ratio": min_ratio}

    new_grid = [list(r) for r in grid]
    changed = 0
    states: dict[int, str] = {}
    for bar, feat in features.items():
        state_open = feat >= thr
        states[bar] = "open" if state_open else "closed"
        base = (bar - 1) * CPB
        for c in _candidate_hh_slots(grid, bar - 1):
            was_open = bool(new_grid[oi][base + c])
            if was_open != state_open:
                changed += 1
            new_grid[oi][base + c] = 1 if state_open else 0
            new_grid[ci][base + c] = 0 if state_open else 1
    return new_grid, {
        "enabled": True,
        "audio_hash": audio_hash,
        "stem": str(stem.relative_to(ROOT)),
        "leading_bars": leading_bars,
        "start_sec": start_sec,
        "bpm": bpm,
        "low": low,
        "high": high,
        "threshold": thr,
        "changed": changed,
        "states": states,
    }


