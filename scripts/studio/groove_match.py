"""Find the closest built-in grooves. A style reference for inaudible spots, never evidence of what was played."""
from __future__ import annotations

from collections import Counter
from functools import lru_cache

from .meter import cell_timing, grid_stride, pattern_bar_meters, sixteenth_steps
from .rhythm_packs import _bundled_packs, catalog
from .score_check import GHOSTS, _bar_range, attacks, normalize

VOICES = {"Kick": "kick", "Snare": "snare", "Hi-Hat Closed": "timeline", "Hi-Hat Open": "timeline", "Ride": "timeline"}
WEIGHT = {"kick": 0.35, "snare": 0.35, "timeline": 0.3}


@lru_cache(maxsize=1)
def _library():
    bars = []
    for rhythm, p in _bundled_packs()["patterns"].items():
        meters = pattern_bar_meters(p["timeSignature"], p["bars"], p.get("barTimeSignatures"))
        stride, shuffle = grid_stride(meters), p.get("grooveFeel") == "shuffle-8"
        for bar, meter in enumerate(meters):
            shape = set()
            for drum, row in zip(p["drums"], p["grid"]):
                for cell in range(sixteenth_steps(meter)):
                    state = int(row[bar * stride + cell], 16)
                    if state and drum in VOICES:
                        shape.add((drum, cell_timing(cell, shuffle)[0], state in GHOSTS))
            for t in (p.get("barTuplets") or {}).get(str(bar), []):
                for hit in t["hits"]:
                    from fractions import Fraction
                    q = Fraction(t["start"], 4) + Fraction(t["len"] * hit["slot"], 4 * t["count"])
                    shape.update((d, q, kind == 2) for d, kind in hit["drums"].items() if d in VOICES)
            if shape:
                bars.append((rhythm, bar, tuple(meter), p["bpm"], frozenset(shape)))
    return bars


def _names(lang):
    return {item["id"]: (item["name"], pack["name"]) for pack in catalog(lang)
            for chapter in pack["chapters"] for item in chapter["items"]}


def _score(a, b):
    """Weighted overlap by role. Hat, open hat and ride at the same place share the timeline role."""
    total = used = 0.0
    for role, weight in WEIGHT.items():
        x = {(q if role == "timeline" else (q, ghost)) for d, q, ghost in a if VOICES[d] == role}
        y = {(q if role == "timeline" else (q, ghost)) for d, q, ghost in b if VOICES[d] == role}
        if x or y:
            total += weight * len(x & y) / len(x | y)
            used += weight
    return total / used if used else 0.0


def match(doc, first, last, lang="en"):
    score = normalize(doc)
    bars = _bar_range(score, first, last)
    shapes = {}
    for h in attacks(score):
        if h.bar in bars and h.drum in VOICES and not (h.foot and h.drum != "Kick"):
            shapes.setdefault(h.bar, set()).add((h.drum, h.q, h.kind == "ghost"))
    if not shapes:
        return {"bar": first, "matches": []}
    keyed = {b: (tuple(score["meters"][b]), frozenset(s)) for b, s in shapes.items()}
    common = Counter(keyed.values()).most_common(1)[0][0]
    bar = min(b for b, k in keyed.items() if k == common)
    meter, shape = common
    bpm, names, best = score["rates"][bar], _names(lang), {}
    for rhythm, index, other_meter, other_bpm, other in _library():
        if other_meter != meter:
            continue
        value = _score(shape, other)
        rank = (value, -abs(other_bpm - bpm))
        if value >= 0.5 and (rhythm not in best or rank > best[rhythm][0]):
            best[rhythm] = rank, index, other_bpm, other
    order = {d: i for i, d in enumerate(VOICES)}

    def strokes(items):
        return [{"drum": d, "q": f"{q.numerator}/{q.denominator}", **({"ghost": True} if ghost else {})}
                for d, q, ghost in sorted(items, key=lambda x: (x[1], order[x[0]]))]
    ranked = sorted(best.items(), key=lambda x: x[1][0], reverse=True)[:5]
    return {"bar": bar + 1, "matches": [
        {"id": rhythm, "name": names.get(rhythm, (rhythm, ""))[0], "pack": names.get(rhythm, ("", ""))[1],
         "patternBar": index + 1, "bpm": other_bpm, "score": round(rank[0], 3),
         "missing": strokes(other - shape), "extra": strokes(shape - other)}
        for rhythm, (rank, index, other_bpm, other) in ranked]}
