"""Read attacks from a clean, single percussion staff in a video frame.

OpenCV supplies symbol positions and written duration cues. A two-voice
rhythm search combines those cues on an exact timing lattice, using x spacing
only to prefer among possible readings. Audiveris remains the fallback when
the frame cannot be read this way.
"""

from dataclasses import dataclass
from fractions import Fraction
from itertools import product
from math import log

import cv2
import numpy as np

from musicxml_to_grid import project_attacks

# Pitch units are half a staff-space, downwards from the top line.
HEADS = {-3: "Crash 1", -2: "Crash 2", -1: "Hi-Hat Closed", 0: "Ride",
         1: "Tom 1", 2: "Tom 2", 3: "Snare", 5: "Tom 3", 7: "Kick"}
TICKS_PER_QUARTER = 24  # exactly divisible by the straight and triplet subdivisions
BAR_TICKS = 4 * TICKS_PER_QUARTER


@dataclass
class Stem:
    x: float
    center: float
    tip: int
    up: bool
    heads: tuple[int, ...]


@dataclass
class Symbol:
    x: float
    up: bool
    duration: int
    drums: tuple[str, ...] = ()
    triplet: bool = False
    grace: tuple[str, ...] = ()


def _components(mask):
    return cv2.connectedComponentsWithStats(mask.astype(np.uint8))[2][1:]


def _stem_strokes(ink, space):
    vertical = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((round(1.65 * space), 1), np.uint8))
    for x, y, width, height, _ in _components(vertical):
        if width <= .4 * space:
            yield x, y, width, height
            continue
        if height < 2.5 * space:
            continue
        # Chord heads can join into a wide component. A longer opening
        # isolates the stem which runs through the whole chord.
        region = vertical[y:y + height, x:x + width]
        opened = cv2.morphologyEx(region, cv2.MORPH_OPEN,
                                  np.ones((round(2.5 * space), 1), np.uint8),
                                  borderType=cv2.BORDER_CONSTANT, borderValue=0)
        for dx, dy, w, h, _ in _components(opened):
            if w <= .4 * space:
                yield x + dx, y + dy, w, h


def _cross_head(ink, x, y, radius):
    points = ((-radius, -radius), (-radius, radius), (0, 0),
              (radius, -radius), (radius, radius))
    return all(ink[y + dy - 1:y + dy + 2, x + dx - 1:x + dx + 2].any() for dx, dy in points)


def _stem_heads(ink, staff, space, left, right):
    without_staff = ink.copy()
    for y in staff:
        without_staff[max(0, y - 1):y + 3] = 0
    top = staff[0]

    for x, y, width, height in _stem_strokes(ink, space):
        stem_x = x + (width - 1) / 2
        if not 1.7 * space <= height <= 8 * space:
            continue
        if min(stem_x - left, right - stem_x) <= 0.8 * space:
            continue
        if abs(y - top) <= .28 * space and abs(y + height - 1 - staff[-1]) <= .28 * space:
            # Repeat lines can have adjacent dots, so an apparent head is
            # insufficient when the stroke ends at both outer staff lines.
            continue
        candidates = []
        for up, direction in ((True, 1), (False, -1)):
            center = stem_x + (-0.66 if up else 0.55) * space
            end, tip = (y + height - 1, y) if up else (y, y + height - 1)
            heads = {}
            for position in HEADS:
                if not up and position < 1:
                    continue
                head_y = _head_y(staff, position, space)
                beyond = (end - head_y) * direction
                cross = position <= 0
                margin = .55 if cross else .50
                if (head_y - tip) * direction < 1.5 * space or not -margin * space <= beyond <= 4.1 * space:
                    continue
                radius = round(0.35 * space)
                cx = round(center)
                if not (radius <= cx < ink.shape[1] - radius and radius <= head_y < ink.shape[0] - radius):
                    continue
                patch = without_staff[head_y - radius:head_y + radius + 1, cx - radius:cx + radius + 1]
                strength = float(patch.mean())
                is_cross = cross and _cross_head(ink, cx, head_y, radius)
                if position > 0 and position % 2 == 0:
                    # A head on a staff line must extend to both sides. The
                    # wing of a neighboring space note only fills one side.
                    above = patch[:max(1, radius - 1)]
                    below = patch[radius + 3:]
                    strength = min(float(above.mean()), float(below.mean()) if below.size else 0)
                is_head = (
                    (is_cross or 0.43 <= strength <= 0.81) if position < -1 else
                    is_cross if cross else strength >= 0.52
                )
                if is_cross:
                    strength = 1.
                if is_head:
                    heads[position] = (strength, beyond)
            tail = 1.25 if len(heads) > 1 else .65
            if heads and min(offset for _, offset in heads.values()) <= tail * space:
                score = sum(strength for strength, _ in heads.values())
                score -= min(abs(offset) for _, offset in heads.values()) / space
                candidates.append((score, Stem(stem_x, center, tip, up, tuple(heads))))
        if candidates:
            yield max(candidates, key=lambda candidate: candidate[0])[1]


def _head_y(staff, position, space):
    if position < 0:
        return round(staff[0] + position * space / 2)
    line, between = divmod(position, 2)
    return round((staff[line] + staff[line + 1]) / 2) if between else staff[line]


def _circled_head(ink, top, space, center, positions):
    """Read the upper arc, which stays distinct from the ledger line and stem."""
    xs = np.rint(center + space * np.array([-.46, -.30, -.15, 0, .15, .30, .46])).astype(int)
    arc = space * np.array([.34, .46, .53, .56, .53, .46, .34])
    score, position = max((
        (float((ink[ys, xs] & (1 - ink[ys - 3, xs])).mean()), position)
        for position in positions for offset in (-1, 0, 1)
        if (ys := np.rint(top + space * position / 2 + offset - arc).astype(int)).min() >= 3
    ), default=(0., None))
    return position if score >= .55 else None


def _open_marks(ink, space):
    contours, hierarchy = cv2.findContours(ink, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is None:
        return set()
    marks = set()
    for inner, (_, _, _, parent) in zip(contours, hierarchy[0]):
        if parent < 0 or cv2.contourArea(inner) < 0.045 * space ** 2:
            continue
        x, y, w, h = cv2.boundingRect(contours[parent])
        if 0.45 * space <= w <= 1.15 * space and 0.5 * space <= h <= 1.4 * space and 0.5 <= w / h <= 1.65:
            marks.add((x + w / 2, y + h / 2))
    return marks


def _runs(mask):
    return np.flatnonzero(np.diff(np.r_[False, mask, False])).reshape(-1, 2)


def _beam_or_flag_count(ink, space, stem):
    """Read beam layers next to the tip, or the flag curling to its right."""
    sense = 1 if stem.up else -1
    x, tip = round(stem.x), stem.tip
    if x < 1.1 * space or x + 1.1 * space >= ink.shape[1]:
        return 0
    ys = np.rint(tip + sense * np.arange(-.31 * space, 1.9 * space)).astype(int)
    ys = ys[(0 <= ys) & (ys < ink.shape[0])]
    beams = 0
    for direction in (-1, 1):
        xs = np.rint(x + direction * space * np.array([.36, .49, .68, .85, 1.05])).astype(int)
        active = ink[np.ix_(ys, xs)].mean(axis=1) >= .82
        runs = _runs(active)
        if len(runs) and runs[0, 0] <= .85 * space:
            beams = max(beams, sum(hi - lo >= max(2, round(.21 * space)) for lo, hi in runs))
    if beams:
        return min(3, beams)
    ys = np.rint(tip + sense * np.arange(.5 * space, 2.3 * space)).astype(int)
    ys = ys[(0 <= ys) & (ys < ink.shape[0])]
    xs = np.rint(x + space * np.array([.56, .65, .73])).astype(int)
    hook = np.rint(tip + sense * np.arange(0, .9 * space)).astype(int)
    hook = hook[(0 <= hook) & (hook < ink.shape[0])]
    if not ink[hook, round(x + space * .22)].any():
        return 0
    active = ink[np.ix_(ys, xs)].sum(axis=1) >= 2
    flags = sum(hi - lo >= max(2, round(.23 * space)) for lo, hi in _runs(active))
    if flags:
        return min(3, flags)
    # Thin flags can curl past the three near columns before they have a
    # continuous run. The tip attachment above still gates this wider search.
    outer = ink[ys, round(x + .85 * space):round(x + 1.35 * space) + 1].any(axis=1)
    return int(any(hi - lo >= round(.43 * space) for lo, hi in _runs(outer)))


def _has_dot(patch, space):
    if not patch.size:
        return False
    return any(
        0 < x < patch.shape[1] - w and 0 < y < patch.shape[0] - h
        and .2 * space <= w <= .52 * space and .2 * space <= h <= .52 * space
        and area >= .048 * space ** 2
        for x, y, w, h, area in _components(patch)
    )


def _dotted(ink, top, space, stem):
    left, right = round(stem.center + space), round(stem.center + 1.9 * space)
    radius = round(.58 * space)
    for position in stem.heads:
        y = round(top + position * space / 2)
        if y < radius or y + radius >= ink.shape[0] or right >= ink.shape[1]:
            continue
        if _has_dot(ink[y - radius:y + radius + 1, left:right], space):
            return True
    return False


def _rests(ink, top, space, left, right, notes):
    horizontal = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, round(2.1 * space)), np.uint8))
    mask = cv2.morphologyEx(ink & (1 - horizontal), cv2.MORPH_CLOSE,
                           np.ones((max(2, round(space / 3)), 1), np.uint8))
    for x, y, w, h, area in _components(mask):
        cx = x + w * .57
        if not (left + space < cx < right - space and .35 * space <= w <= 1.45 * space):
            continue
        if area < .22 * space ** 2:
            continue
        offset, height = (y - top) / space, h / space
        if 2.38 < height < 2.95 and (.43 < offset < .89 or 2.44 < offset < 2.87):
            duration = 24
        elif 1.48 < height < 2.2 and (3.05 < offset < 3.78 or -.45 < offset < .2):
            dot = ink[max(0, y - 2):y + round(.85 * space), x + w:x + w + round(1.15 * space)]
            duration = 18 if _has_dot(dot, space) else 12
        elif 2.56 < height < 3.1 and 3.08 < offset < 4.22:
            duration = 6
        else:
            continue
        up = offset < 1.2
        if all(note.up != up or abs(note.x - cx) >= 1.3 * space for note in notes):
            yield Symbol(cx, up, duration)


def _triplet_brackets(gray, staff, space, left, right):
    ink = (gray[:, left:right] < 185).astype(np.uint8)
    mask = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, round(1.45 * space)), np.uint8))
    lines = [(x, y, x + w) for x, y, w, h, _ in _components(mask)
             if h <= .32 * space and (y < staff[0] - 3.8 * space or y > staff[-1] + 3.5 * space)]
    for x, y, end in lines:
        for x2, y2, end2 in lines:
            if not (.9 * space <= x2 - end <= 2.45 * space and abs(y2 - y) <= .62 * space
                    and .64 < (end - x) / (end2 - x2) < 1.56):
                continue
            up = y < staff[0]
            direction = 1 if up else -1
            offsets = np.rint(direction * np.arange(.16 * space, .95 * space)).astype(int)
            margin = max(2, round(.45 * space))
            a, b = (y + offsets).clip(0, ink.shape[0] - 1), (y2 + offsets).clip(0, ink.shape[0] - 1)
            if (ink[a, max(0, x - margin):x + 3].sum() >= 4
                    and ink[b, end2 - 3:end2 + margin].sum() >= 4):
                yield left + x - .5 * space, left + end2 + .5 * space, up


def _grace_heads(ink, space):
    opened = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((round(space), 1), np.uint8))
    return [(x + (w - 1) / 2, y) for x, y, w, h, _ in _components(opened)
            if w <= .3 * space and 1.12 * space <= h <= 2.65 * space]


def _attached_grace(ink, stem, top, space, short_stems):
    """A small, flagged stem just before a full-size head of the same pitch."""
    if not stem.up:
        return []
    matches = []
    for position in stem.heads:
        if position <= 0:
            continue
        y = round(top + position * space / 2)
        for x, tip in short_stems:
            if not (1.36 * space <= stem.x - x <= 2.5 * space and 1.55 * space <= y - tip <= 2.65 * space):
                continue
            center = round(x - .46 * space)
            radius = round(.24 * space)
            head = ink[y - radius:y + radius + 1, center - radius:center + radius + 1]
            left, right = round(x + .16 * space), round(x + .68 * space)
            flag = ink[tip:tip + round(1.2 * space), left:right]
            if head.size and head.mean() >= .65 and flag.sum() >= .04 * space ** 2:
                matches.append((HEADS[position], x - .66 * space))
                break
    return matches


def read_symbols(gray, staff, left, right):
    space = float(np.median(np.diff(staff)))
    ink = (gray < 145).astype(np.uint8)
    light_ink = (gray < 185).astype(np.uint8)
    marks = _open_marks(light_ink, space) | _open_marks(ink, space)
    short_stems = _grace_heads(ink, space)
    notes = []
    ornaments = []
    stems = list(_stem_heads(ink, staff, space, left, right))
    down_kicks = [stem.center for stem in stems if not stem.up and 7 in stem.heads]
    for stem in stems:
        positions = set(stem.heads)
        if stem.up and any(abs(stem.center - x) < .4 * space for x in down_kicks):
            positions.discard(7)
        cymbals = positions.intersection((-3, -2))
        if cymbals:
            positions.difference_update(cymbals)
            ring = _circled_head(ink, staff[0], space, stem.center, cymbals)
            if ring is not None:
                positions.add(ring)
            else:
                position = next((pos for pos in sorted(cymbals) if _cross_head(
                    ink, round(stem.center), round(staff[0] + pos * space / 2), round(.35 * space)
                )), None)
                if position is not None:
                    positions.add(position)
        drums = {HEADS[position] for position in positions}
        if "Hi-Hat Closed" in drums and any(
            abs(x - stem.x) < .45 * space and .65 * space < stem.tip - y < 2.2 * space for x, y in marks
        ):
            drums.remove("Hi-Hat Closed")
            drums.add("Hi-Hat Open")
        if drums:
            duration = 24 // 2 ** _beam_or_flag_count(ink, space, stem)
            if _dotted(ink, staff[0], space, stem):
                if duration % 2:
                    raise ValueError("无法精确判断附点三十二分音符的小节时值")
                duration = duration * 3 // 2
            attached = _attached_grace(ink, stem, staff[0], space, short_stems)
            ornaments.extend(attached)
            notes.append(Symbol(stem.center, stem.up, duration, tuple(sorted(drums)),
                                grace=tuple(drum for drum, _ in attached)))
    for note in notes:
        if note.up:
            note.drums = tuple(drum for drum in note.drums if not any(
                drum == ornament and abs(note.x - x) < .28 * space for ornament, x in ornaments
            ))
    notes = [note for note in notes if note.drums]
    rests = list(_rests(ink, staff[0], space, left, right, notes))
    for rest in _rests(light_ink, staff[0], space, left, right, notes):
        if all(other.up != rest.up or abs(other.x - rest.x) > .8 * space for other in rests):
            rests.append(rest)
    symbols = notes + rests
    for a, b, up in _triplet_brackets(gray, staff, space, left, right):
        group = [symbol for symbol in symbols if a < symbol.x < b and symbol.up == up]
        if sum(s.duration for s in group) in (18, 36, 72):
            for symbol in group:
                symbol.triplet = True
    return sorted(symbols, key=lambda symbol: symbol.x)


def _durations(symbol, tick, shuffle):
    written = symbol.duration
    if symbol.triplet:
        return [(written * 2 // 3, 0)]
    if not shuffle:
        return [(written, 0)]
    scaled = (written * 2 // 3, .45 if written == 24 else .22)
    if tick % 8 == 0 and tick % 6:
        return [scaled]
    return [(written, 0 if written == 24 else .22), scaled]


def _written_anchors(columns, shuffle):
    """Use complete written durations to anchor columns before comparing spacing."""
    anchors = {}
    partial = []
    for up in (False, True):
        voice = [(i, s) for i, column in enumerate(columns) for s in column if s.up == up]
        if not voice or voice[0][0] != 0 or (shuffle and not any(s.triplet for _, s in voice)):
            continue
        tick = 0
        starts = {}
        for i, symbol in voice:
            starts[i] = tick
            tick += symbol.duration * 2 // 3 if symbol.triplet else symbol.duration
        if tick == BAR_TICKS:
            if any(anchors.get(i, start) != start for i, start in starts.items()):
                return {}
            anchors.update(starts)
        else:
            partial.append((tick, starts))
    # A single final rest can represent silence in both voices.
    last = len(columns) - 1
    if len(columns[last]) == 1 and not columns[last][0].drums:
        for end, starts in partial:
            if anchors.get(last) == end and last not in starts:
                if any(anchors.get(i, start) != start for i, start in starts.items()):
                    return {}
                anchors.update(starts)
    return anchors


def solve_rhythm(symbols, space, right, shuffle, *, short_notes=None):
    """Find a consistent reading of the two voices using exact integer ticks."""
    columns = []
    for symbol in symbols:
        if columns:
            prev = columns[-1]
            tolerance = .84 if not symbol.drums or not prev[0].drums else .40
            if symbol.x - prev[0].x < space * tolerance and all(s.up != symbol.up for s in prev):
                prev.append(symbol)
                continue
        columns.append([symbol])
    if not columns or len(columns) > 32:
        return {}
    anchors = _written_anchors(columns, shuffle)
    chosen = _rhythm_path(columns, space, right, shuffle, anchors)
    if not chosen and anchors:
        chosen = _rhythm_path(columns, space, right, shuffle, {})
    attacks = {}
    for tick, column in zip(chosen, columns):
        q = Fraction(tick, TICKS_PER_QUARTER)
        for symbol in column:
            for drum in symbol.drums:
                key = drum, q
                attacks[key] = 3 if drum in symbol.grace else 1
                if short_notes is not None and symbol.duration == 3 and not symbol.triplet:
                    short_notes.add(key)
    return attacks


def _rhythm_path(columns, space, right, shuffle, anchors):
    xs = [float(np.mean([s.x for s in col if s.drums] or [s.x for s in col])) for col in columns]
    lattice = set(range(0, BAR_TICKS, 6 if shuffle else 3))
    if shuffle or any(s.triplet for column in columns for s in column):
        lattice.update(range(0, BAR_TICKS, 4))
    lattice = sorted(lattice)
    scale = (right + .45 * space - xs[0]) / (len(xs) ** .35 * 4 ** .65)
    paths = {(-1, 0, 0): (0., ())}
    for i, (x, column) in enumerate(zip(xs, columns)):
        candidates = [anchors[i]] if i in anchors else [0] if i == 0 else lattice[1:]
        pixel_gap = x - xs[i - 1] if i else 0
        readings = [(q, list(product(*(_durations(s, q, shuffle) for s in column)))) for q in candidates]
        next_paths = {}
        for (previous, lower, upper), (cost, chosen) in paths.items():
            for tick, durations in readings:
                if tick <= previous or tick >= BAR_TICKS - (len(columns) - i - 1) * 3:
                    continue
                spacing = 0.
                if i:
                    expected = scale * ((tick - previous) / TICKS_PER_QUARTER) ** .65
                    spacing = 4 * log(max(1, pixel_gap) / expected) ** 2
                    if spacing > 4 and not (i in anchors and i - 1 in anchors):
                        continue
                if i == len(xs) - 1:
                    expected = scale * ((BAR_TICKS - tick) / TICKS_PER_QUARTER) ** .65
                    spacing += 3 * log(max(1, right + .45 * space - x) / expected) ** 2
                prior = .26 if tick % (8 if shuffle else 6) else 0.
                for durations_at_tick in durations:
                    score = cost + spacing + prior
                    ends = [lower, upper]
                    for s, (duration, penalty) in zip(column, durations_at_tick):
                        gap = tick - ends[s.up]
                        if gap < 0:
                            score += .7 - .12 * gap
                        elif gap:
                            score += (.30 if s.up else .03) + .002 * gap
                        score += penalty + .09 * max(0, tick + duration - BAR_TICKS)
                        ends[s.up] = tick + duration
                    key = (tick, *ends)
                    if key not in next_paths or score < next_paths[key][0]:
                        next_paths[key] = score, chosen + (tick,)
        if not next_paths:
            return ()
        paths = dict(sorted(next_paths.items(), key=lambda path: path[1][0])[:70])
    return min(paths.values())[1]


def read_bar(gray, staff, left, right, shuffle):
    spacing = np.diff(staff)
    space = float(np.median(spacing))
    if not 8 <= space <= 32 or np.max(np.abs(spacing - space)) > 2 or right - left < 8 * space:
        return None
    top = max(0, round(staff[0] - 7.5 * space))
    crop = gray[top:round(staff[-1] + 5.7 * space), left:right]
    if crop.size == 0 or np.median(crop) < 220:
        return None
    try:
        symbols = read_symbols(crop, [y - top for y in staff], 0, crop.shape[1])
        short_notes = set()
        attacks = solve_rhythm(symbols, space, crop.shape[1], shuffle, short_notes=short_notes)
        return project_attacks(attacks, 16, shuffle, short_notes=short_notes) if attacks else None
    except ValueError:
        return None
