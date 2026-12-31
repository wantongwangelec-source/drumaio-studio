"""Playing, structure, sticking and simplification checks on exact attack positions.

Every rule reads one list of attacks, so tuplets, 32nds, shuffle and per-bar meters are judged where
they are played. Nothing here changes a score: suggested edits are returned to the caller.
"""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter
from dataclasses import dataclass
from fractions import Fraction
import math

from .meter import bar_meters, bar_widths, cell_timing, checked_meter, default_meter, validate_stride
from .notation_data import DRUMS, normalize_tuplet_beats, tuplet_span
from .source_tempo import checked_source_tempo

# Playing guidelines, not laws. Only simultaneous limb conflicts are reported as errors.
RUN = 8                   # Strokes that make a speed "sustained"
HAND_RATE = 18            # Strokes per second for two hands
FOOT_RATE = 16
MAX_FINDINGS = 5000
MAX_BARS = 1024

HATS = ("Hi-Hat Closed", "Hi-Hat Open")
CRASHES = ("Crash 1", "Crash 2", "China")
TOMS = ("Tom 1", "Tom 2", "Tom 3")
TIMELINE = (*HATS, "Ride")
GROOVE = ("Kick", "Snare", *TIMELINE)
# Left to right on a right-handed kit.
POSITION = {"Hi-Hat Closed": 0, "Hi-Hat Open": 0, "Crash 1": 1, "Snare": 1.5, "Tom 1": 2,
            "Tom 2": 3, "Tom 3": 4, "Ride": 4, "Crash 2": 4.5, "China": 5}
GHOSTS, ACCENTS = {2, 7, 8, 9}, {10, 11, 12, 13}
PLAIN = {1, 2, 3, 10}
SEVERITY = {"error": 0, "warning": 1, "info": 2}


PLAYER = {"leftHanded": False, "doublePedal": True, "oneHandBpm": 125, "oneFootBpm": 180, "missing": []}
# The nearest piece to move a stroke to when the drummer's kit lacks one.
SUBSTITUTE = {"Tom 2": ("Tom 1", "Tom 3"), "Tom 1": ("Tom 2", "Tom 3"), "Tom 3": ("Tom 2", "Tom 1"),
              "Crash 2": ("Crash 1", "Ride"), "Crash 1": ("Crash 2", "Ride"), "China": ("Crash 2", "Crash 1"),
              "Ride": ("Hi-Hat Closed",)}


def checked_player(value):
    """The drummer's limits. An omitted field keeps the usual right-handed, double-pedal default."""
    if value is None:
        return dict(PLAYER)
    if not isinstance(value, dict) or set(value) - set(PLAYER):
        raise ValueError(f"player accepts only {', '.join(PLAYER)}")
    out = {**PLAYER, **value}
    if any(type(out[k]) is not bool for k in ("leftHanded", "doublePedal")):
        raise ValueError("player leftHanded and doublePedal must be true or false")
    if any(type(out[k]) not in (int, float) or not 60 <= out[k] <= 300 for k in ("oneHandBpm", "oneFootBpm")):
        raise ValueError("player sixteenth-note limits must be 60..300 BPM")
    if not isinstance(out["missing"], list) or any(d not in SUBSTITUTE for d in out["missing"]):
        raise ValueError(f"player missing pieces must be chosen from {', '.join(SUBSTITUTE)}")
    return out


@dataclass(frozen=True)
class Attack:
    bar: int
    q: Fraction
    t: float
    drum: str
    kind: str = "normal"
    foot: bool = False
    grace: bool = False
    cell: int | None = None
    state: int = 0
    tuplet: tuple[int, int] | None = None
    part: int = 0


def _bpm(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 20 <= value <= 360:
        raise ValueError("速度不合法 / invalid tempo")
    return float(value)


def normalize(doc):
    """Validate a save payload or an ``/api/song`` response into the fields used by the rules."""
    if not isinstance(doc, dict):
        raise ValueError("score must be an object")
    if "starts" in doc and "widths" in doc:
        return doc
    tempo = doc.get("tempo") if isinstance(doc.get("tempo"), dict) else {}
    drums, total, bars = doc.get("drums") or DRUMS, doc.get("total"), doc.get("bars") or []
    if not isinstance(drums, list) or len(set(map(str, drums))) != len(drums) or any(d not in DRUMS for d in drums):
        raise ValueError("鼓件结构不合法 / invalid drum rows")
    if type(total) is not int or not 1 <= total <= MAX_BARS:
        raise ValueError("小节数不合法 / invalid bar count")
    if not isinstance(bars, list) or any(not isinstance(b, dict) for b in bars):
        raise ValueError("小节数据不合法 / invalid bars")
    bars = [*bars[:total], *({} for _ in range(total - len(bars)))]
    signature = checked_meter(doc["meter"]) if doc.get("meter") is not None else default_meter(doc)
    meters = bar_meters({"timeSignature": signature, "bars": bars}, total)
    widths = bar_widths(meters)
    grid = doc.get("grid")
    if grid is None:
        if any(not isinstance(b.get("grid"), list) or len(b["grid"]) != len(drums) for b in bars):
            raise ValueError("网格不合法 / invalid grid")
        grid = [[v for b in bars for v in b["grid"][i]] for i in range(len(drums))]
    # A score can keep a wider stored stride than its meters need, so read it from the rows.
    if not isinstance(grid, list) or len(grid) != len(drums) or any(not isinstance(r, list) for r in grid):
        raise ValueError("网格不合法 / invalid grid")
    stride = len(grid[0]) // total
    if stride < max(widths) or any(len(r) != stride * total for r in grid):
        validate_stride(stride, widths)
        raise ValueError("网格长度不合法 / invalid grid length")
    if any(type(v) is not int or not 0 <= v <= 14 for r in grid for v in r):
        raise ValueError("音符状态不合法 / invalid cell state")
    for i, b in enumerate(bars):
        for field in ("cellTechniques", "sticking"):
            if not isinstance(b.get(field) or {}, dict):
                raise ValueError(f"bar {i + 1}: invalid {field}")
        normalize_tuplet_beats(b.get("tuplets"), width=widths[i])
    base = _bpm(tempo.get("bpm") or doc.get("bpm") or 120)
    overrides = doc.get("barBpm") or {}
    if not isinstance(overrides, dict):
        raise ValueError("invalid barBpm")
    rates = [_bpm(overrides.get(str(i + 1), base)) for i in range(total)]
    offset = tempo.get("offsetMs") if tempo.get("offsetMs") is not None else doc.get("offsetMs") or 0
    if isinstance(offset, bool) or not isinstance(offset, (int, float)) or not math.isfinite(offset):
        raise ValueError("invalid offsetMs")
    starts = [0.0]
    for width, rate in zip(widths, rates):
        starts.append(starts[-1] + width / 4 * 60 / rate)
    return {"drums": drums, "grid": grid, "total": total, "stride": stride, "bars": bars, "meters": meters,
            "widths": widths, "bpm": base, "rates": rates, "starts": starts, "offsetMs": float(offset),
            "shuffle": doc.get("grooveFeel") == "shuffle-8", "dynamics": doc.get("dynamics") or [],
            "sourceTempo": checked_source_tempo(doc.get("sourceTempo"), total)}


def bar_windows(score):
    """Backing-audio seconds of each bar, matching ``backingTimeline`` in the player."""
    source, at, out = score["sourceTempo"], -score["offsetMs"] / 1000, []
    for i, width in enumerate(score["widths"]):
        rate = (source["barBpmOverrides"].get(str(i), source["bpm"]) if source else score["rates"][i])
        end = at + width / 4 * 60 / rate
        out.append((at, end))
        at = end
    return out


def attacks(score):
    """All strokes in time order. A roll is one two-handed stroke, not a list of invented hits."""
    out = []
    for bar in range(score["total"]):
        meta, start, beat = score["bars"][bar], score["starts"][bar], 60 / score["rates"][bar]
        techniques = meta.get("cellTechniques") or {}

        def add(drum, q, **fields):
            foot = drum == "Kick" or techniques.get(f"{drum}:{fields.get('cell')}") == "hihat-pedal"
            out.append(Attack(bar, q, start + float(q) * beat, drum, foot=foot, **fields))

        for drum, row in zip(score["drums"], score["grid"]):
            for cell in range(score["widths"][bar]):
                state = row[bar * score["stride"] + cell]
                if not state:
                    continue
                q, half = cell_timing(cell, score["shuffle"])
                kind = "ghost" if state in GHOSTS else "accent" if state in ACCENTS else "normal"
                fields = {"kind": kind, "cell": cell, "state": state}
                if state not in (6, 9, 13):
                    add(drum, q, grace=state == 3, **fields)
                if state in (4, 6, 7, 9, 11, 13):
                    add(drum, q + half, part=1, **fields)
        for index, tuplet in enumerate(meta.get("tuplets") or []):
            at, length = tuplet_span(tuplet)
            for hit in tuplet.get("hits") or []:
                q = Fraction(at, 4) + Fraction(length * hit["slot"], 4 * tuplet["count"])
                for drum, kind in hit["drums"].items():
                    add(drum, q, kind=("normal", "ghost", "accent")[kind - 1], tuplet=(index, hit["slot"]),
                        grace=drum in (hit.get("graceDrums") or []))
    order = {d: i for i, d in enumerate(score["drums"])}
    return sorted(out, key=lambda a: (a.bar, a.q, order.get(a.drum, 99)))


def _columns(hits):
    """Group strokes at the same exact position."""
    groups = {}
    for hit in hits:
        groups.setdefault((hit.bar, hit.q), []).append(hit)
    return list(groups.values())


def _runs(times, gap, minimum):
    """Index ranges whose neighbouring strokes stay within ``gap`` seconds."""
    first = 0
    for i in range(1, len(times) + 1):
        if i == len(times) or times[i] - times[i - 1] > gap:
            if i - first >= minimum:
                yield first, i - 1
            first = i


def _clear(hits):
    """Cells that can be emptied without removing a second stroke stored in the same cell."""
    if any(h.cell is None or h.state not in PLAIN for h in hits):
        return None
    return [{"barIndex": h.bar, "drum": h.drum, "cell": h.cell, "state": 0} for h in hits]


def _finding(code, severity, hit, zh, en, drums=(), fix=None, end=None):
    out = {"id": f"{code}:{hit.bar + 1}:{hit.q.numerator}/{hit.q.denominator}", "code": code, "severity": severity,
           "bar": hit.bar + 1, "q": f"{hit.q.numerator}/{hit.q.denominator}", "drums": list(drums),
           "message": {"zh": zh, "en": en}}
    if hit.cell is not None:
        out["cell"] = hit.cell
    if end is not None and end != hit.bar:
        out["endBar"] = end + 1
    if fix and (fix.get("cells") or fix.get("techniques")):
        out["fix"] = {"cells": fix.get("cells") or [], "techniques": fix.get("techniques") or []}
    return out


def _limits(player):
    """Longest gap, in seconds, that still counts as faster than one limb."""
    return 15 / player["oneHandBpm"] + 1e-6, 15 / player["oneFootBpm"] + 1e-4


def _thin(kicks):
    """Drop the off-eighth kicks of a fast run."""
    return [h for h in kicks if h.cell is not None and h.cell % 2]


def _playability(hits, player):
    found = []
    hand_gap, foot_gap = _limits(player)
    kicks = [h for h in hits if h.drum == "Kick"]
    kick_times = [h.t for h in kicks]
    runs = list(_runs(kick_times, foot_gap, RUN))
    double = [(kicks[a], kicks[b]) for a, b in runs]

    def in_double(t):
        return any(a.t - 1e-6 <= t <= b.t + 1e-6 for a, b in double)

    # Only the cells of a two-handed timeline are its conflict. Report it once per bar.
    fast = set()
    for voice in (HATS, ("Ride",)):
        line = [h for h in hits if h.drum in voice and not h.foot]
        for a, b in _runs([h.t for h in line], hand_gap, RUN):
            fast.update(line[a:b + 1])
    yields = {}

    for column in _columns(hits):
        hands = [h for h in column if not h.foot]
        names = [h.drum for h in hands]
        line = [h for h in hands if h.drum in TIMELINE]
        first = hands[0] if hands else column[0]
        flam = any(h.grace for h in hands)
        if len(hands) > 2:
            fix, pedal = {}, False
            others = len(hands) - len(line)
            hat = next((h for h in line if h.drum == "Hi-Hat Closed"), None)
            if any(d in CRASHES for d in names) and others <= 2:
                fix = {"cells": _clear(line)}
            elif hat and "Ride" in names and len(hands) == 3 and not in_double(hat.t) and "Hi-Hat Open" not in names:
                pedal = True
                if hat.cell is not None:  # Tuplet strokes cannot carry a technique.
                    fix = {"techniques": [{"barIndex": hat.bar, "drum": hat.drum, "cell": hat.cell,
                                           "technique": "hihat-pedal"}]}
            if pedal:
                found.append(_finding("pedal-hat", "warning", first, "叮叮镲和另一击已占两只手，闭镲应是左脚踩出的",
                                      "Ride and another stroke use both hands, so this hi-hat is likely the left foot",
                                      names, fix))
                continue
            found.append(_finding("hands", "error", first, f"同一时刻有 {len(hands)} 个手部音，两只手打不了",
                                  f"{len(hands)} hand strokes at once; a drummer has two hands", names, fix))
            continue
        if {"Hi-Hat Closed", "Hi-Hat Open"} <= {h.drum for h in column}:
            found.append(_finding("hat-both", "error", first, "踩镲不能同时又开又闭",
                                  "One hi-hat cannot be open and closed at once", HATS))
        if flam and len(hands) == 2:
            fix = {"cells": _clear(line)} if len(line) == 1 and not line[0].grace else {}
            found.append(_finding("flam", "warning", first, "flam 需要两只手，同时的另一击没有空手",
                                  "A flam uses both hands; the other stroke has no free hand", names, fix))
        elif len(hands) == 2 and len(line) == 1 and line[0] in fast:
            yields.setdefault(line[0].bar, []).append(line[0])

    for strokes in yields.values():
        drum = strokes[0].drum
        found.append(_finding(
            "timeline", "warning", strokes[0],
            f"此速度的 16 分镲片通常要双手交替，有 {len(strokes)} 处与另一击重叠，镲片应让位",
            f"Sixteenths this fast usually alternate hands; {len(strokes)} overlap another stroke and should yield",
            [drum], {"cells": _clear(strokes)}))

    for (first, last), (a, b) in zip(runs, double):
        if player["doublePedal"]:
            found.append(_finding("double-kick", "info", a, "底鼓持续超过单踩速度，按双踩处理",
                                  "Sustained kicks exceed a single pedal; play as double bass", ["Kick"], end=b.bar))
        else:
            found.append(_finding("double-kick", "warning", a, "需要双踩，当前鼓手设置为单踩",
                                  "Needs a double pedal, but the player is set to a single one", ["Kick"],
                                  {"cells": _clear(_thin(kicks[first:last + 1]))}, end=b.bar))
        inside = [h for h in hits if h.drum in HATS and a.t - 1e-6 <= h.t <= b.t + 1e-6]
        pedal = next((h for h in inside if h.foot), None)
        moved = next((h for h in inside if h.drum != inside[0].drum), None)
        if pedal or moved:
            found.append(_finding("left-foot", "warning", pedal or moved, "双踩占用左脚，这里不能再踩或开合踩镲",
                                  "Double bass uses the left foot, so it cannot also move the hi-hat pedal", HATS))

    for code, limit, strokes, zh, en in (
            ("hand-rate", HAND_RATE, [h for h in hits if not h.foot], "双手", "Hands"),
            ("foot-rate", FOOT_RATE, kicks, "底鼓", "Kicks")):
        times = [h.t for h in strokes]
        busy = [i for i, t in enumerate(times) if bisect_left(times, t + 1) - i > limit]
        for a, b in _runs([times[i] for i in busy], 1, 1):
            worst = max(bisect_left(times, times[busy[i]] + 1) - busy[i] for i in range(a, b + 1))
            found.append(_finding(code, "warning", strokes[busy[a]],
                                  f"{zh}每秒约 {worst} 击，可能是叠轨或识别过密",
                                  f"{en} reach about {worst} strokes per second; check for layering or false hits",
                                  end=strokes[busy[b]].bar))
    return found


def _timeline_voice(bar_hits):
    counts = Counter("Crash" if h.drum in CRASHES else h.drum for h in bar_hits
                     if not h.foot and h.drum in (*TIMELINE, *CRASHES))
    if not counts:
        return None
    voice, count = max(counts.items(), key=lambda x: (x[1], x[0]))
    return voice if count >= 3 else None


def _skeleton(bar_hits):
    return frozenset((h.drum, h.q) for h in bar_hits if h.drum in ("Kick", "Snare") and h.kind != "ghost")


def _similar(a, b):
    return len(a & b) / len(a | b) if a | b else 1.0


def _structure(score, hits):
    total = score["total"]
    by_bar = [[] for _ in range(total)]
    for h in hits:
        by_bar[h.bar].append(h)
    shape = [frozenset((h.drum, h.q) for h in row) for row in by_bar]
    repeats = Counter(shape)

    fills = {}
    for i, row in enumerate(by_bar):
        beats = math.ceil(score["widths"][i] / 4)
        start = beats
        for beat in reversed(range(beats)):
            inside = [h for h in row if beat <= h.q < beat + 1 and not h.foot]
            if any(h.drum in TIMELINE for h in inside) or sum(
                    h.drum in ("Snare", *TOMS) and h.kind != "ghost" for h in inside) < 2:
                break
            start = beat
        strokes = [h for h in row if h.q >= start and h.drum in ("Snare", *TOMS)]
        if start < beats and len(strokes) >= 3 and not (start == 0 and repeats[shape[i]] >= 3):
            after = next((h.drum for h in by_bar[i + 1] if h.q == 0 and h.drum in CRASHES), None) if i + 1 < total else None
            fills[i] = {"bar": i + 1, "beat": start + 1,
                        "drums": list(dict.fromkeys(h.drum for h in strokes)), "landing": after}

    voices = [_timeline_voice(row) for row in by_bar]
    skeletons = [_skeleton(row) for row in by_bar]
    bounds = [0]
    held = voices[0]
    for i in range(1, total):
        points = 0
        if bool(by_bar[i]) != bool(by_bar[i - 1]):
            # One empty bar is a break inside a phrase. Two are a section of their own.
            run = i
            while run < total and bool(by_bar[run]) == bool(by_bar[i]):
                run += 1
            points += 4 if run - i >= 2 and (i - bounds[-1] >= 4 or not by_bar[i - 1]) else 0
        voice = voices[i]
        changed = voice is not None and held is not None and voice != held
        if changed and (i + 1 == total or voices[i + 1] in (voice, None)):
            # Open hat and crash riding are the same washed timeline, often traded within one section.
            points += 1 if {voice, held} <= {"Crash", "Hi-Hat Open"} else 2
        if voice is not None:
            held = voice
        crash = any(h.q == 0 and h.drum in CRASHES for h in by_bar[i])
        points += (1 if crash else 0) + (1 if i - 1 in fills else 0)
        previous = skeletons[i - 2] if i - 1 in fills and i >= 2 else skeletons[i - 1]
        if by_bar[i] and _similar(skeletons[i], previous) < 0.7:
            points += 1
        # A fill that lands on a crash after a full phrase opens a section even when the groove goes on.
        if crash and i - 1 in fills and i - bounds[-1] >= 8:
            points += 1
        silent = not by_bar[i - 1] and by_bar[i]
        if points >= 3 and (i - bounds[-1] >= 4 or silent):
            bounds.append(i)
    # Four bars of open hat traded with four of crash are one section, not two.
    def washed(a, b):
        return Counter(v for v in voices[a:b] if v).most_common(1)[:1] and \
            Counter(v for v in voices[a:b] if v).most_common(1)[0][0] in ("Crash", "Hi-Hat Open")
    merged = [bounds[0]]
    for i, bar in enumerate(bounds[1:], 1):
        end = bounds[i + 1] if i + 1 < len(bounds) else total
        previous = merged[-1]
        if min(bar - previous, end - bar) < 8 and end - previous <= 16 and washed(previous, bar) and washed(bar, end):
            continue
        merged.append(bar)
    bounds = merged
    sections, windows = [], bar_windows(score)
    for n, (a, b) in enumerate(zip(bounds, [*bounds[1:], total])):
        grooves = [i for i in range(a, b) if i not in fills and by_bar[i]]
        voice = Counter(voices[i] for i in grooves if voices[i]).most_common(1)
        typical = Counter(skeletons[i] for i in grooves).most_common(1)
        name = chr(65 + n) if n < 26 else f"{chr(64 + n // 26)}{n % 26 + 1}"
        section = {"mark": name, "startBar": a + 1, "endBar": b, "startSec": round(max(0, windows[a][0]), 2),
                   "timeline": voice[0][0] if voice else None, "bpm": score["rates"][a], "silent": not grooves}
        core = typical[0][0] if typical else frozenset()
        for other, seen in sections:
            if grooves and not other["silent"] and other["timeline"] == section["timeline"] and _similar(core, seen) >= 0.7:
                section["like"] = other.get("like", other["mark"])
                break
        sections.append((section, core))
    return {"sections": [s for s, _ in sections], "fills": [fills[i] for i in sorted(fills)]}, by_bar


def _variations(score, by_bar, structure):
    """Bars that differ from a well repeated groove once. Fills, accents and phrase endings are intentional."""
    ends = {s["endBar"] - 1 for s in structure["sections"]} | {f["bar"] - 1 for f in structure["fills"]}
    keys = {}
    for i, row in enumerate(by_bar):
        if row and not score["bars"][i].get("tuplets") and all(h.drum in GROOVE for h in row):
            keys[i] = (tuple(score["meters"][i]), frozenset((h.drum, h.cell, h.state) for h in row))
    count = Counter(keys.values())
    patterns = [k for k, n in count.items() if n >= 4]
    for i, (meter, cells) in keys.items():
        if count[(meter, cells)] != 1 or i in ends:
            continue
        near = []
        for pattern in patterns:
            changed = {(d, c) for d, c, _ in cells ^ pattern[1]}
            if pattern[0] == meter and len(changed) <= 2:
                near.append((len(changed), -count[pattern], sorted(changed), pattern[1]))
        if not near:
            continue
        _, repeated, changed, pattern = min(near, key=lambda n: n[:3])
        target = {(d, c): s for d, c, s in pattern}
        hit = Attack(i, cell_timing(changed[0][1], score["shuffle"])[0], 0, changed[0][0], cell=changed[0][1])
        yield _finding("variation", "info", hit, f"与重复 {-repeated} 次的律动只差 {len(changed)} 处，确认是刻意变化还是随手差异",
                       f"Differs in {len(changed)} place(s) from a groove played {-repeated} times; deliberate or incidental?",
                       sorted({d for d, _ in changed}),
                       {"cells": [{"barIndex": i, "drum": d, "cell": c, "state": target.get((d, c), 0)} for d, c in changed]})


def _kit(hits):
    count = Counter(h.drum for h in hits)
    used = [d for d in TOMS if count[d]]
    return {"pieces": {d: count[d] for d in DRUMS if count[d]}, "toms": len(used)}


def _not_in_kit(score, hits, player):
    for drum in player["missing"]:
        own = [h for h in hits if h.drum == drum]
        target = next((d for d in SUBSTITUTE[drum] if d not in player["missing"] and d in score["drums"]), None)
        if not own:
            continue
        fix = {}
        if target and all(h.cell is not None for h in own):
            row = score["grid"][score["drums"].index(target)]
            cells = []
            for h in {(h.bar, h.cell): h for h in own}.values():
                cells.append({"barIndex": h.bar, "drum": drum, "cell": h.cell, "state": 0})
                if not row[h.bar * score["stride"] + h.cell]:
                    cells.append({"barIndex": h.bar, "drum": target, "cell": h.cell, "state": h.state})
            fix = {"cells": cells}
        yield _finding("not-in-kit", "warning", own[0], f"鼓组里没有这件，共 {len(own)} 处" + ("，可移到最近的一件" if fix else ""),
                       f"Not in this kit, {len(own)} stroke(s)" + ("; can move to the nearest piece" if fix else ""),
                       [drum, *([target] if fix else [])], fix)


def check(doc, player=None):
    """Findings, structure, kit and layer coverage. Fix IDs are stable for an unchanged score."""
    player = checked_player(player)
    score = normalize(doc)
    hits = attacks(score)
    structure, by_bar = _structure(score, hits)
    kit = _kit(hits)
    found = [*_playability(hits, player), *_not_in_kit(score, hits, player), *_variations(score, by_bar, structure)]
    toms = {d: kit["pieces"][d] for d in TOMS if d in kit["pieces"]}
    if len(toms) > 1 and sum(toms.values()) >= 12:
        for drum, n in toms.items():
            if n <= 2:
                hit = next(h for h in hits if h.drum == drum)
                found.append(_finding("rare-tom", "info", hit, f"全曲只有 {n} 次，确认嗵鼓数量和谱位前后一致",
                                      f"Used only {n} time(s); confirm the tom count and staff position", [drum]))
    found.sort(key=lambda f: (f["bar"], Fraction(f["q"]), SEVERITY[f["severity"]], f["code"]))
    marks = sum(len(b.get("sticking") or {}) + sum(len(h.get("sticking") or {}) for t in b.get("tuplets") or []
                                                 for h in t.get("hits") or []) for b in score["bars"])
    layers = {
        "skeleton": sum(h.drum in ("Kick", "Snare") and h.kind != "ghost" for h in hits),
        "timeline": sum(h.drum in TIMELINE for h in hits),
        "fillsAndCrashes": sum(h.drum in (*TOMS, *CRASHES) for h in hits),
        "ornaments": sum(h.kind == "ghost" or h.grace or h.state == 14 for h in hits)
                     + sum(len(b.get("cellTechniques") or {}) for b in score["bars"]),
        "dynamics": sum(h.kind == "accent" for h in hits) + len(score["dynamics"]),
        "sticking": marks,
    }
    return {"summary": {s: sum(f["severity"] == s for f in found) for s in SEVERITY},
            "findings": found[:MAX_FINDINGS], "truncated": len(found) > MAX_FINDINGS,
            "structure": structure, "kit": kit, "layers": layers}


def _bar_range(score, first, last):
    if type(first) is not int or type(last) is not int or not 1 <= first <= last <= score["total"]:
        raise ValueError(f"小节范围不合法 / bar range must be within 1..{score['total']}")
    return range(first - 1, last)


def sticking(doc, first, last, player=None):
    """Beam search over right/left assignments for the hand strokes in a bar range."""
    # A left-handed drummer on a mirrored kit plays the same part with the hands exchanged.
    mirror = str.maketrans("RLrl", "LRlr") if checked_player(player)["leftHanded"] else {}
    score = normalize(doc)
    bars = _bar_range(score, first, last)
    columns = _columns([h for h in attacks(score) if h.bar in bars and not h.foot])
    # Under ride and another stroke a closed hat can only be the left foot.
    columns = [[h for h in c if h.drum != "Hi-Hat Closed"] if len(c) == 3 and any(h.drum == "Ride" for h in c) else c
               for c in columns]
    unplayable = sorted({c[0].bar + 1 for c in columns if len(c) > 2})
    columns = [c for c in columns if len(c) <= 2]
    away = (-10.0, 1.5)

    def stroke(hand, hit, last, other):
        gap = hit.t - last[0]
        cost = 100 if gap < 0.05 else max(0, 0.13 - gap) * 60
        # Alternate drum strokes by default. A timeline stays on its hand while the tempo allows.
        if last[0] > other[0] and gap < 0.6 and hit.drum not in TIMELINE:
            cost += 0.35
        cost += abs(POSITION[hit.drum] - last[1]) * min(0.5, 0.02 / max(gap, 0.01))
        lead = hit.tuplet[1] % 2 == 0 if hit.tuplet else hit.part == 0 and (hit.cell or 0) % 2 == 0
        if hand == "L":
            cost += 1 if hit.drum in TIMELINE else 0.5 if hit.drum in CRASHES else 0.25 if lead else 0
        elif not lead and hit.drum not in TIMELINE:
            cost += 0.25
        return cost

    beam = [(0.0, away, away, None)]
    for column in columns:
        options = {}
        for cost, right, left, path in beam:
            if len(column) == 1:
                choices = ((column[0], None), (None, column[0]))
            else:
                choices = (tuple(column), tuple(reversed(column)))
            for r, l in choices:
                total, now_r, now_l = cost, right, left
                if r:
                    total += stroke("R", r, right, left)
                    now_r = (r.t, POSITION[r.drum])
                if l:
                    total += stroke("L", l, left, right)
                    now_l = (l.t, POSITION[l.drum])
                if r and l and now_r[1] < now_l[1] and r.drum not in HATS:
                    total += 0.8
                only = r or l
                if only and not (r and l) and (only.grace or only.state == 14):
                    # Both hands are busy: the grace stroke just before, or the rest of the roll.
                    busy = (only.t - (0.03 if only.grace else 0), POSITION[only.drum])
                    now_l, now_r = (busy, now_r) if r else (now_l, busy)
                key = (now_r, now_l)
                if key not in options or total < options[key][0]:
                    options[key] = (total, now_r, now_l, (path, r, l))
        beam = sorted(options.values(), key=lambda s: s[0])[:64]

    best, hands = beam[0], []
    path = best[3]
    while path:
        path, r, l = path
        hands.extend([(h, side) for h, side in ((r, "R"), (l, "L")) if h])
    cells, tuplets = {}, []
    for hit, side in reversed(hands):
        side = side.lower() if hit.kind == "ghost" else side
        if hit.tuplet:
            tuplets.append((hit.bar, hit.q, {"barIndex": hit.bar, "tupletIndex": hit.tuplet[0], "slot": hit.tuplet[1],
                                             "drum": hit.drum, "hand": side}))
        else:
            parts = cells.setdefault((hit.bar, hit.cell, hit.drum), ["-", "-", hit])
            parts[hit.part] = side
    edits = [*tuplets]
    for (bar, cell, drum), (one, two, hit) in cells.items():
        edits.append((bar, cell_timing(cell, score["shuffle"])[0],
                      {"barIndex": bar, "drum": drum, "cell": cell, "hand": one if two == "-" else one + two}))
    edits.sort(key=lambda e: (e[0], e[1], DRUMS.index(e[2]["drum"])))
    return {"playable": best[0] < 100 and not unplayable, "unplayableBars": unplayable, "edits": [{**e[2], "hand": e[2]["hand"].translate(mirror)} for e in edits]}


SIMPLIFY = ("ghosts", "ornaments", "double-kick", "timeline")
_PLAIN_STATE = {3: 1, 4: 1, 5: 1, 7: 2, 8: 2, 11: 10, 12: 10, 14: 1}


def simplify(doc, options, player=None):
    """An easier part: remove or simplify written strokes, never add or move one."""
    score = normalize(doc)
    if not isinstance(options, list) or not options or any(o not in SIMPLIFY for o in options):
        raise ValueError(f"options must be chosen from {', '.join(SIMPLIFY)}")
    hits = attacks(score)
    counts, cells, tuplet_hits = Counter(), {}, []

    def change(hit, state, reason):
        key = (hit.bar, hit.drum, hit.cell)
        if cells.get(key, hit.state) != state:
            cells[key] = state
            counts[reason] += 1

    if "ornaments" in options:
        for h in hits:
            if h.state in _PLAIN_STATE and h.part == 0:
                change(h, _PLAIN_STATE[h.state], "ornaments")
    if "ghosts" in options:
        for h in hits:
            if h.state in GHOSTS and cells.get((h.bar, h.drum, h.cell)) != 0:
                change(h, 0, "ghosts")
    if "double-kick" in options:
        kicks = [h for h in hits if h.drum == "Kick" and h.tuplet is None]
        for a, b in _runs([h.t for h in kicks], _limits(checked_player(player))[1], 3):
            for h in kicks[a:b + 1]:
                if h.cell % 2:
                    change(h, 0, "double-kick")
    if "timeline" in options:
        line = {(h.bar, h.cell): h for h in hits if h.drum in TIMELINE and h.tuplet is None and not h.foot}
        for (bar, cell), h in line.items():
            if cell % 2 and (bar, cell - 1) in line:
                change(h, 0, "timeline")
    for h in hits:
        if h.tuplet is None:
            continue
        edit = {"barIndex": h.bar, "tupletIndex": h.tuplet[0], "slot": h.tuplet[1], "drum": h.drum}
        if h.kind == "ghost" and "ghosts" in options:
            tuplet_hits.append({**edit, "kind": 0})
            counts["ghosts"] += 1
        elif h.grace and "ornaments" in options:
            tuplet_hits.append({**edit, "kind": 1, "grace": False})
            counts["ornaments"] += 1
    order = {d: i for i, d in enumerate(score["drums"])}
    edits = [{"barIndex": b, "drum": d, "cell": c, "state": s} for (b, d, c), s in
             sorted(cells.items(), key=lambda x: (x[0][0], x[0][2], order[x[0][1]]))]
    return {"cells": edits, "tupletHits": tuplet_hits, "counts": dict(counts)}
