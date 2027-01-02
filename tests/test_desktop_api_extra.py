"""Extra unit tests for scripts/desktop_api.py metadata probing and strategy selection."""

from __future__ import annotations

import io
import json
import sys
import types
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest
from PIL import Image

from scripts import desktop_api


def test_probe_source_meta_categories_and_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match='Unsupported file format'):
        desktop_api.probe_source_meta(b'x', 'notes.txt')

    # Image dimensions
    buf = io.BytesIO()
    Image.new('RGB', (320, 180), 'white').save(buf, format='PNG')
    img_meta = desktop_api.probe_source_meta(buf.getvalue(), 'chart.png')
    assert img_meta['category'] == 'image'
    assert img_meta['width'] == 320 and img_meta['height'] == 180

    # Corrupt image stays graceful
    bad_img = desktop_api.probe_source_meta(b'notpng', 'broken.png')
    assert bad_img['category'] == 'image' and 'width' not in bad_img

    # PDF page count via fake pypdfium2
    class FakeDoc:
        def __init__(self, raw: bytes) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def __len__(self) -> int:
            return 3

    monkeypatch.setitem(sys.modules, 'pypdfium2', types.SimpleNamespace(PdfDocument=FakeDoc))
    pdf_meta = desktop_api.probe_source_meta(b'%PDF', 'score.pdf')
    assert pdf_meta['category'] == 'pdf' and pdf_meta['pageCount'] == 3

    # Video / audio duration, fps, hasAudio parsing from ffmpeg stderr
    fake_run = MagicMock(
        return_value=types.SimpleNamespace(
            stderr=b'Duration: 00:01:02.50, start: 0.0\nStream #0:0: Video: h264, 30 fps\nStream #0:1: Audio: aac',
        ),
    )
    monkeypatch.setattr(desktop_api.subprocess, 'run', fake_run)
    vid_meta = desktop_api.probe_source_meta(b'mp4', 'cover.mp4')
    assert vid_meta['category'] == 'video'
    assert vid_meta['durationSec'] == 62.5
    assert vid_meta['fps'] == 30.0
    assert vid_meta['hasAudio'] is True

    aud_meta = desktop_api.probe_source_meta(b'mp3', 'track.mp3')
    assert aud_meta['category'] == 'audio'

    score_meta = desktop_api.probe_source_meta(b'dmo', 'chart.dmo')
    assert score_meta['category'] == 'score'


def test_choose_ai_strategy_and_cli_strategy(monkeypatch: pytest.MonkeyPatch) -> None:
    # Static image bypasses network / CLI
    assert desktop_api.choose_ai_strategy(b'png', 'a.png', 'https://api.example/v1/chat/completions', 'm', 'k')[0] == 'vision'
    assert desktop_api.choose_ai_strategy_with_cli(b'pdf', 'a.pdf', 'codex')[0] == 'vision'

    monkeypatch.setattr(desktop_api, '_sample_video_frames', lambda *a, **k: [('t=1s', 'AAA')])

    class FakeResp:
        def __init__(self, status: int, payload: dict) -> None:
            self.status_code = status
            self.content = json.dumps(payload).encode('utf-8')
            self._payload = payload

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, resp: FakeResp) -> None:
            self._resp = resp

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def post(self, *a, **k):
            return self._resp

    # API chooses OMR
    monkeypatch.setattr(
        desktop_api.httpx,
        'Client',
        lambda **k: FakeClient(FakeResp(200, {'choices': [{'message': {'content': '{"strategy":"omr","reason":"clean sheet"}'}}]})),
    )
    strat, reason = desktop_api.choose_ai_strategy(b'vid', 'a.mp4', 'https://api.example/v1/chat/completions', 'm', 'k')
    assert strat == 'omr' and reason == 'clean sheet'

    # Non-200 falls back to vision
    monkeypatch.setattr(
        desktop_api.httpx,
        'Client',
        lambda **k: FakeClient(FakeResp(500, {})),
    )
    assert desktop_api.choose_ai_strategy(b'vid', 'a.mp4', 'https://api.example/v1/chat/completions', 'm', 'k')[0] == 'vision'

    # HTTP error falls back to vision
    class ErrClient(FakeClient):
        def post(self, *a, **k):
            raise httpx.ConnectError('down')

    monkeypatch.setattr(desktop_api.httpx, 'Client', lambda **k: ErrClient(FakeResp(200, {})))
    assert desktop_api.choose_ai_strategy(b'vid', 'a.mp4', 'https://api.example/v1/chat/completions', 'm', 'k')[0] == 'vision'

    # CLI chooses OMR, handles bad JSON, re-raises cancel
    from scripts import ai_cli

    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', lambda *a, **k: {'strategy': 'omr', 'reason': 'engraved'})
    assert desktop_api.choose_ai_strategy_with_cli(b'vid', 'a.mp4', 'codex') == ('omr', 'engraved')

    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', lambda *a, **k: (_ for _ in ()).throw(ValueError('bad')))
    assert desktop_api.choose_ai_strategy_with_cli(b'vid', 'a.mp4', 'codex')[0] == 'vision'

    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', lambda *a, **k: (_ for _ in ()).throw(ai_cli.CLIAnalysisCancelled('stop')))
    with pytest.raises(ai_cli.CLIAnalysisCancelled):
        desktop_api.choose_ai_strategy_with_cli(b'vid', 'a.mp4', 'codex')


def test_post_api_json_success_and_error_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeResp:
        def __init__(self, status: int, body: bytes, payload: dict | None = None) -> None:
            self.status_code = status
            self.content = body
            self._payload = payload or {}

        def json(self):
            return self._payload

    def make_client(resp: FakeResp):
        class FakeClient:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def post(self, *a, **k):
                return resp

        return FakeClient()

    ok_payload = {'choices': [{'finish_reason': 'stop', 'message': {'content': '{"bars": 4}'}}]}
    monkeypatch.setattr(desktop_api.httpx, 'Client', lambda **k: make_client(FakeResp(200, b'{}', ok_payload)))
    assert desktop_api._post_api_json('https://api.example/v1', 'm', 'k', []) == {'bars': 4}

    monkeypatch.setattr(desktop_api.httpx, 'Client', lambda **k: make_client(FakeResp(502, b'')))
    with pytest.raises(ValueError, match='HTTP 502'):
        desktop_api._post_api_json('https://api.example/v1', 'm', 'k', [])

    monkeypatch.setattr(desktop_api.httpx, 'Client', lambda **k: make_client(FakeResp(200, b'x' * (8 * 1024 * 1024 + 1))))
    with pytest.raises(ValueError, match='exceeds limit'):
        desktop_api._post_api_json('https://api.example/v1', 'm', 'k', [])

    trunc_payload = {'choices': [{'finish_reason': 'length', 'message': {'content': '{'}}]}
    monkeypatch.setattr(desktop_api.httpx, 'Client', lambda **k: make_client(FakeResp(200, b'{}', trunc_payload)))
    with pytest.raises(ValueError, match='incomplete'):
        desktop_api._post_api_json('https://api.example/v1', 'm', 'k', [])
