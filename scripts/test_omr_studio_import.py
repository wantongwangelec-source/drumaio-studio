"""File-score ingestion uses isolated songs; it never touches the real corpus."""
import io
import json
import zipfile

import mido
import pytest
from fastapi.testclient import TestClient

from scripts import omr_studio as studio


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir()
    studio.JOBS.clear()
    from scripts.omr_studio_import import PENDING
    PENDING.clear()
    with TestClient(studio.app, base_url="http://localhost") as c:
        yield c


def test_audio_attach_to_unprocessed_video(client, monkeypatch):
    from scripts import omr_studio_import as imports
    studio.root_video("Video").write_bytes(b"original video")
    monkeypatch.setattr(imports, "convert_audio", lambda *a: b"validated MP3")
    r = client.post("/api/upload-audio", data={"name": "Video", "replace": "true"},
                    files={"file": ("audio.mp3", b"audio")})
    assert r.status_code == 200, r.text
    assert studio.audio_mp3("Video").read_bytes() == b"validated MP3"
    assert studio.root_video("Video").read_bytes() == b"original video"
    assert not (studio.song_dir("Video") / "annotated_grid.json").exists()


def midi_bytes(beats=4, bars=2, percussion=True):
    mid = mido.MidiFile()
    track = mido.MidiTrack()
    mid.tracks.append(track)
    track.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(120)))
    track.append(mido.MetaMessage("time_signature", numerator=beats, denominator=4))
    track.append(mido.Message("note_on", channel=9 if percussion else 0, note=36, velocity=100))
    track.append(mido.Message("note_off", channel=9 if percussion else 0, note=36, time=60))
    track.append(mido.Message("note_on", channel=9 if percussion else 0, note=38,
                              velocity=64, time=480 * beats * (bars - 1) - 60))
    track.append(mido.Message("note_off", channel=9 if percussion else 0, note=38, time=60))
    stream = io.BytesIO()
    mid.save(file=stream)
    return stream.getvalue()


def upload_score(client, data=None, filename="Song.mid", **fields):
    return client.post("/api/import-score", files={"file": (filename, data or midi_bytes())}, data=fields)


@pytest.mark.parametrize("beats", [3, 4, 5])
def test_score_create_edit_export_roundtrip(client, beats):
    r = upload_score(client, midi_bytes(beats), filename=f"Meter{beats}.mid")
    assert r.status_code == 200, r.text
    name = r.json()["name"]
    song = client.get("/api/song", params={"name": name}).json()
    assert song["source"] == "score"
    assert song["total"] == 2
    assert song["hasAudio"] is False
    assert song["cellsPerBar"] == beats * 4
    assert song["tempo"]["ts"] == beats
    assert song["bars"][0]["grid"][studio.DRUMS.index("Kick")][0] == 1
    assert song["bars"][1]["grid"][studio.DRUMS.index("Snare")][0] == 1
    assert len(song["bars"][0]["grid"][0]) == beats * 4
    data = json.loads((studio.song_dir(name) / "annotated_grid.json").read_text())
    data.update(name=name)
    assert client.post("/api/save", json=data).status_code == 200
    out, meta = studio.build_zip(name, data["grid"], 2)
    with zipfile.ZipFile(out) as z:
        backup = json.loads(z.read("pattern.json"))
    assert backup["pattern"]["timeSignature"] == [beats, 4]
    assert len(backup["pattern"]["grid"][0]) == 2 * beats * 4
    assert "bgmFile" not in backup
    listing = client.get("/api/videos").json()["videos"]
    assert listing[0]["name"] == name and listing[0]["hasAudio"] is False


def test_conflict_and_invalid_file_never_overwrite(client):
    assert upload_score(client).status_code == 200
    before = (studio.song_dir("Song") / "annotated_grid.json").read_bytes()
    assert upload_score(client).status_code == 409
    assert upload_score(client, b"bad data", filename="Bad.mid").status_code == 400
    assert upload_score(client, b"private", filename="Private.sib").status_code == 400
    assert upload_score(client, midi_bytes(percussion=False), filename="Piano.mid").status_code == 400
    assert not studio.song_dir("Bad").exists()
    assert (studio.song_dir("Song") / "annotated_grid.json").read_bytes() == before


def test_replace_previews_then_preserves_audio_and_offset(client):
    assert upload_score(client).status_code == 200
    sdir = studio.song_dir("Song")
    original = (sdir / "annotated_grid.json").read_bytes()
    d = json.loads(original)
    d["offsetMs"] = -1250
    (sdir / "annotated_grid.json").write_text(json.dumps(d))
    studio.audio_mp3("Song").write_bytes(b"original audio")
    studio.root_video("Song").write_bytes(b"original video")
    preview = upload_score(client, midi_bytes(3, 3), filename="Other.mid", name="Song", preview="true")
    assert preview.status_code == 200, preview.text
    token = preview.json()["token"]
    assert preview.json()["bars"] == 3
    assert json.loads((sdir / "annotated_grid.json").read_text())["total"] == 2
    r = client.post("/api/replace-score", json={"name": "Song", "token": token})
    assert r.status_code == 200, r.text
    song = client.get("/api/song?name=Song").json()
    assert song["total"] == 3 and song["tempo"]["offsetMs"] == -1250
    assert studio.audio_mp3("Song").read_bytes() == b"original audio"
    assert studio.root_video("Song").read_bytes() == b"original video"
    backup = next((sdir / "score_backups").glob("*/annotated_grid.json"))
    assert json.loads(backup.read_text())["total"] == 2
    assert client.post("/api/replace-score", json={"name": "Song", "token": token}).status_code == 409


@pytest.mark.parametrize("legacy_snapshot", [False, True])
def test_replacing_and_restoring_dmo_tracks_each_documents_metadata(client, tmp_path, legacy_snapshot):
    from scripts.document import write_document
    from scripts.performance import song_performance

    def dmo(name):
        event = {"id": name, "bar": 0, "q": "0/1", "instrumentId": "extra"}
        overlay = {"schema": "drumaio.performance", "version": 1, "mode": "overlay",
                   "instruments": [{"id": "extra"}], "techniques": [], "events": [event]}
        pattern = {"name": name, "bars": 1, "bpm": 120, "timeSignature": [4, 4],
                   "drums": ["Kick"], "grid": [[1] + [0] * 15], "performance": overlay,
                   "vendor": name}
        path = tmp_path / f"{name}.dmo"
        write_document(path, {"pattern": pattern}, {"warnings": [name]})
        return path.read_bytes(), overlay

    initial, initial_overlay = dmo("Initial")
    replacement, replacement_overlay = dmo("Replacement")
    response = upload_score(client, initial, filename="Initial.dmo")
    assert response.status_code == 200, response.text
    name = response.json()["name"]
    folder = studio.song_dir(name)

    def replace(raw, filename):
        preview = upload_score(client, raw, filename=filename, name=name, preview="true")
        assert preview.status_code == 200, preview.text
        result = client.post("/api/replace-score", json={"name": name, "token": preview.json()["token"]})
        assert result.status_code == 200, result.text

    replace(replacement, "Replacement.dmo")
    assert song_performance(folder) == replacement_overlay
    assert json.loads((folder / "document_source.json").read_text())["pattern"]["vendor"] == "Replacement"
    assert json.loads((folder / "document_studio.json").read_text())["warnings"] == ["Replacement"]

    replace(midi_bytes(4), "Plain.mid")
    assert song_performance(folder) is None
    assert not (folder / "document_source.json").exists()
    assert json.loads((folder / "document_studio.json").read_text())["sourceFilename"] == "Plain.mid"

    # Simulate a snapshot saved by a version that did not copy the two DMO sidecars.
    if legacy_snapshot:
        snapshot = folder / "original_files" / "score"
        state_path = snapshot / "state.json"
        state = json.loads(state_path.read_text())
        for filename in ("document_source.json", "document_studio.json"):
            (snapshot / filename).unlink()
            state["files"].remove(filename)
        state_path.write_text(json.dumps(state))

    restored = client.post("/api/delete-annotated", json={"name": name})
    assert restored.status_code == 200, restored.text
    assert song_performance(folder) == initial_overlay
    assert json.loads((folder / "document_source.json").read_text())["pattern"]["vendor"] == "Initial"
    assert json.loads((folder / "document_studio.json").read_text())["warnings"] == ["Initial"]


def test_import_retries_windows_file_in_use_without_replacing_an_existing_score(client, monkeypatch):
    from scripts import omr_studio_import as imports

    rename = imports.os.rename
    attempts = 0

    def transient_lock(src, dst):
        nonlocal attempts
        if src.name == "song":
            attempts += 1
            if attempts == 1:
                error = PermissionError("temporarily in use")
                error.winerror = 5
                raise error
        return rename(src, dst)

    monkeypatch.setattr(imports.os, "rename", transient_lock)
    imported = upload_score(client, midi_bytes(3))
    assert imported.status_code == 200, imported.text
    assert attempts == 2
    assert upload_score(client, midi_bytes(5)).status_code == 409
    assert attempts == 2


def test_stale_preview_and_busy_song_rejected(client):
    upload_score(client)
    p = upload_score(client, name="Song", preview="true").json()
    ann = studio.song_dir("Song") / "annotated_grid.json"
    ann.write_text(ann.read_text() + " ")
    assert client.post("/api/replace-score", json={"name": "Song", "token": p["token"]}).status_code == 409
    studio.set_status("Song", "processing", 50)
    assert upload_score(client, name="Song", preview="true").status_code == 409
    assert client.post("/api/upload-audio", files={"file": ("x.mp3", b"x")}, data={"name": "Song"}).status_code == 409


def test_failed_commit_rolls_back(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    sdir = studio.song_dir("Song")
    before = {p.name: p.read_bytes() for p in sdir.glob("*.json")}
    p = upload_score(client, midi_bytes(5), name="Song", preview="true").json()
    real = imports.atomic_write
    count = 0

    def fail_second(path, data):
        nonlocal count
        count += 1
        if count == 2:
            raise OSError("test commit failed")
        return real(path, data)

    monkeypatch.setattr(imports, "atomic_write", fail_second)
    r = client.post("/api/replace-score", json={"name": "Song", "token": p["token"]})
    assert r.status_code == 500
    assert {p.name: p.read_bytes() for p in sdir.glob("*.json")} == before


def test_attach_audio_without_transcription(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    before = (studio.song_dir("Song") / "annotated_grid.json").read_bytes()
    monkeypatch.setattr(studio, "run_adt_pipeline", lambda *a: pytest.fail("ADT must not run"))
    monkeypatch.setattr(imports, "convert_audio", lambda data, suffix: b"converted audio")
    sdir = studio.song_dir("Song")
    (sdir / "beats.json").write_text("{}")
    (sdir / "drums.wav").write_bytes(b"stale")
    (sdir / "drum_kit").mkdir()
    (sdir / "drum_kit" / "kick.wav").write_bytes(b"stale")
    r = client.post("/api/upload-audio", files={"file": ("bgm.mp3", b"audio")}, data={"name": "Song"})
    assert r.status_code == 200, r.text
    assert studio.audio_mp3("Song").read_bytes() == b"converted audio"
    assert (sdir / "annotated_grid.json").read_bytes() == before
    assert not (sdir / "beats.json").exists() and not (sdir / "drums.wav").exists()
    assert not (sdir / "drum_kit").exists()


def test_invalid_audio_preserves_everything(client):
    upload_score(client)
    studio.audio_mp3("Song").write_bytes(b"old")
    r = client.post("/api/upload-audio", files={"file": ("bad.mp3", b"invalid")}, data={"name": "Song", "replace": "true"})
    assert r.status_code == 400
    assert studio.audio_mp3("Song").read_bytes() == b"old"
    r = client.post("/api/upload-audio", files={"file": ("x.mp3", b"x")}, data={"name": "Missing"})
    assert r.status_code == 404


@pytest.mark.parametrize("extension", ["musicxml", "xml", "mxl"])
def test_real_musicxml_and_compressed_musicxml(client, extension):
    xml = b'''<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Drums</work-title></work>
    <part-list><score-part id="P1"><part-name>Drums</part-name>
    <score-instrument id="I1"><instrument-name>Kick</instrument-name></score-instrument>
    <midi-instrument id="I1"><midi-channel>10</midi-channel><midi-unpitched>37</midi-unpitched></midi-instrument>
    </score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions>
    <time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign></clef></attributes>
    <direction><sound tempo="110"/></direction><note><unpitched><display-step>F</display-step>
    <display-octave>4</display-octave></unpitched><duration>4</duration><instrument id="I1"/><type>quarter</type></note>
    <note><rest/><duration>12</duration><type>half</type><dot/></note></measure></part></score-partwise>'''
    if extension == "mxl":
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as z:
            z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>')
            z.writestr("score.musicxml", xml)
        xml = stream.getvalue()
    r = upload_score(client, xml, filename="XML." + extension)
    assert r.status_code == 200, r.text
    song = client.get("/api/song?name=XML").json()
    assert song["tempo"]["bpm"] == 110
    assert song["bars"][0]["grid"][studio.DRUMS.index("Kick")][0] != 0


@pytest.mark.parametrize("version,extension", [((3, 0, 0), "gp3"), ((4, 0, 6), "gp4"), ((5, 1, 0), "gp5")])
def test_real_guitarpro_files(client, tmp_path, version, extension):
    import guitarpro as gp
    song = gp.Song()
    track = song.tracks[0]
    track.isPercussionTrack = True
    track.channel.channel = 9
    track.channel.effectChannel = 9
    track.strings = [gp.GuitarString(i + 1, 0) for i in range(7)]
    voice = track.measures[0].voices[0]
    beat = gp.Beat(voice, duration=gp.Duration(value=4), status=gp.BeatStatus.normal)
    beat.notes.append(gp.Note(beat, value=36, string=1, type=gp.NoteType.normal, velocity=95))
    voice.beats = [beat, gp.Beat(voice, duration=gp.Duration(value=2, isDotted=True), status=gp.BeatStatus.rest)]
    path = tmp_path / ("fixture." + extension)
    gp.write(song, str(path), version=version)
    r = upload_score(client, path.read_bytes(), filename="GP." + extension)
    assert r.status_code == 200, r.text
    data = client.get("/api/song?name=GP").json()
    assert data["bars"][0]["grid"][studio.DRUMS.index("Kick")][0] != 0


def test_file_baseline_remains_readable_after_delete_annotation(client):
    upload_score(client, midi_bytes(3))
    assert client.post("/api/delete-annotated", json={"name": "Song"}).status_code == 200
    data = client.get("/api/song?name=Song").json()
    assert data["tempo"]["bpm"] == 120 and data["tempo"]["ts"] == 3
    assert data["total"] == 2


def test_restore_returns_first_score_and_first_attached_audio(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client, midi_bytes(3), filename="Original.mid")
    monkeypatch.setattr(imports, "convert_audio", lambda raw, suffix: raw)
    for index, beats in enumerate([4, 5]):
        audio = b"first audio" if index == 0 else b"replacement audio"
        r = client.post("/api/upload-audio", data={"name": "Original", "replace": "true"},
                        files={"file": ("audio.mp3", audio)})
        assert r.status_code == 200, r.text
        preview = upload_score(client, midi_bytes(beats), name="Original", preview="true").json()
        assert client.post("/api/replace-score", json={"name": "Original", "token": preview["token"]}).status_code == 200
    studio.audio_mp3("Original").with_name("drums.wav").write_bytes(b"stale stem")
    for _ in range(2):
        r = client.post("/api/delete-annotated", json={"name": "Original"})
        assert r.status_code == 200, r.text
        song = client.get("/api/song?name=Original").json()
        assert song["tempo"]["ts"] == 3 and song["cellsPerBar"] == 12
        assert studio.audio_mp3("Original").read_bytes() == b"first audio"
    assert not (studio.song_dir("Original") / "drums.wav").exists()
    assert (studio.song_dir("Original") / "source_score.bin").read_bytes() == midi_bytes(3)


def test_restore_keeps_current_files_on_failure_or_busy(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    preview = upload_score(client, midi_bytes(5), name="Song", preview="true").json()
    client.post("/api/replace-score", json={"name": "Song", "token": preview["token"]})
    sdir = studio.song_dir("Song")
    (sdir / "drums.wav").write_bytes(b"current stem")
    before = {p.name: p.read_bytes() for p in sdir.glob("*.json")}
    studio.set_status("Song", "busy", 50)
    assert client.post("/api/delete-annotated", json={"name": "Song"}).status_code == 409
    studio.JOBS.clear()
    from scripts import omr_studio_original as originals
    real = originals.atomic_write
    count = 0
    def fail_second(path, raw):
        nonlocal count
        count += 1
        if count == 2:
            raise OSError("restore write failed")
        return real(path, raw)
    monkeypatch.setattr(originals, "atomic_write", fail_second)
    assert client.post("/api/delete-annotated", json={"name": "Song"}).status_code == 500
    # job_state.json is pipeline bookkeeping written by set_status, not a restore target.
    assert {p.name: p.read_bytes() for p in sdir.glob("*.json") if p.name != "job_state.json"} == before
    assert (sdir / "drums.wav").read_bytes() == b"current stem"


def test_legacy_restore_uses_earliest_score_and_reports_missing_audio(client):
    import os
    import shutil
    upload_score(client, midi_bytes(3))
    sdir = studio.song_dir("Song")
    for beats in [4, 5]:
        p = upload_score(client, midi_bytes(beats), name="Song", preview="true").json()
        client.post("/api/replace-score", json={"name": "Song", "token": p["token"]})
    backups = sorted((sdir / "score_backups").iterdir(), key=lambda p: p.stat().st_mtime_ns)
    for index, backup in enumerate(backups):
        os.utime(backup, (100 + index, 100 + index))
    shutil.rmtree(sdir / "original_files")
    studio.audio_mp3("Song").write_bytes(b"old overwritten audio")
    studio.write_manifest("Song", audioUpdatedAt=1)
    r = client.post("/api/delete-annotated", json={"name": "Song"})
    assert r.status_code == 200, r.text
    assert r.json()["warnings"] and "原始音频未留存" in r.json()["warnings"][0]
    assert client.get("/api/song?name=Song").json()["tempo"]["ts"] == 3
    assert studio.audio_mp3("Song").read_bytes() == b"old overwritten audio"
    assert client.get("/api/videos").json()["videos"][0]["canRestore"] is True


def test_restore_original_video_without_a_score(client, monkeypatch):
    from scripts import omr_studio_import as imports
    studio.root_video("Video").write_bytes(b"original video")
    monkeypatch.setattr(imports, "convert_audio", lambda *a: b"replacement mp3")
    assert client.post("/api/upload-audio", data={"name": "Video", "replace": "true"},
                       files={"file": ("audio.mp3", b"new")}).status_code == 200
    r = client.post("/api/delete-annotated", json={"name": "Video"})
    assert r.status_code == 200, r.text
    assert r.json()["processed"] is False
    assert studio.root_video("Video").read_bytes() == b"original video"
    assert not studio.audio_mp3("Video").exists()


def test_restore_after_rename_preserves_identity(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client, midi_bytes(3))
    monkeypatch.setattr(imports, "convert_audio", lambda *a: b"first")
    client.post("/api/upload-audio", data={"name": "Song"}, files={"file": ("a.mp3", b"first")})
    p = upload_score(client, midi_bytes(5), name="Song", preview="true").json()
    client.post("/api/replace-score", json={"name": "Song", "token": p["token"]})
    assert client.post("/api/rename", json={"old": "Song", "new": "Renamed"}).status_code == 200
    r = client.post("/api/delete-annotated", json={"name": "Renamed"})
    assert r.status_code == 200, r.text
    song = client.get("/api/song?name=Renamed").json()
    assert song["scoreTitle"] == "Renamed" and song["tempo"]["ts"] == 3
    assert studio.audio_mp3("Renamed").read_bytes() == b"first"
    assert studio.read_manifest("Renamed").get("annotatedGrid") is None


def test_restore_keeps_dotted_song_name(client):
    assert upload_score(client, midi_bytes(3), filename="Song.v1.mid").status_code == 200
    p = upload_score(client, midi_bytes(5), name="Song.v1", preview="true").json()
    client.post("/api/replace-score", json={"name": "Song.v1", "token": p["token"]})
    assert client.post("/api/delete-annotated", json={"name": "Song.v1"}).status_code == 200
    assert client.get("/api/song?name=Song.v1").json()["tempo"]["ts"] == 3


def test_failed_first_audio_does_not_become_original(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    monkeypatch.setattr(imports, "convert_audio", lambda raw, suffix: raw)
    real_manifest = studio.write_manifest
    def fail(*a, **kw):
        raise OSError("manifest failed")
    monkeypatch.setattr(studio, "write_manifest", fail)
    assert client.post("/api/upload-audio", data={"name": "Song"}, files={"file": ("a.mp3", b"failed")}).status_code == 500
    assert not (studio.song_dir("Song") / "original_files/audio/state.json").exists()
    monkeypatch.setattr(studio, "write_manifest", real_manifest)
    client.post("/api/upload-audio", data={"name": "Song"}, files={"file": ("a.mp3", b"successful first")})
    client.post("/api/upload-audio", data={"name": "Song", "replace": "true"}, files={"file": ("a.mp3", b"second")})
    assert client.post("/api/delete-annotated", json={"name": "Song"}).status_code == 200
    assert studio.audio_mp3("Song").read_bytes() == b"successful first"


@pytest.mark.parametrize("beats", [3, 5])
def test_midi_and_gp5_export_current_edits_and_meter(client, beats):
    import guitarpro as gp
    upload_score(client, midi_bytes(beats))
    ann = studio.song_dir("Song") / "annotated_grid.json"
    data = json.loads(ann.read_text())
    data["grid"][studio.DRUMS.index("Snare")][-1] = 13
    data.update(name="Song")
    assert client.post("/api/save", json=data).status_code == 200
    midi_response = client.get("/api/convert?format=mid&name=Song")
    assert midi_response.status_code == 200, midi_response.text
    mid = mido.MidiFile(file=io.BytesIO(midi_response.content))
    tick, notes = 0, []
    for event in mid.tracks[0]:
        tick += event.time
        if event.type == "note_on" and event.velocity:
            notes.append((tick, event.note, event.velocity))
    # The accent sits half a sixteenth before the last bar's end, whatever tick division is used.
    division = mid.ticks_per_beat
    assert (round((2 * beats * 4 - 0.5) * division / 4), 38, 127) in notes
    gp_response = client.get("/api/convert?format=gp5&name=Song")
    assert gp_response.status_code == 200, gp_response.text
    score = gp.parse(io.BytesIO(gp_response.content))
    assert score.measureHeaders[0].timeSignature.numerator == beats
    assert sum(b.duration.time for b in score.tracks[0].measures[0].voices[0].beats) == beats * 960
    assert score.tracks[0].measures[-1].voices[0].beats[-1].notes[0].value == 38


def test_real_gp7_via_shared_alphatab_exporter(client, tmp_path):
    import shutil
    import subprocess
    from scripts.omr_studio_import import CODE_ROOT
    # Use the real imported score and alphaTab GP7 exporter to build a .gp.
    upload_score(client)
    r = client.get("/api/convert?format=gp5&name=Song")
    source = tmp_path / "source.gp5"
    source.write_bytes(r.content)
    target = tmp_path / "source.gp"
    code = '''import * as a from '@coderline/alphatab'; import JSZip from 'jszip'; import fs from 'node:fs';
    const bytes = new Uint8Array(fs.readFileSync(process.argv[1]));
    const score = a.importer.ScoreLoader.loadScoreFromBytes(bytes);
    const bytesOut = new a.exporter.Gp7Exporter().export(score);
    // alphaTab's exporter emits GP5 GM articulation IDs into GP7's indexed
    // custom table. Correct the fixture references to that table's indices.
    const imported = a.importer.ScoreLoader.loadScoreFromBytes(bytesOut);
    const articulations = imported.tracks[0].percussionArticulations;
    const zip = await JSZip.loadAsync(bytesOut);
    const gpif = await zip.file('Content/score.gpif').async('string');
    zip.file('Content/score.gpif', gpif.replace(/<InstrumentArticulation>([0-9]+)<\\/InstrumentArticulation>/g,
      (_, id) => '<InstrumentArticulation>' + articulations.findIndex(a => a.id === Number(id)) + '</InstrumentArticulation>'));
    fs.writeFileSync(process.argv[2], await zip.generateAsync({type: 'uint8array'}));'''
    subprocess.run([shutil.which("node"), "--input-type=module", "-e", code, str(source), str(target)], cwd=CODE_ROOT, check=True, capture_output=True)
    r = upload_score(client, target.read_bytes(), filename="Modern.gp")
    assert r.status_code == 200, r.text
    assert client.get("/api/song?name=Modern").json()["total"] == 2


def test_parser_failures_are_explicit(monkeypatch):
    from scripts import omr_studio_import as imports
    for filename, raw in [("empty.mid", b""), ("private.sib", b"x")]:
        with pytest.raises(imports.ImportFailure):
            imports.parse_score(filename, raw)
    monkeypatch.setattr(imports, "MAX_SCORE_BYTES", 3)
    with pytest.raises(imports.ImportFailure) as err:
        imports.parse_score("large.mid", b"1234")
    assert err.value.status == 413
    monkeypatch.setattr(imports.shutil, "which", lambda _: None)
    with pytest.raises(imports.ImportFailure) as err:
        imports.parse_score("a.mid", b"123")
    assert err.value.status == 503
    monkeypatch.setattr(imports.shutil, "which", lambda _: "bun")
    def timeout(*args, **kwargs):
        raise imports.subprocess.TimeoutExpired("bun", 90)
    monkeypatch.setattr(imports.subprocess, "run", timeout)
    with pytest.raises(imports.ImportFailure) as err:
        imports.parse_score("a.mid", b"123")
    assert err.value.status == 408
    from types import SimpleNamespace
    monkeypatch.setattr(imports.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stdout="bad json"))
    with pytest.raises(imports.ImportFailure) as err:
        imports.parse_score("a.mid", b"123")
    assert err.value.status == 500


@pytest.mark.parametrize("change", [
    {"bars": 0}, {"bpm": float("nan")}, {"timeSignature": [4, 8]},
    {"drums": ["Cowbell"]}, {"grid": [[15] * 16]},
    {"barTuplets": {"2": []}}, {"barBpmOverrides": {"0": 400}},
])
def test_corrupt_candidate_rejected_without_writes(client, change):
    from scripts.omr_studio_import import ImportFailure, score_payload
    pattern = {"bars": 1, "bpm": 120, "timeSignature": [4, 4], "drums": ["Kick"], "grid": [[1] * 16]}
    pattern.update(change)
    with pytest.raises(ImportFailure):
        score_payload(studio, {"pattern": pattern}, "Bad")
    assert not studio.song_dir("Bad").exists()


def test_audio_manifest_failure_restores_original(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    studio.audio_mp3("Song").write_bytes(b"old")
    monkeypatch.setattr(imports, "convert_audio", lambda *a: b"new")
    old = (studio.song_dir("Song") / "omr_manifest.json").read_bytes()
    def fail_manifest(*args, **kwargs):
        raise OSError("test manifest failure")
    monkeypatch.setattr(studio, "write_manifest", fail_manifest)
    r = client.post("/api/upload-audio", files={"file": ("a.mp3", b"x")}, data={"name": "Song", "replace": "true"})
    assert r.status_code == 500
    assert studio.audio_mp3("Song").read_bytes() == b"old"
    assert (studio.song_dir("Song") / "omr_manifest.json").read_bytes() == old


def test_current_export_expands_rolls_and_exact_tuplet_slots(client):
    from studio_score_export import load_score, notes_in_bar
    upload_score(client)
    sdir = studio.song_dir("Song")
    ann = sdir / "annotated_grid.json"
    data = json.loads(ann.read_text())
    snare = studio.DRUMS.index("Snare")
    data["grid"][snare][:16] = [14, 0, 2] + [0] * 13
    data["bars"][1]["tuplets"] = [{"start": 8, "len": 4, "count": 3,
                                  "hits": [{"slot": 2, "drums": {"Snare": 3}}]}]
    ann.write_text(json.dumps(data))
    loaded, bpm, ts, cpb = load_score(sdir)
    notes = list(notes_in_bar(loaded, 0, cpb))
    assert [(c, kind) for c, drum, kind, grace in notes if drum == "Snare"] == [
        (0, 1), (0.5, 1), (1, 1), (1.5, 1), (2, 2)]
    assert (8 + 8 / 3, "Snare", 3, False) in list(notes_in_bar(loaded, 1, cpb))
    ann.unlink()
    assert load_score(sdir)[0]["grid"] != loaded["grid"]


def test_zip_embedded_audio_only_applies_to_new_song(client, monkeypatch):
    from scripts import omr_studio_import as imports
    import base64
    monkeypatch.setattr(imports, "convert_audio", lambda raw, suffix: b"validated " + raw)
    pattern = {"id": "fixture", "name": "Archive", "bpm": 120, "timeSignature": [4, 4],
               "bars": 1, "grid": [[1] + [0] * 15], "drums": ["Kick"], "createdAt": 1, "updatedAt": 1}
    backup = {"version": "1.0.0", "exportedAt": 1, "pattern": pattern,
              "bgmFile": {"id": "bgm", "name": "audio.mp3", "size": 5, "type": "audio/mpeg",
                          "data": base64.b64encode(b"audio").decode(), "byteLength": 5},
              "bgmConfig": {"offsetMs": -650, "volumePct": 50}}
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as z:
        z.writestr("pattern.json", json.dumps(backup))
    raw = stream.getvalue()
    assert upload_score(client, raw, filename="Archive.zip").status_code == 200
    assert studio.audio_mp3("Archive").read_bytes() == b"validated audio"
    assert studio.get_tempo("Archive")["offsetMs"] == -650
    studio.audio_mp3("Archive").write_bytes(b"keep")
    p = upload_score(client, raw, filename="Archive.zip", name="Archive", preview="true").json()
    assert client.post("/api/replace-score", json={"name": "Archive", "token": p["token"]}).status_code == 200
    assert studio.audio_mp3("Archive").read_bytes() == b"keep"


def test_expired_preview_and_audio_limits(client, monkeypatch):
    from scripts import omr_studio_import as imports
    upload_score(client)
    p = upload_score(client, name="Song", preview="true").json()
    imports.PENDING[p["token"]]["expires"] = 0
    assert client.post("/api/replace-score", json={"name": "Song", "token": p["token"]}).status_code == 409
    monkeypatch.setattr(imports, "MAX_AUDIO_BYTES", 2)
    with pytest.raises(imports.ImportFailure) as err:
        imports.convert_audio(b"abc", ".mp3")
    assert err.value.status == 413
    with pytest.raises(imports.ImportFailure):
        imports.convert_audio(b"", ".mp3")


def test_zip_overlays_keep_rest_bars_and_nonstandard_meter(client):
    drums = ["Kick", "Snare"]
    pattern = {"id": "fixture", "name": "Zip", "bpm": 130, "timeSignature": [5, 4],
               "bars": 3, "grid": [[0] * 60 for _ in drums], "drums": drums,
               "createdAt": 1, "updatedAt": 1,
               "barTuplets": {"1": [{"start": 16, "len": 4, "count": 3,
                                      "hits": [{"slot": 2, "drums": {"Snare": 3}}]}]},
               "dynamics": [{"start": 36, "len": 4, "mode": "cresc", "rows": ["Snare"]}]}
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as z:
        z.writestr("pattern.json", json.dumps({"version": "1.0.0", "exportedAt": 1, "pattern": pattern}))
    r = upload_score(client, stream.getvalue(), filename="Zip.zip")
    assert r.status_code == 200, r.text
    song = client.get("/api/song?name=Zip").json()
    assert song["total"] == 3
    assert song["bars"][1]["tuplets"][0]["start"] == 16
    grid, total = studio.load_grid("Zip")
    out, _ = studio.build_zip("Zip", grid, total)
    with zipfile.ZipFile(out) as z:
        back = json.loads(z.read("pattern.json"))["pattern"]
    assert back["barTuplets"] == pattern["barTuplets"] and back["dynamics"] == pattern["dynamics"]


def test_api_export_returns_download_url_without_name_error(client):
    import urllib.parse
    name = "Song 1"
    r_up = upload_score(client, midi_bytes(4), filename=f"{name}.mid")
    assert r_up.status_code == 200, r_up.text
    ann = studio.song_dir(name) / "annotated_grid.json"
    data = json.loads(ann.read_text(encoding="utf-8"))
    data["name"] = name
    r = client.post("/api/export", json=data)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True
    assert body["path"] and (studio.ROOT / body["path"]).is_file()
    assert body["download"] == "/api/document?name=" + urllib.parse.quote(name, safe="")


def test_adt_padding_and_load_grid_sanitize_non_int_cells_so_save_succeeds(client):
    padded = studio._pad_grid_to_drums([[1, 0], ["", None]])
    assert len(padded) == len(studio.DRUMS)
    assert all(type(cell) is int and 0 <= cell <= 14 for row in padded for cell in row)

    name = "BrokenChina"
    sdir = studio.song_dir(name)
    sdir.mkdir(parents=True, exist_ok=True)
    bad_grid = [[0] * 32 for _ in range(len(studio.DRUMS) - 1)] + [[""] * 32]
    (sdir / "omr_grid.json").write_text(
        json.dumps({"grid": bad_grid, "total": 2, "drums": studio.DRUMS, "source": "adt"}),
        encoding="utf-8",
    )
    loaded_grid, total = studio.load_grid(name)
    assert total == 2
    assert all(type(cell) is int and cell == 0 for cell in loaded_grid[-1])

    song_res = client.get(f"/api/song?name={name}")
    assert song_res.status_code == 200
    payload = song_res.json()
    save_grid = [
        [payload["bars"][bi]["grid"][di][c] for bi in range(payload["total"]) for c in range(payload["cellsPerBar"])]
        for di in range(len(payload["drums"]))
    ]
    assert all(type(v) is int for row in save_grid for v in row)
    save_res = client.post("/api/save", json={"name": name, "grid": save_grid, "total": payload["total"]})
    assert save_res.status_code == 200, save_res.text


def test_videos_listing_ignores_temporary_download_fragments(client):
    music = studio.ROOT / "music"
    music.mkdir(parents=True, exist_ok=True)
    (music / "RealSong.mp4").write_bytes(b"real")
    (music / "RealSong.v.mp4").write_bytes(b"temp-video")
    (music / "RealSong.f137.mp4").write_bytes(b"temp-dash")
    (music / "RealSong.part.mp4").write_bytes(b"temp-part")
    names = [item["name"] for item in client.get("/api/videos").json()["videos"]]
    assert names == ["RealSong"]


def test_pdf_upload_renders_pages_routes_omr_and_rejects_adt(client, monkeypatch):
    from pypdf import PdfWriter

    pdf_buf = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    writer.write(pdf_buf)
    pdf_raw = pdf_buf.getvalue()

    frames_dir = studio.ROOT / ".cache" / "omr" / "PdfChart" / "frames"
    tmp_pdf = studio.ROOT / "sample.pdf"
    tmp_pdf.write_bytes(pdf_raw)
    rendered = studio.render_pdf_pages(tmp_pdf, frames_dir)
    assert len(rendered) == 1
    assert rendered[0].name == "f0001.png" and rendered[0].is_file()

    assert client.post("/api/upload", data={"route": "adt"}, files={"file": ("PdfChart.pdf", pdf_raw, "application/pdf")}).status_code == 400

    called = []
    monkeypatch.setattr(studio, "run_pdf_omr_pipeline", lambda name, pdf_path: called.append((name, str(pdf_path))))
    r = client.post("/api/upload", data={"route": "auto"}, files={"file": ("PdfChart.pdf", pdf_raw, "application/pdf")})
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True, "name": "PdfChart", "route": "omr"}
    assert len(called) == 1 and called[0][0] == "PdfChart"


def test_atomic_write_retries_transient_windows_errors_and_manifest_uses_it(tmp_path, monkeypatch):
    import os
    from scripts import omr_studio_import as imports

    target = tmp_path / "score.json"
    real_replace = os.replace
    sleeps = []
    monkeypatch.setattr(imports.time, "sleep", lambda d: sleeps.append(d))

    for winerr in (5, 32):
        attempts = 0
        sleeps.clear()

        def flaky_replace(src, dst, _err=winerr):
            nonlocal attempts
            attempts += 1
            if attempts < 3:
                exc = PermissionError("access denied")
                exc.winerror = _err
                raise exc
            return real_replace(src, dst)

        monkeypatch.setattr(imports.os, "replace", flaky_replace)
        imports.atomic_write(target, f"ok-{winerr}".encode())
        assert attempts == 3
        assert len(sleeps) == 2
        assert target.read_bytes() == f"ok-{winerr}".encode()
        assert list(tmp_path.glob(".import-*")) == []

    # Non-transient PermissionError fails immediately without retrying and removes temp file.
    attempts = 0
    sleeps.clear()

    def permanent_replace(src, dst):
        nonlocal attempts
        attempts += 1
        raise PermissionError("permanent")

    monkeypatch.setattr(imports.os, "replace", permanent_replace)
    with pytest.raises(PermissionError, match="permanent"):
        imports.atomic_write(target, b"nope")
    assert attempts == 1
    assert sleeps == []
    assert list(tmp_path.glob(".import-*")) == []

    # write_manifest routes through atomic_write so transient WinError 5 is retried safely.
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    attempts = 0

    def manifest_flaky(src, dst):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            exc = PermissionError("manifest locked")
            exc.winerror = 5
            raise exc
        return real_replace(src, dst)

    monkeypatch.setattr(imports.os, "replace", manifest_flaky)
    studio.write_manifest("RetrySong", reviewStatus="in_review")
    assert attempts == 2
    assert json.loads((studio.song_dir("RetrySong") / "omr_manifest.json").read_text(encoding="utf-8"))["reviewStatus"] == "in_review"
    assert list(studio.song_dir("RetrySong").glob(".import-*")) == []
