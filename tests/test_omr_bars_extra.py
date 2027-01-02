"""Extra unit tests for scripts/omr_bars.py DP alignment and cell helpers."""

from __future__ import annotations

import numpy as np
import pytest

from scripts import omr_bars


def test_align_cells_to_columns_all_paths() -> None:
    assert omr_bars.align_cells_to_columns([], [100, 200], 1000, 10) == {}

    # No columns falls back to uniform model
    uniform = omr_bars.align_cells_to_columns([0, 4, 8], [], 1000, 10)
    assert uniform == {c: omr_bars.uniform_cell_x(c, 1000) for c in (0, 4, 8)}

    # Matched 1-to-1 columns (extra column skipped)
    matched = omr_bars.align_cells_to_columns([0, 4, 8, 12], [130, 160, 380, 630, 880], 1000, 10)
    assert list(matched.keys()) == [0, 4, 8, 12]
    assert matched[0] < matched[4] < matched[8] < matched[12]

    # More cells than columns exercises interpolation and edge extrapolation
    sparse = omr_bars.align_cells_to_columns([0, 2, 4, 8, 12, 14], [350, 650], 1000, 10)
    assert len(sparse) == 6
    assert sparse[0] < sparse[2] < sparse[4] < sparse[8] < sparse[12] < sparse[14]

    # Exact match with unsorted inputs
    exact = omr_bars.align_cells_to_columns([12, 0], [880, 130], 1000, 10)
    assert exact[0] == 130 and exact[12] == 880


def test_cell_x_map_delegates_to_stem_columns(monkeypatch: pytest.MonkeyPatch) -> None:
    gray = np.full((100, 800), 255, dtype=np.uint8)
    monkeypatch.setattr(omr_bars, 'stem_columns', lambda g, f, s: [120, 420])
    out = omr_bars.cell_x_map(gray, [20, 30, 40, 50, 60], 10, [0, 8])
    assert out == {0: 120, 8: 420}


def test_circled_x_and_open_hh_cells(monkeypatch: pytest.MonkeyPatch) -> None:
    import cv2

    assert omr_bars.circled_x_cells('s', 1, []) == set()
    assert omr_bars.open_hh_cells('s', 1, []) == set()

    # Draw a crisp small ring ('o') above the top staff line
    img = np.full((160, 400), 255, dtype=np.uint8)
    for y in (80, 90, 100, 110, 120):
        img[y, :] = 0
    cv2.circle(img, (150, 62), 6, 0, 2)

    monkeypatch.setattr(omr_bars, 'imread_unicode', lambda p, flag=0: None)
    assert omr_bars.circled_x_cells('s', 1, [0, 4]) == set()
    assert omr_bars.open_hh_cells('s', 1, [0, 4]) == set()

    monkeypatch.setattr(omr_bars, 'imread_unicode', lambda p, flag=0: img)
    monkeypatch.setattr(omr_bars, 'staff_lines', lambda g: ([80, 90, 100, 110, 120], 10))
    monkeypatch.setattr(omr_bars, 'cell_x_map', lambda g, f, sp, cells: {0: 150, 4: 300})
    assert omr_bars.open_hh_cells('s', 1, [0, 4]) == {0}

    monkeypatch.setattr(omr_bars, 'dark_count', lambda *a: 999)
    monkeypatch.setattr(omr_bars, 'ring_score', lambda *a: 0.9)
    assert omr_bars.circled_x_cells('s', 1, [0, 4]) == {0}

    # No staff lines returns empty
    monkeypatch.setattr(omr_bars, 'staff_lines', lambda g: ([], 10))
    assert omr_bars.circled_x_cells('s', 1, [0]) == set()
    assert omr_bars.open_hh_cells('s', 1, [0]) == set()


def test_run_audiveris_sync_and_cancellable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess
    import threading
    import types

    png = tmp_path / 'bar.png'
    png.write_bytes(b'png')

    # Sync: OK, non-zero, timeout, missing binary
    monkeypatch.setattr(omr_bars.subprocess, 'run', lambda *a, **k: types.SimpleNamespace(returncode=0, stdout='', stderr=''))
    assert omr_bars.run_audiveris(png, tmp_path) is True

    monkeypatch.setattr(omr_bars.subprocess, 'run', lambda *a, **k: types.SimpleNamespace(returncode=1, stdout='out', stderr='err'))
    assert omr_bars.run_audiveris(png, tmp_path) is False

    def raise_timeout(*a, **k):
        raise subprocess.TimeoutExpired(cmd='aud', timeout=1)

    monkeypatch.setattr(omr_bars.subprocess, 'run', raise_timeout)
    assert omr_bars.run_audiveris(png, tmp_path) is False

    def raise_missing(*a, **k):
        raise FileNotFoundError('missing')

    monkeypatch.setattr(omr_bars.subprocess, 'run', raise_missing)
    with pytest.raises(RuntimeError, match='Audiveris'):
        omr_bars.run_audiveris(png, tmp_path)

    # Cancellable context
    ev = threading.Event()
    hooked = []
    omr_bars._CANCEL_CTX.cancel_event = ev
    omr_bars._CANCEL_CTX.proc_hooks = (lambda p: hooked.append('reg'), lambda p: hooked.append('unreg'))
    try:
        ev.set()
        with pytest.raises(omr_bars.JobCancelled):
            omr_bars.run_audiveris(png, tmp_path)

        ev.clear()

        class FakeProc:
            returncode = 0

            def communicate(self, timeout=None):
                return ('', '')

        monkeypatch.setattr(omr_bars.subprocess, 'Popen', lambda *a, **k: FakeProc())
        assert omr_bars.run_audiveris(png, tmp_path) is True
        assert hooked == ['reg', 'unreg']

        class FailProc:
            returncode = 2

            def communicate(self, timeout=None):
                return ('o', 'e')

        monkeypatch.setattr(omr_bars.subprocess, 'Popen', lambda *a, **k: FailProc())
        assert omr_bars.run_audiveris(png, tmp_path) is False

        monkeypatch.setattr(omr_bars.subprocess, 'Popen', raise_missing)
        with pytest.raises(RuntimeError, match='Audiveris'):
            omr_bars.run_audiveris(png, tmp_path)
    finally:
        omr_bars._CANCEL_CTX.cancel_event = None
        omr_bars._CANCEL_CTX.proc_hooks = None
