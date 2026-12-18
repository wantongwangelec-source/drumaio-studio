"""Time-signature model: mirrors `web/src/drummer-shared/domain/meter.ts`.

The two must agree on every rule, because they read and write the same documents.
"""
import pytest


def test_valid_meter_accepts_exactly_what_drummer_accepts():
    from scripts.studio.meter import valid_meter

    for meter in ([4, 4], [3, 4], [6, 8], [7, 8], [5, 4], [12, 8], [2, 2], [3, 16], [16, 4], [1, 4]):
        assert valid_meter(meter), meter
    for bad in ([0, 4], [17, 4], [4, 3], [4, 5], [4, 32], [2.5, 4], [4], [4, 4, 4], "4/4", None,
                True, [True, 4]):
        assert not valid_meter(bad), bad


def test_sixteenth_steps_lays_every_meter_on_one_sixteenth_grid():
    from scripts.studio.meter import sixteenth_steps, quarter_notes_per_bar

    assert sixteenth_steps([4, 4]) == 16
    assert sixteenth_steps([3, 4]) == 12
    assert sixteenth_steps([6, 8]) == 12   # 6/8 stays 6/8 — never rewritten as 3/4
    assert sixteenth_steps([7, 8]) == 14
    assert sixteenth_steps([5, 8]) == 10
    assert sixteenth_steps([12, 8]) == 24
    assert sixteenth_steps([2, 2]) == 16
    assert sixteenth_steps([3, 16]) == 3
    # Tempo is measured in quarter notes: 6/8 lasts three, 7/8 three and a half.
    assert quarter_notes_per_bar([6, 8]) == 3
    assert quarter_notes_per_bar([7, 8]) == 3.5
    assert quarter_notes_per_bar([4, 4]) == 4


def test_bar_meters_reads_default_and_per_bar_overrides():
    from scripts.studio.meter import bar_meters, bar_steps, grid_stride, is_padding_cell

    doc = {"ts": 4, "cellsPerBar": 16, "bars": [{}, {"meter": [6, 8]}, {}]}
    assert bar_meters(doc, 3) == [[4, 4], [6, 8], [4, 4]]
    assert grid_stride(bar_meters(doc, 3)) == 16
    assert [bar_steps(m) for m in bar_meters(doc, 3)] == [16, 12, 16]
    assert is_padding_cell([6, 8], 12) and not is_padding_cell([6, 8], 11)

    # Without any override a 6/8 score is twelve columns wide throughout.
    uniform = {"ts": 6, "cellsPerBar": 12, "timeSignature": [6, 8], "bars": [{}, {}]}
    assert bar_meters(uniform, 2) == [[6, 8], [6, 8]]
    assert grid_stride(bar_meters(uniform, 2)) == 12


def test_reads_legacy_documents_that_only_carry_a_beat_count():
    from scripts.studio.meter import bar_meters, default_meter

    # Documents written before meters had a note value: `ts` is the numerator of an x/4 meter.
    assert default_meter({"ts": 5}) == [5, 4]
    assert default_meter({}) == [4, 4]
    assert default_meter({"ts": 4, "timeSignature": [4, 4]}) == [4, 4]
    assert default_meter({"timeSignature": [6, 8]}) == [6, 8]
    assert bar_meters({"ts": 3, "bars": [{}, {}]}, 2) == [[3, 4], [3, 4]]


def test_rejects_documents_whose_two_meter_fields_disagree():
    from scripts.studio.meter import default_meter

    # `ts` and `timeSignature` are both authoritative. A document where they contradict each
    # other is corrupt: refuse it rather than silently trusting one field over the other.
    with pytest.raises(ValueError):
        default_meter({"ts": 4, "timeSignature": [6, 8]})
    with pytest.raises(ValueError):
        default_meter({"ts": "4", "timeSignature": [4, 4]})


def test_rejects_inconsistent_or_malformed_meters():
    from scripts.studio.meter import bar_meters, default_meter

    with pytest.raises(ValueError):
        default_meter({"timeSignature": [6, 5]})
    with pytest.raises(ValueError):
        default_meter({"timeSignature": "6/8"})
    with pytest.raises(ValueError):
        default_meter({"ts": 0})
    with pytest.raises(ValueError):
        bar_meters({"ts": 4, "bars": [{"meter": [4, 7]}]}, 1)
    with pytest.raises(ValueError):
        bar_meters({"ts": 4, "bars": [{"meter": [0, 4]}]}, 1)


def test_valid_bar_meters_validates_override_maps_the_way_drummer_storage_does():
    from scripts.studio.meter import valid_bar_meters

    assert valid_bar_meters(None, 4)
    assert valid_bar_meters({}, 4)
    assert valid_bar_meters({"1": [6, 8]}, 4)
    assert valid_bar_meters({"0": [7, 8], "3": [5, 4]}, 4)
    assert not valid_bar_meters({"4": [6, 8]}, 4)
    assert not valid_bar_meters({"-1": [6, 8]}, 4)
    assert not valid_bar_meters({"01": [6, 8]}, 4)
    assert not valid_bar_meters({"1": [6, 5]}, 4)
    assert not valid_bar_meters([[6, 8]], 4)
    assert not valid_bar_meters([], 4)


def test_stride_must_be_the_widest_bar_and_match_every_row():
    from scripts.studio.meter import validate_stride

    validate_stride(16, [16, 16])       # uniform 4/4
    validate_stride(12, [12, 12, 12])   # uniform 6/8
    # A mixed score is laid out at its widest bar; narrower bars are padded.
    validate_stride(16, [16, 12, 16])
    validate_stride(24, [16, 24, 4])

    # Too narrow (a bar would not fit), wider than any bar, or not positive.
    for stride, widths in ((12, [16, 16]), (8, [12, 12]), (20, [16, 16]), (0, [16]), (-16, [16])):
        with pytest.raises(ValueError):
            validate_stride(stride, widths)
