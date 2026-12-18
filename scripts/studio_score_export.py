"""Current-score reading and note expansion shared by MIDI/GP5 exports."""
import json

GM_PITCH = {"Kick": 36, "Snare": 38, "Hi-Hat Closed": 42, "Hi-Hat Open": 46,
            "Crash 1": 49, "Crash 2": 57, "Ride": 51, "Tom 1": 50,
            "Tom 2": 47, "Tom 3": 43, "China": 52}


def load_score(sdir):
    """Read a stored score for export: ``(data, bpm, ts, cpb)``.

    ``data['meters']`` is added: the ``[beats, denominator]`` meter of every bar, and
    ``data['timeSignature']`` is the score default. Both come from the stored meter, so a 6/8
    score exports as 6/8 and never as the same-length 3/4 or as 6/4.
    """
    source = sdir / "annotated_grid.json"
    if not source.exists():
        source = sdir / "omr_grid.json"
    data = json.loads(source.read_text(encoding="utf-8"))
    beats, manifest = {}, {}
    for filename, target in (("beats.json", beats), ("omr_manifest.json", manifest)):
        path = sdir / filename
        if path.exists():
            target.update(json.loads(path.read_text(encoding="utf-8")))
    bpm = float(data.get("bpm") or beats.get("bpm") or manifest.get("bpm") or 120)
    from studio.meter import bar_meters, default_meter, grid_stride
    if data.get("timeSignature") is None and data.get("ts") is None:
        # Only a beat tracker / manifest to go by: that is an x/4 meter.
        numerator = int(beats.get("time_signature_numerator") or manifest.get("ts") or 4)
        data = {**data, "ts": numerator}
    signature = default_meter(data)
    total = int(data.get("total") or 1)
    meters = bar_meters(data, total)
    ts = signature[0]
    cpb = int(data.get("cellsPerBar") or grid_stride(meters))
    from studio.techniques import stored_techniques
    from studio.notation_data import stored_bar_tuplets
    bars = data.get("bars") or []
    if data.get("barTuplets"):
        bars = [{**(bars[i] if i < len(bars) else {}), "tuplets": stored_bar_tuplets(data, i)}
                for i in range(total)]
    techniques = stored_techniques(sdir, bars, data["grid"], data["drums"], cpb, meters)
    if techniques:
        bars = [{**(bars[i] if i < len(bars) else {}), "cellTechniques": entries}
                for i, entries in enumerate(techniques)]
    data = {**data, "timeSignature": signature, "meters": meters, "bars": bars}
    return data, bpm, ts, cpb


def notes_in_bar(data, bi, cpb):
    """Yield (cell offset, drum, kind, grace), keeping overlays off the grid."""
    bars = data.get("bars") or []
    tuplets = bars[bi].get("tuplets", []) if bi < len(bars) else []
    for di, drum in enumerate(data["drums"]):
        if drum not in GM_PITCH:
            continue
        row = data["grid"][di][bi * cpb:(bi + 1) * cpb]
        for c, state in enumerate(row):
            if not state:
                continue
            kind = 2 if state == 2 or 7 <= state <= 9 else 3 if 10 <= state <= 13 else 1
            if state == 14:
                end = c + 1
                while end < cpb and not row[end]:
                    end += 1
                for k in range(min(4, end - c) * 2):
                    yield c + k / 2, drum, 1, False
            else:
                if state not in (6, 9, 13):
                    yield c, drum, kind, state == 3
                if state in (4, 6, 7, 9, 11, 13):
                    yield c + 0.5, drum, kind, False
        for tup in tuplets:
            start = tup.get("start", (int(tup.get("beat", 1)) - 1) * 4)
            length = tup.get("len", 4)
            for hit in tup.get("hits", []):
                kind = hit.get("drums", {}).get(drum)
                if kind:
                    yield start + hit["slot"] * length / tup["count"], drum, kind, False
