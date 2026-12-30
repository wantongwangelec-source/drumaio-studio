"""Detector-independent regressions for the final Hybrid playing pass."""
import numpy as np
import pytest
import soundfile

from sidecar.src.drummer_adt import acoustic, playing
from sidecar.src.drummer_adt.drum_mapping import DRUMMER_DRUM_ORDER as DRUMS


def example(width=16, bars=5):
    size = width * bars
    grid = [[0] * size for _ in DRUMS]
    kit = {key: playing.StemEvidence(*(np.zeros(size) for _ in range(5)))
           for key in ("kick", "snare", "hh", "crash", "ride")}
    return grid, kit


def mark(grid, drum, *cells):
    for i in cells:
        grid[DRUMS.index(drum)][i] = 1


def attacks(stem, cells, *, amp=0.2, level=0.65, rise=9, tail=0.5, prob=0.32):
    for i in cells:
        stem.attack[i], stem.level[i], stem.rise[i] = amp, level, rise
        stem.tail[i], stem.activation[i] = tail, prob


def copy_grid(grid):
    return [row[:] for row in grid]


@pytest.mark.parametrize("bpm,offbeat", [(79, 0.5), (149, 2 / 3), (192, 0.5)])
def test_distinct_stem_rises_use_the_played_clock_even_on_short_shuffle_cells(tmp_path, bpm, offbeat):
    sr = 16000
    cells = [0.25 + (i + x) * 60 / bpm for i in range(4)
             for x in (0, offbeat / 2, offbeat, (1 + offbeat) / 2)]
    y = np.zeros(sr * 4)
    act = np.zeros((400, 5))
    for i in (2, 8):
        start = round(cells[i] * sr)
        y[start:start + sr // 4] += 0.4 * np.exp(-np.arange(sr // 4) / (sr * 0.15))
        act[round(cells[i] * 100), 0] = 0.8
    soundfile.write(tmp_path / "take_(kick).wav", np.column_stack([y, -y]), sr)
    e = playing.measure_kit(tmp_path, act, cells)
    assert set(e) == {"kick"}
    assert np.flatnonzero((e["kick"].rise > 2) & (e["kick"].level > 0.25)).tolist() == [2, 8]
    assert np.flatnonzero(e["kick"].activation).tolist() == [2, 8]


def test_a_delayed_stem_peak_cannot_manufacture_a_second_kick_or_hide_a_real_double():
    grid, kit = example()
    raw = copy_grid(grid)
    mark(grid, "Kick", 0)
    attacks(kit["kick"], [1], rise=1.1, prob=0.01)
    attacks(kit["kick"], [2], rise=7, prob=0.3)
    ev = {"Kick": np.array([0.9, 0.95, 0.9] + [0.0] * 77)}
    out, diag = acoustic.acoustic_recheck(
        grid, DRUMS, ev, recovery_mask=playing.recovery_mask(kit, raw))
    assert out[-1][:3] == [1, 0, 1] and diag["acoustic_recovered"] == 1
    assert grid[-1][:3] == [1, 0, 0]


@pytest.mark.parametrize("width,position", [(12, 8), (16, 6), (20, 12)])
def test_repeated_weak_snare_under_kick_needs_local_attack_and_does_not_copy_a_rest(width, position):
    grid, kit = example(width)
    for b in (0, 1, 3, 4):
        mark(grid, "Snare", b * width + position)
    i = 2 * width + position
    mark(grid, "Kick", i)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Snare", i)
    for attack, active, expected in [(False, True, 0), (True, False, 0), (True, True, 1)]:
        candidate = copy_grid(grid)
        if not active:
            candidate[-1][i] = 0
        if attack:
            attacks(kit["snare"], [i], level=0.34, prob=0.035)
        diag = playing.apply_performance(candidate, raw, aux, kit, width, {})
        assert candidate[DRUMS.index("Snare")][i] == diag["snare_recovered"] == expected
        assert candidate[-1][i] == int(active)


def test_feet_and_hands_are_independent_and_an_uncertain_fill_does_not_force_a_kick():
    grid, kit = example()
    raw = copy_grid(grid)
    for i in (17, 27):
        mark(grid, "Tom 3", i)
        mark(grid, "Snare", i)
        mark(raw, "Kick", i)
    aux = copy_grid(raw)
    attacks(kit["kick"], [17], level=0.85, prob=0.78)
    attacks(kit["kick"], [27], rise=1.1, prob=0.79)
    diag = playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert diag["kick_recovered"] == 1 and grid[-1][17] and not grid[-1][27]
    assert sum(row[17] for row in grid) == 3


def test_neighbor_votes_are_frozen_and_do_not_rewrite_tuplets_doubles_or_full_hands():
    grid, kit = example()
    for c in (4, 6, 8, 10):
        mark(grid, "Snare", c, 16+c, 48+c, 64+c)
        mark(grid, "Kick", 32+c)
    mark(grid, "Tom 1", 42)
    mark(grid, "Hi-Hat Open", 42)
    grid[-1][40] = 4
    before, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Snare", 36, 38, 40, 42)
    attacks(kit["snare"], [36, 38, 40, 42])
    tuplets = {"2": [{"start": 4, "len": 4, "count": 3, "rows": ["Snare"]}]}
    playing.apply_performance(grid, before, aux, kit, 16, tuplets)
    assert grid == before


@pytest.mark.parametrize("step", [2, 4])
def test_repeated_ride_is_distinct_from_hat_run_and_keeps_one_attack_per_position(step):
    grid, kit = example()
    pulse = list(range(16, 32, step))
    mark(grid, "Hi-Hat Open", *pulse)
    mark(grid, "Kick", 16)
    mark(grid, "Snare", 20)
    raw, aux = copy_grid(grid), copy_grid(grid)
    # Only the primary model identified the pulse as hats.
    aux[DRUMS.index("Hi-Hat Open")] = [0] * len(grid[0])
    mark(aux, "Ride", *pulse)
    attacks(kit["ride"], pulse)
    attacks(kit["hh"], pulse, amp=0.02, level=0.06)
    # A single false ride in a hat run has no pulse support.
    mark(grid, "Hi-Hat Closed", 50)
    mark(aux, "Ride", 50)
    attacks(kit["ride"], [50])
    attacks(kit["hh"], [50], amp=0.4)
    before = copy_grid(grid)
    diag = playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert diag["ride_revoiced"] == len(pulse)
    assert np.flatnonzero(grid[DRUMS.index("Ride")]).tolist() == pulse
    assert grid[DRUMS.index("Hi-Hat Closed")][50]
    assert np.array_equal(np.sum(grid, axis=0), np.sum(before, axis=0))


def test_crash_needs_a_phrase_entrance_sustain_and_free_hand_no_cascade():
    grid, kit = example()
    mark(grid, "Kick", 16, 32, 48, 64)
    mark(grid, "Snare", 30, 48, 62)
    mark(grid, "Tom 2", 46, 47, 48, 63)
    raw, aux = copy_grid(grid), copy_grid(grid)
    for d in (raw, aux):
        mark(d, "Crash 1", 16, 32, 48, 64)
    attacks(kit["crash"], [16, 32, 48, 64], tail=0.65)
    kit["crash"].tail[64] = 0.01
    before = copy_grid(grid)
    first = playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert first["crash_recovered"] == 1
    assert np.flatnonzero(grid[DRUMS.index("Crash 1")]).tolist() == [16]
    assert first == playing.apply_performance(before, raw, aux, kit, 16, {})
    assert before == grid


def test_missing_stems_leave_the_whole_candidate_unchanged():
    grid, _ = example()
    mark(grid, "Kick", 16, 32, 48)
    raw = copy_grid(grid)
    aux = copy_grid(grid)
    mark(aux, "Snare", 32)
    assert playing.recovery_mask({}, raw) == {}
    playing.apply_performance(grid, raw, aux, {}, 16, {})
    assert grid == raw


def test_ride_recovery_needs_repeated_local_pulse_no_double_with_crash_or_tom():
    grid, kit = example()
    pulse = list(range(16, 48, 4))
    mark(grid, "Kick", 16, 24, 32, 40)
    mark(grid, "Tom 1", 24)
    mark(grid, "Crash 2", 32)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Ride", *pulse)
    attacks(kit["ride"], pulse)
    diag = playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert diag["ride_recovered"] == 6
    assert np.flatnonzero(grid[DRUMS.index("Ride")]).tolist() == [16, 20, 28, 36, 40, 44]


def test_hat_bridge_needs_a_live_pulse_and_a_distinct_onset():
    grid, kit = example()
    mark(grid, "Hi-Hat Closed", 16, 18, 22, 24, 26, 30, 32, 34, 38, 40)
    mark(grid, "Tom 2", 36)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Hi-Hat Closed", 20, 28, 36)
    attacks(kit["hh"], [20, 36], tail=0.04)
    diag = playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert diag["hat_recovered"] == 1
    row = grid[DRUMS.index("Hi-Hat Closed")]
    assert row[20] and not row[28] and not row[36]


def test_invalid_optional_ride_file_does_not_disable_separate_kick_evidence(tmp_path):
    (tmp_path / "take_(ride).wav").write_bytes(b"not a WAV stream")
    soundfile.write(tmp_path / "take_(kick).wav", np.zeros(1000), 8000)
    kit = playing.measure_kit(tmp_path, np.zeros((40, 5)), [0, 0.1, 0.2, 0.3])
    assert set(kit) == {"kick"}
    assert not np.any(kit["kick"].level)


def test_repeated_snare_does_not_propagate_inferences_to_the_next_bar():
    grid, kit = example(bars=6)
    for b in range(6):
        mark(grid, "Kick", b * 16)
    mark(grid, "Snare", 4, 20, 68)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Snare", 36, 52)
    attacks(kit["snare"], [36, 52], prob=0.03)
    playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert np.flatnonzero(grid[DRUMS.index("Snare")]).tolist() == [4, 20, 36, 68]


def test_loud_snare_evidence_cannot_add_a_third_hand_but_preserves_detected_notes():
    grid, kit = example()
    mark(grid, "Tom 2", 5, 9)
    mark(grid, "Crash 1", 5, 9)
    mark(grid, "Snare", 9)
    raw = copy_grid(grid)
    attacks(kit["snare"], [5, 9])
    ev = {"Snare": np.array([0.95 if i in (5, 9) else 0 for i in range(80)])}
    result, _ = acoustic.acoustic_recheck(
        grid, DRUMS, ev, recovery_mask=playing.recovery_mask(kit, raw, grid))
    assert result == grid


@pytest.mark.parametrize("hat_level", [0.06, 0.65])
def test_a_shared_hat_and_ride_pulse_is_ambiguous_even_when_ride_is_louder(hat_level):
    grid, kit = example()
    pulse = [12, 16, 20]
    mark(grid, "Hi-Hat Open", *pulse)
    aux, before = copy_grid(grid), copy_grid(grid)
    mark(aux, "Ride", *pulse)
    # One missed hat in the kit track cannot break a tie across the phrase.
    aux[DRUMS.index("Hi-Hat Open")][16] = 0
    attacks(kit["ride"], pulse, amp=0.45)
    attacks(kit["hh"], pulse, amp=0.1, level=hat_level)
    playing.apply_performance(grid, before, aux, kit, 16, {})
    assert grid == before


@pytest.mark.parametrize("mask_on_kick", [False, True])
def test_stronger_tom_attack_blocks_optional_snare_without_hiding_a_played_unison(mask_on_kick):
    grid, kit = example()
    kit["toms"] = playing.StemEvidence(*(np.zeros(80) for _ in range(5)))
    mark(grid, "Snare", 4, 20, 52, 68)
    mark(grid, "Hi-Hat Closed", 36)
    if mask_on_kick:
        mark(grid, "Kick", 36)
    before, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Snare", 36)
    attacks(kit["snare"], [36, 52], amp=0.08)
    attacks(kit["toms"], [36, 52], amp=0.22)
    allowed = playing.recovery_mask(kit, before, grid)
    assert not allowed["Snare"][36] and allowed["Snare"][52]
    playing.apply_performance(grid, before, aux, kit, 16, {})
    assert grid == before


@pytest.mark.parametrize("width", [12, 16, 20])
def test_fill_leads_into_an_accent_without_imposing_a_fixed_phrase_length(width):
    grid, kit = example(width)
    start = 3 * width
    mark(grid, "Tom 1", start - 3)
    mark(grid, "Tom 3", start - 1)
    mark(grid, "Kick", start, start + 4)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Crash 1", start, start + 4)
    attacks(kit["crash"], [start, start + 4])
    diag = playing.apply_performance(grid, raw, aux, kit, width, {})
    assert diag["crash_recovered"] == 1
    assert np.flatnonzero(grid[DRUMS.index("Crash 1")]).tolist() == [start]


def test_sustained_loud_tom_is_not_a_corroborating_snare_stroke():
    grid, kit = example()
    kit["toms"] = playing.StemEvidence(*(np.zeros(80) for _ in range(5)))
    mark(grid, "Kick", 32)
    raw, aux = copy_grid(grid), copy_grid(grid)
    mark(aux, "Snare", 39)
    attacks(kit["snare"], [39], amp=0.1, prob=0.2)
    attacks(kit["toms"], [39], amp=0.3, rise=1.1)
    playing.apply_performance(grid, raw, aux, kit, 16, {})
    assert grid == raw


def test_a_confirmed_tom_and_a_separate_snare_attack_fit_the_two_available_hands():
    grid, kit = example()
    kit["toms"] = playing.StemEvidence(*(np.zeros(80) for _ in range(5)))
    mark(grid, "Kick", 4)
    mark(grid, "Tom 1", 4)
    attacks(kit["snare"], [4], amp=0.12)
    attacks(kit["toms"], [4], amp=0.35)
    ev = {"Snare": np.array([0.94 if i == 4 else 0 for i in range(80)])}
    out, _ = acoustic.acoustic_recheck(
        grid, DRUMS, ev, recovery_mask=playing.recovery_mask(kit, grid, grid))
    assert sum(row[4] for row in out) == 3


@pytest.mark.parametrize("mode", ["merged_only", "hat_louder"])
def test_existing_hat_needs_direct_dominant_ride_evidence_to_change_voice(mode):
    grid, kit = example()
    aux = copy_grid(grid)
    pulse = list(range(12, 28, 2))
    mark(grid, "Hi-Hat Closed", *pulse)
    mark(aux, "Ride", *(pulse if mode == "hat_louder" else pulse[:1]))
    attacks(kit["ride"], pulse, amp=0.1, prob=0.65)
    attacks(kit["hh"], pulse, amp=0.16 if mode == "hat_louder" else 0.03)
    before = copy_grid(grid)
    playing.apply_performance(grid, before, aux, kit, 16, {})
    assert grid == before


def test_review_changes_group_simultaneous_voices_and_protect_subdivisions():
    base, _ = example(width=12, bars=3)
    mark(base, "Kick", 12, 17)
    mark(base, "Hi-Hat Closed", 12)
    base[DRUMS.index("Snare")][20] = 2
    proposal = copy_grid(base)
    proposal[DRUMS.index("Hi-Hat Closed")][12] = 0
    mark(proposal, "Ride", 12, 17, 20, 24)
    mark(proposal, "Snare", 2)
    span = [{"start": 4, "len": 4, "count": 3}]
    assert playing.review_changes(base, proposal, 12, {"1": span}, {"1": span, "2": span}) == [
        {"bar": 1, "cell": 2, "before": [], "after": ["Snare"]},
        {"bar": 2, "cell": 0, "before": ["Hi-Hat Closed", "Kick"], "after": ["Ride", "Kick"]},
    ]
    assert playing.review_changes(base, base, 12, {}, {}) == []
