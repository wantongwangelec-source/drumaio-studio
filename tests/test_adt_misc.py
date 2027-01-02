"""Focused unit tests for drummer_adt.complexity_router and drummer_adt.mt3_t5_compat."""

from __future__ import annotations

import sys
import types
from pathlib import Path

import numpy as np
import pytest

from sidecar.src.drummer_adt import complexity_router, mt3_t5_compat


def test_complexity_router_empty_sparse_and_dense(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    wav = tmp_path / 'drums.wav'
    wav.write_bytes(b'placeholder')

    # Empty audio -> adtof, zeros
    monkeypatch.setattr(complexity_router.librosa, 'load', lambda *a, **k: (np.array([], dtype=np.float32), 22050))
    dec_empty = complexity_router.route(wav)
    assert dec_empty.transcriber == 'adtof'
    assert dec_empty.as_dict() == {
        'transcriber': 'adtof',
        'p95_density': 0,
        'p99_density': 0,
        'max_density': 0,
        'score': 0.0,
        'threshold': complexity_router.DENSE_KICK_THRESHOLD,
    }

    # Silent audio (onset envelope all zeros)
    monkeypatch.setattr(complexity_router.librosa, 'load', lambda *a, **k: (np.zeros(22050, dtype=np.float32), 22050))
    assert complexity_router._kick_band_onsets(wav).size == 0

    # Sparse kick onsets -> adtof
    monkeypatch.setattr(complexity_router, '_kick_band_onsets', lambda p: np.array([0.5, 1.5]))
    monkeypatch.setattr(complexity_router.librosa, 'get_duration', lambda path: 4.0)
    dec_sparse = complexity_router.route(wav)
    assert dec_sparse.transcriber == 'adtof'
    assert dec_sparse.max_density == 1

    # Dense kick burst -> jarredou
    monkeypatch.setattr(
        complexity_router,
        '_kick_band_onsets',
        lambda p: np.linspace(0.0, 4.0, 40, endpoint=False),
    )
    dec_dense = complexity_router.route(wav)
    assert dec_dense.transcriber == 'jarredou'
    assert dec_dense.p95_density >= complexity_router.DENSE_KICK_THRESHOLD


def test_mt3_t5_compat_apply_patches_and_respects_version(monkeypatch: pytest.MonkeyPatch) -> None:
    seen_kwargs: list[dict] = []

    class FakeT5Attention:
        def forward(self, hidden_states, *args, **kwargs):
            seen_kwargs.append(dict(kwargs))
            return 'ok'

    fake_modeling = types.SimpleNamespace(T5Attention=FakeT5Attention)
    fake_torch = types.SimpleNamespace(arange=lambda n, device=None: list(range(n)))
    fake_transformers = types.SimpleNamespace(__version__='4.57.0')
    monkeypatch.setitem(sys.modules, 'torch', fake_torch)
    monkeypatch.setitem(sys.modules, 'transformers', fake_transformers)
    monkeypatch.setitem(sys.modules, 'transformers.models.t5', types.SimpleNamespace(modeling_t5=fake_modeling))

    # Older transformers (< 4.57) is a safe no-op
    monkeypatch.setattr(mt3_t5_compat, '_PATCHED', False)
    fake_transformers.__version__ = '4.45.2'
    mt3_t5_compat.apply()
    assert FakeT5Attention().forward(None) == 'ok'
    assert 'cache_position' not in seen_kwargs[-1]

    # Newer transformers (>= 4.57) injects cache_position only for no-cache full-sequence calls
    monkeypatch.setattr(mt3_t5_compat, '_PATCHED', False)
    fake_transformers.__version__ = '4.57.1'
    mt3_t5_compat.apply()
    mt3_t5_compat.apply()  # idempotent

    class Hidden:
        shape = (1, 5, 8)
        device = 'cpu'

    attn = FakeT5Attention()
    attn.forward(Hidden())
    assert seen_kwargs[-1]['cache_position'] == [0, 1, 2, 3, 4]

    # Cached/cross-attention call is left untouched
    attn.forward(Hidden(), key_value_states='kv')
    assert 'cache_position' not in seen_kwargs[-1]
