"""BDD: specs/bdd/advanced_performance.feature — structural edits under an advanced overlay.

An advanced-performance overlay stores extra attacks at ``bar`` + rational ``q`` (quarter notes
into that bar). The grid editor cannot draw or play them, so it must never make one fall outside
its bar: when a save would crop an advanced attack the save is refused, before anything is
written. SDD R5 / DMO-FORMAT.md "Structural bar/meter edits are prevented".
"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from scripts import omr_studio as studio

EXAMPLE = json.loads((Path(__file__).parents[1] / "schema/examples/advanced-performance.json").read_text(encoding="utf-8"))
# The canonical example's third attack sits at q = "3/1": the fourth quarter of its bar. It is
# inside a 4/4 bar and outside a 3/4 one, which is exactly what makes cropping observable.


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir()
    studio.JOBS.clear()
    with TestClient(studio.app, base_url="http://localhost") as c:
        yield c


def grid_for(bars, stride):
    """A plain score: one kick on each downbeat, rows exactly as long as the stride requires."""
    rows = [[0] * (stride * bars) for _ in studio.DRUMS]
    for bar in range(bars):
        rows[studio.DRUMS.index("Kick")][bar * stride] = 1
    return rows


def store_score(root, name, *, bars=2, stride=16, bar_meters=None):
    doc = {"name": name, "bpm": 120, "ts": 4, "timeSignature": [4, 4], "total": bars,
           "cellsPerBar": stride, "drums": studio.DRUMS, "grid": grid_for(bars, stride),
           "bars": [{"tuplets": []} for _ in range(bars)]}
    for index, meter in (bar_meters or {}).items():
        doc["bars"][index]["meter"] = list(meter)
    folder = root / "music" / name
    folder.mkdir(parents=True)
    (folder / "annotated_grid.json").write_text(json.dumps(doc), encoding="utf-8")
    return folder


def attach_overlay(folder, events=None):
    """The overlay comes from the immutable source document, the way an imported DMO carries it."""
    performance = {**EXAMPLE, "events": events if events is not None else EXAMPLE["events"]}
    (folder / "document_source.json").write_text(
        json.dumps({"pattern": {"performance": performance, "vendor": {"keep": True}}}), encoding="utf-8")
    return performance


def save(client, name, *, bars, stride, meter=(4, 4), bar_meters=None):
    body = {"name": name, "bpm": 120, "ts": meter[0], "meter": list(meter), "total": bars,
            "cellsPerBar": stride, "drums": studio.DRUMS, "grid": grid_for(bars, stride),
            "bars": [{"tuplets": [], **({"meter": list(bar_meters[i])} if bar_meters and i in bar_meters else {})}
                     for i in range(bars)]}
    return client.post("/api/save", json=body)


def stored_meters(name):
    from scripts.studio.meter import bar_meters
    from studio_score_export import load_score
    data, *_ = load_score(studio.song_dir(name))
    return data["meters"]


@pytest.mark.parametrize("bar_meter,q,accepted", [([5, 4], "4/1", True), ([3, 4], "3/1", False)])
def test_dmo_read_write_and_import_validate_performance_with_the_bar_meter(tmp_path, bar_meter, q, accepted):
    from scripts.document import read_document, write_document
    from scripts.omr_studio_import import ImportFailure, score_payload

    pattern = {"bars": 2, "bpm": 120, "timeSignature": [4, 4], "barTimeSignatures": {"1": bar_meter},
               "drums": ["Kick"], "grid": [[0] * (2 * max(16, bar_meter[0] * 4))],
               "performance": {**EXAMPLE, "events": [{"id": "last", "bar": 1, "q": q, "instrumentId": "crash-3"}]}}
    backup = {"pattern": pattern}
    path = tmp_path / "meter.dmo"
    if accepted:
        write_document(path, backup)
        reread, _ = read_document(path.read_bytes(), True)
        assert score_payload(studio, reread, "Meter")["performance"] == pattern["performance"]
    else:
        with pytest.raises(ValueError, match="Performance time outside bar"):
            write_document(path, backup)
        with pytest.raises(ImportFailure, match="Performance time outside bar"):
            score_payload(studio, backup, "Meter")


# --- Scenario: an unchanged structure keeps the overlay ----------------------------------

def test_saving_an_untouched_structure_keeps_every_advanced_attack(client, tmp_path):
    folder = store_score(tmp_path, "Overlay")
    performance = attach_overlay(folder)
    r = save(client, "Overlay", bars=2, stride=16)
    assert r.status_code == 200, r.text
    on_disk = json.loads((folder / "annotated_grid.json").read_text(encoding="utf-8"))
    assert on_disk["performance"] == performance
    assert on_disk["performance"]["extensions"] == EXAMPLE["extensions"]


# --- Scenario: the whole structure may not shrink under an advanced attack -----------------

def test_changing_the_bar_count_under_an_advanced_attack_is_refused(client, tmp_path):
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[{"id": "late", "bar": 1, "q": "1/2", "instrumentId": "crash-3"}])
    r = save(client, "Overlay", bars=1, stride=16)
    # SDD R5 / S5.8: the save is refused before anything is written. (Today the overlay validator
    # rejects the out-of-range bar before the friendlier structural-edit guard is reached.)
    assert r.status_code == 400, r.text
    assert json.loads((folder / "annotated_grid.json").read_text(encoding="utf-8"))["total"] == 2


def test_changing_the_default_meter_under_an_advanced_attack_is_refused(client, tmp_path):
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder)  # includes q = "3/1"
    # 3/4 makes the fourth quarter of every bar disappear; the stride shrinks to 12 cells.
    r = save(client, "Overlay", bars=2, stride=12, meter=(3, 4))
    assert r.status_code == 400, r.text
    assert stored_meters("Overlay") == [[4, 4], [4, 4]]


# --- Scenario: one bar's meter may not shrink under an advanced attack (SDD R5 / S5.9) ----

def test_narrowing_one_bars_meter_under_an_advanced_attack_is_refused(client, tmp_path):
    # Bar 2 stays 4/4 and the default stays 4/4, so neither guard that exists today fires.
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[{"id": "in-bar-1", "bar": 0, "q": "3/1", "instrumentId": "crash-3"}])
    r = save(client, "Overlay", bars=2, stride=16, bar_meters={0: (3, 4)})
    assert r.status_code == 400, r.text
    assert "高级演奏" in r.json()["error"] or "Advanced performance" in r.json()["error"]
    # The refusal happened before anything was written.
    assert stored_meters("Overlay") == [[4, 4], [4, 4]]


def test_narrowing_a_bar_that_holds_no_advanced_attack_is_allowed(client, tmp_path):
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[{"id": "in-bar-2", "bar": 1, "q": "1/2", "instrumentId": "crash-3"}])
    # Bar 1 becomes 3/4 while its only advanced attack lives in bar 2: nothing is cropped.
    r = save(client, "Overlay", bars=2, stride=16, bar_meters={0: (3, 4)})
    assert r.status_code == 200, r.text
    assert stored_meters("Overlay") == [[3, 4], [4, 4]]


def test_an_advanced_attack_must_stay_inside_its_own_bars_real_length(client, tmp_path):
    # 6/8 lasts three quarter notes. An attack at q = "7/2" (3.5 quarters) is inside 4/4 and
    # outside 6/8, so that bar may not be narrowed; one at "5/2" (2.5) survives the same edit.
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[{"id": "late", "bar": 0, "q": "7/2", "instrumentId": "ride-main"}])
    assert save(client, "Overlay", bars=2, stride=16, bar_meters={0: (6, 8)}).status_code == 400
    assert stored_meters("Overlay") == [[4, 4], [4, 4]]
    # Widening is always safe: 7/4 holds everything a 4/4 bar held.
    assert save(client, "Overlay", bars=2, stride=28, bar_meters={0: (7, 4)}).status_code == 200
    assert stored_meters("Overlay") == [[7, 4], [4, 4]]


def test_an_attack_that_still_fits_a_narrowed_bar_does_not_block_the_edit(client, tmp_path):
    # The same 6/8 edit is fine when the only attack in that bar sits at 2.5 quarters.
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[{"id": "early", "bar": 0, "q": "5/2", "instrumentId": "ride-main"}])
    assert save(client, "Overlay", bars=2, stride=16, bar_meters={0: (6, 8)}).status_code == 200
    assert stored_meters("Overlay") == [[6, 8], [4, 4]]


# --- Scenario: without an advanced overlay the same edits stay allowed ---------------------

def test_without_an_advanced_overlay_any_bar_may_be_narrowed(client, tmp_path):
    store_score(tmp_path, "Plain")
    r = save(client, "Plain", bars=2, stride=16, bar_meters={0: (3, 4)})
    assert r.status_code == 200, r.text
    assert stored_meters("Plain") == [[3, 4], [4, 4]]


def test_an_empty_known_overlay_does_not_block_structural_edits(client, tmp_path):
    folder = store_score(tmp_path, "Overlay")
    attach_overlay(folder, events=[])
    r = save(client, "Overlay", bars=2, stride=16, bar_meters={0: (3, 4)})
    assert r.status_code == 200, r.text
    assert stored_meters("Overlay") == [[3, 4], [4, 4]]
