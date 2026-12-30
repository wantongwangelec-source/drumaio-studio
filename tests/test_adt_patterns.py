import json

import pretty_midi
import pytest

from sidecar.src.drummer_adt import consensus, evaluation, quantize


def pattern(bars, **rows):
    return {
        "bars": bars,
        "drums": list(rows),
        "grid": [[int(cell in active) for cell in range(16 * bars)] for active in rows.values()],
    }


def active(candidate, drum):
    return {i for i, state in enumerate(candidate["grid"][candidate["drums"].index(drum)]) if state}


def test_quantizer_keeps_local_bar_phase_and_refuses_events_outside_the_scored_window(tmp_path):
    path = tmp_path / "three-four.mid"
    midi = pretty_midi.PrettyMIDI(resolution=960)
    track = pretty_midi.Instrument(0, is_drum=True)
    notes = [
        (0.2, 35), (0.46, 35), (0.47, 35),  # outside, rescued, duplicate
        (1.03, 38), (2.07, 35), (2.91, 46), (3.71, 38), (4.2, 35),
        (1.8, 60),  # a pitch outside the selected drum map
    ]
    for start, pitch in notes:
        track.notes.append(pretty_midi.Note(100, pitch, start, start + 0.01))
    midi.instruments.append(track)
    midi.write(str(path))
    timing = dict(bpm=120, bars=2, first_downbeat_sec=0.5, time_signature_numerator=3,
                  downbeats_sec=[0.5, 0.7, 2.1, 3.75])
    assert quantize.build_bar_starts(**timing) == pytest.approx([0.5, 2.1, 3.75])
    times = quantize.build_cell_times(**timing)
    assert len(times) == 24
    assert (times[0], times[12]) == pytest.approx((0.5, 2.1))
    grid = quantize.build_grid_from_midi(path, **timing)
    result = {"grid": grid, "drums": quantize.DRUMMER_DRUM_ORDER}
    assert active(result, "Kick") == {0, 12}
    assert active(result, "Snare") == {4}
    assert active(result, "Hi-Hat Open") == {18}
    assert sum(map(sum, grid)) == 4
    written = quantize.write_candidate_pattern(
        out_path=tmp_path / "out" / "candidate.json", grid=grid, bpm=119.6,
        bars=2, bgm_offset_ms=-500, time_signature=[3, 4], bar_bpm_overrides={1: 109},
    )
    backup = json.loads(written.read_text())
    assert backup["pattern"]["grid"] == grid
    assert backup["pattern"]["timeSignature"] == [3, 4]
    assert backup["pattern"]["barBpmOverrides"] == {"1": 109}
    assert backup["bgmConfig"]["offsetMs"] == -500


def test_downbeat_tracker_spreads_missing_bars_evenly_and_extrapolates_the_tail():
    timing = dict(bpm=120, bars=5, first_downbeat_sec=0.25, downbeats_sec=[0.5, 6.55])
    assert quantize.build_bar_starts(**timing) == pytest.approx([0.25, 2.35, 4.45, 6.55, 8.55, 10.55])


def test_scoring_distinguishes_exact_drum_identity_from_family_and_diagnostic_alignment():
    reference = pattern(2, Kick={0, 16}, **{"Hi-Hat Open": {2}})
    candidate = pattern(4, Kick={0, 1, 33, 63}, **{"Hi-Hat Closed": {5}})
    measured = evaluation.score_grids(candidate, reference, stride=2, shift=1)
    assert measured["alignment"] == {"stride": 2, "shift": 1, "source": "locked"}
    assert measured["exact"]["counts"] == {"tp": 2, "fp": 2, "fn": 1}
    assert measured["merged"]["counts"] == {"tp": 3, "fp": 1, "fn": 0}
    assert measured["bar_perfect"] == {"exact": 0.0, "merged": 0.5}
    diagnosed = evaluation.best_diagnostic_alignment(candidate, reference)
    assert diagnosed["alignment"] == {"stride": 2, "shift": 1, "source": "truth_searched_diagnostic_only"}
    assert evaluation.score_grids({}, {})["bar_perfect"] == {"exact": 1, "merged": 1}
    with pytest.raises(ValueError, match="stride"):
        evaluation.score_grids(candidate, reference, stride=0)
    with pytest.raises(ValueError, match="at least one stride"):
        evaluation.best_diagnostic_alignment(candidate, reference, strides=[])


def test_consensus_review_identifies_repeatable_grooves_without_touching_fills():
    bars = 6
    k = {16 * bar for bar in range(5)} | {82}
    s = {16 * bar + 4 for bar in range(5)} | {90}
    h = {16 * bar + 2 for bar in range(4)} | {5, 8, 24, 83}
    input_grid = pattern(bars, Kick=k, Snare=s, **{"Hi-Hat Closed": h, "Tom 1": {92}})
    review = consensus.consensus_review(input_grid["grid"], input_grid["drums"], 16, bars, lo=0.2)
    assert review["clusters"] == [[1, 2, 3, 4, 5]]
    assert review["fill"][0]["firedBars"] == [1, 2, 3, 4]
    assert review["prune"][0]["cell"] == 5
    assert review["contested"][0]["firedBars"] == [1, 2]
    output, report = consensus.safe_consensus_arrangement(input_grid, lo=0.2)
    assert report["applied"] and report["automatic"] == 2 and report["contested"] == 1
    assert active(output, "Hi-Hat Closed") == (h | {66}) - {5}
    assert active(input_grid, "Hi-Hat Closed") == h
    assert active(output, "Tom 1") == {92}
    clusters = [[0, 1, 2, 3, 4]]
    grid, drums = input_grid["grid"], input_grid["drums"]
    marks = consensus.consensus_marks(grid, drums, 16, clusters, lo=0.2)
    confidence = consensus.confidence_map(grid, drums, 16, 6, clusters, marks)
    assert confidence[2][8] == pytest.approx(0.4)
    assert confidence[2][40] == pytest.approx(0.6)
    assert confidence[3][92] == 0.5
    adjudicated, diag = consensus.apply_consensus(
        grid, 16, clusters, marks, decisions={(0, 2, 8): "none", (0, 0, 0): "none"},
    )
    assert diag["adj_pruned"] == 2
    assert adjudicated[0] == grid[0]


def test_consensus_stands_down_for_uncertain_grooves_and_drops_excess_hand_hits():
    candidate = pattern(4, Kick={0, 16, 32, 48}, Snare={4, 20, 36, 52},
                        **{"Hi-Hat Closed": {2, 18}})
    unchanged, diag = consensus.safe_consensus_arrangement(candidate)
    assert unchanged == candidate and not diag["applied"] and diag["contested"] == 1
    assert not consensus.safe_consensus_arrangement({})[1]["applied"]
    crowded = pattern(1, Kick={4}, Snare={4}, **{
        "Hi-Hat Closed": {2, 4, 6}, "Hi-Hat Open": {4}, "Crash 1": {4},
    })
    grid, drums = crowded["grid"], crowded["drums"]
    assert consensus.resolve_hat_conflicts(grid, drums, 16) == 1
    assert consensus.resolve_hand_overflow(grid, drums, 16) == 1
    assert active(crowded, "Kick") == {4}
    assert active(crowded, "Snare") == {4}
    assert active(crowded, "Hi-Hat Closed") == {2, 4, 6}
    assert not active(crowded, "Crash 1")


def test_consensus_checks_audio_before_filling_silence_or_pruning_a_variation():
    k = {16 * bar for bar in range(5)}
    h = {16 * bar + 2 for bar in range(4)} | {5}
    original = pattern(5, Kick=k, Snare={p + 4 for p in k}, **{"Hi-Hat Closed": h})
    evidence = {"HH": [0.0] * 80}
    evidence["HH"][5] = 0.95
    out, diag = consensus.safe_consensus_arrangement(original, lo=0.2, evidence=evidence)
    assert diag["automatic"] == 2 and not diag["applied"]
    assert active(out, "Hi-Hat Closed") == h
    evidence["HH"][66] = 0.8
    out, diag = consensus.safe_consensus_arrangement(original, lo=0.2, evidence=evidence)
    assert diag["applied"] and active(out, "Hi-Hat Closed") == h | {66}


def test_consensus_cannot_reopen_a_vetoed_pedal_tail():
    kicks = {b * 16 + i for b in range(5) for i in (0, 6, 8, 10)} - {74}
    candidate = pattern(5, Kick=kicks, Snare={16 * b + 4 for b in range(5)})
    evidence = {"Kick": [0.9] * 80}
    allowed = {"Kick": [True] * 80}
    allowed["Kick"][74] = False
    result, _ = consensus.safe_consensus_arrangement(candidate, evidence=evidence,
                                                      recovery_mask=allowed)
    assert active(result, "Kick") == kicks
    allowed["Kick"][74] = True
    result, _ = consensus.safe_consensus_arrangement(candidate, evidence=evidence,
                                                      recovery_mask=allowed)
    assert active(result, "Kick") == kicks | {74}
