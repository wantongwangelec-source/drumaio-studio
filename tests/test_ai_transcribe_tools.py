"""Unit tests for scripts/ai_transcribe_tools.py (Route B confined helper CLI)."""

from __future__ import annotations

import argparse
import base64
import json
import sys
import types
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scripts import ai_transcribe_tools as tools


def test_resolve_inside_and_find_source(tmp_path: Path) -> None:
    inside = tools._resolve_inside(tmp_path, 'frames/frame_001.jpg')
    assert inside == (tmp_path / 'frames' / 'frame_001.jpg').resolve()
    assert tools._resolve_inside(tmp_path, str(inside)) == inside

    with pytest.raises(ValueError, match='escapes work directory'):
        tools._resolve_inside(tmp_path, '../outside.txt')

    with pytest.raises(ValueError, match='No source'):
        tools._find_source(tmp_path)

    (tmp_path / 'source_meta.json').write_text('{bad json', encoding='utf-8')
    src = tmp_path / 'source.mp4'
    src.write_bytes(b'video')
    assert tools._find_source(tmp_path) == (src, 'source.mp4')

    (tmp_path / 'source_meta.json').write_text(json.dumps({'filename': 'song.mov'}), encoding='utf-8')
    assert tools._find_source(tmp_path) == (src, 'song.mov')


def test_parse_page_spec() -> None:
    assert tools._parse_page_spec('', 10) == []
    assert tools._parse_page_spec('1, 3-5, 4, , 99, 0', 6) == [1, 3, 4, 5]
    assert tools._parse_page_spec('0-2, 5-9', 6) == [1, 2, 5, 6]


def test_cmd_probe(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scripts import desktop_api

    src = tmp_path / 'source.mp3'
    src.write_bytes(b'abc')
    (tmp_path / 'source_meta.json').write_text(json.dumps({'filename': 'demo.mp3'}), encoding='utf-8')
    monkeypatch.setattr(desktop_api, 'probe_source_meta', lambda raw, name: {'kind': 'audio', 'name': name, 'bytes': len(raw)})

    res = tools._cmd_probe(tmp_path)
    assert res == {'kind': 'audio', 'name': 'demo.mp3', 'bytes': 3, 'ok': True, 'sourcePath': str(src)}


def test_cmd_extract_frames_smart_times_and_range(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scripts import desktop_api

    (tmp_path / 'source.mp4').write_bytes(b'vid')
    b64 = base64.b64encode(b'jpgdata').decode('ascii')

    monkeypatch.setattr(
        desktop_api,
        '_sample_video_frames_smart',
        lambda raw, name, max_frames: ([('t=0s', b64)], {'mode': 'smart', 'count': max_frames}),
    )
    smart_res = tools._cmd_extract_frames(tmp_path, argparse.Namespace(smart=True, max=8))
    assert smart_res['ok'] is True
    assert smart_res['sampling'] == {'mode': 'smart', 'count': 8}
    assert Path(smart_res['frames'][0]['path']).read_bytes() == b'jpgdata'

    monkeypatch.setattr(desktop_api, '_probe_video_meta', lambda ffmpeg, path: (10.0, 25.0))
    seen_secs: list[float] = []

    def fake_extract(ffmpeg: str, path: Path, sec: float) -> tuple[str, str]:
        seen_secs.append(round(sec, 2))
        return (f't={sec:.1f}s', b64)

    monkeypatch.setattr(desktop_api, '_extract_jpeg_at', fake_extract)
    times_res = tools._cmd_extract_frames(
        tmp_path,
        argparse.Namespace(smart=False, times='1.5, 50.0', start=None, end=None, count=3),
    )
    assert len(times_res['frames']) == 2
    assert seen_secs[0] == 1.5
    assert seen_secs[1] < 10.0

    seen_secs.clear()
    range_res = tools._cmd_extract_frames(
        tmp_path,
        argparse.Namespace(smart=False, times='', start=4.0, end=2.0, count=1),
    )
    assert len(range_res['frames']) == 1
    assert seen_secs == [4.0]

    seen_secs.clear()
    multi_res = tools._cmd_extract_frames(
        tmp_path,
        argparse.Namespace(smart=False, times='', start=1.0, end=3.0, count=3),
    )
    assert len(multi_res['frames']) == 3
    assert seen_secs == [1.0, 2.0, 3.0]


def test_cmd_render_pdf(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scripts import desktop_api

    (tmp_path / 'source.mp3').write_bytes(b'not pdf')
    with pytest.raises(ValueError, match='not a PDF'):
        tools._cmd_render_pdf(tmp_path, argparse.Namespace(pages='', max_dim=1200))

    (tmp_path / 'source.mp3').unlink()
    (tmp_path / 'source.pdf').write_bytes(b'%PDF-1.4')

    class FakeBitmap:
        def __init__(self) -> None:
            self.closed = False

        def to_pil(self):
            img = MagicMock()
            img.convert.return_value = img
            return img

        def close(self) -> None:
            self.closed = True

    class FakePage:
        def __init__(self) -> None:
            self.closed = False

        def get_size(self) -> tuple[float, float]:
            return (600.0, 800.0)

        def render(self, scale: float) -> FakeBitmap:
            return FakeBitmap()

        def close(self) -> None:
            self.closed = True

    class FakeDoc:
        def __init__(self, raw: bytes) -> None:
            self.pages = [FakePage(), FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def __len__(self) -> int:
            return len(self.pages)

        def __getitem__(self, idx: int) -> FakePage:
            return self.pages[idx]

    fake_pdfium = types.SimpleNamespace(PdfDocument=FakeDoc)
    monkeypatch.setitem(sys.modules, 'pypdfium2', fake_pdfium)
    monkeypatch.setattr(desktop_api, '_encode_jpeg_b64', lambda img: base64.b64encode(b'pagejpg').decode('ascii'))

    res = tools._cmd_render_pdf(tmp_path, argparse.Namespace(pages='1-2', max_dim=1000))
    assert res['ok'] is True
    assert res['pageCount'] == 2
    assert len(res['pages']) == 2
    assert Path(res['pages'][0]['path']).read_bytes() == b'pagejpg'

    with pytest.raises(ValueError, match='No valid PDF pages'):
        tools._cmd_render_pdf(tmp_path, argparse.Namespace(pages='99', max_dim=1000))


def test_cmd_extract_audio_and_parse_score(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scripts import desktop_api, omr_studio_import

    (tmp_path / 'source.txt').write_bytes(b'nope')
    bad = tools._cmd_extract_audio(tmp_path)
    assert bad['ok'] is False and 'Unsupported' in bad['error']

    (tmp_path / 'source.txt').unlink()
    (tmp_path / 'source.mp4').write_bytes(b'vid')
    monkeypatch.setattr(desktop_api, '_extract_video_audio_mp3', lambda raw, name: b'')
    no_track = tools._cmd_extract_audio(tmp_path)
    assert no_track['ok'] is False and 'no extractable' in no_track['error']

    monkeypatch.setattr(desktop_api, '_extract_video_audio_mp3', lambda raw, name: b'MP3BYTES')
    ok_vid = tools._cmd_extract_audio(tmp_path)
    assert ok_vid['ok'] is True and ok_vid['bytes'] == 8

    (tmp_path / 'source.mp4').unlink()
    (tmp_path / 'source.wav').write_bytes(b'wav')
    monkeypatch.setattr(omr_studio_import, 'convert_audio', lambda raw, suffix: b'WAV2MP3')
    ok_aud = tools._cmd_extract_audio(tmp_path)
    assert ok_aud['ok'] is True and ok_aud['bytes'] == 7

    (tmp_path / 'source.wav').unlink()
    (tmp_path / 'source.dmo').write_bytes(b'dmo')
    monkeypatch.setattr(
        omr_studio_import,
        'parse_score',
        lambda name, raw: {
            'format': 'dmo',
            'warnings': ['w1'],
            'pattern': {'bars': 4, 'bpm': 110, 'timeSignature': [4, 4], 'drums': ['Kick'], 'barTuplets': {'0': [{}], 'x': [{}]}},
        },
    )
    parsed = tools._cmd_parse_score(tmp_path)
    assert parsed['ok'] is True
    assert parsed['tupletBars'] == [1]
    assert parsed['warnings'] == ['w1']
    assert Path(parsed['path']).is_file()


def test_cmd_run_adt_and_validate_candidate(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scripts import desktop_api, omr_studio as studio

    (tmp_path / 'source.wav').write_bytes(b'wav')
    monkeypatch.setattr(studio, '_default_adt_transcriber', lambda: 'fake')

    fake_pipe = types.SimpleNamespace(
        run_pipeline=lambda *a, **k: {'pattern': {'bars': 8, 'bpm': 128}},
    )
    monkeypatch.setitem(sys.modules, 'drummer_adt.pipeline', fake_pipe)
    ok = tools._cmd_run_adt(tmp_path)
    assert ok['ok'] is True and ok['bars'] == 8 and ok['bpm'] == 128
    assert Path(ok['path']).is_file()

    def boom(*a, **k):
        raise RuntimeError('adt fail')

    monkeypatch.setitem(sys.modules, 'drummer_adt.pipeline', types.SimpleNamespace(run_pipeline=boom))
    err = tools._cmd_run_adt(tmp_path)
    assert err['ok'] is False and 'adt fail' in err['error']

    with pytest.raises(ValueError, match='File not found'):
        tools._cmd_validate_candidate(tmp_path, 'missing.json')

    (tmp_path / 'bad.json').write_text('[]', encoding='utf-8')
    with pytest.raises(ValueError, match='must be an object'):
        tools._cmd_validate_candidate(tmp_path, 'bad.json')

    (tmp_path / 'cand.json').write_text(json.dumps({'pattern': {'bars': 2}}), encoding='utf-8')
    monkeypatch.setattr(
        desktop_api,
        '_finalize_ai_candidate',
        lambda *a, **k: {'pattern': {'bars': 2, 'bpm': 120}, 'events': [1, 2], 'warnings': ['w']},
    )
    monkeypatch.setattr(
        desktop_api,
        '_candidate_check',
        lambda finalized: {'findings': [{'severity': 'info'}, {'severity': 'warning', 'msg': 'x'}]},
    )
    val = tools._cmd_validate_candidate(tmp_path, 'cand.json')
    assert val['ok'] is True and val['events'] == 2 and len(val['playability']) == 1


def test_main_dispatch_and_error_exit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as exc_missing:
        tools.main(['--work-dir', str(tmp_path / 'nope'), 'probe'])
    assert exc_missing.value.code == 1
    assert json.loads(capsys.readouterr().out)['ok'] is False

    monkeypatch.setattr(tools, '_cmd_probe', lambda wd: {'ok': True, 'kind': 'audio'})
    with pytest.raises(SystemExit) as exc_ok:
        tools.main(['--work-dir', str(tmp_path), 'probe'])
    assert exc_ok.value.code == 0
    assert json.loads(capsys.readouterr().out) == {'ok': True, 'kind': 'audio'}

    def fail(wd):
        raise RuntimeError('explode')

    monkeypatch.setattr(tools, '_cmd_parse_score', fail)
    with pytest.raises(SystemExit) as exc_err:
        tools.main(['--work-dir', str(tmp_path), 'parse-score'])
    assert exc_err.value.code == 1
    assert 'explode' in json.loads(capsys.readouterr().out)['error']
