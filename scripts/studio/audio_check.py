"""Compare written attacks with separated drum stems on the backing clock. Evidence only."""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from statistics import median

import numpy as np

from .meter import cell_timing
from .score_check import CRASHES, HATS, TOMS, attacks, bar_windows, normalize

FAMILIES = {"kick": ("Kick",), "snare": ("Snare",), "toms": TOMS, "hh": HATS, "ride": ("Ride",), "crash": CRASHES}
STEP = 0.005
TOLERANCE = 0.06
MIN_GAP = 0.06
MIN_STROKES = 8      # Strokes needed before a stem can be judged against the chart
SEPARATION = 0.87    # Written positions must beat unwritten ones this often
PRESENT = 0.35       # Of the usual strength of this voice in this song
ABSENT = 0.1
FAINT = 0.12         # Weaker than this, next to the loudest sound in the stem, means the stem is mostly other drums
CYMBALS = ("hh", "ride", "crash")
ALIASES = {**dict.fromkeys(CYMBALS, (*HATS, "Ride", *CRASHES)), "kick": TOMS, "snare": TOMS}
GHOST = 0.62          # Missing snare strokes softer than this are suggested as ghosts
VOICE = {"kick": "Kick", "snare": "Snare", "toms": "Tom 1", "hh": "Hi-Hat Closed", "ride": "Ride", "crash": "Crash 1", "drums": None}
MAX_ROWS = 5000


def _envelope(path):
    import soundfile as sf

    chunks = []
    with sf.SoundFile(str(path)) as wav:
        hop = max(1, round(wav.samplerate * STEP))
        for block in wav.blocks(blocksize=hop * 4096, dtype="float32", always_2d=True):
            count = len(block) // hop
            if count:
                frames = block[:count * hop].reshape(count, -1)
                chunks.append(np.sqrt(np.mean(np.square(frames), axis=1)))
        return (np.concatenate(chunks) if chunks else np.zeros(0)), hop / wav.samplerate


class _Stem:
    """Attack strength of one stem. ``amp`` is the rise above the level just before a stroke."""

    def __init__(self, path):
        self.env, self.step = _envelope(path)
        self.usable = len(self.env) >= 40 and bool(np.isfinite(self.env).all()) and self.env.max() >= 1e-4
        if not self.usable:
            return
        env = self.env
        sums = np.concatenate([[0.0], np.cumsum(np.concatenate([np.zeros(8), env]), dtype=float)])
        i = np.arange(len(env))
        self.before = (sums[i + 8] - sums[i]) / 8
        self.peak = np.array([env[k:k + 4].max() for k in i])
        # Low drums swell and dip while they ring. A new stroke also rises above the ring before the dip.
        self.ring = np.array([env[max(0, k - 14):max(0, k - 1)].max(initial=0) for k in i])
        self.jump = np.diff(env, prepend=0.0)
        self.scale = max(float(np.quantile(self.peak, 0.98)), 0.25 * float(self.peak.max()))

    def onsets(self, floor):
        """Clear attacks as ``(seconds, strength)``."""
        rise = self.peak / np.maximum(self.before, self.scale * 0.01)
        out, last = [], -1.0
        for k in np.flatnonzero((rise >= 2) & (self.peak >= 1.25 * self.ring) & (self.peak - self.before >= floor)):
            if k * self.step - last < MIN_GAP:
                continue
            start = k + int(np.argmax(self.jump[k:k + 4]))
            last = start * self.step
            out.append((last, float(self.peak[k:k + 4].max() - self.before[k])))
        return out

    def amp(self, t):
        """Strength of an attack near ``t`` and the level it had to rise from."""
        i = round(t / self.step)
        if not 14 <= i < len(self.env) - 10:
            return None
        low = float(self.env[i - 14:i - 5].mean())
        return float(self.env[i - 4:i + 10].max()) - low, low


def onsets(path):
    """Clear attacks of one file, for callers without a score."""
    stem = _Stem(path)
    return stem.onsets(0.25 * stem.scale) if stem.usable else []


def _pair(expected, heard, tolerance=TOLERANCE):
    """One-to-one pairs, nearest first, so a doubled detection cannot satisfy two strokes."""
    near = sorted((abs(heard[j] - e), i, j) for i, e in enumerate(expected)
                  for j in range(np.searchsorted(heard, e - tolerance), np.searchsorted(heard, e + tolerance)))
    left, right, pairs = set(), set(), []
    for _, i, j in near:
        if i not in left and j not in right:
            left.add(i)
            right.add(j)
            pairs.append((i, j))
    return sorted(pairs)


def _separation(written, empty):
    """How often a written position is stronger than an unwritten one: 0.5 is chance, 1 is perfect."""
    empty = np.sort(empty)
    return float(np.mean([(np.searchsorted(empty, a, "left") + np.searchsorted(empty, a, "right")) / 2 for a in written]) / len(empty))


def compare(doc, stems, listener=None):
    """Compare written strokes with the stems, calibrated on this song.

    ``listener`` holds strokes heard by a separate detector, as ``{family: [seconds]}``. Each report then says
    whether it agrees. It hears the same separation, so agreement is support and not proof.

    Separated stems differ in level by orders of magnitude, and a separator can put a whole instrument into
    another stem. So each stem is first tested against the chart: if written positions are not clearly
    stronger than unwritten ones, its strokes cannot be judged and nothing is claimed about them.
    """
    score = normalize(doc)
    windows = bar_windows(score)
    strokes = []
    cells = []
    for bar, (start, end) in enumerate(windows):
        quarter = (end - start) / (score["widths"][bar] / 4)
        cells += [(start + float(cell_timing(c, score["shuffle"])[0]) * quarter, bar, c) for c in range(score["widths"][bar])]
    for h in attacks(score):
        start, end = windows[h.bar]
        strokes.append((start + (end - start) * float(h.q) / (score["widths"][h.bar] / 4), h))
    ends = np.array([w[1] for w in windows])
    use = {k: FAMILIES[k] for k in FAMILIES if k in stems} or {"drums": None}
    measured = {name: _Stem(stems[name]) for name in use}
    wanted = {name: sorted({round(t, 4): (t, h) for t, h in strokes if drums is None or h.drum in drums}.values(), key=lambda x: x[0])
              for name, drums in use.items()}

    # The chart may lag the recording as a whole. Judge strokes after removing that, and report it.
    lags = []
    for name in ("kick", "snare", "drums") if {"kick", "snare", "drums"} & set(use) else use:
        if name in use and measured[name].usable:
            found = measured[name].onsets(0.25 * measured[name].scale)
            pairs = _pair([t for t, _ in wanted[name]], [t for t, _ in found], 0.08)
            lags += [(wanted[name][i][0], found[j][0] - wanted[name][i][0]) for i, j in pairs]
    lags.sort()
    lag = median(d for _, d in lags) if len(lags) >= 8 else 0.0

    def place(t):
        # An attack may arrive just before its bar line, so try the bars on both sides of it.
        best = None
        for bar in {min(int(np.searchsorted(ends, t - lag + d, "right")), score["total"] - 1) for d in (-0.035, 0.035)}:
            start, end = windows[bar]
            quarter = (end - start) / (score["widths"][bar] / 4)
            for cell in range(score["widths"][bar]):
                error = abs(start + float(cell_timing(cell, score["shuffle"])[0]) * quarter - (t - lag))
                if best is None or error < best[0]:
                    best = error, bar, cell, quarter
        error, bar, cell, quarter = best
        row = {"bar": bar + 1, "sec": round(float(t), 3)}
        # A stroke between grid positions may belong to a tuplet. Do not force a cell on it.
        if error <= min(0.035, quarter / 10):
            row["cell"] = cell
        return row

    def second(name, t, expected):
        """Whether the other listener also takes the reported side."""
        if not listener or name not in listener:
            return {}
        return {"second": close(sorted(listener[name]), t, 0.05) is expected}

    def others(name):
        return np.array(sorted(t + lag for t, h in strokes if h.drum not in (use[name] or ())))

    def close(times, t, radius):
        k = bisect_right(times, t)
        return any(abs(times[j] - t) < radius for j in (k - 1, k) if 0 <= j < len(times))

    alias = {name: sorted(t + lag for t, h in strokes if h.drum not in use[name] and h.drum in ALIASES[name])
             for name in use if name in ALIASES}
    families = {}
    for name in use:
        stem, rows = measured[name], wanted[name]
        base = {"written": len(rows), "matched": 0, "missing": [], "extra": [], "masked": 0, "unclear": 0}
        if not stem.usable:
            families[name] = {**base, "silent": True}
            continue
        level = {i: stem.amp(t + lag) for i, (t, _) in enumerate(rows)}
        solid = [level[i][0] for i, (_, h) in enumerate(rows) if level[i] and h.kind != "ghost"]
        own = [t + lag for t, _ in rows]
        around = others(name)
        empty = {True: [], False: []}
        for t, _, _ in cells:
            value = None if close(own, t + lag, 0.05) else stem.amp(t + lag)
            if value:
                empty[close(around, t + lag, 0.03)].append(value[0])
        rest = [*empty[True], *empty[False]]
        typical = float(median(solid)) if solid else 0.0
        quality = _separation(solid, rest) if len(solid) >= MIN_STROKES and len(rest) >= MIN_STROKES else None
        if quality is not None:
            base["separation"] = round(quality, 2)
        if len(solid) < MIN_STROKES:
            # Too few strokes to learn from. Only attacks as strong as the loudest kit parts are worth a look.
            base["calibrated"] = False
            typical = max(typical, max((m.scale for m in measured.values() if m.usable), default=0) * 0.5)
        elif quality is not None and quality < SEPARATION or typical < FAINT * stem.scale:
            families[name] = {**base, "unclear": len(rows), "unreliable": True}
            continue
        # Bleed sets its own threshold. The 85th percentile ignores strokes the chart may have missed.
        gate = {c: max(PRESENT * typical, 2 * float(np.quantile(v, 0.85)) if len(v) >= 8 else 0.0) for c, v in empty.items()}
        found = stem.onsets(0.25 * typical)
        pairs = _pair(own, [t for t, _ in found])
        used = {i for i, _ in pairs}
        heard = {j for _, j in pairs}
        for i, (t, h) in enumerate(rows):
            if i in used or level[i] is None:
                continue
            strength, before = level[i]
            if strength >= PRESENT * typical:
                used.add(i)
            elif h.kind != "ghost" and strength < ABSENT * typical and before < PRESENT * typical and quality is not None:
                base["extra"].append({"bar": h.bar + 1, **({"cell": h.cell} if h.cell is not None else {}), "drum": h.drum,
                                      "sec": round(t + lag, 3), **second(name, t + lag, False)})
            else:
                base["unclear"] += 1
        for j, (t, strength) in enumerate(found):
            if j in heard or not windows[0][0] - 0.03 <= t - lag < windows[-1][1] or close(own, t, 0.05):
                continue
            # Separators often put one cymbal into the stem of another, and toms into kick or snare.
            # When such a drum is already written here, the sound has an explanation.
            if name in alias and close(alias[name], t, 0.05):
                base["masked"] += 1
            elif strength >= gate[close(around, t, 0.03)]:
                share = strength / typical
                base["missing"].append({
                    **place(t), "strength": round(share, 2), "drum": VOICE[name],
                    # Only the snare is commonly played as a ghost. A soft kick or cymbal is just soft.
                    "state": 2 if name == "snare" and share < GHOST else 1, **second(name, t, True)})
            elif strength >= PRESENT * typical:
                base["masked"] += 1
        # The same place in many bars is a part that was left out, not a set of accidents.
        seen = Counter(m.get("cell") for m in base["missing"])
        for m in base["missing"]:
            m["repeats"] = seen[m["cell"]] if "cell" in m else 1
        families[name] = {**base, "matched": len(used), "missing": base["missing"][:MAX_ROWS], "extra": base["extra"][:MAX_ROWS],
                          "truncated": max(len(base["missing"]), len(base["extra"])) > MAX_ROWS}

    timing = {"medianMs": 0, "driftMs": 0, "strokes": len(lags)}
    if len(lags) >= 8:
        errors = [d * 1000 for _, d in lags]
        mid = median(errors)
        third = max(3, len(errors) // 4)
        drift = median(errors[-third:]) - median(errors[:third])
        timing.update(medianMs=round(mid), driftMs=round(drift))
        spread = median(abs(e - mid) for e in errors)
        if abs(mid) >= 15 and abs(drift) < 15 and spread < 12:
            timing["suggestedOffsetMs"] = round(score["offsetMs"] - mid)
    return {"families": families, "timing": timing, "coverage": _coverage(score, strokes, families, use)}


def _coverage(score, strokes, families, use):
    """How much of the chart the recording supports. ``bars`` lists where work remains, most disputes first."""
    written = confirmed = unjudged = 0
    for name, f in families.items():
        written += f["written"]
        if f.get("unreliable") or f.get("silent"):
            unjudged += f["written"]
        else:
            confirmed += f["matched"]
            unjudged += f["written"] - f["matched"] - len(f["extra"])
    known = {d for drums in use.values() for d in drums or score["drums"]}
    outside = len({(h.bar, h.q, h.drum) for _, h in strokes if h.drum not in known})
    bars = Counter()
    for f in families.values():
        bars.update(m["bar"] for m in (*f["missing"], *f["extra"]))
    return {"written": written + outside, "confirmed": confirmed, "unjudged": unjudged + outside, "disputed": sum(bars.values()),
            "bars": [{"bar": b, "disputes": n} for b, n in sorted(bars.items(), key=lambda x: (-x[1], x[0]))]}


def evidence(doc, stems, listener, first, last):
    """Everything heard and written in a few bars, as numbers a reader without ears can reason about.

    ``strength`` is relative to the usual stroke of that voice in this song. ``beat`` is exact, so triplets
    and pushed strokes show up as positions off the sixteenth grid.
    """
    score = normalize(doc)
    if type(first) is not int or type(last) is not int or not 1 <= first <= last <= score["total"] or last - first > 7:
        raise ValueError(f"Choose 1 to 8 bars within 1..{score['total']} / 请选择 1–8 个小节")
    result = compare(doc, stems, listener)
    lag = result["timing"]["medianMs"] / 1000
    windows = bar_windows(score)
    bars = [{"bar": b} for b in range(first, last + 1)]
    for name, drums in ({k: FAMILIES[k] for k in FAMILIES if k in stems} or {"drums": None}).items():
        stem = _Stem(stems[name])
        if not stem.usable:
            continue
        written = [(start + (end - start) * float(h.q) / (score["widths"][h.bar] / 4) + lag, h) for h in attacks(score)
                   for start, end in [windows[h.bar]] if drums is None or h.drum in drums]
        levels = [v[0] for t, h in written if h.kind != "ghost" for v in [stem.amp(t)] if v]
        typical = max(float(median(levels)) if len(levels) >= MIN_STROKES else 0.5 * stem.scale, FAINT * stem.scale)
        found = stem.onsets(0.15 * typical)
        for row in bars:
            start, end = (x + lag for x in windows[row["bar"] - 1])
            quarter = (end - start) / (score["widths"][row["bar"] - 1] / 4)
            inside = [(t, h) for t, h in written if h.bar == row["bar"] - 1]
            heard = [(t, v) for t, v in found if start - 0.03 <= t < end - 0.03]
            pairs = dict(_pair([t for t, _ in inside], [t for t, _ in heard]))
            out = []
            for i, (t, h) in enumerate(inside):
                level = heard[pairs[i]][1] if i in pairs else max(0.0, (stem.amp(t) or (0.0,))[0])
                out.append((round(1 + float(h.q), 3), level, f"{h.drum} {h.kind}", t))
            out += [(round(1 + max(0.0, (t - start) / quarter), 2), v, None, t) for j, (t, v) in enumerate(heard) if j not in pairs.values()]
            strokes = []
            for beat, level, label, t in sorted(out, key=lambda x: x[0]):
                near = min((abs(x - t) for x in (listener or {}).get(name, [])), default=9)
                # Snap a heard beat to the sixteenth it belongs to. Real triplets stay where they are.
                if label is None and abs(beat * 4 - round(beat * 4)) < 0.16:
                    beat = round(beat * 4) / 4
                strokes.append({"beat": beat, "strength": round(level / typical, 2), **({"written": label} if label else {}),
                                **({"second": bool(near < 0.05)} if listener and name in listener else {})})
            if strokes:
                row[name] = strokes
    return {"bars": bars, "unreliable": sorted(n for n, f in result["families"].items() if f.get("unreliable") or f.get("silent"))}


def _read(path, start, end):
    import soundfile as sf

    with sf.SoundFile(str(path)) as wav:
        a = max(0, round(start * wav.samplerate))
        wav.seek(min(a, len(wav)))
        return wav.read(max(0, round(end * wav.samplerate) - a), dtype="float32", always_2d=True).mean(axis=1), wav.samplerate


def _sound(y, rate):
    """Brightness, ring and pitch focus of one stroke. ``None`` when nothing sounds."""
    if len(y) < rate * 0.05 or np.abs(y).max() < 1e-3:
        return None
    hop = max(1, round(rate * STEP))
    env = np.sqrt(np.mean(np.square(y[:len(y) // hop * hop].reshape(-1, hop)), axis=1))
    peak = int(env.argmax())
    quiet = np.flatnonzero(env[peak:] < env[peak] * 0.18)
    body = y[peak * hop:(peak + round(0.12 / STEP)) * hop]
    power = np.abs(np.fft.rfft(body * np.hanning(len(body)))) ** 2
    freq = np.fft.rfftfreq(len(body), 1 / rate)
    keep = freq >= 60
    power, freq = power[keep], freq[keep]
    if len(power) < 20 or power.sum() <= 0:
        return None
    top = np.sort(power)[::-1]
    return {"brightHz": float((power * freq).sum() / power.sum()), "focus": float(top[:8].sum() / top.sum()),
            "ringMs": float((quiet[0] if len(quiet) else len(env) - peak) * STEP * 1000), "ringCut": not len(quiet)}


# Smallest difference, in octaves, that is worth a second listen.
_TRAITS = {"brightHz": (0.45, "darker", "brighter"), "ringMs": (0.9, "shorter", "longer"), "focus": (0.7, "noisier", "more pitched")}


def timbre(doc, stems, first=None, last=None):
    """Written strokes that do not sound like the others with the same name in this song.

    Absolute rules do not transfer between kits: a bell on one ride matches the bow of another.
    A drummer's own strokes are comparable, so each voice is judged against its own median.
    """
    score = normalize(doc)
    windows = bar_windows(score)
    # Do not describe a stem that mostly holds other drums.
    heard = compare(doc, {k: p for k, p in stems.items() if k != "drums"} or stems)
    lag = heard["timing"]["medianMs"] / 1000
    weak = {name for name, f in heard["families"].items() if f.get("unreliable") or f.get("silent")}
    voices, times = {}, []
    for h in attacks(score):
        family = next((f for f, drums in FAMILIES.items() if h.drum in drums and f in stems), "drums" if "drums" in stems else None)
        if family is None or family in weak or h.kind == "ghost" or h.grace or h.state == 14:
            continue
        start, end = windows[h.bar]
        t = start + (end - start) * float(h.q) / (score["widths"][h.bar] / 4) + lag
        times.append(t)
        voices.setdefault(h.drum, []).append((t, h, family))
    # Any next stroke can bleed into this stem, so stop listening there, whichever drum it is on.
    times = sorted(set(times))
    out = {}
    for drum, strokes in voices.items():
        rows = []
        for t, h, family in strokes:
            if t < 0:
                continue
            after = next(iter(times[bisect_right(times, t + 0.02):][:1]), t + 1.5)
            y, rate = _read(stems[family], max(0, t - 0.03), min(after - 0.02, t + 1.5))
            sound = _sound(y, rate)
            if sound:
                rows.append((h, t, sound))
        if not rows:
            continue
        typical = {k: median(s[k] for _, _, s in rows) for k in _TRAITS}
        unlike = []
        for h, t, sound in rows if len(rows) >= 5 else []:
            why = []
            for trait, (floor, less, more) in _TRAITS.items():
                away = np.log2(max(sound[trait], 1e-4) / max(typical[trait], 1e-4))
                spread = median(abs(np.log2(max(s[trait], 1e-4) / max(typical[trait], 1e-4))) for _, _, s in rows)
                # The next stroke cut this ring short, so its length says nothing.
                if trait == "ringMs" and (sound["ringCut"] and away < 0 or abs(sound[trait] - typical[trait]) < 100):
                    continue  # Tens of milliseconds are within the bleed and noise of a stem.
                if abs(away) > max(floor, 4 * spread):
                    why.append(more if away > 0 else less)
            if why and (first is None or first <= h.bar + 1 <= (last or score["total"])):
                unlike.append({"bar": h.bar + 1, **({"cell": h.cell} if h.cell is not None else {}), "sec": round(t, 3),
                               "why": why, "brightHz": round(sound["brightHz"]), "ringMs": round(sound["ringMs"]),
                               "focus": round(sound["focus"], 2)})
        # Many different strokes are a varied part or an unclear stem, not a few to check one by one.
        varied = len(unlike) > max(3, 0.12 * len(rows))
        out[drum] = {**({"varied": len(unlike)} if varied else {}), "strokes": len(rows), "typical": {"brightHz": round(typical["brightHz"]), "ringMs": round(typical["ringMs"]),
                                                      "focus": round(typical["focus"], 2)}, "unlike": [] if varied else unlike}
    return {"voices": out, "unreliable": sorted(weak)}


def spectrogram(doc, path, first, last):
    """PNG of an excerpt with beat lines and the written strokes, for eyes and for models that cannot hear."""
    import cv2

    score = normalize(doc)
    if type(first) is not int or type(last) is not int or not 1 <= first <= last <= score["total"] or last - first > 3:
        raise ValueError(f"Choose 1 to 4 bars within 1..{score['total']} / 请选择 1–4 个小节")
    windows = bar_windows(score)
    start, end = windows[first - 1][0], windows[last - 1][1]
    if end <= 0 or end - start > 30:
        raise ValueError("No audio in this range, or it is longer than 30 seconds / 此范围没有音频或过长")
    y, rate = _read(path, max(0, start), end)
    y = np.concatenate([np.zeros(round(max(0, -start) * rate), "float32"), y])
    y = np.pad(y, (0, max(0, round((end - start) * rate) - len(y))))
    left, top, width, height, row = 64, 18, 1300, 420, 14
    size = 2048 if rate > 30000 else 1024
    padded = np.pad(y, size // 2)
    centers = np.linspace(0, max(0, len(y) - 1), width).astype(int)
    window = np.hanning(size)
    power = np.stack([np.abs(np.fft.rfft(padded[c:c + size] * window)) for c in centers], axis=1)
    freq = np.fft.rfftfreq(size, 1 / rate)
    low, high = 40.0, min(16000.0, rate / 2 * 0.95)
    wanted = np.geomspace(high, low, height)
    db = 20 * np.log10(power[np.searchsorted(freq, wanted).clip(0, len(freq) - 1)] + 1e-6)
    db = np.clip((db - db.max() + 70) / 70, 0, 1)
    hits = [h for h in attacks(score) if first - 1 <= h.bar < last]
    used = [d for d in score["drums"] if any(h.drum == d for h in hits)]
    canvas = np.full((top + height + 8 + row * len(used) + 6, left + width + 6, 3), 255, "uint8")
    canvas[top:top + height, left:left + width] = cv2.applyColorMap((db * 255).astype("uint8"), cv2.COLORMAP_MAGMA)

    def text(label, x, at):
        cv2.putText(canvas, label, (x, at), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (30, 30, 30), 1, cv2.LINE_AA)

    def column(t):
        return left + int(np.clip((t - start) / (end - start), 0, 1) * (width - 1))
    for hz in (50, 100, 200, 500, 1000, 2000, 5000, 10000):
        if low <= hz <= high:
            at = top + int(np.log(high / hz) / np.log(high / low) * (height - 1))
            text(f"{hz // 1000}k" if hz >= 1000 else str(hz), 26, at + 4)
            cv2.line(canvas, (left - 5, at), (left - 1, at), (30, 30, 30), 1)
    for bar in range(first - 1, last):
        a, b = windows[bar]
        beats = score["widths"][bar] / 4
        for beat in range(int(np.ceil(beats))):
            x = column(a + (b - a) * beat / beats)
            cv2.line(canvas, (x, top), (x, canvas.shape[0] - 4), (255, 255, 255) if beat else (90, 220, 255), 1)
            text(f"{bar + 1}.{beat + 1}", x + 2, 12)
    for i, drum in enumerate(used):
        at = top + height + 8 + i * row
        text(drum.replace("Hi-Hat ", "HH ")[:9], 2, at + 9)
        for h in hits:
            if h.drum == drum:
                a, b = windows[h.bar]
                x = column(a + (b - a) * float(h.q) / (score["widths"][h.bar] / 4))
                cv2.rectangle(canvas, (x, at + 1), (x + 5, at + 10), (170, 170, 170) if h.kind == "ghost" else (40, 40, 40), -1)
    ok, raw = cv2.imencode(".png", canvas)
    if not ok:
        raise ValueError("Could not draw the spectrogram")
    return raw.tobytes(), {"startSec": round(start, 3), "endSec": round(end, 3), "width": canvas.shape[1], "height": canvas.shape[0]}
