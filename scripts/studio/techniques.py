"""Validate and project Drummer's per-hit techniques at the stored grid boundary."""
import json

from .meter import bar_widths


# Sound stems match the bundled kit directories. MIDI uses verified GM percussion pitches.
TECHNIQUES = {
    "Snare": {"snare-cross-stick": ("snare-cross-stick", 37), "snare-rimshot": ("snare-rimshot", None)},
    "Ride": {"ride-bell": ("ride-bell", 53)},
    "Hi-Hat Closed": {"hihat-pedal": ("hihat-pedal", 44)},
    "Hi-Hat Open": {"hihat-half": ("hihat-half", None)},
    "Crash 1": {"cymbal-choke": ("crash-choke", None)},
    "Crash 2": {"cymbal-choke": ("crash2-choke", None)},
    "China": {"cymbal-choke": ("china-choke", None)},
}


def _entries(raw, grid, drums):
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("cellTechniques must be a map")
    rows = dict(zip(drums, grid))
    for key, technique in raw.items():
        drum, sep, column = key.rpartition(":")
        if not sep or not column.isascii() or not column.isdecimal() or len(column) > 8:
            raise ValueError(f"Invalid cell technique key: {key}")
        if drum not in rows or not isinstance(technique, str) or technique not in TECHNIQUES.get(drum, {}):
            raise ValueError(f"Invalid cell technique {technique} for {drum}")
        yield drum, int(column), technique, rows[drum]


def split_techniques(raw, grid, drums, stride, widths):
    bars = [{} for _ in widths]
    for drum, column, technique, row in _entries(raw, grid, drums):
        bar, cell = divmod(column, stride)
        if bar >= len(widths) or cell >= widths[bar] or not row[column]:
            raise ValueError(f"Cell technique {technique} requires a hit at {drum}:{column}")
        local = f"{drum}:{cell}"
        if local in bars[bar]:
            raise ValueError(f"Duplicate cell technique at {drum}:{column}")
        bars[bar][local] = technique
    return bars


def validate_local_techniques(raw, grid, drums, bar, stride, width):
    result = {}
    for drum, cell, technique, row in _entries(raw, grid, drums):
        if cell >= width or not row[bar * stride + cell]:
            raise ValueError(f"Bar {bar + 1}: {technique} requires a hit at {drum}:{cell}")
        key = f"{drum}:{cell}"
        if key in result:
            raise ValueError(f"Duplicate cell technique at {key} in bar {bar + 1}")
        result[key] = technique
    return result


def stored_techniques(directory, bars, grid, drums, stride, meters):
    widths = bar_widths(meters)
    if any("cellTechniques" in bar for bar in bars):
        return [validate_local_techniques(bar.get("cellTechniques"), grid, drums, i, stride, widths[i])
                for i, bar in enumerate(bars[:len(widths)])]
    source = directory / "document_source.json"
    if not source.is_file():
        return []
    pattern = json.loads(source.read_text(encoding="utf-8")).get("pattern", {})
    raw = pattern.get("cellTechniques")
    if not raw:
        return []
    # Older versions preserved the original field without loading it into the editor.
    # Recover it only while the original positions can still be identified.
    original = dict(zip(pattern["drums"], pattern["grid"]))
    if len(meters) != pattern.get("bars") or any(list(row) != original.get(drum)
            for drum, row in zip(drums, grid) if drum in original):
        raise ValueError("旧版技法位置无法确认，请重新导入原始 DMO / Reimport the original DMO to recover cell techniques")
    return split_techniques(raw, grid, drums, stride, widths)
