"""Map ADTOF 5-class drum output to Drummer 10-class drum order.

ADTOF emits General-MIDI drum pitches. Drummer's pattern grid uses these 10
labels in this exact order (taken from music/Faint.zip pattern.json):

    0  Crash 1
    1  Crash 2
    2  Hi-Hat Open
    3  Hi-Hat Closed
    4  Ride
    5  Tom 1
    6  Tom 2
    7  Tom 3
    8  Snare
    9  Kick

ADTOF only knows 5 classes; we pick a single Drummer slot for each. Slots that
have no ADTOF source stay empty in the candidate grid.
"""

from __future__ import annotations

DRUMMER_DRUM_ORDER: list[str] = [
    "Crash 1",
    "Crash 2",
    "Hi-Hat Open",
    "Hi-Hat Closed",
    "Ride",
    "Tom 1",
    "Tom 2",
    "Snare",
    "Tom 3",
    "Kick",
]

# General MIDI drum pitch -> Drummer drum label
# Pitch 46 (HH Open) is synthesized by `disambiguate_hh.rewrite_midi_hh`
# from sustained ADTOF pitch-42 onsets — ADTOF itself can only emit
# "HH" generically (pitch 42).
# Pitch 51 (Ride) only appears in the Jarredou per-stem path; ADTOF
# merges Ride into Crash (49). All four cymbal-class pitches map to
# distinct Drummer slots.
ADTOF_PITCH_TO_DRUMMER: dict[int, str] = {
    35: "Kick",            # BD
    38: "Snare",           # SD
    42: "Hi-Hat Closed",   # HH (short transient — sustain ratio < threshold)
    46: "Hi-Hat Open",     # HH (long sustain — promoted by disambiguate_hh)
    47: "Tom 1",           # TT (single tom; no 1/2/3 distinction)
    49: "Crash 1",         # ADTOF: CY+RD merged. Jarredou: pure crash stem.
    51: "Ride",            # Jarredou per-stem only
}

# MT3 (mt3-infer mr_mt3 backend) emits the full GM drum-kit pitch range.
# This table covers every drum pitch MT3 can output; pitches we don't have
# a corresponding Drummer slot for are merged into the closest match.
#
# Drummer slots (10 total) and their GM equivalents:
#   Kick → 35/36; Snare → 38/40; HH Closed → 42/44; HH Open → 46;
#   Tom 1/2/3 → 41/43/45/47/48/50 (low→high); Crash 1/2 → 49/57;
#   Ride → 51/53; everything else (China 52, Splash 55, Cowbell 56)
#   collapses to the closest cymbal slot.
#
# Tom mapping convention: we order toms low→high so dense fills hit
# distinct slots. GM uses {41:Low Floor, 43:High Floor, 45:Low, 47:Low-Mid,
# 48:Hi-Mid, 50:High}. Drummer has 3 tom slots: Tom 1 (highest pitch),
# Tom 2 (mid), Tom 3 (lowest). This matches the Faint.zip reference.
MT3_PITCH_TO_DRUMMER: dict[int, str] = {
    35: "Kick",            # Acoustic Bass Drum
    36: "Kick",            # Bass Drum 1 (most common)
    37: "Snare",           # Side Stick → fold into Snare
    38: "Snare",           # Acoustic Snare
    39: "Snare",           # Hand Clap → folded
    40: "Snare",           # Electric Snare
    41: "Tom 3",           # Low Floor Tom
    42: "Hi-Hat Closed",
    43: "Tom 3",           # High Floor Tom
    44: "Hi-Hat Closed",   # Pedal Hi-Hat → folded into Closed
    45: "Tom 2",           # Low Tom
    46: "Hi-Hat Open",
    47: "Tom 2",           # Low-Mid Tom
    48: "Tom 1",           # Hi-Mid Tom
    49: "Crash 1",         # Crash Cymbal 1
    50: "Tom 1",           # High Tom
    51: "Ride",            # Ride Cymbal 1
    52: "Crash 2",         # Chinese Cymbal → Crash 2 slot
    53: "Ride",            # Ride Bell
    54: "Hi-Hat Closed",   # Tambourine → fold (rare in drum stems)
    55: "Crash 2",         # Splash Cymbal → Crash 2 slot
    56: "Crash 1",         # Cowbell → fold
    57: "Crash 2",         # Crash Cymbal 2
    59: "Ride",            # Ride Cymbal 2
}


# Stem-first transcriber: emits a fixed subset of GM pitches that the
# `transcribe_stem_first` module picks per Jarredou stem after
# within-stem audio-physics disambiguation (Tom 1/2/3 by spectral
# centroid, Crash 1/2 by spectral centroid). The pitch numbers below
# are exactly what `transcribe_stem_first._TOM_GM_PITCH` and
# `_CRASH_GM_PITCH` emit — keep them in sync.
STEM_FIRST_PITCH_TO_DRUMMER: dict[int, str] = {
    35: "Kick",             # from kick.wav
    38: "Snare",            # from snare.wav
    42: "Hi-Hat Closed",    # from hh.wav (open/closed split by disambiguate_hh later)
    46: "Hi-Hat Open",      # synthesized by disambiguate_hh.rewrite_midi_hh
    43: "Tom 3",            # toms.wav low cluster (floor)
    45: "Tom 2",            # toms.wav mid cluster
    48: "Tom 1",            # toms.wav high cluster
    49: "Crash 1",          # crash.wav brighter cluster
    51: "Ride",             # from ride.wav
    57: "Crash 2",          # crash.wav darker cluster
}


# Inverse lookup for evaluation collapsing (see evaluate.py)
DRUMMER_TO_ADTOF_GROUP: dict[str, str] = {
    "Kick": "Kick",
    "Snare": "Snare",
    "Hi-Hat Closed": "Hi-Hat Closed",
    "Hi-Hat Open": "Hi-Hat Closed",   # ADTOF can't tell open/closed -> collapse to closed
    "Tom 1": "Tom 1",
    "Tom 2": "Tom 1",
    "Tom 3": "Tom 1",
    "Crash 1": "Crash 1",
    "Crash 2": "Crash 1",
    "Ride": "Crash 1",                # ADTOF merges Ride and Crash
}


def drummer_index(label: str) -> int:
    return DRUMMER_DRUM_ORDER.index(label)
