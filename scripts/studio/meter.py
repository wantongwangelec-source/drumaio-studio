"""Time-signature model, mirroring `web/src/drummer-shared/domain/meter.ts`.

The grid is always a sixteenth-note cell grid: a meter ``[beats, denominator]`` occupies
``beats * 16 // denominator`` cells, so 6/8 is twelve cells and stays 6/8 — it is never rewritten
as 3/4 even though the two have the same length.

A score uses ONE stride (``cellsPerBar``): the widest bar in it. Every bar keeps that many
columns so ``bar * stride + cell`` always addresses the flat grid, and the columns a narrower bar
does not use are padding — never played, edited, selected or exported.

The Python and TypeScript modules must agree on every rule: they read and write the same documents.
"""
import re
from fractions import Fraction

MAX_BEATS = 16
DENOMINATORS = (2, 4, 8, 16)
DEFAULT_METER = (4, 4)

SHUFFLE_8_OFFSETS = (Fraction(0), Fraction(1, 3), Fraction(2, 3), Fraction(5, 6))
SHUFFLE_8_HALF_STEPS = (Fraction(1, 6), Fraction(1, 6), Fraction(1, 12), Fraction(1, 12))


def cell_timing(cell, shuffle=False):
    """Return the start and half-step of the actual playback cell in quarter notes."""
    if not shuffle:
        return Fraction(cell, 4), Fraction(1, 8)
    beat, sub = divmod(cell, 4)
    return beat + SHUFFLE_8_OFFSETS[sub], SHUFFLE_8_HALF_STEPS[sub]


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def valid_meter(value):
    """``[beats, denominator]`` with 1..16 beats and a power-of-two denominator up to 16."""
    return (
        isinstance(value, (list, tuple)) and len(value) == 2
        and _is_int(value[0]) and 1 <= value[0] <= MAX_BEATS
        and _is_int(value[1]) and value[1] in DENOMINATORS
    )


def checked_meter(value, label="time signature"):
    if not valid_meter(value):
        raise ValueError(f"{label} must be [beats, denominator] with 1..16 beats "
                         "and denominator 2, 4, 8 or 16")
    return [int(value[0]), int(value[1])]


def sixteenth_steps(meter):
    return meter[0] * 16 // meter[1]


def quarter_notes_per_bar(meter):
    """Bar length in quarter notes — what tempo and bar timing are measured in."""
    return meter[0] * 4 / meter[1]


def bar_steps(meter):
    return sixteenth_steps(meter)


def bar_widths(meters):
    """Cell count of each bar in a list of meters."""
    return [sixteenth_steps(m) for m in meters]


def grid_stride(meters):
    """The one column count every bar of the score is laid out with."""
    return max(sixteenth_steps(m) for m in meters) if meters else sixteenth_steps(DEFAULT_METER)


def is_padding_cell(meter, cell):
    """True when `cell` is past the end of this bar."""
    return cell >= sixteenth_steps(meter)


def default_meter(doc):
    """The score's default meter.

    ``timeSignature`` (``[beats, denominator]``) is authoritative because it carries the note
    value. Documents written before meters had a note value only carry ``ts``, the numerator of an
    x/4 meter, which keeps reading as before. If both are present they must agree on the beats.
    """
    signature = doc.get("timeSignature")
    ts = doc.get("ts")
    if signature is None:
        beats = ts if ts is not None else 4
        if not _is_int(beats) or not 1 <= beats <= MAX_BEATS:
            raise ValueError("ts must be an integer from 1 to 16")
        return [beats, 4]
    signature = checked_meter(signature)
    if ts is not None and (_is_int(ts) is False or ts != signature[0]):
        raise ValueError("ts and timeSignature disagree on the number of beats")
    return signature


def valid_bar_meters(value, bars):
    """Validate a drummer ``barTimeSignatures`` map: zero-based bar index -> meter.

    Keys follow drummer's rule exactly — ``0`` or a digit string with no leading zero.
    """
    if value is None:
        return True
    if not isinstance(value, dict):
        return False
    for key, meter in value.items():
        if not isinstance(key, str) or not re.fullmatch(r"0|[1-9][0-9]*", key):
            return False
        if int(key) >= bars or not valid_meter(meter):
            return False
    return True


def pattern_bar_meters(signature, bars, overrides):
    """Expand the zero-based per-bar overrides used by Drumaio Pattern documents."""
    if not valid_bar_meters(overrides, bars):
        raise ValueError("小节拍号不合法 / invalid bar time signatures")
    overrides = overrides or {}
    return [list(overrides.get(str(index), signature)) for index in range(bars)]


def bar_meters(doc, total):
    """The meter of every bar: an explicit ``bars[i].meter`` override, else the default."""
    base = default_meter(doc)
    entries = doc.get("bars") or []
    meters = []
    for index in range(total):
        entry = entries[index] if index < len(entries) and isinstance(entries[index], dict) else {}
        override = entry.get("meter")
        meters.append(checked_meter(override, f"bar {index + 1} meter") if override is not None else list(base))
    return meters


def validate_stride(stride, widths):
    """`stride` must be exactly the widest bar, so every bar fits and no column is wasted."""
    if not _is_int(stride) or stride <= 0 or not widths or stride != max(widths):
        raise ValueError("cellsPerBar must equal the widest bar's cell count")
