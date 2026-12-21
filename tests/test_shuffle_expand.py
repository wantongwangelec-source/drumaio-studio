"""Tests for lossless shuffle-8 -> barTuplets compatibility expansion and endpoints."""
from fractions import Fraction
import json
from pathlib import Path
import sys
import zipfile

from fastapi.testclient import TestClient
import mido
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from scripts import omr_studio as studio
from scripts.document import read_document
from scripts.score_formats import events_in_bar, export_score
from scripts.studio import lan_share
from scripts.studio.shuffle_expand import expand_shuffle_backup, expand_shuffle_score
from scripts.studio_score_export import load_score


def _blank_grid(bars=1, cpb=16):
    return [[0] * (bars * cpb) for _ in studio.DRUMS]


def _midi_note_ticks(path):
    mid = mido.MidiFile(str(path))
    events = []
    tick = 0
    for msg in mid.tracks[0]:
        tick += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            # Normalize to exact quarter-note Fraction using ticks_per_beat
            events.append((Fraction(tick, mid.ticks_per_beat), msg.note, msg.velocity))
    return sorted(events)


def _save_score(tmp_path, monkeypatch, name, data):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    sdir = tmp_path / "music" / name
    sdir.mkdir(parents=True, exist_ok=True)
    path = sdir / "annotated_grid.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


def test_expand_shuffle_3_6_12_roll_grace_sticking_exact_equivalence(tmp_path, monkeypatch):
    grid = _blank_grid(bars=2, cpb=16)
    idx = studio.DRUMS.index
    # Bar 0, Beat 0 (0..3): downbeat only -> stays straight, no tuplet
    grid[idx("Kick")][0] = 1
    grid[idx("Crash 1")][0] = 10
    # Bar 0, Beat 1 (4..7): cells 0 & 2 only (plus flam on cell 2) -> count=3 triplet
    grid[idx("Hi-Hat Closed")][4] = 1
    grid[idx("Hi-Hat Closed")][6] = 1
    grid[idx("Snare")][6] = 3  # grace/flam
    # Bar 0, Beat 2 (8..11): cell 1 & 3 + first-half 32nd on cell 0 -> count=6 sextuplet
    grid[idx("Hi-Hat Closed")][8] = 4  # double 32nd: 0 and 1/6
    grid[idx("Snare")][9] = 2          # ghost at 1/3
    grid[idx("Kick")][11] = 10         # accent at 5/6
    # Bar 0, Beat 3 (12..15): double 32nd on cell 2 (2/3 and 3/4) -> count=12 duodecuplet
    grid[idx("Snare")][14] = 4         # 2/3 and 2/3 + 1/12 = 3/4 -> lcm(3, 4) = 12
    grid[idx("Hi-Hat Closed")][12] = 1
    # Cross-beat roll: Bar 1 Beat 0 cell 3 (19) through Beat 1 cell 1 (21)
    grid[idx("Snare")][16 + 3] = 14
    grid[idx("Snare")][16 + 5] = 1     # stops roll at cell 5

    data = {
        "total": 2,
        "grid": grid,
        "drums": list(studio.DRUMS),
        "cellsPerBar": 16,
        "ts": 4,
        "timeSignature": [4, 4],
        "bpm": 96,
        "source": "score",
        "grooveFeel": "shuffle-8",
        "bars": [
            {"sticking": {"Hi-Hat Closed:4": "R", "Hi-Hat Closed:6": "L", "Hi-Hat Closed:8": "RL", "Snare:9": "l"}},
            {},
        ],
        "dynamics": [{"start": 4, "len": 4, "mode": "cresc"}],
    }
    _save_score(tmp_path, monkeypatch, "ComplexShuffle", data)
    loaded, bpm, ts, cpb = load_score(studio.song_dir("ComplexShuffle"))

    expanded = expand_shuffle_score(loaded, cpb)
    assert expanded["grooveFeel"] == "straight"
    assert expanded["dynamics"] == data["dynamics"]
    # Source dict is untouched
    assert loaded["grooveFeel"] == "shuffle-8"
    assert loaded["grid"][idx("Hi-Hat Closed")][6] == 1

    # Bar 0 tuplets use minimal exact count: beat 0 straight, beat 1=3, beat 2=6, beat 3=12
    bar0_tups = expanded["bars"][0]["tuplets"]
    assert [(t["start"], t["len"], t["count"]) for t in bar0_tups] == [
        (4, 4, 3),
        (8, 4, 6),
        (12, 4, 12),
    ]
    # Beat 0 kept on straight grid
    assert expanded["grid"][idx("Kick")][0] == 1
    assert expanded["grid"][idx("Crash 1")][0] == 10
    # Grace/flam preserved on beat 1 slot 2
    beat1_slot2 = next(h for h in bar0_tups[0]["hits"] if h["slot"] == 2)
    assert beat1_slot2["drums"]["Snare"] == 1
    assert beat1_slot2["graceDrums"] == ["Snare"]
    # Sticking preserved on hits
    beat1_slot0 = next(h for h in bar0_tups[0]["hits"] if h["slot"] == 0)
    assert beat1_slot0["sticking"] == {"Hi-Hat Closed": "R"}
    assert beat1_slot2["sticking"] == {"Hi-Hat Closed": "L"}
    beat2_slot0 = next(h for h in bar0_tups[1]["hits"] if h["slot"] == 0)
    beat2_slot1 = next(h for h in bar0_tups[1]["hits"] if h["slot"] == 1)
    beat2_slot2 = next(h for h in bar0_tups[1]["hits"] if h["slot"] == 2)
    assert beat2_slot0["sticking"] == {"Hi-Hat Closed": "R"}
    assert beat2_slot1["sticking"] == {"Hi-Hat Closed": "L"}
    assert beat2_slot2["sticking"] == {"Snare": "l"}
    assert not expanded["bars"][0].get("sticking")

    # Covered straight grid cells are empty
    for di in range(len(studio.DRUMS)):
        assert all(v == 0 for v in expanded["grid"][di][4:16])

    # Exact Fraction attack equivalence across BOTH bars (including cross-beat roll)
    for bi in range(2):
        assert events_in_bar(expanded, bi, cpb) == events_in_bar(loaded, bi, cpb)


def test_expand_shuffle_7_8_half_beat_and_refuses_barline_overflow():
    grid = _blank_grid(bars=1, cpb=14)
    idx = studio.DRUMS.index
    grid[idx("Hi-Hat Closed")][12] = 4  # 3.0 and 3 + 1/6 inside 7/8 trailing half-beat
    grid[idx("Snare")][13] = 1          # 3 + 1/3 inside 7/8 trailing half-beat
    data = {
        "total": 1,
        "grid": grid,
        "drums": list(studio.DRUMS),
        "cellsPerBar": 14,
        "ts": 7,
        "timeSignature": [7, 8],
        "meters": [[7, 8]],
        "bpm": 100,
        "grooveFeel": "shuffle-8",
        "bars": [{}],
    }
    expanded = expand_shuffle_score(data, 14)
    assert [(t["start"], t["len"], t["count"]) for t in expanded["bars"][0]["tuplets"]] == [(12, 2, 3)]
    assert events_in_bar(expanded, 0, 14) == events_in_bar(data, 0, 14)

    # Second 32nd on cell 13 hits q = 3 + 1/3 + 1/6 = 7/2 (barline) -> must refuse
    bad_grid = _blank_grid(bars=1, cpb=14)
    bad_grid[idx("Snare")][13] = 6
    bad = {**data, "grid": bad_grid}
    with pytest.raises(ValueError, match="barline|小节线"):
        expand_shuffle_score(bad, 14)


def test_expand_shuffle_refuses_techniques_and_overlapping_tuplets():
    idx = studio.DRUMS.index
    # Technique on non-downbeat cell -> refuse
    tech_grid = _blank_grid(bars=1, cpb=16)
    tech_grid[idx("Snare")][2] = 1
    tech_data = {
        "total": 1,
        "grid": tech_grid,
        "drums": list(studio.DRUMS),
        "cellsPerBar": 16,
        "ts": 4,
        "timeSignature": [4, 4],
        "meters": [[4, 4]],
        "bpm": 100,
        "grooveFeel": "shuffle-8",
        "bars": [{"cellTechniques": {"Snare:2": "snare-rimshot"}}],
    }
    with pytest.raises(ValueError, match="technique|技法"):
        expand_shuffle_score(tech_data, 16)

    # Technique on downbeat-only beat (not expanded) -> allowed and preserved
    ok_grid = _blank_grid(bars=1, cpb=16)
    ok_grid[idx("Snare")][0] = 1
    ok_data = {
        **tech_data,
        "grid": ok_grid,
        "bars": [{"cellTechniques": {"Snare:0": "snare-rimshot"}}],
    }
    expanded_ok = expand_shuffle_score(ok_data, 16)
    assert expanded_ok["bars"][0]["cellTechniques"] == {"Snare:0": "snare-rimshot"}

    # Overlapping existing tuplet on shifted beat -> refuse
    ov_grid = _blank_grid(bars=1, cpb=16)
    ov_grid[idx("Kick")][2] = 1
    ov_data = {
        **tech_data,
        "grid": ov_grid,
        "bars": [{"tuplets": [{"start": 0, "len": 4, "count": 5, "rows": ["Snare"], "hits": [{"slot": 0, "drums": {"Snare": 1}}]}]}],
    }
    with pytest.raises(ValueError, match="tuplet|连音"):
        expand_shuffle_score(ov_data, 16)


def test_compat_export_dmo_zip_midi_gp5_and_lan_leave_source_untouched(tmp_path, monkeypatch):
    idx = studio.DRUMS.index
    grid = _blank_grid(bars=1, cpb=16)
    grid[idx("Kick")][0] = 1
    grid[idx("Hi-Hat Closed")][0] = 1
    grid[idx("Hi-Hat Closed")][2] = 1
    grid[idx("Snare")][4] = 1
    grid[idx("Hi-Hat Closed")][4] = 1
    grid[idx("Hi-Hat Closed")][6] = 1
    data = {
        "total": 1,
        "grid": grid,
        "drums": list(studio.DRUMS),
        "cellsPerBar": 16,
        "ts": 4,
        "timeSignature": [4, 4],
        "bpm": 88,
        "source": "score",
        "grooveFeel": "shuffle-8",
        "bars": [{}],
    }
    ann = _save_score(tmp_path, monkeypatch, "CompatSong", data)
    before_bytes = ann.read_bytes()

    # Standard lossy export still refuses shuffle-8
    with pytest.raises(ValueError, match="Shuffle|DMO"):
        export_score(studio, "CompatSong", "musicxml")

    # Compat DMO uses a separate filename and drops grooveFeel while adding 3-tuplets
    compat_dmo = export_score(studio, "CompatSong", "dmo", expand_shuffle=True)
    assert compat_dmo.name == "CompatSong.compat.dmo"
    backup, studio_meta = read_document(compat_dmo.read_bytes(), True)
    assert "grooveFeel" not in backup["pattern"]
    assert [(t["start"], t["len"], t["count"]) for t in backup["pattern"]["barTuplets"]["0"]] == [
        (0, 4, 3),
        (4, 4, 3),
    ]
    assert studio_meta["score"]["grooveFeel"] == "straight"
    assert backup["pattern"]["drums"]  # valid pattern

    # Compat ZIP matches Drummer pattern format
    compat_zip = export_score(studio, "CompatSong", "zip", expand_shuffle=True)
    assert compat_zip.name == "CompatSong.compat.zip"
    with zipfile.ZipFile(compat_zip) as zf:
        pat = json.loads(zf.read("pattern.json"))["pattern"]
    assert "grooveFeel" not in pat
    assert len(pat["barTuplets"]["0"]) == 2

    # Compat MIDI has identical exact note ticks to native shuffle-8 MIDI
    native_mid = export_score(studio, "CompatSong", "mid")
    compat_mid = export_score(studio, "CompatSong", "mid", expand_shuffle=True)
    assert _midi_note_ticks(compat_mid) == _midi_note_ticks(native_mid)

    # Compat MusicXML & GP5 now succeed with explicit expansion
    assert export_score(studio, "CompatSong", "musicxml", expand_shuffle=True).exists()
    assert export_score(studio, "CompatSong", "gp5", expand_shuffle=True).exists()

    # Source file is completely unchanged
    assert ann.read_bytes() == before_bytes
    assert not (studio.song_dir("CompatSong") / "CompatSong.dmo").exists()

    # HTTP routes: /api/convert?expandShuffle=1, /api/export-file, /api/lan/broadcast/start
    client = TestClient(studio.app, base_url="http://127.0.0.1")
    r_conv = client.get("/api/convert?name=CompatSong&format=musicxml&expandShuffle=1")
    assert r_conv.status_code == 200
    assert "CompatSong.compat.musicxml" in r_conv.headers.get("content-disposition", "")

    r_exp = client.post("/api/export-file", json={"name": "CompatSong", "format": "zip", "expandShuffle": True})
    assert r_exp.status_code == 200 and r_exp.json()["ok"] is True

    # LAN broadcast with expand_shuffle=True builds compat zip copy without touching source
    seen_zip = {}
    def fake_run_job(self, job_id, song_name, zip_copy, *args):
        with zipfile.ZipFile(zip_copy) as zf:
            seen_zip["pattern"] = json.loads(zf.read("pattern.json"))["pattern"]
        zip_copy.unlink(missing_ok=True)
        with self._lock:
            self._jobs[job_id]["state"] = "done"

    monkeypatch.setattr(lan_share.LanBroadcaster, "_run_job", fake_run_job)
    r_lan = client.post("/api/lan/broadcast/start", json={"name": "CompatSong", "expandShuffle": True})
    assert r_lan.status_code == 200
    # Wait briefly for daemon thread
    import time
    for _ in range(50):
        if "pattern" in seen_zip:
            break
        time.sleep(0.02)
    assert "grooveFeel" not in seen_zip["pattern"]
    assert len(seen_zip["pattern"]["barTuplets"]["0"]) == 2
    assert ann.read_bytes() == before_bytes


def test_expand_shuffle_backup_straight_is_noop():
    backup = {
        "version": "1.0.0",
        "pattern": {
            "name": "Straight",
            "bars": 1,
            "timeSignature": [4, 4],
            "drums": ["Kick"],
            "grid": [[1] + [0] * 15],
        },
    }
    out = expand_shuffle_backup(backup)
    assert out == backup
    assert out is not backup


def test_omr_export_and_compat_zip_preserve_saved_manual_offset(tmp_path, monkeypatch):
    """OMR songs with saved manual offsetMs must NOT fall back to _auto_offset_ms on export/LAN share."""
    name = "OmrOffsetSong"
    grid = _blank_grid(bars=1, cpb=16)
    grid[studio.DRUMS.index("Kick")][0] = 1
    grid[studio.DRUMS.index("Hi-Hat Closed")][0] = 1
    grid[studio.DRUMS.index("Hi-Hat Closed")][2] = 1
    data = {
        "total": 1,
        "grid": grid,
        "drums": list(studio.DRUMS),
        "cellsPerBar": 16,
        "ts": 4,
        "timeSignature": [4, 4],
        "bpm": 145.0,
        "offsetMs": -3415,
        "grooveFeel": "shuffle-8",
        "bars": [{}],
    }
    ann = _save_score(tmp_path, monkeypatch, name, data)
    sdir = ann.parent
    (sdir / "omr_grid.json").write_text(json.dumps({**data, "source": "omr"}), encoding="utf-8")
    (sdir / "beats.json").write_text(json.dumps({"source": "librosa+header", "bpm": 145, "first_downbeat_ms": 7616, "time_signature_numerator": 4}), encoding="utf-8")
    (sdir / f"{name}.audio.mp3").write_bytes(b"ID3fake")

    monkeypatch.setattr(studio, "_auto_offset_ms", lambda *_args, **_kwargs: -4253)

    dmo_path = export_score(studio, name, "dmo")
    dmo_backup, _ = read_document(dmo_path.read_bytes(), True)
    assert dmo_backup["bgmConfig"]["offsetMs"] == -3415

    compat_zip = export_score(studio, name, "zip", expand_shuffle=True)
    with zipfile.ZipFile(compat_zip) as zf:
        compat_backup = json.loads(zf.read("pattern.json"))
    assert compat_backup["bgmConfig"]["offsetMs"] == -3415
    assert "grooveFeel" not in compat_backup["pattern"]

    # Also verify direct build_zip(name, grid, total) without offset_override honors manual offset
    direct_zip, info = studio.build_zip(name, grid, 1)
    assert info["offsetMs"] == -3415
    direct_backup, _ = read_document(direct_zip.read_bytes(), True)
    assert direct_backup["bgmConfig"]["offsetMs"] == -3415
