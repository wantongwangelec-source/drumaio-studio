"""Native Drummer companion tempo, independent of the score's editing tempo."""
import math


def checked_source_tempo(value, total):
    if value is None:
        return None

    def bpm(value):
        if type(value) not in (float, int) or not math.isfinite(value) or not 20 <= value <= 360:
            raise ValueError("伴奏源速度不合法 / Invalid backing source tempo")
        return value

    if not isinstance(value, dict) or not isinstance(value.get("barBpmOverrides", {}), dict):
        raise ValueError("伴奏源速度不合法 / Invalid backing source tempo")
    overrides = {}
    for bar, rate in value.get("barBpmOverrides", {}).items():
        if not bar.isascii() or not bar.isdecimal() or len(bar) > 4 or not 0 <= int(bar) < total:
            raise ValueError("伴奏源小节编号不合法 / Invalid backing source tempo bar")
        key = str(int(bar))
        if key in overrides:
            raise ValueError("Duplicate backing source tempo bar")
        overrides[key] = bpm(rate)
    return {"bpm": bpm(value.get("bpm")), "barBpmOverrides": overrides}
