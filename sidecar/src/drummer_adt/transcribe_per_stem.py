"""Per-stem onset detection: emit GM-drum MIDI from Jarredou's 6 stems.

Each stem (kick/snare/toms/hh/ride/crash) is single-class, so a generic onset
detector (librosa.onset) can produce a clean event list without the model
needing to disambiguate classes. Compared to the ADTOF Frame-RNN this:

- Distinguishes Crash from Ride (ADTOF merges to "CY+RD")
- Tends to have higher recall on dense patterns (each stem is sparse,
  letting onset peak-picking be more aggressive)
- Has no model knowledge of typical drum-kit usage so can over-fire on
  bleed (e.g. a tom stem may pick up a faint kick echo)

Maps stem -> General MIDI drum pitch:
    kick   -> 35
    snare  -> 38
    toms   -> 47
    hh     -> 42
    ride   -> 51
    crash  -> 49
"""

from __future__ import annotations

from pathlib import Path

import librosa
import numpy as np
import pretty_midi
from scipy.signal import butter, sosfiltfilt


# Per-stem bandpass to suppress cross-stem bleed before onset detection.
#
# Jarredou's MDX23C drum separation is good but not perfect: at loud
# transients (especially song entries / chorus crashes), a small amount
# of energy bleeds into every other stem. Listening to each stem alone
# the bleed is sub-audible, but librosa.onset.onset_strength picks it
# up as a tiny onset spike — yielding the "every drum fires on bar 1"
# pathology where a simple kick-only intro shows up as kick + crash +
# HH-open + ride + tom1 + tom2 simultaneously.
#
# Bandpassing each stem to its drum's acoustic range (kick = low,
# cymbals = high) zeroes the bleed signal at filter time. Calibrated
# from standard drum-physics ranges; widened slightly to keep the
# attack transient intact.
BANDPASS_HZ: dict[str, tuple[float, float]] = {
    "kick":  (35,    220),     # fundamental + body
    "snare": (180,   8000),    # body + snare-rattle high
    "toms":  (70,    500),     # spans low floor → high rack
    "hh":    (4000,  16000),   # high freq only
    "ride":  (2500,  12000),   # ride bow + bell
    "crash": (3000,  16000),   # crash brilliance
}


STEM_TO_PITCH: dict[str, int] = {
    "kick": 35,
    "snare": 38,
    "toms": 47,
    "hh": 42,
    "ride": 51,
    "crash": 49,
}

# Per-stem peak-pick deltas (onset_strength is normalized to [0,1] roughly).
# Calibrated against ADTOF baseline on Faint/Rumbling: kick/snare/hh stems
# isolate cleanly so low delta is fine; toms/ride/crash stems have severe
# bleed from each other (cymbal energy spreads across all 3 cymbal stems),
# so we use higher delta to filter out the bleed peaks. Without this, Jarredou
# over-detects ~10x on those stems (e.g. Faint crash: 468 events vs 43 ref).
DEFAULT_DELTAS: dict[str, float] = {
    # Ghost-friendly: per the "treat ghost notes as normal" directive,
    # lowered snare delta 0.07 -> 0.04 so quieter snare ghost onsets
    # are caught. Hi-hat delta 0.07 -> 0.05 for the same reason on
    # 21Guns-style passages where the model dropped some 8ths.
    "kick": 0.07,
    "snare": 0.04,
    "toms": 0.20,
    "hh": 0.05,
    "ride": 0.25,
    "crash": 0.25,
}

# Minimum gap between consecutive onsets per stem (seconds).
DEFAULT_MIN_GAP_SEC: dict[str, float] = {
    "kick": 0.05,
    # Snare ghost notes can land 1/32 apart on dense fills; allow
    # closer onsets so we don't accidentally merge a ghost into the
    # preceding accent.
    "snare": 0.04,
    "toms": 0.08,
    "hh": 0.04,
    "ride": 0.15,
    "crash": 0.15,
}

# Per-stem absolute-amplitude gate (fraction of the stem's peak amplitude).
# Drops the very-quiet cross-stem bleed that the spectral-flux detector
# fires on (diagnostic: false onsets are 10-100× quieter than real hits;
# gating at ~5% of peak took snare onset-F1 0.72→0.91 on Jump, 0.81→0.98
# on 21Guns). Lower for hi-hat/ride where soft hits are genuinely musical.
DEFAULT_AMP_GATE: dict[str, float] = {
    "kick": 0.05,
    "snare": 0.05,
    "toms": 0.06,
    "hh": 0.03,
    "ride": 0.03,
    "crash": 0.04,
}


def _bandpass(y: np.ndarray, sr: int, lo_hz: float, hi_hz: float) -> np.ndarray:
    """Zero-phase bandpass via a 4th-order Butterworth applied twice
    (`sosfiltfilt`). Clamps to the Nyquist limit so high sample rates
    don't trip the filter design.
    """
    nyquist = sr / 2.0
    lo_n = max(20.0, lo_hz) / nyquist
    hi_n = min(nyquist - 1.0, hi_hz) / nyquist
    if hi_n <= lo_n or lo_n >= 1.0:
        return y
    sos = butter(4, [lo_n, hi_n], btype="band", output="sos")
    return sosfiltfilt(sos, y)


def detect_onsets_from_audio(
    y: np.ndarray,
    sr_loaded: int,
    *,
    delta: float,
    min_gap_sec: float,
    bandpass_hz: tuple[float, float] | None = None,
    amp_gate: float = 0.0,
) -> list[tuple[float, float]]:
    """Onset detection on an already-decoded mono waveform.

    Split out from `_detect_onsets` so callers that already hold the
    audio (the stem-first transcriber needs the same waveform again for
    its RMS dominance pass) don't pay a second `librosa.load` per stem.

    See `_detect_onsets` for the `bandpass_hz` rationale.
    """
    if y is None or len(y) == 0:
        return []

    if bandpass_hz is not None:
        y = _bandpass(y, sr_loaded, *bandpass_hz)

    o_env = librosa.onset.onset_strength(y=y, sr=sr_loaded)
    if o_env.size == 0 or float(o_env.max()) <= 0.0:
        return []

    # Normalize so deltas are scale-independent
    norm_env = o_env / max(float(o_env.max()), 1e-6)

    onset_frames = librosa.onset.onset_detect(
        onset_envelope=norm_env,
        sr=sr_loaded,
        units="frames",
        backtrack=False,
        delta=delta,
        wait=int(min_gap_sec * sr_loaded / 512),  # default hop = 512
    )
    if onset_frames.size == 0:
        return []
    times = librosa.frames_to_time(onset_frames, sr=sr_loaded)

    # Velocity: re-read normalized strength at each onset
    velocities = norm_env[onset_frames]
    if velocities.max() > 0:
        velocities = velocities / velocities.max()

    # Absolute-amplitude gate. The spectral-flux detector fires on very
    # quiet cross-stem bleed (a sharp flux *change* even at ~1% of the
    # stem's peak amplitude), which is the dominant false-positive source
    # (diagnostic: false onsets are 10-100× quieter than real hits). Drop
    # onsets whose local peak amplitude is below `amp_gate × stem-peak`.
    if amp_gate > 0.0:
        peak = float(np.max(np.abs(y))) if y.size else 0.0
        if peak > 0.0:
            win = max(1, int(0.02 * sr_loaded))
            thr = amp_gate * peak
            kept: list[tuple[float, float]] = []
            for t, v in zip(times, velocities):
                c = int(t * sr_loaded)
                seg = y[c : c + win]
                local = float(np.max(np.abs(seg))) if seg.size else 0.0
                if local >= thr:
                    kept.append((float(t), max(20, min(127, int(round(20 + 100 * v))))))
            return kept

    return [
        (float(t), max(20, min(127, int(round(20 + 100 * v)))))
        for t, v in zip(times, velocities)
    ]


def _detect_onsets(
    wav_path: Path,
    *,
    sr: int = 22050,
    delta: float,
    min_gap_sec: float,
    bandpass_hz: tuple[float, float] | None = None,
    amp_gate: float = 0.0,
) -> list[tuple[float, float]]:
    """Return a list of (time_sec, velocity) for onsets in `wav_path`.

    velocity is derived from peak onset_strength, normalized to MIDI 1-127.

    `bandpass_hz=(lo, hi)` filters the audio to a drum-acoustic band
    before computing onset_strength — drops cross-stem bleed whose
    energy lies outside the band (e.g. kick bleed into crash.wav has
    all its energy < 250 Hz, so a 3-16 kHz bandpass on crash zeros it).
    """
    y, sr_loaded = librosa.load(str(wav_path), sr=sr, mono=True)
    return detect_onsets_from_audio(
        y,
        sr_loaded,
        delta=delta,
        min_gap_sec=min_gap_sec,
        bandpass_hz=bandpass_hz,
        amp_gate=amp_gate,
    )


def transcribe_from_stems(
    stem_paths: dict[str, Path],
    midi_out: str | Path,
    *,
    deltas: dict[str, float] | None = None,
    min_gaps: dict[str, float] | None = None,
    amp_gates: dict[str, float] | None = None,
) -> Path:
    """Build a GM-drum MIDI file from per-stem onset detection."""
    midi_out = Path(midi_out).resolve()
    midi_out.parent.mkdir(parents=True, exist_ok=True)

    deltas = {**DEFAULT_DELTAS, **(deltas or {})}
    min_gaps = {**DEFAULT_MIN_GAP_SEC, **(min_gaps or {})}
    amp_gates = {**DEFAULT_AMP_GATE, **(amp_gates or {})}

    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=0, is_drum=True, name="Jarredou+librosa")

    for stem_label, wav_path in stem_paths.items():
        if stem_label not in STEM_TO_PITCH:
            continue
        events = _detect_onsets(
            Path(wav_path),
            delta=deltas[stem_label],
            min_gap_sec=min_gaps[stem_label],
            bandpass_hz=BANDPASS_HZ.get(stem_label),
            amp_gate=amp_gates.get(stem_label, 0.0),
        )
        pitch = STEM_TO_PITCH[stem_label]
        for t, vel in events:
            inst.notes.append(
                pretty_midi.Note(
                    velocity=vel,
                    pitch=pitch,
                    start=t,
                    end=t + 0.05,
                )
            )
    pm.instruments.append(inst)
    pm.write(str(midi_out))
    return midi_out


if __name__ == "__main__":
    import argparse, json

    parser = argparse.ArgumentParser(description="Per-stem onset detection -> MIDI")
    parser.add_argument("stems_dir", help="directory containing Jarredou drums_(<label>)_*.wav")
    parser.add_argument("midi_out")
    args = parser.parse_args()

    stems_dir = Path(args.stems_dir)
    stem_paths: dict[str, Path] = {}
    for label in STEM_TO_PITCH:
        match = next(stems_dir.glob(f"*({label})*.wav"), None)
        if match is None:
            raise SystemExit(f"missing stem '{label}' in {stems_dir}")
        stem_paths[label] = match
    out = transcribe_from_stems(stem_paths, args.midi_out)
    print(f"wrote {out}")
