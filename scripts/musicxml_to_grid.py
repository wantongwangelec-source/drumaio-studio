"""Parse Audiveris MusicXML (drum OMR output) into Drumaio's 16th-note grid.

Handles: <divisions>, multi-voice <backup>/<forward>, <chord>, <rest>, and maps
GM percussion instrument names (Audiveris drum-set.xml output) to the 10 Drumaio
drum rows. Each note's onset offset within its measure -> 16th cell.
"""
from __future__ import annotations
import sys, zipfile, collections
from fractions import Fraction
import xml.etree.ElementTree as ET
from pathlib import Path
from studio.meter import cell_timing

# NOTE: China 追加在末尾 —— 旧存档网格（10 行）是其严格前缀，加载端只需
# 尾部补零行即可兼容；Audiveris 的 Chinese_Cymbal 仍映射到 Crash 2（OMR
# 不识别 china 镲，China 行仅由人工在编辑器中添加）。
DRUMS = ["Crash 1", "Crash 2", "Hi-Hat Open", "Hi-Hat Closed", "Ride",
         "Tom 1", "Tom 2", "Snare", "Tom 3", "Kick", "China"]


def project_attacks(attacks, width, shuffle_8=False, *, short_notes=()):
    """Place exact (drum, quarter-note onset) attacks in cells or scoped overlays."""
    by_beat = collections.defaultdict(list)
    for (drum, onset), state in attacks.items():
        if not 0 <= onset < Fraction(width, 4):
            raise ValueError(f"{onset} q 超出小节")
        by_beat[int(onset)].append((drum, onset, state))

    cells, tuplets = {}, []
    for beat, events in sorted(by_beat.items()):
        start = beat * 4
        length = min(4, width - start)
        grid_slots = {}
        for cell in range(start, start + length):
            onset, half = cell_timing(cell, shuffle_8)
            grid_slots[onset] = (cell, 0)
            grid_slots[onset + half] = (cell, 1)
        halves = collections.defaultdict(dict)
        overlay_rows = set()
        for drum, onset, state in events:
            if onset not in grid_slots:
                overlay_rows.add(drum)
                continue
            cell, half = grid_slots[onset]
            halves[drum, cell][half] = state
        overlay_rows.update(drum for (drum, _), pair in halves.items() if len(set(pair.values())) > 1)
        for (drum, cell), pair in halves.items():
            if drum in overlay_rows:
                continue
            state = next(iter(pair.values()))
            if 1 in pair:
                if state == 3:
                    raise ValueError("无法精确表示半格处的装饰音")
                state = {1: (4, 6), 2: (7, 9)}[state][0 if 0 in pair else 1]
            elif (drum, cell_timing(cell, shuffle_8)[0]) in short_notes:
                state = {1: 5, 2: 8, 3: 3}[state]
            cells.setdefault(drum, {})[cell] = state

        if overlay_rows:
            hits = collections.defaultdict(dict)
            for drum, onset, state in events:
                if drum in overlay_rows:
                    if state == 3:
                        raise ValueError("无法精确表示连音中的装饰音")
                    hits[(onset - beat) * 4 / length][drum] = state
            count = next((n for n in range(2, 13) if all((q * n).denominator == 1 for q in hits)), None)
            if count is None:
                raise ValueError(f"第 {beat + 1} 拍的连音无法精确表示")
            tuplets.append({"start": start, "len": length, "count": count,
                            "rows": sorted(overlay_rows),
                            "hits": [{"slot": int(q * count), "drums": drums} for q, drums in sorted(hits.items())]})
    return cells, tuplets


def is_suspicious_omr_tuplet(tuplet: dict) -> bool:
    """Detect sparse high-order (>=9) overlays caused by Audiveris 1/12-beat offset drift."""
    count = int(tuplet.get("count") or 0)
    hits = tuplet.get("hits") or []
    return count >= 9 and len(hits) < count / 2

GM_TO_DRUM = {
    "Bass_Drum_1": "Kick", "Acoustic_Bass_Drum": "Kick",
    "Acoustic_Snare": "Snare", "Electric_Snare": "Snare", "Side_Stick": "Snare",
    "Closed_Hi_Hat": "Hi-Hat Closed", "Pedal_Hi_Hat": "Hi-Hat Closed",
    "Open_Hi_Hat": "Hi-Hat Open",
    # NOTE: Audiveris GM crash numbering is INVERTED vs this chart's human
    # reference C (verified: swap lifts Crash1 F1 0.07->0.91, Crash2 0.02->0.87).
    "Crash_Cymbal_1": "Crash 2", "Splash_Cymbal": "Crash 2", "Chinese_Cymbal": "Crash 2",
    "Crash_Cymbal_2": "Crash 1",
    "Ride_Cymbal_1": "Ride", "Ride_Cymbal_2": "Ride", "Ride_Bell": "Ride",
    "High_Tom": "Tom 1", "Hi_Mid_Tom": "Tom 1", "High_Floor_Tom": "Tom 3",
    "Low_Mid_Tom": "Tom 2", "Low_Tom": "Tom 2", "Low_Floor_Tom": "Tom 3",
}

# Fallback when Audiveris does NOT assign percussion instruments (it emits pitched
# notes on a treble clef): map (step+octave, notehead-shape) -> drum. Positions
# learned from a frame where Audiveris DID assign instruments (identical clef).
POS_MAP = {
    ("F4", "filled"): "Kick",
    ("A4", "filled"): "Tom 3",      # High Floor Tom
    ("C5", "filled"): "Snare",
    ("D5", "filled"): "Tom 2",      # Low-Mid Tom
    ("E5", "filled"): "Tom 1",      # Hi-Mid Tom
    ("G5", "x"): "Hi-Hat Closed",   # open vs closed refined via 'open' notation
    ("F5", "filled"): "Ride", ("F5", "x"): "Ride",
    ("F5", "diamond"): "Ride",
    # Isolated-bar recognition often converts the same top-line ride head to
    # an inverted triangle (observed repeatedly in DL bars 16 and 61-66).
    ("F5", "inverted triangle"): "Ride",
    # Match the renderer's actual diatonic slots: B5 is the highest Crash 1,
    # A5 immediately below it is Crash 2.  GM instrument numbering remains a
    # separate Audiveris-specific inversion in GM_TO_DRUM above.
    ("A5", "x"): "Crash 2", ("A5", "diamond"): "Crash 2",
    ("B5", "x"): "Crash 1", ("B5", "diamond"): "Crash 1",
    ("C5", "inverted triangle"): "Crash 2",
    ("C5", "diamond"): "Snare",      # cross-stick / rim
    ("A4", "diamond"): "Tom 3",
}


def _shape(n):
    t = n.findtext("notehead")
    return t if t else "filled"


def _has_open(n):
    no = n.find("notations")
    if no is None:
        return False
    for el in no.iter():
        tag = el.tag.lower()
        if "open" in tag or (tag == "image") or (el.text and "o" == (el.text or "").strip().lower()):
            return True
    return False


MAX_MXL_BYTES = 64 * 1024 * 1024


def load_xml(path: Path) -> ET.Element:
    if path.suffix == ".mxl":
        with zipfile.ZipFile(path) as z:
            name = next(n for n in z.namelist() if n.endswith(".xml") and "META-INF" not in n)
            with z.open(name) as fh:
                data = fh.read(MAX_MXL_BYTES + 1)
            if len(data) > MAX_MXL_BYTES:
                raise ValueError("MXL XML exceeds size limit")
            return ET.fromstring(data)
    return ET.parse(path).getroot()


def parse(path: Path, cells_per_bar: int = 16, meta_out: dict | None = None,
          broken_out: list | None = None, shuffle_8: bool = False,
          *, tuplets_out=None, unresolved_out=None):
    """Parse exact attack times and preserve any required tuplet overlays.

    Measure-indexed diagnostics retain attacks which cannot fit the candidate.
    Callers that cannot handle these diagnostics or overlays get an error.
    """
    root = load_xml(path)
    id2name = {si.get("id"): (si.findtext("instrument-name") or "")
               for si in root.findall(".//score-instrument")}
    measures = root.findall(".//part/measure")
    grid = [[0] * (cells_per_bar * len(measures)) for _ in DRUMS]
    divisions = 1
    unmapped = collections.Counter()
    per_bar_counts = []
    ts_beats = ts_beat_type = None
    tuplet_notes = 0
    for mi, m in enumerate(measures):
        a = m.find("attributes")
        if a is not None and a.findtext("divisions"):
            parsed_div = int(a.findtext("divisions"))
            if parsed_div <= 0:
                raise ValueError(f"Invalid MusicXML divisions: {parsed_div}")
            divisions = parsed_div
        if a is not None and a.find("time") is not None:
            tb = a.findtext("time/beats")
            tt = a.findtext("time/beat-type")
            if tb and tt and tb.isdigit() and tt.isdigit() and int(tt) > 0:
                ts_beats, ts_beat_type = int(tb), int(tt)
        offset = 0  # in divisions, from measure start
        last_start = 0
        max_offset = 0  # furthest any voice advanced — overflow = broken
        bar_hits = 0
        attacks = {}
        short_notes = set()
        pending_grace = set()
        for n in m:
            if n.tag == "backup":
                offset -= int(n.findtext("duration") or 0); continue
            if n.tag == "forward":
                offset += int(n.findtext("duration") or 0)
                if offset > max_offset:
                    max_offset = offset
                continue
            if n.tag != "note":
                continue
            is_grace = n.find("grace") is not None
            dur = int(n.findtext("duration") or 0)
            is_chord = n.find("chord") is not None
            start = last_start if is_chord else offset
            if n.find("rest") is not None:
                if not is_grace:
                    offset = start + dur; last_start = start
                    if offset > max_offset:
                        max_offset = offset
                continue
            # resolve drum (GM instrument, else position+shape fallback)
            ii = n.find("instrument")
            gm = id2name.get(ii.get("id")) if ii is not None else None
            drum = GM_TO_DRUM.get(gm)
            p = n.find("unpitched")
            if p is None:
                p = n.find("pitch")
            position_drum = None
            position = None
            if p is not None:
                st = p.findtext("display-step") or p.findtext("step")
                oc = p.findtext("display-octave") or p.findtext("octave")
                position = f"{st}{oc}"
                position_drum = POS_MAP.get((position, _shape(n)))
            # Audiveris repeatedly labels a geometrically unambiguous F5
            # top-line note as GM High_Tom.  The renderer's slot is Ride, and
            # isolated-bar recognition confirms the same note at F5.  Keep
            # this narrow override; other GM assignments retain precedence.
            if position == "F5" and position_drum == "Ride":
                drum = "Ride"
            elif drum is None:
                drum = position_drum
            if drum == "Hi-Hat Closed" and _has_open(n):
                drum = "Hi-Hat Open"
            if n.find("time-modification") is not None and not is_grace:
                tuplet_notes += 1
            if drum is None:
                unmapped[(gm,)] += 1
            elif is_grace:
                pending_grace.add(drum)
            else:
                key = drum, Fraction(start, divisions)
                head = n.find("notehead")
                state = 3 if drum in pending_grace else 2 if head is not None and head.get("parentheses") == "yes" else 1
                prev_state = attacks.get(key, 0)
                if prev_state == 0:
                    attacks[key] = state
                elif state == 3 or (prev_state == 2 and state == 1):
                    attacks[key] = state
                pending_grace.discard(drum)
                if 8 * dur == divisions:
                    short_notes.add(key)
                bar_hits += 1
            if not is_grace:
                if not is_chord:
                    offset = start + dur
                last_start = start
                if offset > max_offset:
                    max_offset = offset
        # Rhythm-tree sanity: a correct non-empty measure has at least one voice
        # spanning its nominal length.  Underflow is as important as overflow:
        # Audiveris often exports a 14/16 voice after missing an eighth-rest,
        # shifting all later drum hits two cells early without triggering the
        # old overflow-only check.
        width = min(cells_per_bar, ts_beats * 16 // ts_beat_type) if ts_beats and ts_beat_type else cells_per_bar
        nominal = Fraction(divisions * width, 4)
        unresolved = [(drum, str(q)) for drum, q in attacks if not 0 <= q < Fraction(width, 4)]
        in_bar = {key: state for key, state in attacks.items() if 0 <= key[1] < Fraction(width, 4)}
        try:
            cells, overlays = project_attacks(in_bar, width, shuffle_8, short_notes=short_notes)
        except ValueError:
            unresolved.extend((drum, str(q)) for drum, q in in_bar)
            cells, overlays = {}, []
        if unresolved:
            if unresolved_out is None:
                raise ValueError(f"第 {mi + 1} 小节无法精确表示：{unresolved}")
            unresolved_out[mi] = unresolved
        if overlays:
            if tuplets_out is None:
                raise ValueError(f"第 {mi + 1} 小节需要精确的连音覆盖层")
            tuplets_out[mi] = overlays
        suspicious_tuplet = any(is_suspicious_omr_tuplet(t) for t in overlays)
        if (
            broken_out is not None
            and (unresolved or suspicious_tuplet or (nominal > 0 and bar_hits and max_offset != nominal))
        ):
            broken_out.append(mi)
        for drum, row in cells.items():
            for cell, state in row.items():
                grid[DRUMS.index(drum)][mi * cells_per_bar + cell] = state
        per_bar_counts.append(bar_hits - len(unresolved))
    if meta_out is not None:
        if ts_beats and ts_beat_type:
            meta_out["timeSignature"] = f"{ts_beats}/{ts_beat_type}"
            meta_out["effectiveCells"] = int(round(ts_beats * 16 / ts_beat_type))
        if tuplet_notes:
            meta_out["tupletNotes"] = meta_out.get("tupletNotes", 0) + tuplet_notes
    return grid, len(measures), unmapped, per_bar_counts


def main():
    path = Path(sys.argv[1])
    grid, nbars, unmapped, pbc = parse(path)
    cpb = 16
    print(f"measures={nbars}")
    print("per-drum hit counts:")
    for d in DRUMS:
        c = sum(grid[DRUMS.index(d)])
        if c: print(f"  {d:14} {c}")
    if unmapped: print("UNMAPPED instruments:", dict(unmapped))
    print("per-bar total hits:", pbc)


if __name__ == "__main__":
    main()
