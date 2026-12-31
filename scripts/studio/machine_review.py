"""First proofreading level: changes safe enough to make without asking.

A rule belongs here only if at least 80% of its changes agreed with human-corrected charts. On five songs:
limb conflicts 6/6, cymbals yielding in fast two-handed sixteenths 12/12, snares restored from the separated stem 26/31.
Removing unheard strokes, adding kicks and unifying odd bars were right half the time or less, so they stay questions.
"""
from __future__ import annotations

from . import audio_check
from .notation_data import tuplet_span
from .score_check import CRASHES, TIMELINE, check, normalize


def proofread(doc, stems, reserved):
    """Return ``(grid, changes)``. Columns with an open suggestion in ``reserved`` are not touched."""
    score = normalize(doc)
    grid = [row[:] for row in score["grid"]]
    rows = {d: i for i, d in enumerate(score["drums"])}
    taken = {(c["bar"], c["cell"]) for c in reserved}
    changes = []

    def put(bar, cell, drum, state, rule):
        at = bar * score["stride"] + cell
        old = grid[rows[drum]][at]
        if (bar + 1, cell) in taken or old == state:
            return
        grid[rows[drum]][at] = state
        changes.append({"bar": bar + 1, "cell": cell, "drum": drum, "from": old, "to": state, "rule": rule})

    if "snare" in stems and "Snare" in rows:
        snare = audio_check.compare(doc, {"snare": stems["snare"]})["families"].get("snare", {})
        for m in snare.get("missing", []):
            cell, bar = m.get("cell"), m["bar"] - 1
            if cell is None or snare.get("calibrated") is False:
                continue
            at = bar * score["stride"] + cell
            covered = any(a <= cell < a + n and (not t.get("rows") or "Snare" in t["rows"])
                          for t in score["bars"][bar].get("tuplets") or [] for a, n in [tuplet_span(t)])
            hands = sum(bool(grid[i][at]) for d, i in rows.items() if d != "Kick")
            # A tom already explains the sound, and a third hand would be a new mistake.
            if not covered and hands < 2 and not any(grid[rows[d]][at] for d in ("Tom 1", "Tom 2", "Tom 3") if d in rows):
                put(bar, cell, "Snare", m["state"], "heard")
    for finding in check({**doc, "grid": grid})["findings"]:
        if finding["code"] not in ("hands", "timeline") or "fix" not in finding:
            continue
        for edit in finding["fix"]["cells"]:
            if edit["state"] == 0 and edit["drum"] in (*TIMELINE, *CRASHES):
                put(edit["barIndex"], edit["cell"], edit["drum"], 0, finding["code"])
    changes.sort(key=lambda c: (c["bar"], c["cell"], rows[c["drum"]]))
    return grid, changes
