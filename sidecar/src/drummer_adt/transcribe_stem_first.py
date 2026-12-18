"""Stem-first drum transcriber.

Pipeline:
  1. Demucs separates `drums.wav` from the mix (already done upstream).
  2. Jarredou MDX23C splits the drum stem into 6 sub-stems:
     kick / snare / toms / hh / ride / crash.
  3. Per-stem librosa onset detection (reuses `transcribe_per_stem`).
  4. **Within-stem disambiguation**:
       * toms.wav: spectral-centroid tercile → Tom 1 / 2 / 3
       * crash.wav: spectral-centroid median → Crash 1 / 2
       * hh.wav: existing `disambiguate_hh` decay analysis → Closed (42)
         vs Open (46). Skipped here because the hh-decay code is
         designed for the post-MIDI rewrite path; the stem-first emitter
         keeps hh.wav onsets as a single GM 42 and lets the existing
         `rewrite_midi_hh` run downstream in pipeline.py if desired.
  5. Emit a GM-drum MIDI with the full pitch range
     (Tom 1 = 48, Tom 2 = 45, Tom 3 = 43, Crash 1 = 49, Crash 2 = 57,
     plus Kick / Snare / HH / Ride).

The MIDI uses `STEM_FIRST_PITCH_TO_DRUMMER` (defined in `drum_mapping.py`)
so the quantizer maps every emitted pitch to the right Drummer slot.

Why this is better than ADTOF or pure-Jarredou for Tom / Crash:
  * ADTOF emits a single 5-class output (Kick / Snare / HH / Tom /
    Crash+Ride) — no Tom 1/2/3 distinction, no Crash 1/2 distinction.
  * Pure Jarredou per-stem maps every tom hit to one pitch → Tom 1
    only, every crash to one pitch → Crash 1 only.
  * Stem-first uses per-onset audio-physics (spectral centroid on the
    isolated stem) to split within each ambiguous class. Reliable when
    the kit's two crashes / multiple toms are noticeably different
    pitches; falls back to a single class when the spread is narrow.
"""

from __future__ import annotations

import logging
from pathlib import Path

import pretty_midi

from .disambiguate_cymbals import split_crash_onsets
from .disambiguate_toms import split_tom_onsets_by_pitch
from .transcribe_per_stem import (
    BANDPASS_HZ,
    DEFAULT_AMP_GATE,
    DEFAULT_DELTAS,
    DEFAULT_MIN_GAP_SEC,
    _bandpass,
    detect_onsets_from_audio,
)


import librosa
import numpy as np


# Cross-stem bleed suppression.
#
# Three layered defenses, applied in order:
#
#   1. Per-stem BANDPASS before onset detection (in transcribe_per_stem):
#      removes out-of-band bleed energy at filter time. e.g. a kick's
#      40-200 Hz bleed never reaches the crash detector (3-16 kHz).
#
#   2. Cross-stem RMS DOMINANCE check (this module, _suppress_dominated):
#      at each candidate onset's time, compare this stem's RMS to the
#      MAX RMS across all other stems. If this stem is < 30 % of the
#      loudest, it's a bleed shadow — drop. Matches what humans hear:
#      a real tom hit makes toms.wav loud relative to everything; a
#      snare bleed in toms.wav stays quiet next to the booming snare
#      stem.
#
#      Applied ONLY to toms / crash / ride (see _DOMINANCE_TARGETS) —
#      those are the stems with bad bleed-in. kick / snare / hh are left
#      alone because a real quiet hit on those (ghost snare, HHC tick
#      under a loud kick) can legitimately sit at 5-10 % of the loudest
#      stem's RMS and the cross-stem rule would shadow-kill it.
#
#   3. SIMULTANEOUS cap (this module, _suppress_simultaneous): when
#      > 4 stems still fire within 50 ms of each other after the above,
#      drop the weakest. Anatomical limit — one drummer can't play
#      more than 4 at once. Last-resort net for boundary transients.
_BLEED_MAX_SIMULTANEOUS = 4
_BLEED_WINDOW_SEC = 0.05  # 50 ms — 1/32-note at 150 BPM

# RMS dominance threshold. Keep an onset if this stem's amplitude is at
# least 30 % of the loudest stem at the same moment. Picked empirically:
# bleed is usually < 10 % of source; legitimate simultaneous hits
# (kick + crash chorus entry) sit close to each other at 70-100 %.
_DOMINANCE_THRESHOLD = 0.30
# RMS hop in samples (also frames used to align with onset times).
_RMS_HOP = 512

# Which stems get the cross-stem dominance check.
#
# Empirically only toms / crash / ride suffer from cross-stem bleed bad
# enough to need this layer: toms.wav catches snare-crack residue, the
# two cymbal stems catch each other's high-freq tail.
#
# kick / snare / hh detect cleanly after BANDPASS alone — running
# dominance on them does more harm than good: a real HHC tick can sit
# at 5 % of a snare's RMS while still being a legitimate note, and the
# dominance rule would shadow-kill it. Same story for quiet kicks under
# a loud crash hit. So we keep those three stems out of the check.
_DOMINANCE_TARGETS: frozenset[str] = frozenset({"toms", "crash", "ride"})

# Per-stem dominance threshold overrides. Ride is judged only against
# other cymbal stems (see _DOMINANCE_COMPETITORS_BY_STEM), so we can be
# stricter without deleting real ride taps just because a snare backbeat
# is louder. This rejects the common Jarredou failure mode where hh.wav
# is the true source but ride.wav carries a quieter bleed shadow.
#
# Crash entries are usually intentionally stacked with kick/snare/hat,
# and the separated crash stem can sit well below those sources even for
# a real hit. Keep the check, but make it much more recall-friendly so
# genuine crash placements survive.
_DOMINANCE_THRESHOLD_BY_STEM: dict[str, float] = {
    "crash": 0.05,
    "ride": 0.95,
}

_DOMINANCE_COMPETITORS_BY_STEM: dict[str, frozenset[str]] = {
    "crash": frozenset({"hh", "ride"}),
    "ride": frozenset({"hh", "crash"}),
}


def _suppress_dominated(
    stem_audio: dict[str, tuple[np.ndarray, int]],
    stem_events: dict[str, list[tuple[float, float]]],
    *,
    sr: int = 22050,
    window_sec: float = _BLEED_WINDOW_SEC,
    dominance_threshold: float = _DOMINANCE_THRESHOLD,
) -> tuple[dict[str, list[tuple[float, float]]], int]:
    """Drop onsets that sit in the loudness shadow of another stem.

    `stem_audio` maps stem label -> (mono waveform, sample-rate) that the
    caller has already decoded (we reuse it instead of re-loading each
    WAV — the onset pass already paid the decode cost).

    For each candidate onset at time t on stem X:
      * compute the max RMS in stem X over [t-window, t+window]
      * compute the max RMS over all OTHER stems in the same window
      * keep the onset only when X's RMS >= threshold(X) ×
        other-stems' max RMS

    This is the "what the human ear hears" check: a real tom hit makes
    toms.wav loud relative to every other stem; a snare bleed in
    toms.wav stays quiet next to the actual snare hit. Compares
    absolute amplitudes at the same moment, not rates of change.
    """
    rms_by_stem: dict[str, np.ndarray] = {}
    for label, (y, _sr) in stem_audio.items():
        if label not in stem_events:
            continue
        try:
            if y is None or y.size == 0:
                rms_by_stem[label] = np.array([])
                continue
            band = BANDPASS_HZ.get(label)
            y_for_rms = _bandpass(y, _sr, *band) if band else y
            rms = librosa.feature.rms(y=y_for_rms, hop_length=_RMS_HOP)[0]
            rms_by_stem[label] = rms
        except Exception as exc:  # noqa: BLE001
            log.warning("rms compute for %s failed: %s", label, exc)
            rms_by_stem[label] = np.array([])

    window_frames = max(1, int(window_sec * sr / _RMS_HOP))

    dropped = 0
    out: dict[str, list[tuple[float, float]]] = {}
    for label, events in stem_events.items():
        # Only apply dominance on bleed-prone stems. kick/snare/hh have
        # naturally low absolute amplitudes for legitimate quiet hits
        # (ghost snares, HHC ticks under a loud kick) and would be
        # over-pruned by the cross-stem comparison.
        if label not in _DOMINANCE_TARGETS:
            out[label] = list(events)
            continue
        this_rms = rms_by_stem.get(label)
        if this_rms is None or this_rms.size == 0:
            out[label] = list(events)
            continue
        threshold = _DOMINANCE_THRESHOLD_BY_STEM.get(label, dominance_threshold)
        kept: list[tuple[float, float]] = []
        for t, vel in events:
            frame = int(t * sr / _RMS_HOP)
            lo = max(0, frame - window_frames)
            hi = min(len(this_rms), frame + window_frames + 1)
            if lo >= hi:
                kept.append((t, vel))
                continue
            this_amp = float(this_rms[lo:hi].max())

            other_max = 0.0
            competitors = _DOMINANCE_COMPETITORS_BY_STEM.get(label)
            for other_label, other_rms in rms_by_stem.items():
                if other_label == label or other_rms.size == 0:
                    continue
                if competitors is not None and other_label not in competitors:
                    continue
                hi_o = min(len(other_rms), hi)
                if lo < hi_o:
                    other_max = max(other_max, float(other_rms[lo:hi_o].max()))

            # Keep if no competition (silent other stems) OR this stem
            # is loud enough relative to the strongest other.
            if other_max == 0 or this_amp >= threshold * other_max:
                kept.append((t, vel))
            else:
                dropped += 1
        out[label] = kept
    return out, dropped


def _suppress_simultaneous(
    stem_events: dict[str, list[tuple[float, float]]],
    *,
    max_simultaneous: int = _BLEED_MAX_SIMULTANEOUS,
    window_sec: float = _BLEED_WINDOW_SEC,
) -> tuple[dict[str, list[tuple[float, float]]], int]:
    """Drop the weakest onsets when too many stems fire at the same moment.

    Returns (filtered_events, n_dropped). Operates by greedy
    proximity-chaining: events within `window_sec` of any other group
    member join that group; groups exceeding `max_simultaneous` get
    trimmed to the top-velocity ones.

    Acts as the safety net AFTER the dominance check — only triggers
    in the rare case where 5+ stems all dominate (e.g. a true full-kit
    crash entry where everything is genuinely loud).
    """
    flat: list[tuple[float, str, float]] = []
    for label, events in stem_events.items():
        for t, vel in events:
            flat.append((t, label, vel))
    if not flat:
        return stem_events, 0
    flat.sort(key=lambda e: e[0])

    drop: set[tuple[str, float]] = set()
    group: list[tuple[float, str, float]] = [flat[0]]
    groups: list[list[tuple[float, str, float]]] = []
    for evt in flat[1:]:
        if evt[0] - group[-1][0] <= window_sec:
            group.append(evt)
        else:
            groups.append(group)
            group = [evt]
    groups.append(group)

    for g in groups:
        if len(g) <= max_simultaneous:
            continue
        # Sort by velocity desc; the top max_simultaneous survive.
        for t, label, vel in sorted(g, key=lambda e: -e[2])[max_simultaneous:]:
            drop.add((label, t))

    if not drop:
        return stem_events, 0
    out: dict[str, list[tuple[float, float]]] = {}
    for label, events in stem_events.items():
        out[label] = [(t, vel) for t, vel in events if (label, t) not in drop]
    return out, len(drop)

log = logging.getLogger(__name__)


# Drummer slot → GM pitch (matches `STEM_FIRST_PITCH_TO_DRUMMER` in
# drum_mapping.py, defined below).
_TOM_GM_PITCH = {
    "Tom 1": 48,  # Hi-Mid Tom
    "Tom 2": 45,  # Low Tom
    "Tom 3": 43,  # High Floor Tom
}
_CRASH_GM_PITCH = {
    "Crash 1": 49,  # Crash Cymbal 1
    "Crash 2": 57,  # Crash Cymbal 2
}

# Pitch mapping for stems that don't require disambiguation.
_DIRECT_PITCH = {
    "kick": 35,   # Acoustic Bass Drum
    "snare": 38,  # Acoustic Snare
    "hh": 42,     # Closed Hi-Hat — open/closed split happens later
    "ride": 51,   # Ride Cymbal 1
}


def transcribe_stem_first(
    stem_paths: dict[str, Path],
    midi_out: str | Path,
    *,
    deltas: dict[str, float] | None = None,
    min_gaps: dict[str, float] | None = None,
) -> Path:
    """Build a GM-drum MIDI from Jarredou's 6 stems, disambiguating toms
    and crashes within their stem before emit.

    `stem_paths` is the dict returned by `separate_drum_kit.separate_drum_kit`
    — keys must include kick / snare / toms / hh / ride / crash.
    """
    midi_out = Path(midi_out).resolve()
    midi_out.parent.mkdir(parents=True, exist_ok=True)

    deltas = {**DEFAULT_DELTAS, **(deltas or {})}
    min_gaps = {**DEFAULT_MIN_GAP_SEC, **(min_gaps or {})}

    # Stage 1: decode each stem ONCE, then run onset detection on the
    # decoded waveform. The same waveforms are reused by the dominance
    # pass below so each WAV is only decoded a single time.
    sr = 22050
    stem_audio: dict[str, tuple[np.ndarray, int]] = {}
    stem_events: dict[str, list[tuple[float, float]]] = {}
    for stem_label in ("kick", "snare", "toms", "hh", "ride", "crash"):
        wav = stem_paths.get(stem_label)
        if wav is None:
            log.warning("transcribe_stem_first: missing stem %s; skipping", stem_label)
            continue
        try:
            y, sr_loaded = librosa.load(str(Path(wav)), sr=sr, mono=True)
        except Exception as exc:  # noqa: BLE001
            log.warning("transcribe_stem_first: load %s failed: %s", wav, exc)
            continue
        stem_audio[stem_label] = (y, sr_loaded)
        events = detect_onsets_from_audio(
            y,
            sr_loaded,
            delta=deltas.get(stem_label, 0.07),
            min_gap_sec=min_gaps.get(stem_label, 0.05),
            bandpass_hz=BANDPASS_HZ.get(stem_label),
            amp_gate=DEFAULT_AMP_GATE.get(stem_label, 0.0),
        )
        stem_events[stem_label] = events

    pre_total = sum(len(v) for v in stem_events.values())

    # Stage 2a: cross-stem RMS dominance check. The principled bleed
    # rejection: at the time of a candidate onset on stem X, compare
    # X's RMS to the loudest other stem's RMS in the same window. If
    # X is in the shadow (< 30 % of the leader), it's bleed.
    stem_events, n_dom_dropped = _suppress_dominated(stem_audio, stem_events, sr=sr)
    # Stage 2b: simultaneous-fire cap as a last-resort net for cases
    # where even dominance leaves > 4 stems firing at the same moment.
    stem_events, n_sim_dropped = _suppress_simultaneous(stem_events)
    total_dropped = n_dom_dropped + n_sim_dropped
    log.info(
        "transcribe_stem_first: pre-suppression %d onsets, "
        "dominance dropped %d, simultaneous-cap dropped %d → %d remain",
        pre_total, n_dom_dropped, n_sim_dropped, pre_total - total_dropped,
    )

    # Stage 3: emit MIDI with within-stem disambiguation for toms / crashes.
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(
        program=0, is_drum=True, name="StemFirst (Jarredou + librosa)"
    )

    # Direct-pitch stems.
    for stem_label, pitch in _DIRECT_PITCH.items():
        for t, vel in stem_events.get(stem_label, []):
            inst.notes.append(
                pretty_midi.Note(velocity=vel, pitch=pitch, start=t, end=t + 0.05)
            )

    # toms.wav → 3-way split via spectral centroid.
    tom_events = stem_events.get("toms") or []
    if tom_events:
        toms_wav = stem_paths.get("toms")
        tom_times = [t for t, _v in tom_events]
        tom_classes = split_tom_onsets_by_pitch(toms_wav, tom_times)
        log.info(
            "transcribe_stem_first: %d tom hits split → %s",
            len(tom_events),
            {k: tom_classes.count(k) for k in ("Tom 1", "Tom 2", "Tom 3")},
        )
        for (t, vel), tom_class in zip(tom_events, tom_classes):
            pitch = _TOM_GM_PITCH.get(tom_class, _TOM_GM_PITCH["Tom 1"])
            inst.notes.append(
                pretty_midi.Note(velocity=vel, pitch=pitch, start=t, end=t + 0.05)
            )

    # crash.wav → 2-way split via spectral centroid.
    crash_events = stem_events.get("crash") or []
    if crash_events:
        crash_wav = stem_paths.get("crash")
        crash_times = [t for t, _v in crash_events]
        crash_classes = split_crash_onsets(crash_wav, crash_times)
        log.info(
            "transcribe_stem_first: %d crash hits split → %s",
            len(crash_events),
            {k: crash_classes.count(k) for k in ("Crash 1", "Crash 2")},
        )
        for (t, vel), crash_class in zip(crash_events, crash_classes):
            pitch = _CRASH_GM_PITCH.get(crash_class, _CRASH_GM_PITCH["Crash 1"])
            inst.notes.append(
                pretty_midi.Note(velocity=vel, pitch=pitch, start=t, end=t + 0.05)
            )

    pm.instruments.append(inst)
    pm.write(str(midi_out))
    return midi_out


def _cli() -> None:
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    ap = argparse.ArgumentParser(
        description="Stem-first transcribe: per-stem onset + within-stem disambiguation"
    )
    ap.add_argument(
        "stems_dir",
        help="directory containing Jarredou drums_(<label>)_*.wav",
    )
    ap.add_argument("midi_out")
    args = ap.parse_args()

    stems_dir = Path(args.stems_dir)
    stem_paths: dict[str, Path] = {}
    for label in ("kick", "snare", "toms", "hh", "ride", "crash"):
        match = next(stems_dir.glob(f"*({label})*.wav"), None)
        if match is None:
            raise SystemExit(f"missing stem '{label}' in {stems_dir}")
        stem_paths[label] = match
    out = transcribe_stem_first(stem_paths, args.midi_out)
    print(f"wrote {out}")


if __name__ == "__main__":
    _cli()
