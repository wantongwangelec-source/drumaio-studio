"""Tuplet, dynamics, and system-break normalization helpers for Drumaio Studio."""
import math
from omr_bars import DRUMS, CPB


def _strict_int(value, label):
    if isinstance(value, bool):
        raise ValueError(f"{label} must be an integer")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            raise ValueError(f"{label} must be an integer")
        return int(value)
    raise ValueError(f"{label} must be an integer")


def tuplet_span(t):
    """Cell range of a tuplet overlay: (start, len) in 16th cells. Legacy
    whole-beat entries ({beat: n}) resolve to start=(beat-1)*4, len=4."""
    if not isinstance(t, dict):
        raise ValueError("tuplet must be an object")
    if "start" in t and t.get("start") is not None:
        start = _strict_int(t.get("start"), "tuplet start")
        raw_len = t.get("len", 4)
        length = _strict_int(raw_len, "tuplet len")
        return start, length
    if t.get("beat") is not None:
        beat = _strict_int(t.get("beat"), "tuplet beat")
        return (beat - 1) * 4, 4
    raise ValueError("tuplet needs start/len (or legacy beat)")


def normalize_tuplet_beats(tuplets, grid=None, bar_index=0, cpb=CPB, *, width=None):
    """Validate one bar's tuplet overlays and return a sorted normalized list or None."""
    width = cpb if width is None else width
    spans = []
    out = []
    for t in (tuplets or []):
        if not isinstance(t, dict):
            raise ValueError("tuplet must be an object")
        start, length = tuplet_span(t)
        count = _strict_int(t.get("count", 0), "tuplet count")
        if not (0 <= start < width and 1 <= length and start + length <= width and 2 <= count <= 12):
            raise ValueError(f"tuplet start/len/count out of range: {start}/{length}/{count}")
        rows_raw = t.get("rows")
        if rows_raw is not None:
            if not isinstance(rows_raw, list) or not rows_raw:
                raise ValueError("tuplet rows must be a non-empty list of drum names")
            rows = sorted({str(r) for r in rows_raw if str(r) in DRUMS})
            unknown = {str(r) for r in rows_raw} - set(DRUMS)
            if unknown:
                raise ValueError(f"unknown tuplet rows {sorted(unknown)}")
        else:
            rows = None
        for s0, e0 in spans:
            if start < e0 and s0 < start + length:
                raise ValueError(f"tuplet ranges overlap at cell {start}")
        spans.append((start, start + length))
        hits = []
        last = -1
        raw_hits = t.get("hits")
        if raw_hits is not None and not isinstance(raw_hits, list):
            raise ValueError("tuplet hits must be a list")
        for h in (raw_hits or []):
            if not isinstance(h, dict):
                raise ValueError("tuplet hit must be an object")
            slot = _strict_int(h.get("slot", -1), "tuplet slot")
            if not (0 <= slot < count) or slot <= last:
                raise ValueError(f"bad tuplet slot {slot} (count={count})")
            last = slot
            raw_drums = h.get("drums")
            if not isinstance(raw_drums, dict):
                raise ValueError("tuplet hit drums must be an object")
            drums = {}
            for dname, v in raw_drums.items():
                if dname not in DRUMS:
                    raise ValueError(f"unknown tuplet drum {dname}")
                if rows is not None and dname not in rows:
                    raise ValueError(f"tuplet hit drum {dname} outside scoped rows")
                iv = _strict_int(v, "tuplet drum state")
                if iv not in (1, 2, 3):
                    raise ValueError(f"bad tuplet drum state {iv}")
                drums[dname] = iv
            if not drums:
                raise ValueError("tuplet hit without drums")
            hit_entry = {"slot": slot, "drums": drums}
            raw_grace = h.get("graceDrums")
            if raw_grace is not None:
                if not isinstance(raw_grace, list):
                    raise ValueError("tuplet hit graceDrums must be a list")
                seen_grace = set()
                grace_drums = []
                for dname in raw_grace:
                    if not isinstance(dname, str) or dname in seen_grace or drums.get(dname) != 1:
                        raise ValueError(f"invalid tuplet graceDrums entry {dname!r}")
                    seen_grace.add(dname)
                    grace_drums.append(dname)
                if grace_drums:
                    hit_entry["graceDrums"] = grace_drums
            raw_sticking = h.get("sticking")
            if raw_sticking is not None:
                if not isinstance(raw_sticking, dict):
                    raise ValueError("tuplet hit sticking must be an object")
                sticking = {}
                for dname, hand in raw_sticking.items():
                    if dname == "Kick" or dname not in drums:
                        raise ValueError(f"invalid tuplet sticking drum {dname}")
                    if hand not in ("R", "L", "r", "l"):
                        raise ValueError(f"invalid tuplet sticking hand {hand!r}")
                    sticking[dname] = hand
                if sticking:
                    hit_entry["sticking"] = sticking
            hits.append(hit_entry)
        entry = {"start": start, "len": length, "count": count, "hits": hits}
        if rows:
            entry["rows"] = rows
        out.append(entry)
        if grid is not None:
            base = bar_index * cpb + start
            for di, dname in enumerate(DRUMS):
                if rows and dname not in rows:
                    continue
                if any(grid[di][base:base + length]):
                    raise ValueError(
                        f"bar {bar_index + 1} {dname} cells "
                        f"{start}..{start + length - 1}: "
                        "tuplet-scoped rows must have an empty grid"
                    )
    if not out:
        return None
    out.sort(key=lambda e: e["start"])
    return out


def present_tuplets(tups, cpb=CPB):
    """Reshape saved overlays (legacy beat shape included) for the client."""
    out = []
    for t in (tups or []):
        try:
            start, length = tuplet_span(t)
            count = _strict_int(t.get("count", 3), "tuplet count")
        except Exception:
            continue
        if not (0 <= start < cpb and 1 <= length and start + length <= cpb and 2 <= count <= 12):
            continue
        entry = {"start": start, "len": length, "count": count, "hits": t.get("hits") or []}
        rows = t.get("rows")
        if isinstance(rows, list) and rows:
            entry["rows"] = sorted({str(r) for r in rows if str(r) in DRUMS})
        out.append(entry)
    out.sort(key=lambda e: e["start"])
    return out


def stored_bar_tuplets(doc, bar_index):
    """Return edited overlays, or the original OMR overlays before any edits."""
    bars = doc.get("bars") or []
    if bar_index < len(bars):
        return bars[bar_index].get("tuplets") or []
    return (doc.get("barTuplets") or {}).get(str(bar_index), [])


def normalize_dynamics(entries, total_bars, cpb=CPB):
    """Validate flat dynamics overlays: {start (global 16th), len, mode cresc|dim, rows?}."""
    total_subs = max(1, int(total_bars)) * cpb
    out = []
    for e in (entries or []):
        if not isinstance(e, dict):
            raise ValueError("dynamics must be an object")
        start = _strict_int(e.get("start"), "dynamics start")
        length = _strict_int(e.get("len"), "dynamics len")
        if not (0 <= start and start + length <= total_subs and length >= 1):
            raise ValueError(f"dynamics start/len out of range: {start}/{length}")
        mode = e.get("mode")
        if mode not in ("cresc", "dim"):
            raise ValueError("dynamics mode must be cresc/dim")
        rows = e.get("rows")
        if rows is not None:
            if not isinstance(rows, list) or not rows:
                raise ValueError("dynamics rows must be a non-empty list")
            unknown = [r for r in rows if r not in DRUMS]
            if unknown:
                raise ValueError(f"unknown dynamics rows {sorted(unknown)}")
            rows = sorted({str(r) for r in rows})
        entry = {"start": start, "len": length, "mode": mode}
        if rows:
            entry["rows"] = rows
        out.append(entry)
    out.sort(key=lambda x: x["start"])
    return out


def present_dynamics(entries, total_bars=None, cpb=CPB):
    """Client-facing copy of flat dynamics overlays."""
    limit = None if total_bars is None else max(1, int(total_bars)) * cpb
    out = []
    for e in (entries or []):
        try:
            start = _strict_int(e.get("start"), "dynamics start")
            length = _strict_int(e.get("len"), "dynamics len")
        except (TypeError, ValueError):
            continue
        if length < 1 or start < 0 or (limit is not None and start + length > limit):
            continue
        mode = e.get("mode")
        if mode not in ("cresc", "dim"):
            continue
        entry = {"start": start, "len": length, "mode": mode}
        rows = e.get("rows")
        if isinstance(rows, list) and rows:
            entry["rows"] = sorted({str(r) for r in rows if str(r) in DRUMS})
        out.append(entry)
    out.sort(key=lambda x: x["start"])
    return out


def bar_tuplets_export(saved, total, cpb=CPB):
    """App-exportable barTuplets: {barIndex(str): [PatternTuplet, ...]}."""
    out = {}
    for bi in range(min(total, len(saved or []))):
        tups = present_tuplets((saved[bi] or {}).get("tuplets") or [], cpb)
        if tups:
            out[str(bi)] = tups
    return out


def normalize_system_breaks(breaks):
    """Manual score segmentation: bars that must start a new system row."""
    out = set()
    for b in (breaks or []):
        try:
            iv = _strict_int(b, "system break")
        except ValueError:
            continue
        if iv >= 1:
            out.add(iv)
    return sorted(out)


def normalize_section_marks(marks, total):
    """Rehearsal marks by one-based bar, e.g. ``{"1": "A", "9": "Chorus"}``. Blank text removes a mark."""
    if marks is None:
        return {}
    if not isinstance(marks, dict):
        raise ValueError("section marks must be an object")
    out = {}
    for key, text in marks.items():
        if not str(key).isascii() or not str(key).isdigit() or not isinstance(text, str):
            raise ValueError("invalid section mark")
        text = " ".join(text.split())[:24]
        if text and 1 <= int(key) <= total:
            out[int(key)] = text
    return {str(k): out[k] for k in sorted(out)}
