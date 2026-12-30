"""Opt-in kit arrangements for exposed auxiliary percussion on the playback clock."""
from __future__ import annotations

from dataclasses import dataclass
from itertools import groupby

import numpy as np
import soundfile as sf

from .drum_mapping import DRUMMER_DRUM_ORDER as DRUMS
from .timing import PlaybackClock

HAT = "Hi-Hat Closed"


@dataclass(frozen=True)
class _Hit:
    cell: int
    sound: str
    strength: float
    signature: np.ndarray | None = None
    masked: bool = False


def _bright_sound(samples, rate):
    """Separate clustered jingle resonances from diffuse noise. Reject a single pitched ping."""
    spectrum = np.fft.rfft(samples * np.hanning(len(samples))[:, None], axis=0)
    power = np.mean(np.abs(spectrum)**2, axis=1)
    freq = np.fft.rfftfreq(len(samples), 1 / rate)
    high = (freq >= 3500) & (freq < 15000)
    bands = np.bincount((freq[high] // 400).astype(int), weights=power[high])
    total = bands.sum()
    if total <= 0 or bands.max() > .82 * total:
        return None
    # Equivalent bandwidth in Hz excludes isolated sinusoids and their harmonics.
    weights = power[high] / total
    if rate / len(samples) / np.sum(weights**2) < 120:
        return None
    if np.sort(bands)[-3:].sum() > .5 * total:
        return "tambourine", np.sqrt(bands / total)
    return "shaker", None


def _compound_clap(samples, rate):
    """A cluster of short, separated impacts within one backbeat."""
    hop = round(.002 * rate)
    profile = np.mean(samples[:len(samples)//hop*hop].reshape(-1, hop, samples.shape[1])**2, axis=(1, 2))
    peaks = np.flatnonzero((profile[1:-1] > profile[:-2]) & (profile[1:-1] >= profile[2:])
                           & (profile[1:-1] > .15 * profile.max())) + 1
    return any(4 <= b-a <= 15 and profile[a:b].min() < .2 * min(profile[a], profile[b])
               for a, b in zip(peaks, peaks[1:]))


def _attack(wav, cell, time, radius):
    """Look near a played eighth, keeping the onset window inside the adjacent sixteenths."""
    rate = wav.samplerate
    hop = round(rate * .005)
    first = round(time * rate) - 20 * hop
    if first < 0 or first + 48 * hop > len(wav):
        return None
    wav.seek(first)
    samples = wav.read(48 * hop, dtype="float32", always_2d=True)
    if not np.isfinite(samples).all():
        return None
    frames = samples.reshape(48, hop, -1)
    power = np.mean(np.abs(np.fft.rfft(frames * np.hanning(hop)[None, :, None], axis=1))**2, axis=2)
    freq = np.fft.rfftfreq(hop, 1 / rate)
    low = power[:, freq < 500].sum(axis=1)
    mid = power[:, (freq >= 500) & (freq < 3500)].sum(axis=1)
    high = power[:, (freq >= 3500) & (freq < 15000)].sum(axis=1)
    window = np.abs((np.arange(48) - 19.5) * hop / rate) <= radius
    # Check the high band independently. A lower hit, or its tail, may
    # coincide with the jingle. Mixed signals require additional corroboration.
    def transient(energy):
        peak = int(np.argmax(energy * window))
        level = energy[peak]
        if level < (hop * .0005)**2 or np.count_nonzero(energy[peak-3:peak+5] > .08 * level) < 2:
            return None
        pre = energy[:10].mean() / level
        tail = energy[36:42].mean() / level
        if pre >= .25 or tail >= 1:
            return None
        masked = pre > .1 or tail > .16 or low[window].max() > .45 * level
        return peak, level, masked

    body = transient(mid)
    if body and not body[2] and body[1] * 2 >= high[window].max() and _compound_clap(samples[12*hop:34*hop], rate):
        return _Hit(cell, "clap", float(np.sqrt(body[1])) / hop)
    bright = transient(high)
    if bright and bright[1] > .5 * mid[window].max():
        peak, level, masked = bright
        kind = _bright_sound(samples[(peak-3)*hop:(peak+8)*hop], rate)
        if kind:
            sound, signature = kind
            masked = masked or level < 2 * mid[window].max()
            if not masked or signature is not None:
                return _Hit(cell, sound, float(np.sqrt(level)) / hop, signature, masked)
    return None


def _corroborated(hits, width):
    """Ambiguous attacks need two clear matching spectra at the same local position."""
    clear = {h.cell: h.signature for h in hits if not h.masked and h.signature is not None}
    for hit in hits:
        if not hit.masked:
            yield hit
            continue
        neighbors = (clear.get(hit.cell + k * width) for k in range(-4, 5) if k)
        if sum(other is not None and np.dot(hit.signature, other) >= .8 for other in neighbors) >= 2:
            yield hit


def _bar_hits(wav, clock, bar):
    start = bar * clock.numerator * 4
    hits = []
    for i in range(start, start + clock.numerator * 4, 2):
        time = clock.cells[i]
        gap = clock.cells[i+1] - time
        if i:
            gap = min(gap, time - clock.cells[i-1])
        hit = _attack(wav, i, time, min(.055, gap * .5))
        if hit:
            hits.append(hit)
    return hits


def _passages(hits, beats):
    """Require recurring support over neighboring bars. Never bridge a silent bar."""
    width = beats * 4
    for sound in ("tambourine", "shaker", "clap"):
        by_bar = {}
        for hit in hits:
            if hit.sound == sound:
                by_bar.setdefault(hit.cell // width, []).append(hit)
        if sound == "clap":
            # No assumed backbeat in odd meters. Isolated claps stay ornaments.
            if beats != 4:
                continue
            by_bar = {bar: row for bar, row in by_bar.items()
                      if [h.cell % width for h in row] == [4, 12]}
        for _, group in groupby(enumerate(by_bar), key=lambda item: item[1] - item[0]):
            bars = [bar for _, bar in group]
            if len(bars) < 2:
                continue
            passage = [hit for bar in bars for hit in by_bar[bar]]
            count = beats * len(bars)
            onsets = sum(hit.cell % 4 == 0 for hit in passage)
            if sound == "tambourine" and onsets < .6 * count:
                continue
            if sound == "shaker" and min(onsets, len(passage)-onsets) < .65 * count:
                continue
            yield passage


def propose(drums_wav, clock: PlaybackClock, grid, tuplets, reserved):
    """Return additions for empty columns only. Input score and ordinary edits are read-only."""
    width = clock.numerator * 4
    blocked = {(c["bar"] - 1) * width + c["cell"] for c in reserved}
    sparse = set()
    for bar in range(len(clock.starts)-1):
        if tuplets.get(str(bar)):
            continue
        start = bar * width
        notes = [(d, i, v) for d, row in zip(DRUMS, grid)
                 for i, v in enumerate(row[start:start+width], start) if v]
        if notes and (len(notes) > 1 or notes[0][2] != 1 or
                      notes[0][0] not in ("Kick", "Snare", "Tom 1", "Tom 2", "Tom 3")):
            continue
        sparse.add(bar)
        blocked.update(i for _, i, _ in notes)
    hits = []
    with sf.SoundFile(drums_wav) as wav:
        if wav.samplerate < 22050:
            return []
        for bar in sorted(sparse):
            if bar-1 in sparse or bar+1 in sparse:
                hits.extend(_bar_hits(wav, clock, bar))

    changes = []
    supported = list(_corroborated(hits, width))
    for passage in _passages(supported, clock.numerator):
        quiet, loud = np.quantile([h.strength for h in passage], [.35, .85])
        # Mark only repeatable relative accents. Do not impose a backbeat.
        strong = {h.cell for h in passage if h.strength > max(1.6 * quiet, .6 * loud)}
        for hit in passage:
            if hit.cell in blocked:
                continue
            bar, cell = divmod(hit.cell, width)
            accent = hit.cell in strong and any(hit.cell + step * width in strong for step in (-2, -1, 1, 2))
            changes.append({
                "bar": bar + 1, "cell": cell, "before": [],
                "after": ["Snare" if hit.sound == "clap" else HAT],
                "practice": hit.sound, **({"accent": True} if accent else {}),
            })
    return sorted(changes, key=lambda c: (c["bar"], c["cell"]))
