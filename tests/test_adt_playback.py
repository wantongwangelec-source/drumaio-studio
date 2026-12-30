"""Synthetic timing regressions. No song recordings or reference scores needed."""
from fractions import Fraction

import numpy as np
import pytest

from sidecar.src.drummer_adt import acoustic, pipeline, quantize
from sidecar.src.drummer_adt.drum_mapping import DRUMMER_DRUM_ORDER as DRUMS


def groove(bpms, offbeat=0.5, anchor=0.283, numerator=4):
    starts, events = [anchor], []
    for bpm in bpms:
        beat = 60 / bpm
        for i in range(numerator):
            t = starts[-1] + i * beat
            events.extend([(t, "Kick" if i % 2 == 0 else "Snare"),
                           (t, "Hi-Hat Closed"), (t + offbeat * beat, "Hi-Hat Closed")])
            if i == 0:
                events.append((t, "Crash 1"))
        starts.append(starts[-1] + numerator * beat)
    return starts, events


def resolve(starts, events, bpm, **overrides):
    from sidecar.src.drummer_adt.timing import resolve_timing
    return resolve_timing(**dict(dict(events=events, bpm=bpm, tracker_bpm=bpm,
                                      anchor=starts[0], downbeats=starts, end_sec=starts[-1] - 0.04,
                                      numerator=4, trim=False), **overrides))


@pytest.mark.parametrize("offbeat,feel", [(0.5, "straight"), (2 / 3, "shuffle-8")])
def test_emitted_clock_recovers_offset_phase_and_feel_even_with_tracker_subdivision(offbeat, feel):
    bpm = 112
    starts, events = groove([bpm] * 24, offbeat)
    shifted = [t + 60 / bpm + 0.053 for t in starts]
    phantom = sorted(shifted + [(a + b) / 2 for a, b in zip(shifted[7:15], shifted[8:16])])
    clock = resolve(starts, events, bpm + 0.35, tracker_bpm=bpm, anchor=shifted[0], downbeats=phantom)
    assert clock.overrides == {} and clock.bpm == bpm
    assert clock.groove == feel
    assert clock.starts == pytest.approx(starts, abs=0.002)
    assert clock.cells[2::4] == pytest.approx([t for t, d in events if d == "Hi-Hat Closed"][1::2], abs=0.002)


@pytest.mark.parametrize("tempos", [[108] * 10 + [111.4] * 14 + [108] * 9, [108] * 10 + [144] * 18])
def test_real_tempo_changes_are_played_as_quantized_including_final_bar(tempos):
    starts, events = groove(tempos)
    clock = resolve(starts, events, 108)
    assert clock.overrides
    assert clock.starts == pytest.approx(starts, abs=0.025)
    for bar, (a, b) in enumerate(zip(clock.starts, clock.starts[1:])):
        assert b - a == pytest.approx(240 / clock.overrides.get(bar, clock.bpm))
        assert clock.cells[bar * 16] == a


def test_sparse_onsets_and_non_four_meter_do_not_trigger_backbeat_or_tempo_guess():
    starts, _ = groove([96] * 10 + [144] * 8, numerator=3)
    clock = resolve(starts, [(starts[4], "Snare"), (starts[10], "Kick")], 96, numerator=3)
    assert clock.starts[0] == 0.283 and not clock.overrides and clock.groove == "straight"
    assert len(clock.cells) == 12 * (len(clock.starts) - 1)


def test_shuffle_assignment_and_acoustic_windows_use_same_boundaries(monkeypatch):
    starts, events = groove([100] * 16, 2 / 3)
    clock = resolve(starts, events, 100)
    monkeypatch.setattr(quantize, "_midi_to_events", lambda _: [(0.683, 38, 90)])
    grid = quantize.build_grid_from_midi("test", bpm=100, bars=16, first_downbeat_sec=starts[0],
                                        cell_times_sec=clock.cells)
    assert np.flatnonzero(grid[DRUMS.index("Snare")]).tolist() == [2]
    act = np.zeros((500, 5))
    act[75, 1] = 1
    assert np.flatnonzero(acoustic._adtof_cell(act, 1, clock.cells)).tolist() == [3]


@pytest.mark.parametrize("n", [3, 6, 8])
def test_local_subdivision_preserves_every_attack_and_unrelated_rows(n, monkeypatch):
    from scripts.score_formats import events_in_bar
    from sidecar.src.drummer_adt.subdivisions import refine_subdivisions
    starts, events = groove([90] * 16)
    times = [starts[4] + (1 + i / n) * 60 / 90 for i in range(n)]
    events = [(t, d) for t, d in events if d != "Snare"] + [(t, "Snare") for t in times]
    clock = resolve(starts, events, 90)
    assert clock.groove == "straight"
    monkeypatch.setattr(quantize, "_midi_to_events", lambda _: [(t, 38, 90) for t in times])
    grid = quantize.build_grid_from_midi("test", bpm=90, bars=16, first_downbeat_sec=starts[0],
                                        cell_times_sec=clock.cells)
    grid[DRUMS.index("Kick")][4 * 16 + 6] = 1
    overlays = refine_subdivisions(grid, [(t, "Snare") for t in times], clock)
    bars = [{} for _ in range(16)]
    bars[4]["tuplets"] = overlays.get("4", [])
    if n < 8:
        assert bars[4]["tuplets"][0]["count"] == n and not any(grid[DRUMS.index("Snare")][68:72])
    else:
        assert not overlays and grid[DRUMS.index("Snare")][68:72] == [4] * 4
    attacks = events_in_bar(dict(total=16, drums=DRUMS, grid=grid, bars=bars), 4, 16)
    assert sorted(e["q"] for e in attacks) == sorted([1 + Fraction(i, n) for i in range(n)] + [Fraction(3, 2)])


def test_dense_hat_phrase_survives_disagreement_elsewhere():
    a = set(range(32)) | {37, 61, 67, 85}
    j = {2, 18} | set(range(34, 96, 4))
    cells, protected = pipeline._local_hat_cells(a, j, cells_per_bar=16)
    assert cells == set(range(32)) | set(range(34, 96, 4))
    assert protected == set(range(32))


def test_gap_fill_stops_at_rest_and_requires_local_support():
    grid = [[0] * 48 for _ in DRUMS]
    closed, opened = map(DRUMS.index, ["Hi-Hat Closed", "Hi-Hat Open"])
    for c in [0, 2, 6, 8, 12, 14, *range(32, 48, 2)]:
        grid[closed][c] = 1
    pipeline._fill_closed_hh_grid_gaps(grid, closed, opened, min_neighbors=1, supported={4, 16, 30})
    assert grid[closed][4] and not grid[closed][10] and not any(grid[closed][16:32])


def test_quiet_crash_with_local_attack_and_tail_survives_loud_accent(tmp_path):
    import soundfile
    sr = 32000
    y = np.zeros(4 * sr)
    rng = np.random.default_rng(43)
    for t, gain in ((0.5, 0.025), (2, 0.5)):
        n = int(t * sr)
        y[n:n + sr] = gain * rng.normal(size=sr) * np.exp(-np.arange(sr) / sr / 0.7)
    path = tmp_path / "kit.wav"
    soundfile.write(path, y, sr)
    grid = [[0] * 32 for _ in DRUMS]
    for drum in ("Crash 1", "Kick"):
        grid[DRUMS.index(drum)][4] = grid[DRUMS.index(drum)][16] = 1
    diag = pipeline._prune_short_crash_bleed(grid, path, [i / 8 for i in range(32)], crash_stem_path=path)
    assert not diag["short_crashes_dropped"]


def test_review_highlights_rejected_tempo_sections_not_normal_or_real_changes():
    from sidecar.src.drummer_adt.timing import timing_review_bars
    starts, events = groove([114] * 20)
    fake = sorted(starts + [(a + b) / 2 for a, b in zip(starts[6:11], starts[7:12])])
    clock = resolve(starts, events, 114, downbeats=fake)
    assert not clock.overrides
    assert timing_review_bars(clock, events, fake) == [7]
    assert timing_review_bars(clock, events, starts) == []
    live, hits = groove([114] * 10 + [136] * 10)
    assert timing_review_bars(resolve(live, hits, 114), hits, live) == []


def test_repeated_simultaneous_triplet_accents_do_not_outvote_straight_eighths():
    starts, events = groove([105] * 16)
    for b in range(16):
        for beat in range(2):
            events.extend((starts[b] + (beat + 2 / 3) * 60 / 105, drum) for drum in DRUMS[:5])
    assert resolve(starts, events, 105).groove == "straight"


@pytest.mark.parametrize("trim", [True, False])
def test_rephasing_keeps_a_real_pickup_and_last_hit(trim):
    starts, events = groove([112] * 16, anchor=0.8)
    events += [(0.8 - 60 / 112, "Tom 1"), (starts[-1] - 0.01, "Kick")]
    clock = resolve(starts, events, 112, anchor=0.8 - 60 / 112, end_sec=starts[-1] + 0.01, trim=trim)
    for t, _ in events:
        c = quantize.nearest_cell(clock.cells, t)
        assert c is not None and abs(clock.cells[c] - t) <= 0.011


def test_dense_hat_warning_is_for_disagreement_only():
    a = set(range(48))
    j = set(range(16)) | {19, 34}
    assert pipeline._hat_review_bars(a, j, 16) == [2]
    assert pipeline._hat_review_bars(a, a, 16) == []


@pytest.mark.parametrize("distance,expected", [(0.125, 4), (0.046, 1)])
def test_clear_32nd_double_survives_but_a_flam_length_echo_is_not_a_double(distance, expected, monkeypatch):
    from sidecar.src.drummer_adt.subdivisions import refine_subdivisions
    starts, events = groove([96] * 8)
    clock = resolve(starts, events, 96)
    raw = [(starts[3] + q * 60 / 96, "Snare") for q in (0, distance)]
    monkeypatch.setattr(quantize, "_midi_to_events", lambda _: [(t, 38, 100) for t, _ in raw])
    grid = quantize.build_grid_from_midi("test", bpm=96, bars=8, first_downbeat_sec=starts[0],
                                        cell_times_sec=clock.cells)
    assert refine_subdivisions(grid, raw, clock) == {}
    assert grid[DRUMS.index("Snare")][48:52] == [expected, 0, 0, 0]


def test_local_doubles_must_not_erase_the_following_downbeat_or_an_unmatched_hit(monkeypatch):
    from sidecar.src.drummer_adt.subdivisions import refine_subdivisions
    starts, events = groove([88] * 8)
    clock = resolve(starts, events, 88)
    raw = [(starts[3] + q * 60 / 88, "Snare") for q in (0.75, 0.877, 1)]
    monkeypatch.setattr(quantize, "_midi_to_events", lambda _: [(t, 38, 100) for t, _ in raw])
    grid = quantize.build_grid_from_midi("test", bpm=88, bars=8, first_downbeat_sec=starts[0],
                                        cell_times_sec=clock.cells)
    assert refine_subdivisions(grid, raw, clock) == {}
    assert grid[DRUMS.index("Snare")][48:53] == [0, 0, 0, 4, 1]


@pytest.mark.parametrize("bpm", [82, 119, 166])
def test_syncopation_does_not_turn_an_adjacent_sixteenth_into_the_pulse(bpm):
    # Opposing eighths nearly cancel the quarter-note fundamental. The
    # tracker lands one beat and part of a sixteenth after the real bar.
    starts, events = groove([bpm] * 24)
    beat = 60 / bpm
    for bar, start in enumerate(starts[:-1]):
        events.extend((start + beat * (i + 0.5), "Snare" if i % 2 == 0 else "Kick")
                      for i in range(3))
        if bar % 2 == 0:
            events.extend((start + beat * q, "Snare") for q in (0.25, 1.75))
    shifted = [s + beat * 1.18 for s in starts]
    clock = resolve(starts, events, bpm, anchor=shifted[0], downbeats=shifted)
    assert clock.starts == pytest.approx(starts, abs=0.001)
    assert clock.groove == "straight" and clock.overrides == {}
