"""Deterministic playing, structure, sticking and simplification checks on exact attack positions."""
from fractions import Fraction

import pytest

from scripts import omr_studio as studio
from scripts.studio import score_check

DRUMS = studio.DRUMS


def doc(bars=1, bpm=120, meter=(4, 4), **extra):
    width = meter[0] * 16 // meter[1]
    return {"name": "T", "drums": DRUMS, "grid": [[0] * (bars * width) for _ in DRUMS], "total": bars,
            "bpm": bpm, "meter": list(meter), "barBpm": {}, "bars": [{} for _ in range(bars)], **extra}


def put(d, drum, *cells, state=1, bar=0):
    width = len(d["grid"][0]) // d["total"]
    for c in cells:
        d["grid"][DRUMS.index(drum)][bar * width + c] = state
    return d


def groove(d, bar, hat="Hi-Hat Closed", kick=(0, 8)):
    put(d, hat, *range(0, 16, 2), bar=bar)
    put(d, "Kick", *kick, bar=bar)
    put(d, "Snare", 4, 12, bar=bar)


def codes(d):
    return [f["code"] for f in score_check.check(d)["findings"]]


def test_attacks_keep_exact_tuplet_shuffle_and_32nd_positions():
    d = doc(bpm=60, grooveFeel="shuffle-8")
    put(d, "Snare", 2, 3)
    put(d, "Snare", 4, state=4)
    d["bars"][0]["tuplets"] = [{"start": 8, "len": 4, "count": 3, "hits": [{"slot": 1, "drums": {"Snare": 1}}]}]
    hits = score_check.attacks(score_check.normalize(d))
    assert [h.q for h in hits] == [Fraction(2, 3), Fraction(5, 6), Fraction(1), Fraction(7, 6), Fraction(7, 3)]
    assert hits[-1].t == pytest.approx(7 / 3)


def test_three_hands_is_an_error_with_an_undoable_hat_fix():
    d = put(put(put(put(doc(), "Crash 1", 0), "Snare", 0), "Hi-Hat Closed", 0), "Kick", 0)
    result = score_check.check(d)
    [f] = result["findings"]
    assert (f["code"], f["severity"], f["bar"], f["q"]) == ("hands", "error", 1, "0/1")
    assert f["fix"]["cells"] == [{"barIndex": 0, "drum": "Hi-Hat Closed", "cell": 0, "state": 0}]
    assert f["id"] == score_check.check(d)["findings"][0]["id"]
    # A kick is a foot and two hands remain playable.
    put(d, "Hi-Hat Closed", 0, state=0)
    assert codes(d) == []


def test_pedal_hat_is_a_foot_and_is_offered_under_ride_and_snare():
    d = put(put(put(doc(), "Ride", 4), "Snare", 4), "Hi-Hat Closed", 4)
    [f] = score_check.check(d)["findings"]
    assert (f["code"], f["severity"]) == ("pedal-hat", "warning")
    assert f["fix"] == {"cells": [], "techniques": [
        {"barIndex": 0, "drum": "Hi-Hat Closed", "cell": 4, "technique": "hihat-pedal"}]}
    d["bars"][0]["cellTechniques"] = {"Hi-Hat Closed:4": "hihat-pedal"}
    assert codes(d) == []


def test_ambiguous_three_hands_has_no_fix():
    d = put(put(put(doc(), "Tom 1", 4), "Snare", 4), "Tom 3", 4)
    [f] = score_check.check(d)["findings"]
    assert f["code"] == "hands" and "fix" not in f


def test_triplet_beside_a_sixteenth_is_not_simultaneous():
    d = doc()
    put(d, "Crash 1", 1)
    put(d, "Snare", 1)
    d["bars"][0]["tuplets"] = [{"start": 0, "len": 4, "count": 3, "rows": ["Hi-Hat Closed"],
                                 "hits": [{"slot": 1, "drums": {"Hi-Hat Closed": 1}}]}]
    assert codes(d) == []


def test_flam_needs_both_hands():
    d = put(put(doc(), "Snare", 4, state=3), "Hi-Hat Closed", 4)
    [f] = score_check.check(d)["findings"]
    assert f["code"] == "flam" and f["severity"] == "warning"
    assert f["fix"]["cells"][0]["drum"] == "Hi-Hat Closed"


def test_open_and_closed_hat_together():
    assert codes(put(put(doc(), "Hi-Hat Open", 0), "Hi-Hat Closed", 0)) == ["hat-both"]


def test_fast_timeline_yields_to_the_snare_only_above_the_one_hand_limit():
    def song(bpm):
        d = put(put(doc(bpm=bpm), "Hi-Hat Closed", *range(16)), "Snare", 4, 12)
        return score_check.check(d)["findings"]
    assert song(110) == []
    [f] = song(140)
    assert f["code"] == "timeline" and f["severity"] == "warning"
    assert [c["cell"] for c in f["fix"]["cells"]] == [4, 12]


def test_double_kick_run_and_the_left_foot():
    d = put(doc(bars=1, bpm=200), "Kick", *range(16))
    assert codes(d) == ["double-kick"]
    put(d, "Hi-Hat Closed", 8)
    d["bars"][0]["cellTechniques"] = {"Hi-Hat Closed:8": "hihat-pedal"}
    assert sorted(codes(d)) == ["double-kick", "left-foot"]
    slow = put(doc(bpm=120), "Kick", *range(16))
    assert codes(slow) == []


def test_impossible_stroke_rate():
    d = put(doc(bpm=200), "Snare", *range(16), state=4)
    assert "hand-rate" in codes(d)


def test_one_off_variation_offers_the_repeated_bar_and_ignores_fills():
    d = doc(bars=8)
    for b in range(8):
        groove(d, b)
    put(d, "Kick", 10, bar=2)
    [f] = [f for f in score_check.check(d)["findings"] if f["code"] == "variation"]
    assert f["bar"] == 3 and f["severity"] == "info"
    assert f["fix"]["cells"] == [{"barIndex": 2, "drum": "Kick", "cell": 10, "state": 0}]
    put(d, "Kick", 10, bar=2, state=0)
    put(d, "Tom 1", 14, bar=3)
    assert "variation" not in codes(d)


def test_rarely_used_tom_is_information():
    d = doc(bars=4)
    for b in range(4):
        put(d, "Tom 1", 8, 9, bar=b)
        put(d, "Tom 3", 12, 13, bar=b)
    put(d, "Tom 2", 10, bar=0)
    result = score_check.check(d)
    assert [f["code"] for f in result["findings"]] == ["rare-tom"]
    assert result["kit"]["toms"] == 3


def test_structure_finds_fill_landing_timeline_change_and_rest():
    d = doc(bars=20)
    for b in range(2, 10):
        groove(d, b)
    for drum, cells in (("Hi-Hat Closed", (8, 10, 12, 14)), ("Snare", (12,))):
        put(d, drum, *cells, bar=9, state=0)
    put(d, "Snare", 8, 9, 10, 11, bar=9)
    put(d, "Tom 1", 12, 13, bar=9)
    put(d, "Tom 3", 14, 15, bar=9)
    for b in range(10, 20):
        groove(d, b, hat="Ride", kick=(0, 6, 8))
    put(d, "Crash 1", 0, bar=10)
    put(d, "Ride", 0, bar=10, state=0)
    s = score_check.check(d)["structure"]
    assert [(x["startBar"], x["endBar"], x["mark"]) for x in s["sections"]] == [(1, 2, "A"), (3, 10, "B"), (11, 20, "C")]
    assert s["sections"][1]["timeline"] == "Hi-Hat Closed" and s["sections"][2]["timeline"] == "Ride"
    assert s["fills"] == [{"bar": 10, "beat": 3, "drums": ["Snare", "Tom 1", "Tom 3"], "landing": "Crash 1"}]


def test_repeated_section_points_to_its_first_occurrence():
    d = doc(bars=24)
    for b in range(24):
        ride = 8 <= b < 16
        groove(d, b, hat="Ride" if ride else "Hi-Hat Closed", kick=(0, 6, 10) if ride else (0, 8))
    s = score_check.check(d)["structure"]["sections"]
    assert [(x["mark"], x.get("like")) for x in s] == [("A", None), ("B", None), ("C", "A")]


def test_compound_and_mixed_meters_use_their_own_bar_length():
    d = doc(bars=2, bpm=60, meter=(6, 8))
    put(d, "Snare", 0, bar=1)
    hits = score_check.attacks(score_check.normalize(d))
    assert hits[0].t == pytest.approx(3)


def test_sticking_alternates_a_fill_and_lands_with_the_right_hand():
    d = doc(bars=2, bpm=130)
    put(d, "Snare", 0, 1, 2, 3, 4, 5, 6, 7)
    put(d, "Tom 1", 8, 9, 10, 11)
    put(d, "Tom 3", 12, 13, 14, 15)
    put(d, "Kick", 0, bar=1)
    put(d, "Crash 2", 0, bar=1)
    plan = score_check.sticking(d, 1, 2)
    hands = "".join(e["hand"] for e in plan["edits"])
    assert hands == "RL" * 8 + "R"
    assert plan["playable"] and not any(e.get("drum") == "Kick" for e in plan["edits"])


def test_sticking_covers_simultaneous_double_ghost_and_tuplet_strokes():
    d = put(put(doc(bpm=90), "Hi-Hat Closed", 4), "Snare", 4)
    put(d, "Snare", 6, state=2)
    put(d, "Snare", 0, state=4)
    d["bars"][0]["tuplets"] = [{"start": 8, "len": 4, "count": 3, "hits": [
        {"slot": s, "drums": {"Snare": 1}} for s in range(3)]}]
    edits = score_check.sticking(d, 1, 1)["edits"]
    by = {(e.get("drum"), e.get("cell")): e["hand"] for e in edits if "cell" in e}
    assert by[("Hi-Hat Closed", 4)] == "R" and by[("Snare", 4)] == "L"
    assert by[("Snare", 6)].islower() and by[("Snare", 0)] == "RL"
    assert [e["slot"] for e in edits if "tupletIndex" in e] == [0, 1, 2]
    # The backend accepts these marks as they are.
    from scripts.studio.sticking import validate_local_sticking
    raw = {f"{e['drum']}:{e['cell']}": e["hand"] for e in edits if "cell" in e}
    assert validate_local_sticking(raw, d["grid"], DRUMS, 0, 16, 16) == raw


def test_simplify_only_removes_or_softens_strokes():
    d = doc(bpm=200)
    put(d, "Snare", 3, state=2)
    put(d, "Snare", 4, state=3)
    put(d, "Snare", 12, state=11)
    put(d, "Kick", *range(8))
    put(d, "Hi-Hat Closed", *range(16))
    d["bars"][0]["tuplets"] = [{"start": 8, "len": 4, "count": 3, "rows": ["Tom 1"], "hits": [
        {"slot": 0, "drums": {"Tom 1": 2}}, {"slot": 1, "drums": {"Tom 1": 1}, "graceDrums": ["Tom 1"]}]}]
    out = score_check.simplify(d, ["ghosts", "ornaments", "double-kick", "timeline"])
    state = {(e["drum"], e["cell"]): e["state"] for e in out["cells"]}
    assert state[("Snare", 3)] == 0 and state[("Snare", 4)] == 1 and state[("Snare", 12)] == 10
    assert [c for (dr, c) in sorted(state) if dr == "Kick"] == [1, 3, 5, 7]
    assert [c for (dr, c) in sorted(state) if dr == "Hi-Hat Closed"] == [1, 3, 5, 7, 9, 11, 13, 15]
    assert out["tupletHits"] == [
        {"barIndex": 0, "tupletIndex": 0, "slot": 0, "drum": "Tom 1", "kind": 0},
        {"barIndex": 0, "tupletIndex": 0, "slot": 1, "drum": "Tom 1", "kind": 1, "grace": False}]
    assert score_check.simplify(d, ["ghosts"])["counts"] == {"ghosts": 2}


@pytest.mark.parametrize("change", [
    {"total": 0}, {"grid": [[0]]}, {"bpm": float("nan")}, {"meter": [4, 3]}, {"drums": ["Kick", "Kick"]},
    {"bars": "x"}, {"bars": [{"tuplets": [{"start": 0, "len": 4, "count": 0}]}]},
])
def test_rejects_malformed_scores(change):
    with pytest.raises(ValueError):
        score_check.check({**doc(), **change})


def test_never_mutates_the_score():
    import copy
    d = put(put(put(doc(), "Crash 1", 0), "Snare", 0), "Hi-Hat Closed", 0)
    before = copy.deepcopy(d)
    score_check.check(d), score_check.sticking(d, 1, 1), score_check.simplify(d, ["ghosts"])
    assert d == before


def test_bundled_grooves_have_no_hand_conflicts_and_only_pedal_hat_hints():
    """Published patterns are the false-positive check: every rule has to accept them."""
    from scripts.omr_studio_import import score_payload
    from scripts.studio import rhythm_packs
    seen = set()
    for rhythm in rhythm_packs._bundled_packs()["patterns"]:
        pattern = rhythm_packs.pattern(rhythm, "en")
        score = score_payload(studio, {"pattern": pattern, "format": "rhythm-pack"}, "x")
        found = [f for f in score_check.check(score)["findings"] if f["severity"] != "info"]
        seen |= {f["code"] for f in found}
        if rhythm == "jazz-and-latin:jl05-07":  # Really written for three hands: snare, floor tom and hat.
            assert {f["code"] for f in found} == {"hands"}
            continue
        assert all(f["code"] == "pedal-hat" for f in found), rhythm
        assert score_check.sticking(score, 1, score["total"])["playable"], rhythm
    assert seen == {"pedal-hat", "hands"}


def test_open_hat_and_crash_traded_every_four_bars_is_one_section():
    d = doc(bars=16)
    for b in range(16):
        groove(d, b, hat="Hi-Hat Open" if b // 4 % 2 == 0 else "Crash 1")
    assert [x["startBar"] for x in score_check.check(d)["structure"]["sections"]] == [1]


def test_fill_into_a_crash_after_a_full_phrase_opens_a_section_in_the_same_groove():
    d = doc(bars=16)
    for b in range(16):
        groove(d, b)
    put(d, "Hi-Hat Closed", *range(8, 16), bar=7, state=0)
    put(d, "Snare", 8, 9, 10, 11, bar=7)
    put(d, "Tom 1", 12, 13, 14, 15, bar=7)
    put(d, "Hi-Hat Closed", 0, bar=8, state=0)
    put(d, "Crash 1", 0, bar=8)
    assert [x["startBar"] for x in score_check.check(d)["structure"]["sections"]] == [1, 9]
