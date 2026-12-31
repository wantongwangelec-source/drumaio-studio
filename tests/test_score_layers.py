"""Player settings, groove matching, timbre comparison and spectrogram."""
import numpy as np
import pytest
import soundfile as sf

from scripts import omr_studio as studio
from scripts.studio import audio_check, groove_match, score_check
from tests.test_audio_check import SR, TRUTH, click_track, song as audio_song
from tests.test_score_check import DRUMS, doc, put
from tests.test_score_tools_api import store
from tests.test_studio_media import media  # noqa: F401


def codes(d, player):
    return [f["code"] for f in score_check.check(d, player)["findings"]]


def test_player_limits_change_the_speed_rules():
    d = put(put(doc(bpm=140), "Hi-Hat Closed", *range(16)), "Snare", 4)
    assert codes(d, {}) == ["timeline"] and codes(d, {"oneHandBpm": 160}) == []
    slow = put(doc(bpm=150), "Kick", *range(16))
    assert codes(slow, {}) == [] and codes(slow, {"oneFootBpm": 140}) == ["double-kick"]


def test_single_pedal_and_missing_pieces_offer_fixes():
    d = put(doc(bpm=200), "Kick", *range(16))
    [f] = score_check.check(d, {"doublePedal": False})["findings"]
    assert f["severity"] == "warning" and [c["cell"] for c in f["fix"]["cells"]] == list(range(1, 16, 2))
    d = put(put(doc(), "Tom 2", 0, state=10), "China", 8)
    found = score_check.check(d, {"missing": ["Tom 2", "China", "Crash 2"]})["findings"]
    assert [f["code"] for f in found] == ["not-in-kit", "not-in-kit"]
    assert found[0]["fix"]["cells"] == [{"barIndex": 0, "drum": "Tom 2", "cell": 0, "state": 0},
                                         {"barIndex": 0, "drum": "Tom 1", "cell": 0, "state": 10}]


def test_left_handed_sticking_is_mirrored():
    d = put(put(doc(bpm=90), "Hi-Hat Closed", 4), "Snare", 4)
    hands = lambda p: {e["drum"]: e["hand"] for e in score_check.sticking(d, 1, 1, p)["edits"]}
    assert hands({}) == {"Hi-Hat Closed": "R", "Snare": "L"}
    assert hands({"leftHanded": True}) == {"Hi-Hat Closed": "L", "Snare": "R"}


@pytest.mark.parametrize("player", [{"oneHandBpm": 0}, {"missing": ["Cowbell"]}, {"leftHanded": 1}, {"x": 1}, []])
def test_rejects_invalid_player(player):
    with pytest.raises(ValueError):
        score_check.check(doc(), player)


def test_groove_match_finds_the_known_pattern_and_names_the_difference():
    from scripts.omr_studio_import import score_payload
    from scripts.studio import rhythm_packs
    pattern = rhythm_packs.pattern("essential-styles:es02-03", "en")
    d = score_payload(studio, {"pattern": pattern, "format": "rhythm-pack"}, "x")
    best = groove_match.match(d, 1, d["total"], "en")["matches"][0]
    assert best["score"] == 1 and best["missing"] == best["extra"] == []
    d = doc(bars=4)
    for b in range(4):
        put(d, "Hi-Hat Closed", *range(0, 16, 2), bar=b)
        put(d, "Kick", 0, 8, bar=b)
        put(d, "Snare", 4, 12, bar=b)
    put(d, "Snare", 9, bar=2)
    out = groove_match.match(d, 1, 4, "zh-CN")
    assert out["bar"] == 1 and out["matches"][0]["score"] == 1 and len(out["matches"]) <= 5
    assert groove_match.match(doc(), 1, 1, "en")["matches"] == []


def tone(path, hits, seconds=12):
    y = np.zeros(int(SR * seconds))
    for at, freq, decay in hits:
        t = np.arange(int(SR * .5)) / SR
        i = int(at * SR)
        noise = np.random.default_rng(int(at * 100)).normal(size=len(t)) * .02
        y[i:i + len(t)] += (np.sin(2 * np.pi * freq * t) * .5 + noise) * np.exp(-t / decay)
    sf.write(path, y, SR)
    return path


def test_timbre_reports_only_strokes_unlike_their_own_voice(tmp_path):
    d = doc(bars=4, bpm=120, offsetMs=-500)
    for b in range(4):
        put(d, "Ride", 0, 4, 8, 12, bar=b)
    hits = [(.5 + i * .5, 900 if i == 5 else 5000, .15) for i in range(16)]
    out = audio_check.timbre(d, {"ride": tone(tmp_path / "r.wav", hits)})
    voice = out["voices"]["Ride"]
    assert voice["strokes"] == 16
    [odd] = voice["unlike"]
    assert (odd["bar"], odd["cell"]) == (2, 4) and "darker" in odd["why"]


def test_timbre_finds_a_choked_crash(tmp_path):
    d = doc(bars=8, bpm=120, offsetMs=-500)
    for b in range(8):
        put(d, "Crash 1", 0, bar=b)
    hits = [(.5 + i * 2, 4000, .02 if i == 3 else .2) for i in range(8)]
    [odd] = audio_check.timbre(d, {"crash": tone(tmp_path / "c.wav", hits, 18)})["voices"]["Crash 1"]["unlike"]
    assert odd["bar"] == 4 and "shorter" in odd["why"]


def test_spectrogram_is_a_bounded_image_on_the_bar_clock(tmp_path):
    import cv2
    raw, meta = audio_check.spectrogram(audio_song(), click_track(tmp_path / "s.wav", TRUTH, 10), 2, 2)
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    assert image.shape[1] <= 1400 and image.shape[0] <= 700
    assert (meta["startSec"], meta["endSec"]) == (2.5, 4.5)
    with pytest.raises(ValueError):
        audio_check.spectrogram(audio_song(), tmp_path / "s.wav", 1, 9)


def test_endpoints(media):
    d = audio_song()
    sdir = store("Layers", d)
    click_track(sdir / "drums.wav", TRUTH, 10)
    post = lambda action, **b: media.post(f"/api/score-tools/{action}", json={"song": d, "name": "Layers", **b})
    assert post("check", player={"leftHanded": True}).status_code == 200
    assert post("check", player={"bad": 1}).status_code == 400
    assert post("groove", startBar=1, endBar=2, lang="en").json()["matches"]
    assert post("timbre").json()["voices"]["Snare"]["strokes"] == 8
    image = post("spectrogram", startBar=1, endBar=1, stem="drums").json()
    assert image["mimeType"] == "image/png" and image["startSec"] == 0.5 and len(image["dataBase64"]) > 1000
    assert post("spectrogram", startBar=1, stem="kick").status_code == 404
    assert post("spectrogram", startBar=1, endBar=4).status_code == 404  # No mix was stored for this song.


def test_layer_review_is_local_state(media):
    d = put(doc(), "Snare", 4)
    store("Review", d)
    body = {"name": "Review", "grid": d["grid"], "total": 1, "bpm": 120, "offsetMs": 0, "ts": 4, "meter": [4, 4],
            "barBpm": {}, "bars": [{}], "layerReview": {"skeleton": "abc", "junk": "x"}}
    assert media.post("/api/save", json=body).json()["ok"]
    assert media.get("/api/song", params={"name": "Review"}).json()["layerReview"] == {"skeleton": "abc"}
    raw = media.get("/api/document", params={"name": "Review"}).content
    from scripts.omr_studio_import import parse_score
    assert "layerReview" not in str(parse_score("r.dmo", raw)["studio"])
