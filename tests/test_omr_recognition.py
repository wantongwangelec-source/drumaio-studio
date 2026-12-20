import json
import re
import sys
import zipfile

import cv2
import numpy as np
import pytest

from scripts import omr_bars, omr_crops, musicxml_to_grid


INSTRUMENTS = {
    "BD": "Bass_Drum_1", "SD": "Acoustic_Snare", "HH": "Closed_Hi_Hat", "HIGH": "High_Tom",
}


def score_xml(measures):
    instruments = "".join(
        f'<score-instrument id="{id_}"><instrument-name>{name}</instrument-name></score-instrument>'
        for id_, name in INSTRUMENTS.items()
    )
    bars = "".join(f'<measure number="{index}">{value}</measure>' for index, value in enumerate(measures, 1))
    return (f'<score-partwise><part-list><score-part id="P1">{instruments}</score-part></part-list>'
            f'<part id="P1">{bars}</part></score-partwise>')


def attrs(beats=4, unit=4):
    return (f"<attributes><divisions>8</divisions><time><beats>{beats}</beats>"
            f"<beat-type>{unit}</beat-type></time></attributes>")


def note(duration, instrument="", extra=""):
    tag = f'<instrument id="{instrument}"/>' if instrument else ""
    return f"<note>{extra}{tag}<duration>{duration}</duration></note>"


def write_mxl(path, measures):
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("META-INF/container.xml", "<container/>")
        archive.writestr("score.xml", score_xml(measures))


def test_audiveris_xml_alignment_tracks_chords_graces_ghosts_and_broken_measures(tmp_path):
    ride = "<unpitched><display-step>F</display-step><display-octave>5</display-octave></unpitched><notehead>x</notehead>"
    measures = [
        attrs() + note(2, "BD")
        + note(2, "HH", "<chord/><notations><technical><open-string/></technical></notations>")
        + note(0, "SD", "<grace/>") + note(2, "SD")
        + note(1, "HH") + note(1, "HH")
        + note(2, "HIGH", ride) + note(2, "SD", '<notehead parentheses="yes">normal</notehead>')
        + "<backup><duration>10</duration></backup><forward><duration>14</duration></forward>"
        + note(2, "BD") + note(16, extra="<rest/>"),
        attrs(6, 8) + note(2, "BD", "<time-modification/>") + note(2, "UNKNOWN")
        + "<forward><duration>34</duration></forward>" + note(2, "BD"),
    ]
    path = tmp_path / "audiveris.mxl"
    write_mxl(path, measures)
    metadata, broken, unresolved = {}, [], {}
    grid, count, unknown, hit_counts = musicxml_to_grid.parse(
        path, meta_out=metadata, broken_out=broken, unresolved_out=unresolved,
    )
    by_drum = dict(zip(musicxml_to_grid.DRUMS, grid))
    assert count == 2
    assert hit_counts == [8, 1]
    assert by_drum["Hi-Hat Open"][0] == 1
    assert by_drum["Hi-Hat Closed"][2] == 4
    assert by_drum["Snare"][1] == 3
    assert by_drum["Snare"][4] == 2
    assert by_drum["Ride"][3] == 1 and not any(by_drum["Tom 1"])
    assert np.flatnonzero(by_drum["Kick"]).tolist() == [0, 7, 16]
    assert broken == [1]
    assert unknown == {(None,): 1}
    assert metadata == {"timeSignature": "6/8", "effectiveCells": 12, "tupletNotes": 1}
    assert unresolved == {1: [("Kick", "19/4")]}

    xml = tmp_path / "audiveris.xml"
    xml.write_text(score_xml(measures))
    assert musicxml_to_grid.parse(xml, unresolved_out={})[0] == grid
    with pytest.raises(ValueError, match="精确"):
        musicxml_to_grid.parse(xml)


def bars_image(*, stems=(), gray=0):
    canvas = np.full((130, 240), 255, dtype=np.uint8)
    for line in [40, 50, 60, 70, 80]:
        canvas[line, 5:236] = gray
    for x in stems:
        canvas[35:67, x:x+2] = 0
        cv2.ellipse(canvas, (x-3, 66), (4, 3), 0, 0, 360, 0, -1)
    return canvas


def test_staff_crop_detects_pale_staves_and_ignores_short_stems_at_barlines():
    image = bars_image(stems=(38, 115, 179), gray=180)
    image[40:81, 8] = image[40:81, 229] = 0
    lines, systems, threshold = omr_crops.detect_frame_systems(image, 0, 240)
    assert lines == [40, 50, 60, 70, 80]
    assert systems == [(lines, 10.0)]
    assert threshold == 185
    assert omr_crops.barlines(image, lines, 0, 240, 10) == [8, 229]
    detected, spacing = omr_bars.staff_lines(image)
    assert (detected, spacing) == (lines, 10.0)
    assert omr_bars.stem_columns(image, detected, spacing) == pytest.approx([38.5, 115.5, 179.5])
    assert omr_crops.detect_frame_systems(np.full_like(image, 255), 0, 240)[1] == []


def test_barline_rejects_a_stem_that_crosses_the_staff_to_reach_a_beam():
    image = bars_image()
    image[40:81, 8:10] = 0
    image[17:82, 114:116] = 0
    image[17:21, 114:151] = 0
    cv2.ellipse(image, (109, 78), (6, 4), -20, 0, 360, 0, -1)
    image[40:81, 229:231] = 0
    assert omr_crops.barlines(image, [40, 50, 60, 70, 80], 0, 240, 10) == [8, 229]


def test_row_band_keeps_small_open_hat_marks_above_the_beam():
    ink = np.zeros(340, dtype=int)
    # The lower notehead/starved margin of the previous system is around y=99.
    ink[92:101] = 25
    # A pair of open-hat circles above a beam connected to the staff by stems.
    ink[130:141] = [4, 8, 10, 8, 6, 6, 6, 8, 10, 8, 4]
    ink[151:156] = 175
    ink[156:200] = 12
    assert 100 <= omr_crops.row_band(
        ink, [200, 212, 224, 236, 248], [20, 32, 44, 56, 68], None, 12, 340, 1600,
    )[0] < 130


def test_musicxml_does_not_round_an_odd_cell_second_half_to_the_next_cell(tmp_path):
    xml = tmp_path / "thirty-seconds.xml"
    xml.write_text(score_xml([attrs() + note(3, extra="<rest/>") + note(1, "SD") + note(28, extra="<rest/>")]))
    grid, *_ = musicxml_to_grid.parse(xml)
    snare = grid[musicxml_to_grid.DRUMS.index("Snare")]
    assert snare[1:3] == [6, 0]


def test_visual_cymbal_identity_uses_staff_position_and_its_own_open_mark():
    from scripts.omr_visual import read_symbols

    image = np.full((160, 265), 248, dtype=np.uint8)
    staff = [78, 90, 102, 114, 126]
    for y in staff:
        image[y, :] = 170
    for x, y in [(45, 60), (101, 66), (155, 72), (211, 72)]:
        cv2.line(image, (x + 7, y + 2), (x + 7, y - 22), 0, 2)
        cv2.line(image, (x - 5, y - 4), (x + 5, y + 4), 0, 2)
        cv2.line(image, (x + 5, y - 4), (x - 5, y + 4), 0, 2)
        if y < 72:
            cv2.ellipse(image, (x, y), (8, 7), 0, 0, 360, 0, 2)
    cv2.ellipse(image, (162, 37), (4, 5), 0, 0, 360, 0, 2)
    assert [symbol.drums for symbol in read_symbols(image, staff, 0, image.shape[1])
            if symbol.drums] == [
        ("Crash 1",), ("Crash 2",), ("Hi-Hat Open",), ("Hi-Hat Closed",),
    ]


def test_visual_heads_preserve_stacked_drums_on_a_wide_stem_component():
    from scripts.omr_visual import read_symbols

    image = np.full((160, 180), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 165
    for y in (73, 85, 97):
        cv2.ellipse(image, (70, y), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (77, 34), (77, 97), 0, 2)
    cv2.line(image, (63, 97), (63, 137), 0, 2)
    notes = [s for s in read_symbols(image, staff, 0, 180) if s.drums]
    assert {(s.up, s.drums) for s in notes} == {
        (True, ("Snare", "Tom 3")), (False, ("Kick",)),
    }


def test_visual_grace_head_stays_attached_to_its_main_hit():
    from scripts.omr_visual import read_bar

    image = np.full((150, 225), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 170
    cv2.ellipse(image, (55, 73), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (62, 38), (62, 73), 0, 2)
    cv2.ellipse(image, (31, 73), (5, 3), -20, 0, 360, 0, -1)
    cv2.line(image, (36, 46), (36, 70), 0, 1)
    cv2.line(image, (34, 62), (42, 51), 0, 1)
    assert read_bar(image, staff, 5, 210, False) == ({"Snare": {0: 3}}, [])


def test_a_kick_at_the_same_staff_position_can_have_an_upstem():
    from scripts.omr_visual import read_symbols

    image = np.full((150, 225), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 170
    cv2.ellipse(image, (60, 97), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (67, 61), (67, 97), 0, 2)
    assert [s.drums for s in read_symbols(image, staff, 0, 225) if s.drums] == [("Kick",)]


def test_repeat_barline_and_dots_before_the_first_note_are_not_a_chord():
    from scripts.omr_visual import read_symbols

    image = np.full((150, 225), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 170
    image[55:104, 24:30] = 0
    image[55:104, 34:36] = 0
    for y in (73, 85):
        cv2.circle(image, (42, y), 3, 0, -1)
    cv2.ellipse(image, (72, 73), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (79, 38), (79, 73), 0, 2)
    assert [s.drums for s in read_symbols(image, staff, 0, 225) if s.drums] == [("Snare",)]


def test_eighth_rest_reads_its_dotted_duration():
    from scripts.omr_visual import read_symbols

    image = np.full((150, 225), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 170
    cv2.circle(image, (66, 97), 4, 0, -1)
    cv2.line(image, (74, 96), (67, 115), 0, 2)
    cv2.line(image, (67, 99), (72, 99), 0, 1)
    cv2.circle(image, (85, 98), 2, 0, -1)
    assert [(s.duration, s.up) for s in read_symbols(image, staff, 0, 225)
            if not s.drums] == [(18, False)]


def test_a_pale_quarter_rest_survives_staff_masking():
    from scripts.omr_visual import read_symbols

    image = np.full((150, 160), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y, :] = 170
    cv2.ellipse(image, (65, 73), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (72, 38), (72, 72), 0, 1)
    rest = np.array([(62, 85), (69, 95), (63, 102), (68, 108),
                     (62, 111), (65, 117)], dtype=np.int32)
    cv2.polylines(image, [rest], False, 162, 2)
    assert [(s.duration, s.up) for s in read_symbols(image, staff, 0, 160)
            if not s.drums] == [(24, False)]


def test_a_pale_open_hat_marker_is_read_with_the_dark_notehead():
    from scripts.omr_visual import read_symbols

    image = np.full((160, 150), 248, dtype=np.uint8)
    staff = [78, 90, 102, 114, 126]
    for y in staff:
        image[y, :] = 170
    cv2.line(image, (72, 73), (72, 48), 0, 2)
    cv2.line(image, (60, 68), (70, 76), 0, 2)
    cv2.line(image, (70, 68), (60, 76), 0, 2)
    cv2.ellipse(image, (72, 35), (4, 5), 0, 0, 360, 162, 2)
    assert [s.drums for s in read_symbols(image, staff, 0, 150) if s.drums] == [("Hi-Hat Open",)]


def test_plain_cross_on_a_ledger_line_keeps_its_cymbal_position():
    from scripts.omr_visual import read_symbols

    image = np.full((160, 150), 248, dtype=np.uint8)
    staff = [78, 90, 102, 114, 126]
    for y in staff:
        image[y, :] = 170
    cv2.line(image, (72, 58), (72, 35), 0, 1)
    cv2.line(image, (60, 55), (70, 65), 0, 2)
    cv2.line(image, (70, 55), (60, 65), 0, 2)
    cv2.line(image, (54, 66), (75, 66), 0, 2)
    assert [s.drums for s in read_symbols(image, staff, 0, 150) if s.drums] == [("Crash 1",)]


def test_downstem_can_attach_to_an_oval_despite_a_faint_join():
    from scripts.omr_visual import read_symbols

    image = np.full((165, 150), 248, dtype=np.uint8)
    staff = [55, 67, 80, 92, 104]
    for y in staff:
        image[y, :] = 170
    cv2.ellipse(image, (65, 98), (7, 5), -20, 0, 360, 0, -1)
    cv2.line(image, (58, 98), (58, 102), 170, 1)
    cv2.line(image, (58, 103), (58, 141), 0, 1)
    assert [s.drums for s in read_symbols(image, staff, 0, 150) if s.drums] == [("Kick",)]


def test_filled_tom_on_a_pale_staff_line_keeps_its_outline():
    from scripts.omr_visual import read_symbols

    image = np.full((140, 150), 248, dtype=np.uint8)
    staff = [55, 67, 79, 91, 103]
    for y in staff:
        image[y:y + 2, :] = 170
    cv2.ellipse(image, (62, 67), (6, 4), -20, 0, 360, 0, -1)
    cv2.line(image, (70, 32), (70, 69), 0, 2)
    assert [s.drums for s in read_symbols(image, staff, 0, 150) if s.drums] == [("Tom 2",)]


def test_a_downstem_eighth_flag_can_curve_past_the_near_sampling_band():
    from scripts.omr_visual import Stem, _beam_or_flag_count

    ink = np.zeros((110, 120), dtype=np.uint8)
    cv2.line(ink, (48, 42), (48, 85), 1, 2)
    flag = np.array([(48, 83), (51, 78), (56, 72), (60, 67), (61, 62),
                     (61, 56), (60, 52)], dtype=np.int32)
    cv2.polylines(ink, [flag], False, 1, 1)
    assert _beam_or_flag_count(ink, 12, Stem(48, 54.6, 85, False, (7,))) == 1


def test_a_complete_written_voice_anchors_time_across_space_for_a_grace_note():
    from fractions import Fraction
    from scripts.omr_visual import Symbol, solve_rhythm

    symbols = [
        Symbol(20, False, 24, ("Kick",), triplet=True),
        Symbol(20, True, 24, ("Ride",)),
        Symbol(80, False, 12, ("Kick",), triplet=True),
        Symbol(122, False, 24, triplet=True),
        Symbol(122, True, 24, ("Ride",)),
        Symbol(176, False, 6, ("Kick",), triplet=True),
        Symbol(202, False, 6, ("Kick",), triplet=True),
        Symbol(250, False, 24, triplet=True),
        Symbol(250, True, 24, ("Snare",), triplet=True, grace=("Snare",)),
        Symbol(314, False, 12, ("Kick",), triplet=True),
        Symbol(314, True, 12, ("Ride",), triplet=True),
        Symbol(355, True, 24),
    ]
    notes = solve_rhythm(symbols, 12, 413, True)
    assert ("Kick", Fraction(11, 6)) in notes
    assert notes["Snare", Fraction(2)] == 3
    assert ("Ride", Fraction(8, 3)) in notes and ("Kick", Fraction(8, 3)) in notes


def test_exact_attack_projection_uses_a_scoped_tuplet_and_keeps_other_grid_rows():
    from fractions import Fraction
    from scripts.musicxml_to_grid import project_attacks

    cells, tuplets = project_attacks({
        ("Kick", Fraction(0)): 1, ("Kick", Fraction(1, 6)): 1,
        ("Snare", Fraction(1, 4)): 1, ("Snare", Fraction(3, 8)): 1,
    }, 16, shuffle_8=False)
    assert cells == {"Snare": {1: 4}}
    assert tuplets == [{"start": 0, "len": 4, "count": 6, "rows": ["Kick"],
                        "hits": [{"slot": 0, "drums": {"Kick": 1}},
                                 {"slot": 1, "drums": {"Kick": 1}}]}]
    with pytest.raises(ValueError, match="精确"):
        project_attacks({("Kick", Fraction(1, 13)): 1}, 16)


def test_build_grid_keeps_exact_visual_tuplets_through_omr_assembly(tmp_path, monkeypatch):
    chart = tmp_path / "frame.png"
    assert cv2.imwrite(str(chart), bars_image())
    staff = [40, 50, 60, 70, 80]
    rows = [{"start": 1, "path": str(chart), "staff": staff,
             "sp": 10, "ytop": 0, "ybot": 130, "cells": [(6, 235, 1)]}]
    overlay = {"start": 0, "len": 4, "count": 3, "rows": ["Kick"],
               "hits": [{"slot": 1, "drums": {"Kick": 1}}]}

    def read(_image, lines, left, right, shuffle):
        assert (lines, left, right, shuffle) == (staff, 6, 235, False)
        return {"Snare": {4: 1}}, [overlay]

    monkeypatch.setattr(omr_bars.omr_visual, "read_bar", read)
    monkeypatch.setattr(omr_bars, "omr_row", lambda *a, **k: pytest.fail("complete visual reading"))
    grid, total, review = omr_bars.build_grid(
        "fixture", rows_override=rows, bars_dir=tmp_path, cache_dir=tmp_path / "ocr",
    )
    assert total == 1 and grid[omr_bars.DRUMS.index("Snare")][4] == 1
    assert not any(grid[omr_bars.DRUMS.index("Kick")])
    assert review["barTuplets"] == {"0": [overlay]}


def test_non_four_beat_video_uses_the_meter_aware_fallback(tmp_path, monkeypatch):
    chart = tmp_path / "frame.png"
    assert cv2.imwrite(str(chart), bars_image())
    rows = [{"start": 1, "path": str(chart), "staff": [40, 50, 60, 70, 80],
             "sp": 10, "ytop": 0, "ybot": 130, "cells": [(6, 235, 1)]}]
    monkeypatch.setattr(omr_bars.omr_visual, "read_bar", lambda *a: pytest.fail("4/4 visual reader"))
    monkeypatch.setattr(omr_bars, "omr_row", lambda *a, **k: [omr_bars.Measure({"Kick": {0: 1}})])
    _, total, info = omr_bars.build_grid("fixture", rows_override=rows, bars_dir=tmp_path,
                                        cache_dir=tmp_path / "ocr", allow_visual=False)
    assert total == 1 and info["visualBars"] == []


def test_visual_copy_marks_its_source_and_does_not_fill_a_rest_bar(tmp_path):
    take = bars_image(stems=(60, 130, 184))
    for bar, image in enumerate([take, take, bars_image()], 1):
        assert cv2.imwrite(str(tmp_path / f"bar{bar:03}.png"), image)
    grid = [[0] * 48 for _ in omr_bars.DRUMS]
    kick = omr_bars.DRUMS.index("Kick")
    grid[kick][4] = 2
    copied_grid, copies = omr_bars.fill_empty_bars_from_visual_matches("fixture", grid, 3, tmp_path)
    assert copies == {2: 1}
    assert np.flatnonzero(copied_grid[kick]).tolist() == [4, 20]
    assert copied_grid[kick][20] == 2
    assert all(not any(row[32:]) for row in copied_grid)


def test_build_grid_retries_broken_rhythm_and_reconciles_multirests_before_merging_rows(tmp_path, monkeypatch):
    chart = tmp_path / "chart.png"
    assert cv2.imwrite(str(chart), bars_image(stems=(55, 122, 180)))
    rows = [
        {"start": 1, "path": str(chart), "ytop": 25, "ybot": 100, "sp": 20,
         "cells": [(40, 100, 1), (100, 155, 2), (155, 225, 1)]},
        {"start": 4, "path": str(chart), "ytop": 25, "ybot": 100, "sp": 20,
         "cells": [(40, 135, 1), (135, 225, 1)]},
    ]
    names = []
    rest = note(32, extra="<rest/>")

    def recognizer(png, directory):
        names.append(png.name)
        output = directory / f"{png.stem}.mxl"
        if png.stem == "row001_v2_1x":
            measures = [attrs() + note(8, "BD"), rest, rest, note(32, "SD")]
        elif png.stem == "row001_v2_3x":
            padded_img = cv2.imread(str(png))
            assert padded_img.shape[0] > 225 and padded_img.shape[1] > 720
            assert int(padded_img[0, 0, 0]) == 255
            measures = [attrs() + note(32, "BD"), rest, rest, note(32, "SD")]
        elif png.stem == "row004_v2_1x":
            measures = [attrs() + note(32, "HIGH")]
        elif re.fullmatch(r"row004_v2_bar00[45]", png.stem):
            measures = [attrs() + note(32, "HH")]
        else:
            pytest.fail(f"Unexpected OCR input: {png}")
        write_mxl(output, measures)
        return True

    monkeypatch.setattr(omr_bars, "run_audiveris", recognizer)
    progress = []
    grid, total, review = omr_bars.build_grid(
        "fixture", rows_override=rows, bars_dir=tmp_path / "no-crops", cache_dir=tmp_path / "ocr",
        progress=lambda *args: progress.append(args),
    )
    drums = dict(zip(omr_bars.DRUMS, grid))
    assert names == [
        "row001_v2_1x.png",
        "row001_v2_3x.png",
        "row004_v2_1x.png",
        "row004_v2_bar004.png",
        "row004_v2_bar005.png",
    ]
    assert progress == [(1, 2), (2, 2)]
    assert total == 5
    assert np.flatnonzero(drums["Kick"]).tolist() == [0]
    assert np.flatnonzero(drums["Snare"]).tolist() == [48]
    assert np.flatnonzero(drums["Hi-Hat Closed"]).tolist() == [64]
    assert review["misalignedRows"] == [4] and review["rhythmBroken"] == []
    assert any("重叠" in warning for warning in review["warnings"])
    assert all(not any(row[16:48]) for row in grid)


@pytest.mark.parametrize("printed", [True, False])
def test_crop_command_reconciles_repeated_frames_and_chooses_a_cursor_free_row(tmp_path, monkeypatch, printed):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(sys, "argv", ["omr_crops.py", "Fixture", "--step", "8"])
    frames = tmp_path / ".cache" / "omr" / "Fixture" / "frames"
    frames.mkdir(parents=True)
    clear = np.full((320, 500, 3), 255, dtype=np.uint8)
    for top in (70, 195):
        for y in range(top, top + 41, 10):
            clear[y, 25:480] = 0
        for x in (25, 175, 325, 475):
            clear[top:top + 41, x] = 0
        for x in ((60, 215, 390) if top < 100 else (72, 98, 187, 264, 405, 434)):
            clear[top:top + 33, x:x + 2] = 0
    obscured = clear.copy()
    obscured[30:164, 101:106] = (208, 145, 145)
    assert cv2.imwrite(str(frames / "f0002.png"), obscured)
    assert cv2.imwrite(str(frames / "f0010.png"), clear)
    assert cv2.imwrite(str(frames / "f0011.png"), np.full_like(clear, 255))
    monkeypatch.setattr(omr_crops, "ocr_row_number",
                        lambda _image, top, _sp, _left: (1 if top < 100 else 4) if printed else None)
    monkeypatch.setattr(omr_crops, "cell_multiplicity", lambda *_: 1)
    monkeypatch.setattr(omr_crops, "detect_score_header_meta", lambda *_: {"bpmHint": 110})

    omr_crops.main()

    library = tmp_path / "music" / "Fixture"
    rows = json.loads((library / "rows.json").read_text())
    assert [row["start"] for row in rows] == [1, 4]
    assert [len(row["cells"]) for row in rows] == [3, 3]
    assert rows[0]["path"].endswith("f0010.png")
    assert sorted(path.name for path in (library / "bars").glob("*.png")) == [
        f"bar{index:03}.png" for index in range(1, 7)
    ]
    assert not omr_crops.has_blue_cursor(cv2.imread(str(library / "bars" / "bar001.png")))
    assert (library / "_frames" / "f0002_annot.png").is_file()
    assert (library / "_frames" / "f0010_annot.png").is_file()
    assert not (library / "_frames" / "f0011_annot.png").exists()
    assert json.loads((library / "omr_header.json").read_text()) == {"bpmHint": 110}


def test_multirest_safeguard_keeps_full_width_rests_and_ignores_a_narrow_clef_sliver():
    narrow = [(0, 50, 7), (50, 150, 1), (150, 250, 3)]
    assert omr_crops._distrust_leading_multirest(narrow) == [(0, 50, 1), (50, 150, 1), (150, 250, 3)]
    assert narrow[0][2] == 7
    rest = [(0, 100, 7), (100, 200, 1)]
    assert omr_crops._distrust_leading_multirest(rest) == rest


def test_low_res_row_starts_at_2x_and_retries_3x_when_primary_fails(tmp_path, monkeypatch):
    chart = tmp_path / "chart.png"
    assert cv2.imwrite(str(chart), bars_image(stems=(55, 122, 180)))
    rows = [
        {"start": 1, "path": str(chart), "ytop": 25, "ybot": 100, "sp": 12,
         "cells": [(40, 130, 1), (130, 225, 1)]},
    ]
    seen = []

    def recognizer(png, directory):
        seen.append(png.name)
        if png.stem == "row001_v2_2x":
            return False  # simulate Audiveris failure at 2x
        if png.stem == "row001_v2_3x":
            write_mxl(directory / f"{png.stem}.mxl", [attrs() + note(32, "BD"), attrs() + note(32, "SD")])
            return True
        pytest.fail(f"Unexpected OCR input: {png}")

    monkeypatch.setattr(omr_bars, "run_audiveris", recognizer)
    grid, total, review = omr_bars.build_grid(
        "fixture", rows_override=rows, bars_dir=tmp_path / "no-crops", cache_dir=tmp_path / "ocr",
    )
    assert seen == ["row001_v2_2x.png", "row001_v2_3x.png"]
    assert total == 2
    assert review["misalignedRows"] == []
    drums = dict(zip(omr_bars.DRUMS, grid))
    assert np.flatnonzero(drums["Kick"]).tolist() == [0]
    assert np.flatnonzero(drums["Snare"]).tolist() == [16]


def test_audiveris_cache_is_bound_to_the_prepared_image(tmp_path, monkeypatch):
    calls = []

    def recognize(png, directory):
        calls.append(png.name)
        write_mxl(directory / f"{png.stem}.mxl", [attrs() + note(32, "BD")])
        return True

    monkeypatch.setattr(omr_bars, "run_audiveris", recognize)
    image = bars_image(stems=(60,))
    png = tmp_path / "row001.png"
    for prepared in (image, image.copy(), bars_image(stems=(150,))):
        assert omr_bars._audiveris_export(png, prepared) == png.with_suffix(".mxl")
    assert calls == ["row001.png", "row001.png"]


def test_row_band_preserves_generous_triplet_and_hat_margins_without_crossing_neighbors():
    ink = np.zeros(450, dtype=int)
    five = [200, 212, 224, 236, 248]
    ytop, ybot = omr_crops.row_band(
        ink,
        five,
        prev_five=[20, 32, 44, 56, 68],
        next_five=[380, 392, 404, 416, 428],
        sp=12.0,
        H=450,
        width=800,
    )
    assert ytop <= 200 - int(5.0 * 12)
    assert ytop > 68
    assert ybot >= 248 + int(4.5 * 12)
    assert ybot < 380


def test_shuffle8_parse_quantizes_triplet_hits_to_shuffle_offbeat_cells(tmp_path):
    triplet = "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
    # divisions=12 -> 1/3 beat = 4 ticks, 2/3 beat = 8 ticks
    measures = [
        "<attributes><divisions>12</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"
        + note(8, "BD", triplet)
        + note(4, "BD", triplet)
        + note(12, "SD")
        + note(24, extra="<rest/>"),
    ]
    path = tmp_path / "shuffle.mxl"
    write_mxl(path, measures)
    grid, *_ = musicxml_to_grid.parse(path, shuffle_8=True)
    by_drum = dict(zip(musicxml_to_grid.DRUMS, grid))
    # Beat 1 onset (0) + Beat 1 triplet 3rd slot (2/3 beat -> cell 2), Beat 2 Snare (cell 4)
    assert np.flatnonzero(by_drum["Kick"]).tolist() == [0, 2]
    assert np.flatnonzero(by_drum["Snare"]).tolist() == [4]


def test_musicxml_fallback_preserves_a_straight_chart_triplet(tmp_path):
    xml = tmp_path / "triplet.xml"
    xml.write_text(score_xml([
        attrs().replace("<divisions>8</divisions>", "<divisions>12</divisions>")
        + note(4, "BD") + note(4, "BD") + note(40, extra="<rest/>"),
    ]))
    overlays = {}
    grid, *_ = musicxml_to_grid.parse(xml, tuplets_out=overlays)
    assert not any(grid[musicxml_to_grid.DRUMS.index("Kick")])
    assert overlays == {0: [{"start": 0, "len": 4, "count": 3, "rows": ["Kick"],
                            "hits": [{"slot": 0, "drums": {"Kick": 1}},
                                     {"slot": 1, "drums": {"Kick": 1}}]}]}


def test_build_grid_keeps_song_and_warns_on_unresolved_omr_notes(tmp_path, monkeypatch):
    rows = [
        {"start": 1, "path": "", "ytop": 20, "ybot": 100, "sp": 10,
         "cells": [(0, 100, 1), (100, 200, 1)]},
    ]
    unresolved = [("Snare", "4"), ("Hi-Hat Closed", "4"), ("Hi-Hat Closed", "9/2")]

    def fake_omr_row(_song, _row, _wd, *, meta_out=None, broken_out=None, shuffle_8=False):
        if broken_out is not None:
            broken_out.append(1)
        return [
            omr_bars.Measure({"Kick": {0: 1}}),
            omr_bars.Measure({"Kick": {0: 1}}, [], unresolved),
        ]

    monkeypatch.setattr(omr_bars, "omr_row", fake_omr_row)
    grid, total, info = omr_bars.build_grid(
        "fixture", rows_override=rows, bars_dir=tmp_path, cache_dir=tmp_path, allow_visual=False,
    )
    assert total == 2
    by_drum = dict(zip(omr_bars.DRUMS, grid))
    assert np.flatnonzero(by_drum["Kick"]).tolist() == [0, 16]
    assert not any(by_drum["Snare"])
    assert not any(by_drum["Hi-Hat Closed"])
    assert info["unresolvedBars"] == {"2": unresolved}
    assert info["rhythmBroken"] == [2]
    assert any("[2]" in w and "Snare@4, Hi-Hat Closed@4, Hi-Hat Closed@9/2" in w for w in info["warnings"])
    assert not any("声部时值未对齐" in w for w in info["warnings"])


def test_sparse_high_order_drifted_tuplet_flags_broken_and_retries_isolated_bar(tmp_path, monkeypatch):
    # Beat 2 (q=1..2) has a 1/12-beat drifted note at 1 + 11/12 -> sparse 12-tuplet with 2 hits
    xml_path = tmp_path / "drifted.xml"
    xml_path.write_text(score_xml([
        attrs().replace("<divisions>8</divisions>", "<divisions>12</divisions>")
        + note(12, "BD")
        + note(11, "HH") + note(1, "SD")
        + note(24, extra="<rest/>"),
    ]))
    broken = []
    tuplets = {}
    musicxml_to_grid.parse(xml_path, broken_out=broken, tuplets_out=tuplets)
    assert tuplets[0][0]["count"] == 12
    assert musicxml_to_grid.is_suspicious_omr_tuplet(tuplets[0][0])
    assert broken == [0]

    # build_grid retries omr_single_bar when row image is available and adopts the clean bar
    chart = tmp_path / "row.png"
    assert cv2.imwrite(str(chart), bars_image(stems=(50, 140)))
    drifted_tuplet = {"start": 4, "len": 4, "count": 12, "rows": ["Hi-Hat Closed"],
                      "hits": [{"slot": 0, "drums": {"Hi-Hat Closed": 1}}, {"slot": 5, "drums": {"Hi-Hat Closed": 1}}]}
    rows_with_img = [{"start": 1, "path": str(chart), "ytop": 20, "ybot": 100, "sp": 10,
                      "cells": [(0, 100, 1), (100, 200, 1)]}]
    monkeypatch.setattr(omr_bars, "omr_row", lambda *_a, **_k: [
        omr_bars.Measure({"Kick": {0: 1}}),
        omr_bars.Measure({"Kick": {0: 1}}, [drifted_tuplet], []),
    ])
    monkeypatch.setattr(omr_bars, "omr_single_bar", lambda *_a, **_k: omr_bars.Measure({"Kick": {0: 1}, "Snare": {4: 1}}))
    grid, total, info = omr_bars.build_grid(
        "fixture", rows_override=rows_with_img, bars_dir=tmp_path, cache_dir=tmp_path, allow_visual=False,
    )
    assert total == 2
    assert grid[omr_bars.DRUMS.index("Snare")][16 + 4] == 1
    assert "1" not in info["barTuplets"]
    assert info["rhythmBroken"] == []
    assert not any("12" in w for w in info["warnings"])

    # When isolated bar cannot improve (no image path), flags bar and emits clickable warning
    rows_no_img = [{"start": 1, "path": "", "ytop": 20, "ybot": 100, "sp": 10,
                    "cells": [(0, 100, 1), (100, 200, 1)]}]
    _, _, info2 = omr_bars.build_grid(
        "fixture", rows_override=rows_no_img, bars_dir=tmp_path, cache_dir=tmp_path, allow_visual=False,
    )
    assert info2["rhythmBroken"] == [2]
    assert any("[2]" in w and "12" in w for w in info2["warnings"])
    assert not any("声部时值未对齐" in w for w in info2["warnings"])
