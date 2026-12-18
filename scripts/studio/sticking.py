"""Validate and project Drummer 1.8.7 per-hit sticking at the stored grid boundary."""
import json
import re

from .meter import bar_widths

VALID_HANDS = ("R", "L", "r", "l")
_HAND_RE = re.compile(r"^[RLrl-]{1,2}$")


def attacks(kind):
    if not kind:
        return []
    if kind in (4, 7, 11):
        return [0, 1]
    return [1 if kind in (6, 9, 13) else 0]


def hand_mask(kind, value):
    if not isinstance(value, str) or not _HAND_RE.fullmatch(value):
        return ""
    parts = attacks(kind)
    if 1 in parts:
        first = value[0] if 0 in parts else "-"
        second = value[1] if len(value) > 1 else "-"
        result = first + second
    elif parts:
        result = value[0]
    else:
        result = ""
    return result if any(ch in VALID_HANDS for ch in result) else ""


def _entries(raw, grid, drums):
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("sticking must be a map")
    rows = dict(zip(drums, grid))
    for key, hand in raw.items():
        if not isinstance(key, str):
            raise ValueError(f"Invalid sticking key: {key}")
        drum, sep, column = key.rpartition(":")
        if not sep or not column.isascii() or not column.isdecimal() or len(column) > 8:
            raise ValueError(f"Invalid sticking key: {key}")
        if drum not in rows or drum == "Kick":
            raise ValueError(f"Invalid sticking drum: {drum}")
        if not isinstance(hand, str) or not _HAND_RE.fullmatch(hand):
            raise ValueError(f"Invalid sticking value {hand!r} for {key}")
        yield drum, int(column), hand, rows[drum]


def split_sticking(raw, grid, drums, stride, widths, techniques=None):
    bars = [{} for _ in widths]
    for drum, column, hand, row in _entries(raw, grid, drums):
        bar, cell = divmod(column, stride)
        if bar >= len(widths) or cell >= widths[bar]:
            raise ValueError(f"Sticking out of range at {drum}:{column}")
        local = f"{drum}:{cell}"
        bar_tech = techniques[bar] if techniques and bar < len(techniques) else {}
        if bar_tech.get(local) == "hihat-pedal":
            raise ValueError(f"Sticking disallowed on hihat-pedal at {drum}:{column}")
        if hand_mask(row[column], hand) != hand:
            raise ValueError(f"Sticking {hand!r} does not match cell state at {drum}:{column}")
        if local in bars[bar]:
            raise ValueError(f"Duplicate sticking at {drum}:{column}")
        bars[bar][local] = hand
    return bars


def validate_local_sticking(raw, grid, drums, bar, stride, width, bar_techniques=None):
    result = {}
    tech = bar_techniques or {}
    for drum, cell, hand, row in _entries(raw, grid, drums):
        if cell >= width:
            raise ValueError(f"Bar {bar + 1}: sticking out of range at {drum}:{cell}")
        key = f"{drum}:{cell}"
        if tech.get(key) == "hihat-pedal":
            raise ValueError(f"Bar {bar + 1}: sticking disallowed on hihat-pedal at {key}")
        state = row[bar * stride + cell]
        if hand_mask(state, hand) != hand:
            raise ValueError(f"Bar {bar + 1}: sticking {hand!r} does not match hit at {key}")
        if key in result:
            raise ValueError(f"Duplicate sticking at {key} in bar {bar + 1}")
        result[key] = hand
    return result


def stored_sticking(directory, bars, grid, drums, stride, meters, techniques=None):
    widths = bar_widths(meters)
    if any("sticking" in bar for bar in bars):
        return [
            validate_local_sticking(
                bar.get("sticking"),
                grid,
                drums,
                i,
                stride,
                widths[i],
                techniques[i] if techniques and i < len(techniques) else None,
            )
            for i, bar in enumerate(bars[:len(widths)])
        ]
    source = directory / "document_source.json"
    if not source.is_file():
        return []
    pattern = json.loads(source.read_text(encoding="utf-8")).get("pattern", {})
    raw = pattern.get("sticking")
    if not raw:
        return []
    original = dict(zip(pattern["drums"], pattern["grid"]))
    if len(meters) != pattern.get("bars") or any(
        list(row) != original.get(drum) for drum, row in zip(drums, grid) if drum in original
    ):
        return []
    return split_sticking(raw, grid, drums, stride, widths, techniques)
