"""Time-signature storage: saving, reading back and refusing invalid meter data.

The editor sends ``meter`` (``[beats, denominator]``) plus an optional ``meter`` on each bar. The
backend derives the grid stride from the meters and stores it, so ``cellsPerBar`` can never drift
away from the meter it was computed from.
"""
import json

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def studio_env(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir(parents=True, exist_ok=True)
    return studio, TestClient(studio.app, base_url="http://127.0.0.1")


def _seed(studio, tmp_path, name, grid, total, **fields):
    sdir = tmp_path / "music" / name
    sdir.mkdir(parents=True, exist_ok=True)
    doc = {"grid": grid, "total": total, "drums": list(studio.DRUMS), **fields}
    (sdir / "omr_grid.json").write_text(json.dumps(doc), encoding="utf-8")
    return sdir


def _grid(studio, total, stride, hits=()):
    """A grid of `total` bars at `stride` columns, with `(row, flatColumn)` hits set."""
    grid = [[0] * (total * stride) for _ in studio.DRUMS]
    for row, col in hits:
        grid[studio.DRUMS.index(row)][col] = 1
    return grid


def test_dmo_techniques_and_score_metadata_round_trip(studio_env, tmp_path):
    from scripts.document import read_document, write_document
    from scripts.score_formats import export_score

    studio, client = studio_env
    src = tmp_path / "techniques.dmo"
    cells = {"Snare:0": "snare-cross-stick", "Snare:20": "snare-rimshot"}
    metadata = {"scoreTitle": "Study", "subtitle": "Side sticks", "author": "Test", "systemBreaks": [2]}
    write_document(src, {"pattern": {
        "id": "technique-study", "name": "Study", "bars": 2, "gridNoteValue": 16,
        "drums": ["Snare"], "grid": [[1 if i in (0, 20) else 0 for i in range(32)]],
        "bpm": 120, "timeSignature": [4, 4], "createdAt": 0, "updatedAt": 0,
        "cellTechniques": cells,
    }}, {"score": metadata})
    response = client.post("/api/import-score", data={"name": "Library Name"},
                           files={"file": (src.name, src.read_bytes())})
    assert response.status_code == 200, response.text
    song = client.get("/api/song", params={"name": "Library Name"}).json()
    assert {key: song[key] for key in metadata} == metadata
    assert [b["cellTechniques"] for b in song["bars"]] == [
        {"Snare:0": "snare-cross-stick"}, {"Snare:4": "snare-rimshot"}]
    with pytest.raises(ValueError, match="snare-rimshot"):
        export_score(studio, song["name"], "mid")

    bars = song["bars"][::-1]
    grid = [a + b for a, b in zip(bars[0]["grid"], bars[1]["grid"])]
    response = client.post("/api/save", json={
        "name": song["name"], "grid": grid, "total": 2, "bpm": 120,
        "bars": bars, "meter": [4, 4], **metadata,
    })
    assert response.status_code == 200, response.text
    archived = export_score(studio, song["name"], "dmo")
    backup, _ = read_document(archived.read_bytes(), require_manifest=True)
    assert backup["pattern"]["cellTechniques"] == {"Snare:4": "snare-rimshot", "Snare:16": "snare-cross-stick"}

    bars[0]["cellTechniques"] = {}
    response = client.post("/api/save", json={
        "name": song["name"], "grid": grid, "total": 2, "bpm": 120, "bars": bars,
    })
    assert response.status_code == 200, response.text
    import mido
    midi = mido.MidiFile(export_score(studio, song["name"], "mid"))
    assert [note.note for note in midi.merged_track if note.type == "note_on" and note.velocity] == [38, 37]


def test_import_midi_maps_verified_gm_techniques(studio_env, tmp_path):
    import mido

    _, client = studio_env
    midi = mido.MidiFile(ticks_per_beat=480)
    track = midi.add_track()
    for i, pitch in enumerate((37, 44, 53)):
        track.append(mido.Message("note_on", channel=9, note=pitch, velocity=95, time=0 if i == 0 else 360))
        track.append(mido.Message("note_off", channel=9, note=pitch, time=120))
    path = tmp_path / "GM.mid"
    midi.save(path)
    response = client.post("/api/import-score", files={"file": (path.name, path.read_bytes())})
    assert response.status_code == 200, response.text
    song = client.get("/api/song", params={"name": response.json()["name"]}).json()
    assert song["bars"][0]["cellTechniques"] == {
        "Snare:0": "snare-cross-stick", "Hi-Hat Closed:4": "hihat-pedal", "Ride:8": "ride-bell",
    }


def test_technique_audio_uses_the_selected_kit(studio_env):
    _, client = studio_env
    args = {"drum": "Snare", "variant": "kit:vintage"}
    normal = client.get("/api/sound", params=args)
    cross_stick = client.get("/api/sound", params={**args, "technique": "snare-cross-stick"})
    assert cross_stick.status_code == normal.status_code == 200
    assert cross_stick.content != normal.content
    assert client.get("/api/sound", params={**args, "technique": "ride-bell"}).status_code == 404


@pytest.mark.parametrize("legacy_import", [False, True])
def test_native_source_tempo_survives_import_edit_and_export(studio_env, tmp_path, legacy_import):
    from scripts.document import write_document, read_document
    from scripts.score_formats import export_score

    studio, client = studio_env
    source_tempo = {"bpm": 90, "barBpmOverrides": {"1": 96}}
    original = tmp_path / "Tempo.dmo"
    write_document(original, {"sourceTempo": source_tempo, "pattern": {
        "id": "tempo-case", "name": "Tempo", "bars": 2, "gridNoteValue": 16,
        "drums": ["Kick"], "grid": [[1] + [0] * 31], "bpm": 120, "timeSignature": [4, 4],
        "createdAt": 0, "updatedAt": 0,
    }})
    response = client.post("/api/import-score", files={"file": (original.name, original.read_bytes())})
    assert response.status_code == 200, response.text
    if legacy_import:
        stored = studio.song_dir("Tempo") / "annotated_grid.json"
        data = json.loads(stored.read_text(encoding="utf-8"))
        data.pop("sourceTempo")
        stored.write_text(json.dumps(data), encoding="utf-8")
    song = client.get("/api/song", params={"name": "Tempo"}).json()
    assert song["sourceTempo"] == source_tempo
    grid = [a + b for a, b in zip(*(bar["grid"] for bar in song["bars"]))]
    response = client.post("/api/save", json={
        "name": "Tempo", "grid": grid, "total": 2, "bpm": 110, "meter": [4, 4], "bars": song["bars"],
    })
    assert response.status_code == 200, response.text
    archive = export_score(studio, "Tempo", "dmo")
    backup, _ = read_document(archive.read_bytes(), require_manifest=True)
    assert backup["sourceTempo"] == source_tempo
    assert backup["pattern"]["bpm"] == 110
    response = client.post("/api/save", json={
        "name": "Tempo", "grid": grid, "total": 2, "bpm": 110, "meter": [4, 4], "bars": song["bars"],
        "sourceTempo": None,
    })
    assert response.status_code == 200, response.text
    archive = export_score(studio, "Tempo", "dmo")
    backup, _ = read_document(archive.read_bytes(), require_manifest=True)
    assert "sourceTempo" not in backup


@pytest.mark.parametrize("format", ["gp3", "gp4", "gp5", "gpx", "gp", "musicxml", "mxl"])
def test_third_party_formats_read_back_verified_percussion_pitches(studio_env, tmp_path, format):
    from scripts.omr_studio_import import parse_score
    from scripts.score_formats import export_score

    studio, _ = studio_env
    techniques = {"Snare:0": "snare-cross-stick", "Hi-Hat Closed:4": "hihat-pedal", "Ride:8": "ride-bell"}
    _seed(studio, tmp_path, "Techniques", _grid(studio, 1, 16, [("Snare", 0), ("Hi-Hat Closed", 4), ("Ride", 8)]),
          1, bpm=120, ts=4, bars=[{"cellTechniques": techniques}])
    output = export_score(studio, "Techniques", format)
    incoming = parse_score(output.name, output.read_bytes())
    assert incoming["pattern"]["cellTechniques"] == techniques
    assert [(e["q"], e["pitch"]) for e in incoming["studio"]["events"]] == [(0, 37), (1, 44), (2, 53)]


def test_create_blank_draft_and_import_a_builtin_rhythm(studio_env):
    _, client = studio_env
    draft = client.post("/api/draft", json={"name": "Blank", "bars": 2, "meter": [6, 8]})
    assert draft.status_code == 200, draft.text
    assert client.post("/api/draft", json={"name": "Blank"}).status_code == 409
    saved = client.get("/api/song", params={"name": "Blank"}).json()
    assert (saved["total"], saved["timeSignature"], saved["cellsPerBar"]) == (2, [6, 8], 12)
    assert all(not any(row) for bar in saved["bars"] for row in bar["grid"])
    packs = client.get("/api/rhythm-packs", params={"lang": "zh"}).json()
    assert len(packs) == 6
    item = packs[0]["chapters"][0]["items"][0]
    preview = client.get("/api/rhythm-preview", params={"id": item["id"]}).json()
    assert preview["total"] == min(1, item["bars"])
    assert any(any(row) for row in preview["grid"])
    result = client.post("/api/draft", json={"name": "Study", "rhythmId": item["id"]})
    assert result.status_code == 200, result.text
    assert client.get("/api/song", params={"name": "Study"}).json()["total"] == item["bars"]


def test_save_stores_the_meter_and_derives_the_stride_from_it(studio_env, tmp_path):
    studio, client = studio_env
    # A song that was 4/4 (16 columns) becomes 6/8 (12 columns): one bar, Kick on beat 1.
    _seed(studio, tmp_path, "SixEight", _grid(studio, 1, 16, [("Kick", 0)]), 1, ts=4, cellsPerBar=16)

    r = client.post("/api/save", json={
        "name": "SixEight", "grid": _grid(studio, 1, 12, [("Kick", 0)]), "total": 1,
        "bpm": 120, "ts": 6, "meter": [6, 8], "barBpm": {}, "bars": [{"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 200, r.text

    stored = json.loads((tmp_path / "music" / "SixEight" / "annotated_grid.json").read_text(encoding="utf-8"))
    assert stored["timeSignature"] == [6, 8]
    assert stored["ts"] == 6
    assert stored["cellsPerBar"] == 12   # recomputed from the meter, not carried over

    song = client.get("/api/song?name=SixEight").json()
    assert song["timeSignature"] == [6, 8]
    assert song["cellsPerBar"] == 12
    assert song["tempo"]["ts"] == 6


def test_save_stores_per_bar_meters_and_lays_out_at_the_widest_bar(studio_env, tmp_path):
    studio, client = studio_env
    _seed(studio, tmp_path, "Mixed", _grid(studio, 3, 16), 3, ts=4, cellsPerBar=16)

    # Bars: 4/4, 6/8, 4/4. The stride stays 16; the 6/8 bar's last four columns are padding.
    r = client.post("/api/save", json={
        "name": "Mixed", "grid": _grid(studio, 3, 16), "total": 3, "bpm": 120, "ts": 4,
        "meter": [4, 4], "barBpm": {},
        "bars": [{"imgBar": 0, "mr": 0, "ins": False},
                 {"imgBar": 0, "mr": 0, "ins": False, "meter": [6, 8]},
                 {"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 200, r.text
    stored = json.loads((tmp_path / "music" / "Mixed" / "annotated_grid.json").read_text(encoding="utf-8"))
    assert stored["cellsPerBar"] == 16
    assert [b.get("meter") for b in stored["bars"]] == [None, [6, 8], None]

    song = client.get("/api/song?name=Mixed").json()
    assert [b.get("meter") for b in song["bars"]] == [None, [6, 8], None]
    assert song["cellsPerBar"] == 16


def test_save_refuses_a_note_in_a_padded_column(studio_env, tmp_path):
    studio, client = studio_env
    _seed(studio, tmp_path, "Padded", _grid(studio, 2, 16), 2, ts=4, cellsPerBar=16)

    # Bar 1 is 6/8 (12 real columns) but a note sits in its 13th column: that cell does not exist.
    # (Bar 2 is 4/4, so its 13th column is a real cell.)
    grid = _grid(studio, 2, 16, [("Kick", 12)])
    r = client.post("/api/save", json={
        "name": "Padded", "grid": grid, "total": 2, "bpm": 120, "ts": 4, "meter": [4, 4],
        "barBpm": {}, "bars": [{"imgBar": 0, "mr": 0, "ins": False, "meter": [6, 8]},
                               {"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 400
    assert "6/8" in r.json()["error"]

    # The same note one column earlier, on the 6/8 bar's last real cell, is fine.
    r_ok = client.post("/api/save", json={
        "name": "Padded", "grid": _grid(studio, 2, 16, [("Kick", 11)]), "total": 2, "bpm": 120,
        "ts": 4, "meter": [4, 4], "barBpm": {},
        "bars": [{"imgBar": 0, "mr": 0, "ins": False, "meter": [6, 8]},
                 {"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r_ok.status_code == 200, r_ok.text


def test_save_refuses_a_grid_that_does_not_match_the_meters(studio_env, tmp_path):
    studio, client = studio_env
    _seed(studio, tmp_path, "Off", _grid(studio, 1, 16), 1, ts=4, cellsPerBar=16)

    # Claims 6/8 but sends a 16-column row: the stride is derived from the meter, so this is 12.
    r = client.post("/api/save", json={
        "name": "Off", "grid": _grid(studio, 1, 16), "total": 1, "bpm": 120, "ts": 6, "meter": [6, 8],
        "barBpm": {}, "bars": [{"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 400


def test_save_refuses_invalid_meters(studio_env, tmp_path):
    studio, client = studio_env
    _seed(studio, tmp_path, "Bad", _grid(studio, 1, 16), 1, ts=4, cellsPerBar=16)

    for meter in ([6, 5], [0, 4], [17, 4], [4], "6/8", [4, 4, 4]):
        r = client.post("/api/save", json={
            "name": "Bad", "grid": _grid(studio, 1, 16), "total": 1, "bpm": 120, "ts": 4,
            "meter": meter, "barBpm": {}, "bars": [{"imgBar": 0, "mr": 0, "ins": False}],
        })
        assert r.status_code == 400, meter

    # The legacy `ts` and the new `meter` must not contradict each other.
    r = client.post("/api/save", json={
        "name": "Bad", "grid": _grid(studio, 1, 16), "total": 1, "bpm": 120, "ts": 4, "meter": [6, 8],
        "barBpm": {}, "bars": [{"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 400


def test_saves_without_a_meter_keep_reading_as_before(studio_env, tmp_path):
    """Older clients send only `ts`; that still means an x/4 meter and nothing else changes."""
    studio, client = studio_env
    _seed(studio, tmp_path, "Legacy", _grid(studio, 2, 20, [("Snare", 19)]), 2, ts=5, cellsPerBar=20)

    r = client.post("/api/save", json={
        "name": "Legacy", "grid": _grid(studio, 2, 20, [("Snare", 19)]), "total": 2, "bpm": 100, "ts": 5,
        "barBpm": {"2": 130}, "bars": [{"imgBar": 0, "mr": 0, "ins": False}, {"imgBar": 0, "mr": 0, "ins": False}],
    })
    assert r.status_code == 200, r.text
    song = client.get("/api/song?name=Legacy").json()
    assert song["tempo"]["ts"] == 5 and song["cellsPerBar"] == 20
    assert song["timeSignature"] == [5, 4]
    assert song["barBpm"] == {"2": 130}


def test_reads_documents_written_before_meters_had_a_note_value(studio_env, tmp_path):
    studio, client = studio_env
    # No `timeSignature` at all: `ts: 3` with a 12-column grid is a 3/4 score. Both bars carry a
    # note so that neither is hidden as trailing padding.
    _seed(studio, tmp_path, "Old34", _grid(studio, 2, 12, [("Kick", 0), ("Snare", 12)]), 2,
          ts=3, cellsPerBar=12)
    song = client.get("/api/song?name=Old34").json()
    assert song["timeSignature"] == [3, 4]
    assert song["cellsPerBar"] == 12
    assert len(song["bars"]) == 2
    assert [b.get("meter") for b in song["bars"]] == [None, None]


def test_refuses_a_document_whose_stride_does_not_match_its_meters(studio_env, tmp_path):
    studio, client = studio_env
    # Says 6/8 but is laid out at 16 columns: the stored stride contradicts the stored meter.
    _seed(studio, tmp_path, "Drift", _grid(studio, 1, 16, [("Kick", 0)]), 1, ts=6, cellsPerBar=16,
          timeSignature=[6, 8])
    r = client.get("/api/song?name=Drift")
    # Refused with a clear reason, not a 500 and not a silently re-laid-out grid.
    assert r.status_code == 409
    assert "cellsPerBar" in r.json()["err"]
