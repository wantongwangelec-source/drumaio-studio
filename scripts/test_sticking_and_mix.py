"""Tests for Drumaio 1.8.7 sticking roundtrip, bundled rhythm packs sticking, and drumMix backup."""
import json
from pathlib import Path
import pytest

from scripts import omr_studio as studio
from scripts.omr_studio_import import score_payload, ImportFailure
from scripts.studio import library_backup, rhythm_packs
from scripts.studio.sticking import hand_mask, split_sticking, validate_local_sticking


def test_sticking_validation_rules():
    drums = list(studio.DRUMS)
    snare = drums.index("Snare")
    hhc = drums.index("Hi-Hat Closed")
    kick = drums.index("Kick")
    grid = [[0] * 16 for _ in drums]
    grid[snare][0] = 1   # normal
    grid[snare][2] = 4   # double 32nd
    grid[snare][4] = 6   # second 32nd
    grid[hhc][0] = 1
    grid[kick][0] = 1

    assert hand_mask(1, "R") == "R"
    assert hand_mask(4, "Rl") == "Rl"
    assert hand_mask(6, "-L") == "-L"
    assert hand_mask(0, "R") == ""

    parsed = split_sticking(
        {"Snare:0": "R", "Snare:2": "Rl", "Snare:4": "-L"},
        grid, drums, 16, [16], [{}],
    )
    assert parsed == [{"Snare:0": "R", "Snare:2": "Rl", "Snare:4": "-L"}]

    with pytest.raises(ValueError, match="Kick"):
        split_sticking({"Kick:0": "R"}, grid, drums, 16, [16], [{}])

    with pytest.raises(ValueError, match="hihat-pedal"):
        split_sticking(
            {"Hi-Hat Closed:0": "R"},
            grid, drums, 16, [16], [{"Hi-Hat Closed:0": "hihat-pedal"}],
        )

    with pytest.raises(ValueError):
        validate_local_sticking({"Snare:8": "R"}, grid, drums, 0, 16, 16)


def test_rhythm_packs_carry_drummer_187_sticking_and_trim_preview():
    pack_file = Path(__file__).resolve().parent / "studio" / "rhythm_packs.json"
    data = json.loads(pack_file.read_text(encoding="utf-8"))
    sticking_ids = [
        rid for rid, p in data["patterns"].items()
        if p.get("sticking")
    ]
    assert len(sticking_ids) >= 85
    # Open timing exercises (ch01/ch02) intentionally leave sticking unforced (Drummer parity)
    assert not data["patterns"]["rhythm-foundations:ch01-01"].get("sticking")
    assert not data["patterns"]["rhythm-foundations:ch02-01"].get("sticking")

    sample_id = next(rid for rid in sticking_ids if data["patterns"][rid]["bars"] >= 1)
    full = rhythm_packs.pattern(sample_id, "en", preview=False)
    assert full.get("sticking")
    doc = score_payload(studio, {"format": "rhythm-pack", "pattern": full}, full["name"])
    assert any(bar.get("sticking") for bar in doc["bars"])

    prev = rhythm_packs.pattern(sample_id, "en", preview=True)
    assert prev["bars"] == 1
    prev_doc = score_payload(studio, {"format": "rhythm-pack", "pattern": prev}, prev["name"])
    assert len(prev_doc["bars"]) == 1


def test_sticking_roundtrips_through_save_load_and_export(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "USER_SOUND_DIR", tmp_path / "sounds")
    (tmp_path / "music").mkdir()
    (tmp_path / "sounds").mkdir()

    drums = list(studio.DRUMS)
    snare = drums.index("Snare")
    grid = [[0] * 32 for _ in drums]
    grid[snare][0] = 1
    grid[snare][16] = 4  # bar 2 double 32nd

    bars = [
        {
            "imgBar": 0, "mr": 0, "ins": False,
            "cellTechniques": {},
            "sticking": {"Snare:0": "R"},
            "tuplets": [{
                "start": 4, "len": 4, "count": 3, "rows": ["Snare"],
                "hits": [
                    {"slot": 0, "drums": {"Snare": 1}, "sticking": {"Snare": "R"}},
                    {"slot": 1, "drums": {"Snare": 1}, "sticking": {"Snare": "L"}},
                    {"slot": 2, "drums": {"Snare": 1}, "sticking": {"Snare": "r"}},
                ],
            }],
        },
        {
            "imgBar": 0, "mr": 0, "ins": False,
            "cellTechniques": {},
            "sticking": {"Snare:0": "RL"},
        },
    ]
    studio._write_annotated("sticking-demo", grid, 2, bpm=100, offsetMs=0, ts=4, bars=bars)

    loaded = studio.song("sticking-demo")
    assert loaded["bars"][0]["sticking"] == {"Snare:0": "R"}
    assert loaded["bars"][1]["sticking"] == {"Snare:0": "RL"}
    assert loaded["bars"][0]["tuplets"][0]["hits"][2]["sticking"] == {"Snare": "r"}

    import zipfile
    zip_path, _ = studio.build_zip("sticking-demo", grid, 2, bpm_override=100, offset_override=0)
    with zipfile.ZipFile(zip_path) as zf:
        exported = json.loads(zf.read("pattern.json"))["pattern"]
    assert exported["sticking"] == {"Snare:0": "R", "Snare:16": "RL"}
    assert exported["barTuplets"]["0"][0]["hits"][2]["sticking"] == {"Snare": "r"}


def test_library_backup_preserves_drum_mix_and_note_cursor_step(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "USER_SOUND_DIR", tmp_path / "sounds")
    (tmp_path / "music").mkdir()
    (tmp_path / "sounds").mkdir()

    out = tmp_path / "library.zip"
    prefs = {
        "cursorStep": "note",
        "drumMix": {"Kick": {"volume": 150, "color": 3}},
        "untrustedSecret": "drop-me",
    }
    library_backup.build_backup(studio, out, preferences=prefs)
    with out.open("rb") as fh:
        summary = library_backup.restore_backup(studio, fh, preview=True)
    assert summary["preferences"]["cursorStep"] == "note"
    assert summary["preferences"]["drumMix"] == {"Kick": {"volume": 150, "color": 3}}
    assert "untrustedSecret" not in summary["preferences"]


def test_tuplet_grace_drums_roundtrip_validation_and_rhythm_pack_sync(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "USER_SOUND_DIR", tmp_path / "sounds")
    (tmp_path / "music").mkdir()
    (tmp_path / "sounds").mkdir()

    # Bundled rhythm packs include Drummer's tuplet graceDrums flams (ex03-01, ex03-05) & dynamic sticking
    flam_accent = rhythm_packs.pattern("exam-rudiments-etudes:ex03-01", "en", preview=False)
    assert flam_accent["barTuplets"]["0"][0]["hits"][0]["graceDrums"] == ["Snare"]
    assert flam_accent["barTuplets"]["0"][0]["hits"][1]["sticking"] == {"Snare": "l"}

    swiss = rhythm_packs.pattern("exam-rudiments-etudes:ex03-05", "en", preview=False)
    assert swiss["barTuplets"]["0"][0]["hits"][0]["graceDrums"] == ["Snare"]
    assert "Kit" in swiss["name"]

    # Roundtrip graceDrums through Studio save/load/DMO ZIP export
    doc = score_payload(studio, {"format": "rhythm-pack", "pattern": flam_accent}, flam_accent["name"])
    studio._write_annotated(
        "flam-tuplet",
        doc["grid"],
        len(doc["bars"]),
        bpm=doc["bpm"],
        offsetMs=0,
        ts=4,
        bars=doc["bars"],
    )
    loaded = studio.song("flam-tuplet")
    assert loaded["bars"][0]["tuplets"][0]["hits"][0]["graceDrums"] == ["Snare"]

    import zipfile
    zip_path, _ = studio.build_zip("flam-tuplet", doc["grid"], len(doc["bars"]), bpm_override=doc["bpm"], offset_override=0)
    with zipfile.ZipFile(zip_path) as zf:
        exported = json.loads(zf.read("pattern.json"))["pattern"]
    assert exported["barTuplets"]["0"][0]["hits"][0]["graceDrums"] == ["Snare"]

    # Invalid graceDrums (drum not at state 1 or duplicate) must be rejected
    from scripts.studio.notation_data import normalize_tuplet_beats
    with pytest.raises(ValueError, match="graceDrums"):
        normalize_tuplet_beats([{
            "start": 0, "len": 4, "count": 3,
            "hits": [{"slot": 0, "drums": {"Snare": 2}, "graceDrums": ["Snare"]}],
        }])
    with pytest.raises(ValueError, match="graceDrums"):
        normalize_tuplet_beats([{
            "start": 0, "len": 4, "count": 3,
            "hits": [{"slot": 0, "drums": {"Snare": 1}, "graceDrums": ["Snare", "Snare"]}],
        }])
