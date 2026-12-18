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
