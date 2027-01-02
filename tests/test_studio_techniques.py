"""Focused tests for scripts/studio/techniques.py validation and legacy recovery."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts.studio import techniques


def test_split_and_validate_techniques_errors() -> None:
    drums = ['Snare']
    grid = [[1, 0, 0, 0]]
    assert techniques.split_techniques(None, grid, drums, 4, [4]) == [{}]
    assert techniques.split_techniques({'Snare:0': 'snare-rimshot'}, grid, drums, 4, [4]) == [{'Snare:0': 'snare-rimshot'}]

    for bad in (
        [],
        {'Snare': 'snare-rimshot'},
        {'Snare:abc': 'snare-rimshot'},
        {'Kick:0': 'snare-rimshot'},
        {'Snare:0': 'ride-bell'},
        {'Snare:1': 'snare-rimshot'},
    ):
        with pytest.raises(ValueError):
            techniques.split_techniques(bad, grid, drums, 4, [4])

    assert techniques.validate_local_techniques({'Snare:0': 'snare-cross-stick'}, grid, drums, 0, 4, 4) == {
        'Snare:0': 'snare-cross-stick',
    }
    with pytest.raises(ValueError, match='requires a hit'):
        techniques.validate_local_techniques({'Snare:2': 'snare-rimshot'}, grid, drums, 0, 4, 4)


def test_stored_techniques_legacy_recovery_and_mismatch(tmp_path: Path) -> None:
    drums = ['Snare']
    grid = [[1, 0, 0, 0]]
    assert techniques.stored_techniques(tmp_path, [{}], grid, drums, 4, [[4, 4]]) == []

    (tmp_path / 'document_source.json').write_text(
        json.dumps({'pattern': {'bars': 1, 'drums': drums, 'grid': grid, 'cellTechniques': {'Snare:0': 'snare-rimshot'}}}),
        encoding='utf-8',
    )
    assert techniques.stored_techniques(tmp_path, [{}], grid, drums, 4, [[4, 4]]) == [{'Snare:0': 'snare-rimshot'}]

    with pytest.raises(ValueError, match='Reimport'):
        techniques.stored_techniques(tmp_path, [{}], [[0, 1, 0, 0]], drums, 4, [[4, 4]])


def test_cv_io_and_source_tempo_edge_cases(tmp_path: Path) -> None:
    import numpy as np
    from scripts.studio import cv_io, source_tempo

    assert cv_io.imwrite_unicode(tmp_path / 'none.png', None) is False
    empty = tmp_path / 'empty.png'
    empty.write_bytes(b'')
    assert cv_io.imread_unicode(empty) is None
    assert cv_io.imread_unicode(tmp_path / 'missing.png') is None

    img = np.full((8, 8, 3), 255, dtype=np.uint8)
    uni_path = tmp_path / '子目录' / '测试图.png'
    assert cv_io.imwrite_unicode(uni_path, img) is True
    assert cv_io.imread_unicode(uni_path).shape == (8, 8, 3)

    assert source_tempo.checked_source_tempo(None, 4) is None
    assert source_tempo.checked_source_tempo({'bpm': 120, 'barBpmOverrides': {'1': 118.5}}, 4) == {
        'bpm': 120,
        'barBpmOverrides': {'1': 118.5},
    }
    for bad in (
        'bad',
        {'bpm': 10},
        {'bpm': 120, 'barBpmOverrides': []},
        {'bpm': 120, 'barBpmOverrides': {'9': 120}},
        {'bpm': 120, 'barBpmOverrides': {'0': 120, '00': 121}},
    ):
        with pytest.raises(ValueError):
            source_tempo.checked_source_tempo(bad, 4)
