from scripts.omr_studio import (
    _editor_bar_bpm,
    _normalize_score_metadata,
    _pipeline_bar_bpm,
)


def test_editor_bar_bpm_hides_constant_tempo_jitter():
    assert _editor_bar_bpm({"bpm": 133, "barBpmOverrides": {}}) == {}


def test_editor_bar_bpm_uses_sparse_integer_pipeline_overrides():
    assert _editor_bar_bpm(
        {"bpm": 79, "barBpmOverrides": {"2": 81, "3": 81}}
    ) == {"3": 81, "4": 81}


def test_pipeline_bar_bpm_hides_lies_style_tracker_drift():
    overrides = {
        str(bar): bpm
        for bar, bpm in enumerate(
            [174] * 20 + [170] * 8 + [175] * 5 + [176] * 4,
            start=25,
        )
    }

    assert _pipeline_bar_bpm(overrides, 173) == {}


def test_pipeline_bar_bpm_keeps_sustained_material_tempo_change():
    overrides = {str(bar): 140 for bar in range(17, 25)}

    assert _pipeline_bar_bpm(overrides, 120) == overrides


def test_score_metadata_is_trimmed_and_length_limited():
    assert _normalize_score_metadata(
        "  Live at Home  ", "  Drummer  ", "  My Score Title  "
    ) == {
        "scoreTitle": "My Score Title",
        "subtitle": "Live at Home",
        "author": "Drummer",
    }
    assert len(_normalize_score_metadata("x" * 200, "y" * 200)["subtitle"]) == 120
    assert len(_normalize_score_metadata("", "", "z" * 200)["scoreTitle"]) == 120
    assert _normalize_score_metadata()["author"] == "Drumaio"


def test_detect_section_bar_bpm_stays_empty_on_steady_click_track():
    from scripts.studio.tempo_map import detect_section_bar_bpm

    # 64 bars at 120 BPM with realistic +/- 12ms tracker jitter -> constant tempo is accurate
    bar_dur = 240.0 / 120.0
    downbeats = [0.25 + i * bar_dur + (0.012 if i % 2 == 0 else -0.010) for i in range(65)]
    res = detect_section_bar_bpm(downbeats, total=64, base_bpm=120.0, first_bar=1, numerator=4)
    assert res["barBpm"] == {}
    assert res["beforeMaxDriftMs"] < 50


def test_detect_section_bar_bpm_aligns_no_click_verse_chorus_drift():
    from scripts.studio.tempo_map import detect_section_bar_bpm

    # Synthetic model of a no-click rock track like Smells Like Teen Spirit:
    # Bars 1..3 intro blank (~111 BPM), Bar 4..12 intro (~118.2), Bar 13..29 verse 1 (~115.6),
    # Bar 30..48 chorus 1 (~118.0), Bar 49..64 verse 2 (~115.8), Bar 65..84 chorus 2 (~118.4).
    bpms = (
        [111.0] * 3
        + [118.2] * 9
        + [115.6] * 17
        + [118.0] * 19
        + [115.8] * 16
        + [118.4] * 20
    )
    downbeats = [0.186]
    for b in bpms:
        downbeats.append(downbeats[-1] + 240.0 / b)

    res = detect_section_bar_bpm(
        downbeats,
        total=len(bpms) + 2,
        base_bpm=118.0,
        first_bar=4,
        numerator=4,
        anchor_sec=downbeats[3],
    )
    assert res["beforeMaxDriftMs"] > 700
    assert res["afterMaxDriftMs"] < 90
    assert res["afterMedianDriftMs"] < 30
    assert 3 <= len(res["segments"]) <= 10
    # Verse 1 (bars 13..29) should clearly be slower than 118 (~115-116.5)
    assert 114.5 <= res["barBpm"]["18"] <= 116.8
    assert 114.5 <= res["barBpm"]["55"] <= 116.8


def test_detect_section_bar_bpm_handles_large_tempo_jump_and_ignores_single_outlier():
    from scripts.studio.tempo_map import detect_section_bar_bpm

    # Clean jump 100 -> 140 BPM at bar 9
    bpms = [100.0] * 8 + [140.0] * 12
    downbeats = [0.5]
    for b in bpms:
        downbeats.append(downbeats[-1] + 240.0 / b)
    res = detect_section_bar_bpm(downbeats, total=20, base_bpm=100.0, first_bar=1, numerator=4)
    assert 138.0 <= res["barBpm"]["12"] <= 142.0
    assert res["afterMaxDriftMs"] < 60

    # Single corrupted downbeat inside a steady 120 BPM track must not trigger fake tempo changes
    bar_dur = 2.0
    steady = [0.2 + i * bar_dur for i in range(33)]
    steady[10] += 0.45  # isolated tracker glitch
    res_steady = detect_section_bar_bpm(steady, total=32, base_bpm=120.0, first_bar=1, numerator=4)
    assert res_steady["barBpm"] == {}


def test_auto_tempo_map_endpoint_computes_and_persists_section_bar_bpm(monkeypatch, tmp_path):
    import json
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio

    sdir = tmp_path / "music" / "LiveRock"
    sdir.mkdir(parents=True)
    monkeypatch.setattr(studio, "ROOT", tmp_path)

    bpms = [118.0] * 12 + [115.2] * 16 + [118.2] * 12
    downbeats = [0.2]
    for b in bpms:
        downbeats.append(downbeats[-1] + 240.0 / b)
    total = len(bpms)
    grid = [[0] * (total * 16) for _ in studio.DRUMS]
    grid[studio.DRUMS.index("Kick")][0] = 1
    (sdir / "omr_grid.json").write_text(
        json.dumps({"grid": grid, "total": total, "drums": studio.DRUMS, "source": "omr"}),
        encoding="utf-8",
    )
    (sdir / "beats.json").write_text(
        json.dumps({
            "bpm": 118,
            "time_signature_numerator": 4,
            "first_downbeat_ms": 200,
            "drum_onset_ms": 200,
            "downbeats": downbeats,
            "source": "librosa+header",
        }),
        encoding="utf-8",
    )

    client = TestClient(studio.app, base_url="http://127.0.0.1")
    res = client.post("/api/auto-tempo-map", json={"name": "LiveRock", "apply": True})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["applied"] is True
    assert body["beforeMaxDriftMs"] > 500
    assert body["afterMaxDriftMs"] < 90
    assert body["barBpm"]

    # Subsequent /api/song exposes the persisted section barBpm without stripping it
    song_res = client.get("/api/song", params={"name": "LiveRock"})
    assert song_res.status_code == 200
    assert song_res.json()["barBpm"] == body["barBpm"]


def test_adt_import_and_dmo_use_emitted_clock_and_exact_tuplets(tmp_path, monkeypatch):
    import json
    import scripts.omr_studio as studio
    import drummer_adt.pipeline as pipeline
    from document import read_document

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "_default_adt_transcriber", lambda: "hybrid")
    monkeypatch.setattr(studio, "_video_duration", lambda _: 24)
    tups = {"2": [{"start": 4, "len": 4, "count": 3, "rows": ["Snare"],
                   "hits": [{"slot": i, "drums": {"Snare": 1}} for i in range(3)]}]}
    pat = {"bars": 16, "bpm": 120, "timeSignature": [4, 4],
           "grid": [[0] * 256 for _ in range(10)], "barTuplets": tups}

    def run(audio, dst, *, workdir, **kwargs):
        (workdir / "beats").mkdir(exist_ok=True)
        downs = [0.1 + 2 * i for i in range(9)] + [16.1 + 1.5 * (i + 1) for i in range(8)]
        (workdir / "beats" / f"{audio.stem}.json").write_text(json.dumps(
            {"bpm": 120, "downbeats": downs, "time_signature_numerator": 4}))
        return {"pattern": pat, "_meta": {"first_downbeat_sec": 0.183, "review": {"timing": [3], "hats": [7, 9]}}}

    monkeypatch.setattr(pipeline, "run_pipeline", run)
    for name, overrides in (("steady", {}), ("live", {"3": 118.3, "4": 118.3})):
        pat["barBpmOverrides"] = overrides
        song = studio.song_dir(name)
        song.mkdir(parents=True, exist_ok=True)
        studio.audio_mp3(name).write_bytes(b"fixture")
        studio.run_adt_pipeline(name, studio.audio_mp3(name))
        doc = json.loads((song / "omr_grid.json").read_text())
        assert studio._bar_bpm(name) == {str(int(k) + 1): v for k, v in overrides.items()}
        assert doc["barTuplets"] == tups
        assert doc["warnings"] == ["ADT timing [3]", "ADT hi-hat [7, 9]"]
        for manual in (None, {}, {"5": 122.7}):
            path, meta = studio.build_zip(name, doc["grid"], 16, bar_bpm=manual)
            out = read_document(path.read_bytes(), True)[0]["pattern"]
            assert meta["offsetMs"] == -183
            expected = overrides if manual is None else {str(int(k) - 1): v for k, v in manual.items()}
            assert out.get("barBpmOverrides", {}) == expected and out["barTuplets"] == tups


def test_adt_review_survives_local_save_without_entering_dmo(tmp_path, monkeypatch):
    import json
    from fastapi.testclient import TestClient
    import scripts.omr_studio as studio
    import drummer_adt.pipeline as pipeline
    from document import read_document

    monkeypatch.setattr(studio, "ROOT", tmp_path)
    monkeypatch.setattr(studio, "_default_adt_transcriber", lambda: "hybrid")
    monkeypatch.setattr(studio, "_video_duration", lambda _: 8)
    changes = [{"bar": 1, "cell": 0, "before": [], "after": ["Kick"]},
               {"bar": 2, "cell": 4, "before": [], "after": ["Hi-Hat Closed"],
                "practice": "tambourine", "accent": True}]

    def run(audio, dst, *, workdir, **kwargs):
        (workdir / "beats").mkdir(exist_ok=True)
        (workdir / "beats" / f"{audio.stem}.json").write_text(json.dumps({"bpm": 120, "downbeats": [0.1, 2.1]}))
        return {"pattern": {"bars": 4, "bpm": 120, "timeSignature": [4, 4], "grid": [[0] * 64 for _ in range(10)]},
                "_meta": {"first_downbeat_sec": 0.125, "review": {"expert": changes}}}

    monkeypatch.setattr(pipeline, "run_pipeline", run)
    name = "LocalReview"
    studio.song_dir(name).mkdir(parents=True, exist_ok=True)
    studio.audio_mp3(name).write_bytes(b"fixture")
    studio.run_adt_pipeline(name, studio.audio_mp3(name))
    client = TestClient(studio.app, base_url="http://127.0.0.1")

    def read():
        return client.get("/api/song", params={"name": name}).json()

    initial = read()
    assert initial["warnings"] == []
    assert initial["expertReview"] == {"changes": changes, "total": 4, "meter": [4, 4],
                                       "bpm": 120, "offsetMs": -125, "barBpm": {}, "grooveFeel": "straight"}
    grid = [[0] * 64 for _ in initial["drums"]]
    kick = initial["drums"].index("Kick")
    body = {"name": name, "grid": grid, "total": 4, "bpm": 120, "ts": 4, "offsetMs": -125}
    for applied in (False, True):
        grid[kick][0] = int(applied)
        hat = initial["drums"].index("Hi-Hat Closed")
        grid[hat][20] = 10 if applied else 0
        decisions = {k: "applied" if applied else "kept" for k in ("1:0", "2:4")}
        assert client.post("/api/save", json={**body, "expertDecisions": decisions}).is_success
        assert client.post("/api/export", json=body).is_success
        loaded = read()
        assert loaded["total"] == initial["total"] == 4
        assert loaded["expertReview"] == initial["expertReview"] and loaded["expertDecisions"] == decisions
        out = read_document((studio.song_dir(name) / f"{name}.dmo").read_bytes(), True)[0]["pattern"]
        assert out["grid"][kick][0] == int(applied)
        assert out["grid"][hat][20] == (10 if applied else 0)
        assert "tambourine" not in json.dumps(out)
        assert "expertDecisions" not in json.dumps(out) and "expertReview" not in json.dumps(out)
    assert client.post("/api/save", json={**body, "expertDecisions": {}}).is_success
    assert not read().get("expertDecisions")
