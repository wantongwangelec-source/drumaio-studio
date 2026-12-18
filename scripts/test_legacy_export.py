"""BDD: specs/bdd/legacy_export.feature — the standalone page's MIDI / GP5 export.

The standalone HTML editor is served when the built SPA is missing, and its export buttons call
``/api/export-midi`` and ``/api/export-gp5``. Those routes must obey the same rules as the unified
``/api/convert`` route: the stored meter is written as is, tuplet positions stay exact, and data
that the format cannot carry is refused instead of silently approximated.
"""
import io
import json

import mido
import pytest
from fastapi.testclient import TestClient

from scripts import omr_studio as studio

QUARTER = 960  # every assertion below is stated in ticks at this division


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir()
    studio.JOBS.clear()
    with TestClient(studio.app, base_url="http://localhost") as c:
        yield c


def store_score(root, name, *, meter, bars, drums, grid, bar_meters=None, tuplets=None):
    """Write a stored score directly, the way ``/api/save`` leaves it on disk."""
    stride = meter[0] * 16 // meter[1]
    if bar_meters:
        stride = max(stride, *(m[0] * 16 // m[1] for m in bar_meters.values()))
    doc = {"name": name, "bpm": 120, "timeSignature": list(meter), "total": bars,
           "cellsPerBar": stride, "drums": drums, "grid": grid,
           "bars": [{"tuplets": (tuplets or {}).get(i, [])} for i in range(bars)]}
    for index, bar_meter in (bar_meters or {}).items():
        doc["bars"][index]["meter"] = list(bar_meter)
    folder = root / "music" / name
    folder.mkdir(parents=True)
    (folder / "annotated_grid.json").write_text(json.dumps(doc), encoding="utf-8")


def midi_notes(payload):
    mid = mido.MidiFile(file=io.BytesIO(payload))
    tick, notes, signatures = 0, [], []
    for event in mid.tracks[0]:
        tick += event.time
        if event.type == "note_on" and event.velocity:
            notes.append((tick, event.note, event.velocity))
        elif event.type == "time_signature":
            signatures.append((tick, event.numerator, event.denominator))
    return mid, notes, signatures


def grid_with(stride, bars, hits):
    """A one-drum grid: ``hits`` maps a flat cell index to a cell state."""
    row = [0] * (stride * bars)
    for cell, state in hits.items():
        row[cell] = state
    return [row]


def gp5_beats(payload):
    """Every note of a .gp5 payload as ``(bar, onset_in_quarters, pitch, ghost, accent, grace)``."""
    import guitarpro as gp
    score = gp.parse(io.BytesIO(payload))
    out = []
    for bi, measure in enumerate(score.tracks[0].measures):
        tick = 0
        for beat in measure.voices[0].beats:
            for note in beat.notes:
                out.append((bi, tick, note.value, note.effect.ghostNote,
                            note.effect.accentuatedNote, bool(note.effect.grace)))
            tick += beat.duration.time
    return score, out


# --- Scenario: a compound meter keeps its note value ---------------------------------

@pytest.mark.parametrize("beats,denominator,cells", [(6, 8, 12), (7, 8, 14), (3, 4, 12)])
def test_midi_writes_the_stored_meter_not_a_quarter_denominator(client, tmp_path, beats, denominator, cells):
    store_score(tmp_path, "Compound", meter=(beats, denominator), bars=2, drums=["Kick"],
                grid=grid_with(cells, 2, {cells: 1}))
    r = client.get("/api/export-midi?name=Compound")
    assert r.status_code == 200, r.text
    mid, notes, signatures = midi_notes(r.content)
    assert signatures == [(0, beats, denominator)]
    # The second bar's downbeat sits one REAL bar later: beats * 4 / denominator quarter notes.
    division = mid.ticks_per_beat
    assert [tick for tick, _, _ in notes] == [round(beats * 4 / denominator * division)]


def test_gp5_writes_the_stored_meter_not_a_quarter_denominator(client, tmp_path):
    store_score(tmp_path, "Compound", meter=(6, 8), bars=1, drums=["Kick"], grid=grid_with(12, 1, {0: 1, 6: 1}))
    r = client.get("/api/export-gp5?name=Compound")
    assert r.status_code == 200, r.text
    score, _ = gp5_beats(r.content)
    header = score.measureHeaders[0]
    assert (header.timeSignature.numerator, header.timeSignature.denominator.value) == (6, 8)
    measure = score.tracks[0].measures[0]
    # The measure is exactly as long as 6/8: three quarter notes, not four.
    assert sum(b.duration.time for b in measure.voices[0].beats) == 3 * QUARTER


# --- Scenario: each bar states its own meter ------------------------------------------

def test_midi_restates_the_signature_where_the_meter_changes(client, tmp_path):
    # Bars 0-1 are 4/4, bar 2 is 7/8; the score stride is the widest bar (16 cells).
    grid = [([1] + [0] * 15) + ([1] + [0] * 15) + ([1] + [0] * 15)]
    store_score(tmp_path, "Mixed", meter=(4, 4), bars=3, drums=["Kick"], grid=grid,
                bar_meters={2: (7, 8)})
    r = client.get("/api/export-midi?name=Mixed")
    assert r.status_code == 200, r.text
    mid, notes, signatures = midi_notes(r.content)
    division = mid.ticks_per_beat
    assert signatures == [(0, 4, 4), (8 * division, 7, 8)]
    # 4/4 + 4/4 = 8 quarter notes, then the 7/8 bar's downbeat; never padded out to 4/4.
    assert [tick for tick, _, _ in notes] == [0, 4 * division, 8 * division]


def test_gp5_states_each_bars_own_meter(client, tmp_path):
    grid = [([1] + [0] * 15) + ([1] + [0] * 15) + ([1] + [0] * 15)]
    store_score(tmp_path, "Mixed", meter=(4, 4), bars=3, drums=["Kick"], grid=grid,
                bar_meters={1: (7, 8), 2: (4, 4)})
    r = client.get("/api/export-gp5?name=Mixed")
    assert r.status_code == 200, r.text
    score, _ = gp5_beats(r.content)
    meters = [(h.timeSignature.numerator, h.timeSignature.denominator.value) for h in score.measureHeaders]
    assert meters == [(4, 4), (7, 8), (4, 4)]
    # Each measure is as long as its own meter: 4 + 3.5 + 4 quarter notes.
    lengths = [sum(b.duration.time for b in m.voices[0].beats) for m in score.tracks[0].measures]
    assert lengths == [4 * QUARTER, 3.5 * QUARTER, 4 * QUARTER]


def test_mixed_meter_roll_stops_before_padding(client, tmp_path):
    store_score(tmp_path, "Roll", meter=(4, 4), bars=2, drums=["Kick"],
                grid=grid_with(16, 2, {13: 14, 16: 1}), bar_meters={0: (7, 8)})
    response = client.get("/api/export-midi?name=Roll")
    assert response.status_code == 200, response.text
    midi, notes, _ = midi_notes(response.content)
    assert [tick for tick, _, _ in notes] == [midi.ticks_per_beat * eighths // 8 for eighths in (26, 27, 28)]
    response = client.get("/api/export-gp5?name=Roll")
    assert response.status_code == 200, response.text
    _, notes = gp5_beats(response.content)
    assert [(bar, tick) for bar, tick, *_ in notes] == [(0, 3120), (0, 3240), (1, 0)]


def test_gp5_restores_default_tempo_after_bar_override(client, tmp_path):
    store_score(tmp_path, "Tempo", meter=(4, 4), bars=3, drums=["Kick"],
                grid=grid_with(16, 3, {0: 1, 16: 1, 32: 1}))
    path = tmp_path / "music" / "Tempo" / "annotated_grid.json"
    score = json.loads(path.read_text())
    path.write_text(json.dumps({**score, "barBpm": {"2": 150}}))
    response = client.get("/api/export-gp5?name=Tempo")
    assert response.status_code == 200, response.text
    score, _ = gp5_beats(response.content)
    assert score.tempo == 120
    assert [m.voices[0].beats[0].effect.mixTableChange.tempo.value
            for m in score.tracks[0].measures[1:]] == [150, 120]


# --- Scenario: a tuplet keeps its exact position ----------------------------------------

TRIPLET = [{"start": 4, "len": 4, "count": 3, "hits": [{"slot": 2, "drums": {"Snare": 1}}]}]


def test_midi_keeps_a_tuplet_at_its_exact_tick(client, tmp_path):
    # Third note of an eighth-note triplet on beat 3 of a 4/4 bar: 1 + 2/3 quarter notes.
    store_score(tmp_path, "Triplet", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {}),
                tuplets={0: TRIPLET})
    r = client.get("/api/export-midi?name=Triplet")
    assert r.status_code == 200, r.text
    mid, notes, _ = midi_notes(r.content)
    division = mid.ticks_per_beat
    assert division % 3 == 0, "the division must be chosen so the triplet lands on a whole tick"
    assert [tick for tick, _, _ in notes] == [division * 5 // 3]


def test_gp5_keeps_a_tuplet_at_its_exact_position_instead_of_rounding_it(client, tmp_path):
    store_score(tmp_path, "Triplet", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {}),
                tuplets={0: TRIPLET})
    r = client.get("/api/export-gp5?name=Triplet")
    assert r.status_code == 200, r.text
    score, played = gp5_beats(r.content)
    # 1 + 2/3 quarter notes = 1600 ticks. A 32nd grid would have put it at 1568 or 1632.
    assert [(bar, onset, pitch) for bar, onset, pitch, *_ in played] == [(0, 1600, 38)]
    measure = score.tracks[0].measures[0]
    assert sum(b.duration.time for b in measure.voices[0].beats) == 4 * QUARTER
    # The lead-in is a real tuplet, not an ordinary duration nudged next to the hit.
    ratios = {(b.duration.tuplet.enters, b.duration.tuplet.times) for b in measure.voices[0].beats}
    assert (12, 8) in ratios


def test_gp5_writes_a_septuplet_as_a_real_tuplet_instead_of_refusing_it(client, tmp_path):
    # 1/7 quarter note is a genuine Guitar Pro 7-tuplet; only ratios GP lacks are refused.
    septet = [{"start": 0, "len": 4, "count": 7, "hits": [{"slot": 1, "drums": {"Snare": 1}}]}]
    store_score(tmp_path, "Septet", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {}),
                tuplets={0: septet})
    r = client.get("/api/export-gp5?name=Septet")
    assert r.status_code == 200, r.text
    score, played = gp5_beats(r.content)
    beats = score.tracks[0].measures[0].voices[0].beats
    # GP5 stores ratios, not ticks: a 16th in a 7:4 tuplet IS exactly 1/7 of a quarter note, and
    # the hit follows it, so the position is kept without rounding.
    first = beats[0]
    assert (first.duration.value, first.duration.tuplet.enters, first.duration.tuplet.times) == (16, 7, 4)
    assert not first.notes and 38 in [n.value for n in beats[1].notes]
    assert sum(b.duration.time for b in beats) == 4 * QUARTER


def test_gp5_refuses_a_tuplet_ratio_the_format_cannot_carry(client, tmp_path):
    # A 13-tuplet has no Guitar Pro tuplet ratio: 1/13 quarter note cannot be written without
    # rounding, so the export is refused and nothing is left on disk.
    wide = [{"start": 0, "len": 4, "count": 13, "hits": [{"slot": 1, "drums": {"Snare": 1}}]}]
    store_score(tmp_path, "Wide", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {}),
                tuplets={0: wide})
    out = tmp_path / "music" / "Wide" / "Wide.gp5"
    r = client.get("/api/export-gp5?name=Wide")
    assert r.status_code == 409, r.text
    assert "rounding" in r.json()["err"]
    assert not out.exists(), "a refused export must not leave a partial file"


# --- Scenario: data the format cannot carry is refused, never approximated ---------------

def test_midi_refuses_grace_notes_instead_of_inventing_an_early_hit(client, tmp_path):
    store_score(tmp_path, "Grace", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {4: 3, 8: 1}))
    r = client.get("/api/export-midi?name=Grace")
    assert r.status_code == 409, r.text
    assert "grace" in r.json()["err"].lower()
    assert not (tmp_path / "music" / "Grace" / "Grace.mid").exists()
    # GP5 has real grace notation, so the same score still exports there.
    assert client.get("/api/export-gp5?name=Grace").status_code == 200


def test_gp5_keeps_a_grace_note_as_a_grace_note(client, tmp_path):
    store_score(tmp_path, "Flam", meter=(4, 4), bars=1, drums=["Snare"], grid=grid_with(16, 1, {4: 3, 8: 1}))
    r = client.get("/api/export-gp5?name=Flam")
    assert r.status_code == 200, r.text
    _, played = gp5_beats(r.content)
    assert sorted(onset for _, onset, pitch, *_ in played if pitch == 38) == [QUARTER, 2 * QUARTER]
    assert sum(grace for *_, grace in played) == 1


def test_gp5_refuses_a_title_outside_the_legacy_text_encoding(client, tmp_path):
    # GP5 stores text in a legacy 8-bit charset; a Chinese title cannot be written, so it is refused.
    store_score(tmp_path, "鼓谱", meter=(4, 4), bars=1, drums=["Kick"], grid=grid_with(16, 1, {0: 1}))
    out = tmp_path / "music" / "鼓谱" / "鼓谱.gp5"
    r = client.get("/api/export-gp5?name=鼓谱")
    assert r.status_code == 409, r.text
    assert "encode" in r.json()["err"]
    assert not out.exists()
    # MIDI carries no text: the same score still exports.
    assert client.get("/api/export-midi?name=鼓谱").status_code == 200


def test_a_missing_song_is_404_and_a_bad_name_is_400_on_both_routes(client):
    for route in ("export-midi", "export-gp5"):
        assert client.get(f"/api/{route}?name=Nope").status_code == 404
        assert client.get(f"/api/{route}?name=..%2Fsecret").status_code == 400


# --- Scenario: the same lossless rule as /api/convert applies to the legacy routes ------

OVERLAYS = {
    "advanced performance": {"performance": {"schema": "drumaio.performance", "version": 1, "mode": "overlay",
                                             "events": [{"bar": 1, "q": "1/3", "drum": "Kick", "state": 1}]}},
    "dynamics envelopes": {"dynamics": [{"start": 0, "len": 4, "mode": "cresc", "rows": ["Kick"]}]},
}
PLAIN = {"drums": ["Kick"], "grid": [[1, 0, 0, 0] * 4]}


def store_with(root, name, extra):
    stride = 16
    doc = {"name": name, "bpm": 120, "timeSignature": [4, 4], "total": 1, "cellsPerBar": stride,
           "bars": [{}], **PLAIN, **extra}
    folder = root / "music" / name
    folder.mkdir(parents=True)
    (folder / "annotated_grid.json").write_text(json.dumps(doc), encoding="utf-8")


@pytest.mark.parametrize("feature", sorted(OVERLAYS))
def test_an_overlay_a_third_party_format_cannot_carry_is_refused_on_both_routes(client, tmp_path, feature):
    store_with(tmp_path, "Layered", OVERLAYS[feature])
    for route, suffix in (("export-midi", "mid"), ("export-gp5", "gp5")):
        out = tmp_path / "music" / "Layered" / f"Layered.{suffix}"
        r = client.get(f"/api/{route}?name=Layered")
        assert r.status_code == 409, (route, r.text)
        assert "refusing a lossy conversion" in r.json()["err"]
        assert not out.exists(), f"{route} must not write a file"


def test_shuffle_feel_is_exact_in_midi_and_refused_in_gp5(client, tmp_path):
    # Off-beat 16ths: under shuffle-8 the second 16th of each beat sits at 1/3 of the beat.
    store_with(tmp_path, "Swing", {"grooveFeel": "shuffle-8",
                                   "grid": [[1, 1, 0, 0] * 4]})
    r = client.get("/api/export-midi?name=Swing")
    assert r.status_code == 200, r.text
    mid, notes, _ = midi_notes(r.content)
    division = mid.ticks_per_beat
    assert division % 3 == 0
    onsets = [tick for tick, _, _ in notes]
    assert onsets == [beat * division + offset * division for beat in range(4) for offset in (0, 1 / 3)]
    assert all(float(o).is_integer() for o in onsets)
    r = client.get("/api/export-gp5?name=Swing")
    assert r.status_code == 409, r.text
    assert "Shuffle feel requires DMO or MIDI" in r.json()["err"]
    assert not (tmp_path / "music" / "Swing" / "Swing.gp5").exists()


# --- Scenario: an ordinary score keeps its notes, dynamics and bar lines -----------------

def test_plain_sixteenth_grid_exports_its_hits_at_the_right_ticks(client, tmp_path):
    kick_bar, snare_bar = [1, 0, 0, 0, 1, 0, 0, 0], [0, 0, 0, 0, 1, 0, 2, 0]
    # No grace note here, so MIDI carries this score too: ordinary, ghost and accent hits, and
    # the "13" cell (an accent half a sixteenth after the cell start).
    store_score(tmp_path, "Plain", meter=(4, 4), bars=2, drums=["Kick", "Snare"],
                grid=[kick_bar + kick_bar + kick_bar + [1, 0, 0, 0, 1, 0, 0, 13],
                      snare_bar + [0] * 8 + snare_bar + [0] * 8])
    r = client.get("/api/export-midi?name=Plain")
    assert r.status_code == 200, r.text
    mid, notes, signatures = midi_notes(r.content)
    assert signatures == [(0, 4, 4)]
    sixteenth = mid.ticks_per_beat // 4
    # The "13" cell is an accent half a sixteenth after cell 28, and it lands on a whole tick.
    accent = 63 * sixteenth // 2
    assert 2 * accent == 63 * sixteenth
    assert sorted(tick for tick, note, _ in notes if note == 36) == [c * sixteenth for c in (0, 4, 8, 12, 16, 20, 24, 28)] + [accent]
    assert sorted(tick for tick, note, _ in notes if note == 38) == [c * sixteenth for c in (4, 6, 20, 22)]
    velocity = {(tick, note): vel for tick, note, vel in notes}
    assert velocity[(6 * sixteenth, 38)] < velocity[(4 * sixteenth, 38)] < velocity[(accent, 36)]

    r = client.get("/api/export-gp5?name=Plain")
    assert r.status_code == 200, r.text
    score, played = gp5_beats(r.content)
    assert len(score.measureHeaders) == 2
    # eight kick hits on the grid plus the accented one half a sixteenth after cell 28 of bar 2
    assert sorted(pitch for _, _, pitch, *_ in played if pitch == 36) == [36] * 9
    accents = [(bar, onset) for bar, onset, _, _, accent_flag, _ in played if accent_flag]
    assert accents == [(1, 31 * QUARTER // 2 // 4)]  # 15.5 sixteenths into bar 2 = 31 * 240 / 2
    snares = sorted((ghost, accent) for _, _, pitch, ghost, accent, _ in played if pitch == 38)
    assert snares == [(False, False), (False, False), (True, False), (True, False)]
    assert [accent for _, _, _, _, accent, _ in played].count(True) == 1
    assert len(played) == 13 and not any(grace for *_, grace in played)
