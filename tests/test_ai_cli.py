"""Focused unit tests for scripts/ai_cli.py covering discovery, spawn, and agent execution."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import types
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scripts import ai_cli


def test_list_versioned_node_bins_and_build_search_dirs(tmp_path: Path) -> None:
    nvm = tmp_path / '.nvm' / 'versions' / 'node'
    (nvm / 'v20.10.0' / 'bin').mkdir(parents=True)
    (nvm / 'v22.2.0' / 'bin').mkdir(parents=True)
    (nvm / '.hidden' / 'bin').mkdir(parents=True)

    bins = ai_cli._list_versioned_node_bins(nvm, ('bin',))
    assert bins == [str(nvm / 'v22.2.0' / 'bin'), str(nvm / 'v20.10.0' / 'bin')]
    assert ai_cli._list_versioned_node_bins(tmp_path / 'missing', ('bin',)) == []

    # POSIX search dirs include nvm bins and deduplicate
    posix_dirs = ai_cli.build_cli_search_dirs(
        platform='darwin',
        env={'PATH': '/usr/bin:/usr/bin'},
        home_dir=tmp_path,
        login_shell_path='/custom/bin:/usr/bin',
    )
    assert '/custom/bin' in posix_dirs
    assert str(nvm / 'v22.2.0' / 'bin') in posix_dirs
    assert posix_dirs.count('/usr/bin') == 1

    # Windows search dirs include npm, pnpm, scoop, and deduplicate case-insensitively
    win_dirs = ai_cli.build_cli_search_dirs(
        platform='win32',
        env={'Path': 'C:\\Tools;c:\\tools', 'APPDATA': 'C:\\Users\\a\\AppData\\Roaming', 'LOCALAPPDATA': 'C:\\Users\\a\\AppData\\Local'},
        home_dir=tmp_path,
        login_shell_path='',
    )
    assert sum(1 for d in win_dirs if d.lower() == 'c:\\tools') == 1
    assert any('scoop' in d.lower() for d in win_dirs)


def test_resolve_cli_executable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert ai_cli.resolve_cli_executable('') == ''
    assert ai_cli.resolve_cli_executable('bad\ncmd') == ''

    # Explicit path found / missing
    exe = tmp_path / 'mycli'
    exe.write_text('#!/bin/sh\n', encoding='utf-8')
    exe.chmod(0o755)
    assert ai_cli.resolve_cli_executable(str(exe)) == str(exe)
    assert ai_cli.resolve_cli_executable(str(tmp_path / 'missing')) == ''

    # POSIX lookup in PATH dir (skip on Windows where tmp_path contains "C:" which splits on ":")
    if sys.platform != 'win32':
        bin_dir = tmp_path / 'bin'
        bin_dir.mkdir()
        tool = bin_dir / 'codex'
        tool.write_text('#!/bin/sh\n', encoding='utf-8')
        tool.chmod(0o755)
        monkeypatch.setattr(ai_cli, '_read_login_shell_path', lambda *a, **k: '')
        assert ai_cli.resolve_cli_executable('codex', platform='linux', env={'PATH': str(bin_dir)}, home_dir=tmp_path) == str(tool)

    # Windows extension resolution prefers .cmd/.exe
    wdir = tmp_path / 'wbin'
    wdir.mkdir()
    wexe = wdir / 'codex.exe'
    wexe.write_text('bin', encoding='utf-8')
    assert ai_cli.resolve_cli_executable('codex', platform='win32', env={'PATH': str(wdir)}, home_dir=tmp_path) == str(wexe)
    assert ai_cli.resolve_cli_executable('codex.exe', platform='win32', env={'PATH': str(wdir)}, home_dir=tmp_path) == str(wexe)

    # Fallback to shutil.which
    monkeypatch.setattr(ai_cli.shutil, 'which', lambda name, path=None: '/fallback/tool')
    assert ai_cli.resolve_cli_executable('othertool', platform='linux', env={'PATH': ''}, home_dir=tmp_path) == '/fallback/tool'


def test_split_cli_args() -> None:
    assert ai_cli.split_cli_args('') == []
    assert ai_cli.split_cli_args('--flag "hello world" \'a b\' "say \\"hi\\""') == [
        '--flag', 'hello world', 'a b', 'say "hi"',
    ]
    assert ai_cli.split_cli_args('"unterminated') == ['unterminated']


def test_run_probe_command_ok_fail_and_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    ok, out, err = ai_cli._run_probe_command(
        sys.executable,
        ['-c', 'print("hello")'],
        timeout=5.0,
    )
    assert ok is True and 'hello' in out

    ok_fail, _, err_fail = ai_cli._run_probe_command(
        sys.executable,
        ['-c', 'import sys; sys.stderr.write("bad"); sys.exit(2)'],
        timeout=5.0,
    )
    assert ok_fail is False and 'bad' in err_fail

    ok_to, _, err_to = ai_cli._run_probe_command(
        sys.executable,
        ['-c', 'import time; time.sleep(5)'],
        timeout=0.15,
    )
    assert ok_to is False and 'Timed out' in err_to

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: (_ for _ in ()).throw(OSError('no exe')))
    ok_os, _, err_os = ai_cli._run_probe_command('nope', [])
    assert ok_os is False and 'no exe' in err_os


def test_discover_cli_models_all_presets(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Codex cache + config.toml
    codex_dir = tmp_path / '.codex'
    codex_dir.mkdir()
    (codex_dir / 'config.toml').write_text('model = "gpt-6"\n', encoding='utf-8')
    (codex_dir / 'models_cache.json').write_text(
        json.dumps({
            'models': [
                {'slug': 'hidden', 'visibility': 'hide'},
                {'slug': '', 'display_name': 'empty'},
                {
                    'slug': 'gpt-6',
                    'display_name': 'GPT 6',
                    'default_reasoning_level': 'high',
                    'supported_reasoning_levels': [{'effort': 'low'}, 'high'],
                },
            ],
        }),
        encoding='utf-8',
    )
    codex = ai_cli.discover_cli_models('codex', home_dir=tmp_path, env={})
    assert codex['source'] == 'cache'
    assert codex['defaultModel'] == 'gpt-6'
    assert codex['models'][0]['defaultEffort'] == 'high'
    assert 'low' in codex['efforts'] and 'high' in codex['efforts']

    # agy command ok & error
    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda *a, **k: '/bin/agy')
    monkeypatch.setattr(
        ai_cli,
        '_run_probe_command',
        lambda *a, **k: (True, 'INFO loading\nusage\ngemini-pro\tGemini Pro\ngemini-pro\tDup\nflash\n', ''),
    )
    agy = ai_cli.discover_cli_models('agy', home_dir=tmp_path, env={})
    assert agy['source'] == 'command'
    assert [m['id'] for m in agy['models']] == ['gemini-pro', 'flash']

    monkeypatch.setattr(ai_cli, '_run_probe_command', lambda *a, **k: (False, '', 'boom'))
    agy_err = ai_cli.discover_cli_models('agy', home_dir=tmp_path, env={})
    assert agy_err['error'] == 'boom'

    # opencode command ok & error
    monkeypatch.setattr(
        ai_cli,
        '_run_probe_command',
        lambda *a, **k: (True, 'service=x\nnot-a-model\nopenai/gpt-5\nopenai/gpt-5\nanthropic/claude-4\n', ''),
    )
    oc = ai_cli.discover_cli_models('opencode', home_dir=tmp_path, env={})
    assert [m['id'] for m in oc['models']] == ['openai/gpt-5', 'anthropic/claude-4']

    monkeypatch.setattr(ai_cli, '_run_probe_command', lambda *a, **k: (False, '', 'oc fail'))
    assert ai_cli.discover_cli_models('opencode', home_dir=tmp_path, env={})['error'] == 'oc fail'

    # claude settings.json
    claude_dir = tmp_path / '.claude'
    claude_dir.mkdir()
    (claude_dir / 'settings.json').write_text(json.dumps({'model': 'custom-claude'}), encoding='utf-8')
    claude = ai_cli.discover_cli_models('claude', home_dir=tmp_path, env={})
    assert claude['defaultModel'] == 'custom-claude'
    assert claude['models'][0]['id'] == 'custom-claude'

    # gemini settings.json dict form
    gem_dir = tmp_path / '.gemini'
    gem_dir.mkdir()
    (gem_dir / 'settings.json').write_text(json.dumps({'model': {'name': 'gemini-3'}}), encoding='utf-8')
    gem = ai_cli.discover_cli_models('gemini', home_dir=tmp_path, env={})
    assert gem['source'] == 'config'
    assert gem['defaultModel'] == 'gemini-3'


def test_run_cli_agent_json_stdout_result_file_cancel_and_errors(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ai_cli, 'build_cli_agent_command', lambda *a, **k: ('fakecli', ['run']))
    monkeypatch.setattr(ai_cli, 'build_cli_spawn_spec', lambda exe, args, **k: ([exe, *args], {}))

    def make_proc(stdout_bytes: bytes = b'', stderr_bytes: bytes = b'', returncode: int = 0):
        import io
        proc = MagicMock()
        proc.stdout = io.BytesIO(stdout_bytes)
        proc.stderr = io.BytesIO(stderr_bytes)
        proc.poll.return_value = returncode
        proc.returncode = returncode
        return proc

    # 1. Success returning JSON directly via stdout
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: make_proc(b'{"bpm": 120}'))
    monkeypatch.setattr(ai_cli, 'extract_cli_text', lambda out, err, preset=None: out)
    res, parsed_score = ai_cli.run_cli_agent_json(
        'codex', 'codex', '', 'transcribe',
        raw_bytes=b'abc', filename='demo.mp3', source_meta={'kind': 'audio'},
        preview_images=[], code_root=tmp_path,
    )
    assert res == {'bpm': 120}
    assert parsed_score is None

    # 2. Pre-cancelled event raises CLIAnalysisCancelled
    ev = threading.Event()
    ev.set()
    with pytest.raises(ai_cli.CLIAnalysisCancelled):
        ai_cli.run_cli_agent_json(
            'codex', 'codex', '', 'transcribe',
            raw_bytes=b'abc', filename='demo.mp3', source_meta={},
            preview_images=[], code_root=tmp_path, cancel_event=ev,
        )

    # 3. OSError starting process
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: (_ for _ in ()).throw(OSError('missing')))
    with pytest.raises(ValueError, match='Failed to start'):
        ai_cli.run_cli_agent_json(
            'codex', 'codex', '', 'transcribe',
            raw_bytes=b'abc', filename='demo.mp3', source_meta={},
            preview_images=[], code_root=tmp_path,
        )

    # 4. Non-zero exit code surfaces filtered stderr
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: make_proc(b'', b'fatal boom', 1))
    with pytest.raises(ValueError, match='fatal boom'):
        ai_cli.run_cli_agent_json(
            'codex', 'codex', '', 'transcribe',
            raw_bytes=b'abc', filename='demo.mp3', source_meta={},
            preview_images=[], code_root=tmp_path,
        )

    # 5. result.json + parsed_score.json fallback when stdout is non-JSON
    def popen_writes_files(cmd, cwd=None, **k):
        wd = Path(cwd)
        (wd / 'result.json').write_text(json.dumps({'bars': 4}), encoding='utf-8')
        (wd / 'parsed_score.json').write_text(json.dumps({'format': 'dmo'}), encoding='utf-8')
        return make_proc(b'not json at all', b'', 0)

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', popen_writes_files)
    res2, score2 = ai_cli.run_cli_agent_json(
        'codex', 'codex', '', 'transcribe',
        raw_bytes=b'abc', filename='demo.mp3', source_meta={},
        preview_images=[], code_root=tmp_path,
    )
    assert res2 == {'bars': 4}
    assert score2 == {'format': 'dmo'}

    # 6. resultFile indirection
    def popen_result_file(cmd, cwd=None, **k):
        wd = Path(cwd)
        (wd / 'out.json').write_text(json.dumps({'bars': 12}), encoding='utf-8')
        return make_proc(json.dumps({'resultFile': 'out.json'}).encode('utf-8'), b'', 0)

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', popen_result_file)
    res3, _ = ai_cli.run_cli_agent_json(
        'codex', 'codex', '', 'transcribe',
        raw_bytes=b'abc', filename='demo.mp3', source_meta={},
        preview_images=[], code_root=tmp_path,
    )
    assert res3 == {'bars': 12}

    # 7. Timeout kills process tree
    import io
    slow_proc = MagicMock()
    slow_proc.stdout = io.BytesIO(b'')
    slow_proc.stderr = io.BytesIO(b'')
    slow_proc.poll.return_value = None
    killed = []
    monkeypatch.setattr(ai_cli, '_kill_process_tree', lambda p: killed.append(p))
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: slow_proc)
    with pytest.raises(ValueError, match='timed out'):
        ai_cli.run_cli_agent_json(
            'codex', 'codex', '', 'transcribe',
            raw_bytes=b'abc', filename='demo.mp3', source_meta={},
            preview_images=[], code_root=tmp_path, timeout=0.05,
        )
    assert killed == [slow_proc]


def test_build_cli_agent_command_presets(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda name, *a, **k: f'/usr/bin/{name}')
    preview = [tmp_path / 'p1.jpg']
    for preset in ('claude', 'codex', 'gemini', 'opencode', 'agy', 'qwen', 'kimi', 'codebuddy', 'iflow', 'qodercli'):
        exe, args = ai_cli.build_cli_agent_command(
            preset, '', '', 'Analyze score', preview, tmp_path, cli_model='m1', cli_effort='high',
        )
        assert exe
        assert isinstance(args, list) and len(args) > 0


def test_write_agent_cli_config_validation_and_persistence(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match='Invalid CLI config patch'):
        ai_cli.write_agent_cli_config(tmp_path, 'bad')  # type: ignore[arg-type]

    cfg = ai_cli.write_agent_cli_config(
        tmp_path,
        {
            'provider': 'local-cli',
            'cliPreset': 'codex',
            'cliCommand': ' /usr/bin/codex ',
            'cliArgs': '--foo',
            'cliModel': ' gpt-6 ',
            'cliEffort': 'HIGH',
        },
    )
    assert cfg['provider'] == 'local-cli'
    assert cfg['cliPreset'] == 'codex'
    assert cfg['cliCommand'] == '/usr/bin/codex'
    assert cfg['cliModel'] == 'gpt-6'
    assert cfg['cliEffort'] == 'high'

    for bad_patch in (
        {'provider': 'bogus'},
        {'cliPreset': 'bogus'},
        {'cliCommand': 'a\nb'},
        {'cliArgs': 'a\x00b'},
        {'cliModel': 'x' * 201},
        {'cliEffort': 'turbo'},
    ):
        with pytest.raises(ValueError):
            ai_cli.write_agent_cli_config(tmp_path, bad_patch)

    (tmp_path / 'agent-settings.json').write_text('{bad json', encoding='utf-8')
    with pytest.raises(ValueError, match='Cannot read agent settings'):
        ai_cli.write_agent_cli_config(tmp_path, {'cliPreset': 'claude'})


def test_extract_cli_text_all_formats_and_errors() -> None:
    # Antigravity event JSONL
    agy_out = '\n'.join([
        json.dumps({'event': 'step_update', 'step_update': {'step_type': 'agent_response', 'text_delta': 'hel'}}),
        json.dumps({'event': 'result', 'result': {'status': 'SUCCESS', 'response': 'hello world'}}),
    ])
    assert ai_cli.extract_cli_text(agy_out, preset='agy') == 'hello world'

    with pytest.raises(ValueError, match='agy boom'):
        ai_cli.extract_cli_text(
            json.dumps({'event': 'error', 'error': {'message': 'agy boom'}}),
            preset='agy',
        )

    with pytest.raises(ValueError, match='bad run'):
        ai_cli.extract_cli_text(
            json.dumps({'event': 'result', 'result': {'status': 'ERROR', 'message': 'bad run'}}),
            preset='agy',
        )

    # Kimi role-keyed JSONL
    kimi_out = json.dumps({'role': 'assistant', 'content': [{'type': 'text', 'text': 'kimi ok'}]})
    assert ai_cli.extract_cli_text(kimi_out, preset='kimi') == 'kimi ok'

    # Claude stream_event + assistant fallback
    claude_out = '\n'.join([
        json.dumps({'type': 'stream_event', 'event': {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': 'cl'}}}),
        json.dumps({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': 'ignored'}]}}),
    ])
    assert ai_cli.extract_cli_text(claude_out, preset='claude') == 'cl'

    # Codex item.completed & turn.failed
    codex_out = json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': 'codex ok'}})
    assert ai_cli.extract_cli_text(codex_out, preset='codex') == 'codex ok'
    with pytest.raises(ValueError, match='turn boom'):
        ai_cli.extract_cli_text(json.dumps({'type': 'turn.failed', 'error': {'message': 'turn boom'}}), preset='codex')

    # Gemini & OpenCode
    assert ai_cli.extract_cli_text(json.dumps({'type': 'message', 'role': 'assistant', 'content': 'gem ok'})) == 'gem ok'
    assert ai_cli.extract_cli_text(json.dumps({'type': 'text', 'part': {'text': 'oc ok'}})) == 'oc ok'

    # Shared result error / structured empty / stderr / total empty
    with pytest.raises(ValueError, match='err1'):
        ai_cli.extract_cli_text(json.dumps({'type': 'result', 'is_error': True, 'errors': ['err1']}))
    with pytest.raises(ValueError, match='no text output'):
        ai_cli.extract_cli_text(json.dumps({'type': 'meta', 'role': 'meta'}))
    with pytest.raises(ValueError, match='raw stderr'):
        ai_cli.extract_cli_text('', 'raw stderr')
    with pytest.raises(ValueError, match='empty output'):
        ai_cli.extract_cli_text('', '')


def test_run_cli_vision_json_all_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    import base64
    import io

    with pytest.raises(ValueError, match='No readable images'):
        ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [])

    b64 = base64.b64encode(b'jpg').decode('ascii')
    monkeypatch.setattr(ai_cli, 'build_cli_vision_command', lambda *a, **k: ('fakecli', ['vision']))
    monkeypatch.setattr(ai_cli, 'build_cli_spawn_spec', lambda exe, args, **k: ([exe, *args], {}))

    def make_proc(out: bytes = b'', err: bytes = b'', rc: int = 0):
        proc = MagicMock()
        proc.stdout = io.BytesIO(out)
        proc.stderr = io.BytesIO(err)
        proc.poll.return_value = rc
        proc.returncode = rc
        return proc

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: make_proc(b'{"strategy":"omr"}'))
    monkeypatch.setattr(ai_cli, 'extract_cli_text', lambda out, err, preset=None: out)
    assert ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [('f1', b64)]) == {'strategy': 'omr'}

    ev = threading.Event()
    ev.set()
    with pytest.raises(ai_cli.CLIAnalysisCancelled):
        ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [('f1', b64)], cancel_event=ev)

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: (_ for _ in ()).throw(OSError('missing')))
    with pytest.raises(ValueError, match='Failed to start'):
        ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [('f1', b64)])

    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: make_proc(b'', b'boom', 1))
    with pytest.raises(ValueError, match='boom'):
        ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [('f1', b64)])

    slow = MagicMock()
    slow.stdout = io.BytesIO(b'')
    slow.stderr = io.BytesIO(b'')
    slow.poll.return_value = None
    monkeypatch.setattr(ai_cli, '_kill_process_tree', lambda p: None)
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', lambda *a, **k: slow)
    with pytest.raises(ValueError, match='timed out'):
        ai_cli.run_cli_vision_json('codex', 'codex', '', 'inspect', [('f1', b64)], timeout=0.05)
