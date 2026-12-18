"""Tuplet overlay persistence validation + 16th-cell quantized expansion."""
import json

import pytest

from scripts.omr_studio import (
    DRUMS,
    CPB,
    _normalize_tuplet_beats,
    _present_tuplets,
    _bar_tuplets_export,
    _write_annotated,
)


def _row(states):
    return states


def test_normalizes_and_sorts_hits():
    tups = [{"start": 4, "len": 4, "count": 3, "hits": [
        {"slot": 0, "drums": {"Snare": 2, "Kick": 1}},
        {"slot": 2, "drums": {"Snare": 1}},
    ]}]
    out = _normalize_tuplet_beats(tups)
    assert out == [{"start": 4, "len": 4, "count": 3, "hits": [
        {"slot": 0, "drums": {"Snare": 2, "Kick": 1}},
        {"slot": 2, "drums": {"Snare": 1}},
    ]}]


def test_legacy_beat_shape_is_rewritten_to_start_len():
    out = _normalize_tuplet_beats([{"beat": 3, "count": 6, "hits": []}])
    assert out == [{"start": 8, "len": 4, "count": 6, "hits": []}]


def test_quintuplet_and_arbitrary_range_are_valid():
    # five over beat 2, seven over the cross-beat range cells 8..13
    out = _normalize_tuplet_beats([
        {"start": 4, "len": 4, "count": 5, "hits": []},
        {"start": 8, "len": 6, "count": 7, "hits": []},
    ])
    assert [e["count"] for e in out] == [5, 7]
    assert [(e["start"], e["len"]) for e in out] == [(4, 4), (8, 6)]


def test_rejects_overlapping_ranges():
    with pytest.raises(ValueError):
        _normalize_tuplet_beats([
            {"start": 4, "len": 4, "count": 3, "hits": []},
            {"start": 6, "len": 4, "count": 6, "hits": []},
        ])


def test_rejects_bad_shapes():
    with pytest.raises(ValueError):
        _normalize_tuplet_beats([{"start": 16, "len": 4, "count": 3, "hits": []}])
    with pytest.raises(ValueError):
        _normalize_tuplet_beats([{"start": 13, "len": 8, "count": 3, "hits": []}])
    with pytest.raises(ValueError):
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 1, "hits": []}])
    with pytest.raises(ValueError):
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 13, "hits": []}])
    with pytest.raises(ValueError):  # slot out of range
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
            {"slot": 3, "drums": {"Snare": 1}}]}])
    with pytest.raises(ValueError):  # slots must ascend
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
            {"slot": 2, "drums": {"Snare": 1}},
            {"slot": 1, "drums": {"Snare": 1}}]}])
    with pytest.raises(ValueError):  # unknown drum
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
            {"slot": 0, "drums": {"Cowbell": 1}}]}])
    with pytest.raises(ValueError):  # state must be 1, 2 or 3
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
            {"slot": 0, "drums": {"Snare": 4}}]}])
    with pytest.raises(ValueError):  # hit without drums
        _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
            {"slot": 0, "drums": {}}]}])


def test_empty_hits_allowed_as_skeleton():
    out = _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 6, "hits": []}])
    assert out == [{"start": 0, "len": 4, "count": 6, "hits": []}]


def test_accent_tuplet_hit_is_valid():
    out = _normalize_tuplet_beats([{"start": 0, "len": 4, "count": 3, "hits": [
        {"slot": 1, "drums": {"Snare": 3}}]}])
    assert out[0]["hits"][0]["drums"]["Snare"] == 3


def test_rejects_grid_content_on_tuplet_ranges():
    grid = [[0] * (4 * CPB) for _ in DRUMS]
    grid[DRUMS.index("Snare")][6] = 1  # inside range cells 4..7
    with pytest.raises(ValueError):
        _normalize_tuplet_beats(
            [{"start": 4, "len": 4, "count": 3, "hits": []}], grid, bar_index=0)


def test_present_tuplets_normalizes_legacy_and_drops_garbage():
    out = _present_tuplets([
        {"beat": 2, "count": 3, "hits": [{"slot": 0, "drums": {"Snare": 1}}]},
        {"start": 12, "len": 4, "count": 5, "hits": []},
        {"count": 9, "hits": []},           # no start, no beat -> dropped
        {"start": 8, "len": 4, "count": 13, "hits": []},  # count > 12 -> dropped
    ])
    assert out == [
        {"start": 4, "len": 4, "count": 3,
         "hits": [{"slot": 0, "drums": {"Snare": 1}}]},
        {"start": 12, "len": 4, "count": 5, "hits": []},
    ]







def test_validation_scopes_the_empty_grid_check_to_the_overlaid_range():
    grid = [[0] * (4 * CPB) for _ in DRUMS]
    si = DRUMS.index("Snare")
    grid[si][4] = 1  # outside the overlaid range 0..3
    out = _normalize_tuplet_beats(
        [{"start": 0, "len": 4, "count": 3, "hits": []}], grid, bar_index=0)
    assert out == [{"start": 0, "len": 4, "count": 3, "hits": []}]
    grid[si][3] = 1  # inside the overlaid range — must be rejected
    with pytest.raises(ValueError):
        _normalize_tuplet_beats(
            [{"start": 0, "len": 4, "count": 3, "hits": []}], grid, bar_index=0)


def test_row_scoped_tuplets_validate_per_row():
    grid = [[0] * (4 * CPB) for _ in DRUMS]
    si, ki = DRUMS.index("Snare"), DRUMS.index("Kick")
    # kick keeps plain cells inside the range; snare's scoped cells are dirty
    grid[ki][4] = 1
    grid[si][5] = 1
    with pytest.raises(ValueError):  # scoped row must be empty
        _normalize_tuplet_beats(
            [{"start": 4, "len": 4, "count": 6, "rows": ["Snare"], "hits": []}],
            grid, bar_index=0)
    grid[si][5] = 0
    out = _normalize_tuplet_beats(
        [{"start": 4, "len": 4, "count": 6, "rows": ["Snare"], "hits": []}],
        grid, bar_index=0)
    assert out[0]["rows"] == ["Snare"]
    # unknown row name rejected; rows must be a list
    with pytest.raises(ValueError):
        _normalize_tuplet_beats(
            [{"start": 0, "len": 4, "count": 3, "rows": ["Cowbell"], "hits": []}])
    with pytest.raises(ValueError):
        _normalize_tuplet_beats(
            [{"start": 0, "len": 4, "count": 3, "rows": "Snare", "hits": []}])
    # present keeps rows; absent rows stays absent (all rows)
    presented = _present_tuplets([
        {"start": 4, "len": 4, "count": 6, "rows": ["Snare", "Kick"], "hits": []},
        {"start": 12, "len": 4, "count": 3, "hits": []},
    ])
    assert presented[0]["rows"] == ["Kick", "Snare"]  # sorted
    assert "rows" not in presented[1]



def test_write_annotated_accepts_tuplets_on_legacy_mr1_bars(monkeypatch):
    # mr = 小节跨度：旧数据的脏值 1 等于普通小节，不该挡住连音；
    # 真跨度（mr>1）仍然拒绝
    import json
    import shutil
    from pathlib import Path

    from scripts import omr_studio

    tmp = Path(__file__).resolve().parent.parent / ".cache" / "test_annotated"
    shutil.rmtree(tmp, ignore_errors=True)
    (tmp / "X").mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(omr_studio, "song_dir", lambda name: tmp / name)
    grid = [[0] * (4 * CPB) for _ in DRUMS]
    bars = [{"imgBar": 60, "mr": 1, "ins": False,
             "tuplets": [{"start": 12, "len": 4, "count": 6, "hits": []}]}]
    path = omr_studio._write_annotated("X", grid, 4, bars=bars)
    saved = json.loads(path.read_text(encoding="utf-8"))
    # mr=1 归一为 0，tuplet 保留
    assert saved["bars"][0]["mr"] == 0
    assert saved["bars"][0]["tuplets"][0]["count"] == 6
    with pytest.raises(ValueError):
        omr_studio._write_annotated(
            "X", grid, 4,
            bars=[{"imgBar": 60, "mr": 2, "ins": False,
                   "tuplets": [{"start": 12, "len": 4, "count": 6, "hits": []}]}])
    shutil.rmtree(tmp, ignore_errors=True)


def test_bar_tuplets_export_keeps_overlays_for_the_app():
    saved = [
        {"imgBar": 1, "mr": 0},
        {"imgBar": 2, "mr": 0, "tuplets": [
            {"start": 12, "len": 4, "count": 6, "rows": ["Snare", "Tom 1"],
             "hits": [{"slot": 0, "drums": {"Snare": 3}}]},
        ]},
        {"imgBar": 3, "mr": 0, "tuplets": []},
    ]
    out = _bar_tuplets_export(saved, 4)
    # 无 overlay 的 bar 不产生键；count=6 与 rows/accent kind 原样保留
    assert list(out.keys()) == ["1"]
    assert out["1"][0]["count"] == 6
    assert out["1"][0]["rows"] == ["Snare", "Tom 1"]
    assert out["1"][0]["hits"] == [{"slot": 0, "drums": {"Snare": 3}}]
    assert _bar_tuplets_export(None, 4) == {}
    assert _bar_tuplets_export(saved, 0) == {}


def test_normalize_and_export_dynamics_overlays(monkeypatch):
    import shutil
    from pathlib import Path

    from scripts import omr_studio

    tmp = Path(__file__).resolve().parent.parent / ".cache" / "test_dynamics"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(omr_studio, "song_dir", lambda name: tmp)

    # 扁平校验：全局 start（可跨小节）、mode、rows
    norm = omr_studio._normalize_dynamics(
        [{"start": 4, "len": 4, "mode": "cresc", "rows": ["Snare", "Kick"]},
         {"start": 26, "len": 6, "mode": "dim"}], 2)
    assert norm[0]["rows"] == ["Kick", "Snare"]  # 排序去重
    assert norm[1] == {"start": 26, "len": 6, "mode": "dim"}
    with pytest.raises(ValueError):
        omr_studio._normalize_dynamics([{"start": 0, "len": 2, "mode": "loud"}], 2)
    with pytest.raises(ValueError):
        omr_studio._normalize_dynamics([{"start": 30, "len": 4, "mode": "dim"}], 2)

    # _saved_dynamics：新格式顶层读取 + 旧格式 bars[].dynamics 迁移
    ann = tmp / "annotated_grid.json"
    ann.write_text(json.dumps({
        "total": 2,
        "dynamics": [{"start": 14, "len": 8, "mode": "cresc"}],
    }), encoding="utf-8")
    assert omr_studio._saved_dynamics("X", 2) == [
        {"start": 14, "len": 8, "mode": "cresc"}]
    ann.write_text(json.dumps({
        "total": 2,
        "bars": [
            {"imgBar": 1, "mr": 0, "dynamics": [{"start": 4, "len": 4, "mode": "dim"}]},
            {"imgBar": 2, "mr": 0},
        ],
    }), encoding="utf-8")
    assert omr_studio._saved_dynamics("X", 2) == [
        {"start": 4, "len": 4, "mode": "dim"}]
    shutil.rmtree(tmp, ignore_errors=True)


def test_build_zip_keeps_overlay_grid_empty_and_dynamics(monkeypatch):
    """app 契约回归：barTuplets/dynamics 原样导出，且连音范围下的 grid
    保持为空（validatePattern 拒绝非空）；量化展开只属于 run_train。"""
    import shutil
    import zipfile
    from pathlib import Path

    from scripts import omr_studio

    tmp = Path(__file__).resolve().parent.parent / ".cache" / "test_buildzip"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(omr_studio, "song_dir", lambda name: tmp)
    monkeypatch.setattr(omr_studio, "detect_beats", lambda name: {
        "bpm": 120.0, "time_signature_numerator": 4,
        "downbeats": [], "first_downbeat_ms": 0, "source": "test"})
    monkeypatch.setattr(omr_studio, "grid_source", lambda name: "omr")
    monkeypatch.setattr(omr_studio, "_auto_offset_ms", lambda name, beats: 0)

    grid = [[0] * 32 for _ in DRUMS]
    snare = DRUMS.index("Snare")
    tom1 = DRUMS.index("Tom 1")
    grid[snare][0] = 14  # 滚奏原样保留
    (tmp / "annotated_grid.json").write_text(json.dumps({
        "total": 2,
        "dynamics": [{"start": 8, "len": 8, "mode": "cresc"}],
        "bars": [
            {"imgBar": 1, "mr": 0},
            {"imgBar": 2, "mr": 0, "tuplets": [
                {"start": 12, "len": 4, "count": 6, "rows": ["Snare", "Tom 1"],
                 "hits": [{"slot": 0, "drums": {"Snare": 1}}]},
            ]},
        ],
    }), encoding="utf-8")

    out, _info = omr_studio.build_zip("X", grid, 2)
    with zipfile.ZipFile(out) as z:
        pat = json.loads(z.read("pattern.json"))["pattern"]

    assert pat["barTuplets"] == {"1": [{
        "start": 12, "len": 4, "count": 6, "rows": ["Snare", "Tom 1"],
        "hits": [{"slot": 0, "drums": {"Snare": 1}}]}]}
    # 连音范围下的 grid 必须为空（app 端 overlay 是单一事实来源）
    for drum in ("Snare", "Tom 1"):
        row = pat["grid"][DRUMS.index(drum)]
        assert row[16 + 12:16 + 16] == [0, 0, 0, 0]
    # 渐强覆盖层与滚奏状态原样导出
    assert pat["dynamics"] == [{"start": 8, "len": 8, "mode": "cresc"}]
    assert pat["grid"][snare][0] == 14
    assert pat["grid"][tom1][0] == 0
    shutil.rmtree(tmp, ignore_errors=True)
