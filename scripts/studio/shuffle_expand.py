"""Lossless expansion of ``grooveFeel: "shuffle-8"`` scores into explicit ``barTuplets``.

Never mutates the caller's input dictionary. Refuses any beat whose exact rational
timing or annotations (``cellTechniques``, overlapping tuplets, barline-overflowing
32nd notes, or unsupported subdivisions beyond count 12) cannot be preserved without loss.
"""
from __future__ import annotations

from copy import deepcopy
from fractions import Fraction

from .meter import bar_meters, cell_timing, default_meter, grid_stride, sixteenth_steps
from .notation_data import DRUMS as CANONICAL_DRUMS, normalize_tuplet_beats, tuplet_span
from .sticking import VALID_HANDS

_SINGLE_DOWNBEAT_STATES = frozenset((1, 2, 3, 10))
_ROLL_STATE = 14
_SECOND_HALF_ONLY_STATES = frozenset((6, 9, 13))
_WITH_SECOND_HALF_STATES = frozenset((4, 6, 7, 9, 11, 13))


def _state_kind(state: int) -> int:
    if state == 2 or 7 <= state <= 9:
        return 2
    if 10 <= state <= 13:
        return 3
    return 1


def _collect_bar_attacks(grid, drums, bi, cpb, width):
    """Expand every straight cell (including cross-beat rolls) into exact shuffle-8 attacks."""
    attacks = []
    for di, drum in enumerate(drums):
        row = grid[di][bi * cpb:bi * cpb + width]
        if len(row) != width:
            raise ValueError(f"Bar {bi + 1} has an incomplete grid row for {drum}")
        for cell, state in enumerate(row):
            if not state:
                continue
            if state == _ROLL_STATE:
                end = next((i for i in range(cell + 1, width) if row[i]), width)
                for idx in range(cell, end):
                    base_q, half_q = cell_timing(idx, True)
                    attacks.append({
                        "drum": drum,
                        "di": di,
                        "cell": idx,
                        "half": 0,
                        "source_cell": cell,
                        "q": base_q,
                        "kind": 1,
                        "grace": False,
                        "is_roll": True,
                    })
                    attacks.append({
                        "drum": drum,
                        "di": di,
                        "cell": idx,
                        "half": 1,
                        "source_cell": cell,
                        "q": base_q + half_q,
                        "kind": 1,
                        "grace": False,
                        "is_roll": True,
                    })
            else:
                kind = _state_kind(state)
                base_q, half_q = cell_timing(cell, True)
                if state not in _SECOND_HALF_ONLY_STATES:
                    attacks.append({
                        "drum": drum,
                        "di": di,
                        "cell": cell,
                        "half": 0,
                        "source_cell": cell,
                        "q": base_q,
                        "kind": kind,
                        "grace": state == 3,
                        "is_roll": False,
                    })
                if state in _WITH_SECOND_HALF_STATES:
                    attacks.append({
                        "drum": drum,
                        "di": di,
                        "cell": cell,
                        "half": 1,
                        "source_cell": cell,
                        "q": base_q + half_q,
                        "kind": kind,
                        "grace": False,
                        "is_roll": False,
                    })
    return attacks


def _hand_for_attack(mask: str | None, half: int) -> str | None:
    if not mask:
        return None
    if len(mask) == 1:
        ch = mask[0] if half == 0 else None
    else:
        ch = mask[half] if half < len(mask) else None
    if ch in VALID_HANDS:
        return ch
    return None


def expand_shuffle_score(data: dict, cpb: int | None = None) -> dict:
    """Return a deep copy with ``grooveFeel: "shuffle-8"`` expanded into explicit ``barTuplets``.

    Beats whose notes sit strictly on the beat downbeat (single non-32nd, non-roll hits)
    keep identical timing in straight and shuffle-8, so they remain on the straight grid.
    """
    out = deepcopy(data)
    if out.get("grooveFeel") != "shuffle-8":
        return out

    total = int(out.get("total") or 1)
    drums = list(out.get("drums") or [])
    grid = out.get("grid") or []
    meters = out.get("meters") or bar_meters(out, total)
    stride = int(cpb if cpb is not None else (out.get("cellsPerBar") or grid_stride(meters)))
    bars = list(out.get("bars") or [])
    while len(bars) < total:
        bars.append({})

    for bi in range(total):
        meter = meters[bi]
        width = sixteenth_steps(meter)
        bar_q_end = Fraction(width, 4)
        bar = bars[bi]
        existing_tuplets = list(bar.get("tuplets") or [])
        existing_spans = []
        for t in existing_tuplets:
            s, length = tuplet_span(t)
            existing_spans.append((s, s + length))
        techniques = dict(bar.get("cellTechniques") or {})
        stickings = dict(bar.get("sticking") or {})
        bar_attacks = _collect_bar_attacks(grid, drums, bi, stride, width)

        new_tuplets = list(existing_tuplets)
        changed = False
        for start in range(0, width, 4):
            length = min(4, width - start)
            end_cell = start + length
            slice_attacks = [a for a in bar_attacks if start <= a["cell"] < end_cell]
            if not slice_attacks:
                continue

            needs_expand = False
            for a in slice_attacks:
                src_state = grid[a["di"]][bi * stride + a["source_cell"]]
                if a["cell"] != start or a["half"] != 0 or a["is_roll"] or src_state not in _SINGLE_DOWNBEAT_STATES:
                    needs_expand = True
                    break
            if not needs_expand:
                continue

            beat_no = start // 4 + 1
            for ts0, ts1 in existing_spans:
                if start < ts1 and ts0 < end_cell:
                    raise ValueError(
                        f"Bar {bi + 1} beat {beat_no} already contains an overlapping tuplet overlay; "
                        f"cannot expand shuffle-8 / 第 {bi + 1} 小节第 {beat_no} 拍已存在连音，无法无损展开 Shuffle"
                    )

            for tech_key, technique in techniques.items():
                _, _, cell_str = tech_key.rpartition(":")
                if cell_str.isdecimal() and start <= int(cell_str) < end_cell:
                    raise ValueError(
                        f"Bar {bi + 1} beat {beat_no} has technique '{technique}' at {tech_key}; "
                        f"tuplets cannot preserve cellTechniques losslessly / 第 {bi + 1} 小节第 {beat_no} 拍含鼓件技法，无法无损展开 Shuffle"
                    )

            beat_start_q = Fraction(start, 4)
            beat_dur_q = Fraction(length, 4)
            norm_positions = []
            for a in slice_attacks:
                if a["q"] >= bar_q_end:
                    raise ValueError(
                        f"Bar {bi + 1} cell {a['cell']} has a 32nd attack on or past the barline; "
                        f"cannot expand shuffle-8 into a bar tuplet / 第 {bi + 1} 小节第 {a['cell'] + 1} 格的 32 分击点落在小节线上，无法展开"
                    )
                norm_positions.append((a["q"] - beat_start_q) / beat_dur_q)

            count = next(
                (n for n in range(2, 13) if all((p * n).denominator == 1 for p in norm_positions)),
                None,
            )
            if count is None:
                raise ValueError(
                    f"Bar {bi + 1} beat {beat_no} cannot be represented losslessly as a 2..12 tuplet / "
                    f"第 {bi + 1} 小节第 {beat_no} 拍无法无损展开为 2–12 连音"
                )

            hits_by_slot: dict[int, dict] = {}
            moved_sticking_keys: set[str] = set()
            for a, pos in zip(slice_attacks, norm_positions):
                slot = int(pos * count)
                drum = a["drum"]
                entry = hits_by_slot.setdefault(slot, {"slot": slot, "drums": {}})
                if drum in entry["drums"]:
                    raise ValueError(f"Duplicate expanded tuplet attack at bar {bi + 1} slot {slot} for {drum}")
                entry["drums"][drum] = a["kind"]
                if a["grace"]:
                    if a["kind"] != 1:
                        raise ValueError(f"Bar {bi + 1} beat {beat_no} has unsupported grace state on {drum}")
                    entry.setdefault("graceDrums", []).append(drum)

                skey = f"{drum}:{a['cell']}"
                mask = stickings.get(skey)
                if mask is not None:
                    moved_sticking_keys.add(skey)
                    if drum == "Kick":
                        raise ValueError(f"Sticking is disallowed on Kick at bar {bi + 1} cell {a['cell']}")
                    hand = _hand_for_attack(mask, a["half"])
                    if hand:
                        entry.setdefault("sticking", {})[drum] = hand

            tuplet_hits = [hits_by_slot[k] for k in sorted(hits_by_slot)]
            new_tuplets.append({
                "start": start,
                "len": length,
                "count": count,
                "hits": tuplet_hits,
            })

            for di in range(len(drums)):
                base = bi * stride + start
                for idx in range(length):
                    grid[di][base + idx] = 0
            for skey in moved_sticking_keys:
                stickings.pop(skey, None)
            changed = True

        if changed:
            norm = normalize_tuplet_beats(
                new_tuplets,
                grid if drums == list(CANONICAL_DRUMS) and len(grid) == len(CANONICAL_DRUMS) else None,
                bi,
                stride,
                width=width,
            )
            bar["tuplets"] = norm or []
            if stickings:
                bar["sticking"] = stickings
            elif "sticking" in bar:
                bar.pop("sticking", None)

    out["bars"] = bars
    out["grooveFeel"] = "straight"
    return out


def expand_shuffle_backup(backup: dict) -> dict:
    """Expand a DMO/ZIP/JSON backup payload in memory when ``pattern.grooveFeel == "shuffle-8"``."""
    out = deepcopy(backup)
    pat = out.get("pattern")
    if not isinstance(pat, dict) or pat.get("grooveFeel") != "shuffle-8":
        return out

    total = int(pat.get("bars") or 1)
    drums = list(pat.get("drums") or [])
    grid = pat.get("grid") or []
    signature = default_meter(pat)
    bar_ts_raw = pat.get("barTimeSignatures") or {}
    meters = [
        list(bar_ts_raw[str(bi)]) if str(bi) in bar_ts_raw else list(signature)
        for bi in range(total)
    ]
    cpb = grid_stride(meters)

    raw_tuplets = pat.get("barTuplets") or {}
    raw_techniques = pat.get("cellTechniques") or {}
    raw_sticking = pat.get("sticking") or {}

    bars = []
    for bi in range(total):
        entry: dict = {}
        tups = raw_tuplets.get(str(bi))
        if tups:
            entry["tuplets"] = deepcopy(tups)
        b_tech = {}
        for key, val in raw_techniques.items():
            drum, sep, col = str(key).rpartition(":")
            if sep and col.isdecimal() and int(col) // cpb == bi:
                b_tech[f"{drum}:{int(col) % cpb}"] = val
        if b_tech:
            entry["cellTechniques"] = b_tech
        b_stick = {}
        for key, val in raw_sticking.items():
            drum, sep, col = str(key).rpartition(":")
            if sep and col.isdecimal() and int(col) // cpb == bi:
                b_stick[f"{drum}:{int(col) % cpb}"] = val
        if b_stick:
            entry["sticking"] = b_stick
        bars.append(entry)

    internal = {
        "total": total,
        "drums": drums,
        "grid": grid,
        "timeSignature": signature,
        "meters": meters,
        "cellsPerBar": cpb,
        "grooveFeel": "shuffle-8",
        "bars": bars,
    }
    expanded = expand_shuffle_score(internal, cpb)

    pat["grid"] = expanded["grid"]
    pat.pop("grooveFeel", None)

    new_bar_tuplets = {}
    new_sticking = {}
    for bi, bar in enumerate(expanded["bars"]):
        if bar.get("tuplets"):
            new_bar_tuplets[str(bi)] = bar["tuplets"]
        for key, val in (bar.get("sticking") or {}).items():
            drum, _, local_str = key.rpartition(":")
            new_sticking[f"{drum}:{bi * cpb + int(local_str)}"] = val

    if new_bar_tuplets:
        pat["barTuplets"] = new_bar_tuplets
    else:
        pat.pop("barTuplets", None)

    if new_sticking:
        pat["sticking"] = new_sticking
    else:
        pat.pop("sticking", None)

    return out
