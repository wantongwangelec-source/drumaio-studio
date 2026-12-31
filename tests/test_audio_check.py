"""Score-to-stem comparison on synthetic audio with known attacks."""
import numpy as np
import pytest
import soundfile as sf

from scripts import omr_studio as studio  # noqa: F401  Puts scripts/ on the path, as in the app.
from scripts.studio import audio_check, score_check
from tests.test_score_check import doc, put

SR = 22050


def click_track(path, times, seconds, amp=0.8):
    y = np.zeros(int(SR * seconds), dtype="float32")
    burst = np.random.default_rng(1).normal(size=int(SR * .08)) * np.exp(-np.arange(int(SR * .08)) / (SR * .015))
    for t in times:
        i = round(t * SR)
        y[i:i + len(burst)] += (burst[:len(y) - i] * amp / 4).astype("float32")
    sf.write(path, y, SR)
    return path


def song(**extra):
    d = doc(bars=4, bpm=120, offsetMs=-500, **extra)
    for b in range(4):
        put(d, "Snare", 4, 12, bar=b)
    return d


TRUTH = [.5 + b * 2 + x for b in range(4) for x in (.5, 1.5)]


def test_matching_stem_has_no_differences(tmp_path):
    stem = click_track(tmp_path / "s.wav", TRUTH, 10)
    out = audio_check.compare(song(), {"snare": stem})
    fam = out["families"]["snare"]
    assert (fam["matched"], fam["missing"], fam["extra"]) == (8, [], [])
    assert abs(out["timing"]["medianMs"]) <= 10


def test_reports_missing_and_unsupported_strokes_at_their_bar(tmp_path):
    stem = click_track(tmp_path / "s.wav", [t for t in TRUTH if t != TRUTH[2]] + [.5 + 6 + .75], 10)
    fam = audio_check.compare(song(), {"snare": stem})["families"]["snare"]
    [m], [x] = fam["missing"], fam["extra"]
    assert (m["bar"], m["cell"]) == (4, 6)
    assert (x["bar"], x["cell"], x["drum"]) == (2, 4, "Snare")


def test_constant_lag_is_an_offset_suggestion_and_drift_is_not(tmp_path):
    late = click_track(tmp_path / "late.wav", [t + .03 for t in TRUTH], 10)
    timing = audio_check.compare(song(), {"snare": late})["timing"]
    assert timing["suggestedOffsetMs"] == pytest.approx(-530, abs=8)
    drift = click_track(tmp_path / "drift.wav", [t + i * .006 for i, t in enumerate(TRUTH)], 10)
    timing = audio_check.compare(song(), {"snare": drift})["timing"]
    assert "suggestedOffsetMs" not in timing and timing["driftMs"] > 20


def test_follows_source_tempo_and_positive_offset(tmp_path):
    d = song(sourceTempo={"bpm": 60, "barBpmOverrides": {}})
    d["offsetMs"] = 1000
    times = [-1 + b * 4 + x for b in range(4) for x in (1, 3)]
    stem = click_track(tmp_path / "s.wav", [t for t in times if t > .05], 18)
    out = audio_check.compare(d, {"snare": stem})["families"]["snare"]
    assert out["matched"] >= 7 and not out["missing"] and not out["extra"]


def test_ghosts_are_not_reported_as_unsupported_and_silent_stem_is_safe(tmp_path):
    d = put(song(), "Snare", 7, state=2)
    stem = click_track(tmp_path / "s.wav", TRUTH, 10)
    assert audio_check.compare(d, {"snare": stem})["families"]["snare"]["extra"] == []
    sf.write(tmp_path / "z.wav", np.zeros(SR), SR)
    assert audio_check.compare(d, {"snare": tmp_path / "z.wav"})["families"]["snare"]["silent"] is True


def test_drum_stem_alone_compares_all_strokes(tmp_path):
    stem = click_track(tmp_path / "d.wav", TRUTH, 10)
    out = audio_check.compare(put(song(), "Kick", 4), {"drums": stem})
    assert list(out["families"]) == ["drums"] and out["families"]["drums"]["matched"] == 8


def test_bar_windows_share_the_playback_clock():
    d = score_check.normalize(song())
    assert score_check.bar_windows(d)[0] == pytest.approx((.5, 2.5))
    d["offsetMs"] = 700
    assert score_check.bar_windows(d)[1] == pytest.approx((1.3, 3.3))


def test_bleed_from_a_louder_stem_is_counted_but_not_called_missing(tmp_path):
    snare = click_track(tmp_path / "s.wav", TRUTH, 10)
    # The kick stem holds only a quiet copy of the snare, plus one real kick nobody wrote.
    quiet = click_track(tmp_path / "k.wav", TRUTH, 10, amp=.16)
    real = click_track(tmp_path / "r.wav", [4.5], 10, amp=.3)
    mix = sf.read(quiet)[0] + sf.read(real)[0]
    sf.write(tmp_path / "k.wav", mix, SR)
    kick = audio_check.compare(song(), {"snare": snare, "kick": tmp_path / "k.wav"})["families"]["kick"]
    assert [(m["bar"], m["cell"]) for m in kick["missing"]] == [(3, 0)]
    assert kick["masked"] == 8


def test_low_resonance_is_one_stroke(tmp_path):
    t = np.arange(int(SR * 1.2)) / SR
    tom = np.sin(2 * np.pi * 62 * t) * np.exp(-t * 3) * .6
    tom[:60] += np.random.default_rng(2).normal(size=60) * .3
    y = np.concatenate([np.zeros(SR), tom, np.zeros(SR)])
    sf.write(tmp_path / "t.wav", y, SR)
    [(at, _)] = audio_check.onsets(tmp_path / "t.wav")
    assert at == pytest.approx(1, abs=.01)


def test_bleed_under_a_written_stroke_does_not_confirm_it(tmp_path):
    snare = click_track(tmp_path / "s.wav", TRUTH, 10)
    crash = click_track(tmp_path / "c.wav", TRUTH, 10, amp=.08)
    out = audio_check.compare(put(song(), "Crash 1", 4), {"snare": snare, "crash": crash})["families"]["crash"]
    # One stroke is too little to calibrate this stem, so it is neither confirmed nor accused.
    assert (out["matched"], out["extra"], out["unclear"]) == (0, [], 1)


def crashes():
    d = song()
    for b in range(4):
        put(d, "Crash 1", 0, 8, bar=b)
    return d, [.5 + b * 2 + x for b in range(4) for x in (0, 1)]


def test_a_quiet_stem_is_judged_on_its_own_scale(tmp_path):
    """Separated cymbals can be fifty times quieter than the snare and still be complete."""
    d, truth = crashes()
    stems = {"snare": click_track(tmp_path / "s.wav", TRUTH, 10), "crash": click_track(tmp_path / "c.wav", [t for t in truth if t != truth[3]], 10, amp=.02)}
    crash = audio_check.compare(d, stems)["families"]["crash"]
    assert crash["matched"] == 7 and [(x["bar"], x["cell"]) for x in crash["extra"]] == [(2, 8)]


def test_a_stem_that_does_not_follow_the_chart_makes_no_claims(tmp_path):
    d, _ = crashes()
    stems = {"snare": click_track(tmp_path / "s.wav", TRUTH, 10), "crash": click_track(tmp_path / "c.wav", TRUTH, 10, amp=.02)}
    crash = audio_check.compare(d, stems)["families"]["crash"]
    assert crash["unreliable"] and (crash["missing"], crash["extra"], crash["unclear"]) == ([], [], 8)


def test_a_constant_lag_does_not_hide_matches(tmp_path):
    late = click_track(tmp_path / "s.wav", [t + .055 for t in TRUTH], 10)
    out = audio_check.compare(song(), {"snare": late})
    assert out["families"]["snare"]["matched"] == 8 and out["timing"]["medianMs"] == pytest.approx(55, abs=6)


def test_a_written_tom_explains_a_low_stroke_in_the_kick_stem(tmp_path):
    d = song()
    for b in range(4):
        put(d, "Kick", 0, 8, 10, bar=b)
    put(d, "Tom 3", 14, bar=1)
    kicks = [.5 + b * 2 + x for b in range(4) for x in (0, 1, 1.25)]
    stem = click_track(tmp_path / "k.wav", [*kicks, .5 + 2 + 1.75, .5 + 4 + 1.75], 10)
    kick = audio_check.compare(d, {"kick": stem})["families"]["kick"]
    assert [(m["bar"], m["cell"]) for m in kick["missing"]] == [(3, 14)] and kick["masked"] == 1
