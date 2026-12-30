"""Recover local subdivisions from unrounded attacks in a cleaned binary grid."""
from __future__ import annotations

from collections import defaultdict

from .drum_mapping import DRUMMER_DRUM_ORDER as DRUMS
from .quantize import nearest_cell
from .timing import PlaybackClock


def _played_row(grid, drum, cell):
    """Follow a hat split or a tom reassignment, never undo a rejected onset."""
    row = DRUMS.index(drum)
    if grid[row][cell]:
        return row
    family = drum.split()[0]
    if family in ("Hi-Hat", "Tom", "Crash"):
        return next((i for i, d in enumerate(DRUMS)
                     if d.startswith(family) and grid[i][cell]), None)
    return None


def _slots(notes, n):
    slots = [round(q * n) for q, _ in notes]
    if (len(set(slots)) < len(slots) or min(slots) < 0 or max(slots) >= n
            or any(abs(slot / n - q) > 0.045 for slot, (q, _) in zip(slots, notes))):
        return None
    return slots


def refine_subdivisions(grid, events, clock: PlaybackClock):
    """Encode supported tuplets or 32nds without changing other voices.

    Revisit only occupied cells with matching raw onsets. Require multiple
    independent off-grid positions, and account for every occupied cell of
    each row before transferring it to an overlay. A lone late attack is
    insufficient. Shuffle already plays its ternary positions directly.
    """
    if clock.groove != "straight":
        return {}
    groups = defaultdict(lambda: defaultdict(list))
    owners = defaultdict(set)
    for t, drum in events:
        cell = nearest_cell(clock.cells, t)
        if cell is None:
            continue
        row = _played_row(grid, drum, cell)
        if row is None:
            continue
        beat = cell // 4
        length = (clock.cells[beat * 4 + 1] - clock.cells[beat * 4]) * 4
        q = (t - clock.cells[beat * 4]) / length
        if q < -0.075 and beat:
            # A final 32nd may have initially rounded onto the next beat.
            beat -= 1
            length = (clock.cells[beat * 4 + 1] - clock.cells[beat * 4]) * 4
            q = (t - clock.cells[beat * 4]) / length
        groups[beat][row].append((q, cell))
        owners[row, cell].add(beat)

    overlays = defaultdict(list)
    for beat, rows in sorted(groups.items()):
        start = beat * 4
        choices = {}
        for row, notes in rows.items():
            if any(grid[row][c] and (owners[row, c] != {beat} or grid[row][c] != 1)
                   for c in range(start, start + 4)):
                continue
            # Ternary positions 1/3 and 2/3 are strong evidence even if
            # different drums play the two strokes of a fill.
            six = _slots(notes, 6)
            eight = _slots(notes, 8)
            if six and any(s % 3 for s in six):
                if not eight or sum(abs(q - s / 6) for (q, _), s in zip(notes, six)) <= sum(
                    abs(q - s / 8) for (q, _), s in zip(notes, eight)
                ):
                    choices[row] = six
                    continue
            if not eight:
                continue
            # A lone 32nd needs its matching first stroke. Check spacing
            # separately so a close flam cannot become a measured double.
            positions = {s: q for s, (q, _) in zip(eight, notes)}
            paired = any(
                s % 2 and s - 1 in positions and abs(q - positions[s - 1] - 1 / 8) <= 0.025
                for s, q in positions.items()
            )
            if paired or sum(s % 2 for s in eight) >= 2:
                # 1 plays the first stroke, 6 the second, 4 both.
                for _, cell in notes:
                    if owners[row, cell] == {beat}:
                        grid[row][cell] = 0
                for s in eight:
                    cell = start + s // 2
                    grid[row][cell] = 4 if grid[row][cell] else (6 if s % 2 else 1)

        support = {s for slots in choices.values() for s in slots if s % 3}
        if len(support) < 2:
            continue
        count = 6 if any(s % 2 for slots in choices.values() for s in slots) else 3
        hits = defaultdict(dict)
        for row, slots in choices.items():
            for s in slots:
                hits[s if count == 6 else s // 2][DRUMS[row]] = 1
            grid[row][start:start + 4] = [0] * 4
        bar, local = divmod(beat, clock.numerator)
        overlays[str(bar)].append({
            "start": local * 4, "len": 4, "count": count,
            "rows": sorted(DRUMS[r] for r in choices),
            "hits": [{"slot": s, "drums": hits[s]} for s in sorted(hits)],
        })
    return dict(overlays)
