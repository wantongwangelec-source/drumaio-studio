"""Practice arrangements use audio and the emitted time map, never a reference chart."""
import copy

import numpy as np
import pytest
import soundfile as sf

from sidecar.src.drummer_adt import practice
from sidecar.src.drummer_adt.drum_mapping import DRUMMER_DRUM_ORDER as DRUMS
from sidecar.src.drummer_adt.timing import PlaybackClock


def fixture(tmp_path, rates=(103, 103, 122, 122), meter=4, swing=False):
    starts, cells = [0.31], []
    for bpm in rates:
        beat = 60 / bpm
        for i in range(meter):
            cells.extend(starts[-1] + (i + frac) * beat for frac in
                         ((0, 1/3, 2/3, 5/6) if swing else (0, .25, .5, .75)))
        starts.append(starts[-1] + meter * beat)
    clock = PlaybackClock(rates[0], meter, {}, starts, cells, "shuffle-8" if swing else "straight")
    grid = [[0] * len(cells) for _ in DRUMS]
    return tmp_path / "percussion.wav", clock, grid


def pulse(path, clock, slots, kind, *, offset=0., gain=1.):
    sr = 32000
    rng = np.random.default_rng(710)
    x = np.zeros(round((clock.starts[-1] + .1) * sr))
    t = np.arange(round(.11 * sr)) / sr
    for i in slots:
        start = round((clock.cells[i] + offset) * sr)
        noise = rng.normal(size=len(t))
        def band(lo, hi):
            freq = np.fft.rfftfreq(len(t), 1 / sr)
            z = np.fft.irfft(np.fft.rfft(noise) * ((freq >= lo) & (freq <= hi)))
            return z / np.std(z)
        if kind == "jingle":
            y = sum(band(f, f + 250) for f in (4900, 8300, 10100)) / 2
            y *= np.exp(-t/.029)
        if kind == "shaker":
            y = band(3800, 12800) * (t/.009) * np.exp(-t/.013)
        if kind == "clap":
            envelope = sum(np.exp(-np.abs(t - at)/.0025) for at in (.004, .015, .028))
            y = band(650, 5100) * envelope
        if kind == "click":
            y = noise * np.exp(-t/.0007)
        if kind == "tone":
            y = np.sin(2*np.pi*6700*t) * np.exp(-t/.03)
        if kind == "wash":
            y = band(4500, 13300)
        if kind == "thump":
            y = (np.sin(2*np.pi*170*t) + .4*noise) * np.exp(-t/.036)
        x[start:start+len(y)] += gain * (.22 if i % 8 == 4 else .065) * y
    # Preserve stereo signal with opposing polarity.
    sf.write(path, np.stack((x, -x), axis=1), sr, subtype="FLOAT")


@pytest.mark.parametrize("meter,bpm", [(3, 78), (4, 154), (5, 108)])
def test_jingle_preserves_syncopation_holes_accents_and_empty_baseline(tmp_path, meter, bpm):
    path, clock, grid = fixture(tmp_path, (bpm,) * 4, meter)
    original = copy.deepcopy(grid)
    slots = sorted((set(range(0, len(clock.cells), 4)) | {2, 2 + meter * 4}) - {8})
    pulse(path, clock, slots, "jingle", offset=.017)
    changes = practice.propose(path, clock, grid, {}, [])
    assert grid == original
    assert [(c["bar"] - 1) * meter * 4 + c["cell"] for c in changes] == slots
    assert all(c["before"] == [] and c["after"] == ["Hi-Hat Closed"] and c["practice"] == "tambourine"
               for c in changes)
    assert any(c.get("accent") for c in changes)
    assert not changes[0].get("accent")
    assert changes == practice.propose(path, clock, grid, {}, [])


@pytest.mark.parametrize("swing", [True, False])
def test_shaker_follows_variable_tempo_and_played_eighths(tmp_path, swing):
    path, clock, grid = fixture(tmp_path, swing=swing)
    slots = list(range(0, len(clock.cells), 2))
    pulse(path, clock, slots, "shaker")
    changes = practice.propose(path, clock, grid, {}, [])
    assert [(c["bar"] - 1)*16 + c["cell"] for c in changes] == slots
    assert all(c["practice"] == "shaker" and c["after"] == ["Hi-Hat Closed"] for c in changes)


def test_clap_requires_repeated_backbeats_with_a_compound_attack(tmp_path):
    path, clock, grid = fixture(tmp_path)
    slots = list(range(4, len(clock.cells), 8))
    pulse(path, clock, slots, "clap")
    changes = practice.propose(path, clock, grid, {}, [])
    assert [c["cell"] for c in changes] == [4, 12] * 4
    assert all(c["practice"] == "clap" and c["after"] == ["Snare"] for c in changes)
    pulse(path, clock, [i - 4 for i in slots], "clap")
    assert practice.propose(path, clock, grid, {}, []) == []


@pytest.mark.parametrize("kind", ["tone", "click", "thump", "wash"])
def test_reject_tonal_clicks_kit_bleed_and_washes(tmp_path, kind):
    path, clock, grid = fixture(tmp_path)
    pulse(path, clock, range(0, len(clock.cells), 4), kind)
    assert practice.propose(path, clock, grid, {}, []) == []


def test_reject_silence_one_bar_ornaments_and_off_grid_events(tmp_path):
    path, clock, grid = fixture(tmp_path)
    for slots, offset in (([], 0.), (range(0, 16, 4), 0.), ([0, 16, 32, 48], 0.),
                          (range(0, len(clock.cells), 4), .095)):
        pulse(path, clock, slots, "jingle", offset=offset)
        assert practice.propose(path, clock, grid, {}, []) == []


def test_skip_busy_bars_exact_subdivisions_existing_hits_and_expert_targets(tmp_path):
    path, clock, grid = fixture(tmp_path, (112,) * 7)
    pulse(path, clock, range(0, len(clock.cells), 4), "jingle")
    for i in range(0, 32, 4):
        grid[DRUMS.index("Kick" if i%8 == 0 else "Snare")][i] = 1
    grid[DRUMS.index("Hi-Hat Open")][32] = 1
    grid[DRUMS.index("Snare")][48] = 4
    grid[DRUMS.index("Tom 2")][80] = 1
    original = copy.deepcopy(grid)
    tuplet = {"4": [{"start": 0, "len": 4, "count": 3}]}
    reserved = [{"bar": 7, "cell": 8, "before": [], "after": ["Ride"]}]
    changes = practice.propose(path, clock, grid, tuplet, reserved)
    assert grid == original
    assert [(c["bar"], c["cell"]) for c in changes] == [
        (6, 4), (6, 8), (6, 12), (7, 0), (7, 4), (7, 12)]


def test_masked_jingle_needs_a_real_attack_and_repeated_nearby_timbre(tmp_path):
    path, clock, grid = fixture(tmp_path, (135,) * 5)
    slots = [i for i in range(0, len(clock.cells), 4) if i != 36]
    pulse(path, clock, slots, "jingle")
    wave, sr = sf.read(path)
    # Simultaneous sustained low percussion masks the high attack in only two bars.
    t = np.arange(round(.11 * sr)) / sr
    for cell in (4, 36, 52):
        start = round(clock.cells[cell] * sr)
        wave[start:start+len(t)] += .23 * np.sin(2 * np.pi * 260 * t)[:, None]
    sf.write(path, wave, sr, subtype="FLOAT")
    changes = practice.propose(path, clock, grid, {}, [])
    assert [(c["bar"]-1)*16+c["cell"] for c in changes] == slots

    # No independent clear examples, so a repeated ambiguous sound cannot confirm itself.
    pulse(path, clock, range(0, len(clock.cells), 4), "jingle")
    wave, sr = sf.read(path)
    for cell in range(0, len(clock.cells), 4):
        start = round(clock.cells[cell] * sr)
        wave[start:start+len(t)] += .23 * np.sin(2 * np.pi * 260 * t)[:, None]
    sf.write(path, wave, sr, subtype="FLOAT")
    assert practice.propose(path, clock, grid, {}, []) == []
