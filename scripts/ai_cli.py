"""Local CLI runner & shared Agent settings helpers for AI vision transcription.

Reuses Agent 工坊's `agent-settings.json` inside `DRUMAIO_DATA_DIR` (`studio.ROOT`)
so both Electron desktop mode and `dev:web` browser mode share one CLI configuration
without ever exposing OS-encrypted API keys (`encryptedKey`).
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

DETECTED_CLI_IDS: tuple[str, ...] = (
    'claude',
    'codex',
    'agy',
    'gemini',
    'opencode',
    'qwen',
    'kimi',
    'codebuddy',
    'iflow',
    'qodercli',
)
CLI_PRESETS: tuple[str, ...] = DETECTED_CLI_IDS + ('custom',)
VALID_PROVIDERS: tuple[str, ...] = ('openai-compatible', 'local-cli', 'external-mcp')

_WIN_CMD_META_RE = re.compile(r'([()\[\]%!^"`<>&|;, *?])')
_WIN_BATCH_RE = re.compile(r'\.(cmd|bat)$', re.IGNORECASE)
_CONTROL_CHAR_RE = re.compile(r'[\r\n\0]')
_FENCED_BLOCK_RE = re.compile(r'```(?:json)?\s*([\s\S]*?)```', re.IGNORECASE)
_BENIGN_STDERR_PATTERNS = (
    re.compile(r'^\[claude-code:unrecognized_model\]', re.IGNORECASE),
    re.compile(r'^Reading additional input from stdin\. Close stdin to start the turn\.$', re.IGNORECASE),
    re.compile(r'^Warning:\s*(Basic terminal detected|256-color support not detected)', re.IGNORECASE),
    re.compile(r'^Ripgrep is not available\.', re.IGNORECASE),
    re.compile(r'^Loaded cached credentials\.', re.IGNORECASE),
)

_CACHED_LOGIN_SHELL_PATH: str | None = None


class CLIAnalysisCancelled(ValueError):
    """Raised when an in-flight local CLI transcription is cancelled."""


def _filter_benign_stderr(raw_stderr: str) -> str:
    lines: list[str] = []
    for line in str(raw_stderr or '').splitlines():
        trimmed = line.strip()
        if not trimmed:
            continue
        if any(pat.search(trimmed) for pat in _BENIGN_STDERR_PATTERNS):
            continue
        lines.append(trimmed)
    return '\n'.join(lines)


def pick_preferred_cli_path(matches: list[str], platform: str | None = None) -> str:
    active_platform = sys.platform if platform is None else platform
    cleaned = [str(m or '').strip() for m in matches if str(m or '').strip()]
    if not cleaned:
        return ''
    if active_platform != 'win32':
        return cleaned[0]

    def rank(path_str: str) -> int:
        lower = path_str.lower()
        if lower.endswith('.exe'):
            return 4
        if lower.endswith('.cmd'):
            return 3
        if lower.endswith('.bat'):
            return 2
        if lower.endswith('.com'):
            return 1
        return 0

    best = cleaned[0]
    best_rank = rank(best)
    for candidate in cleaned[1:]:
        r = rank(candidate)
        if r > best_rank:
            best = candidate
            best_rank = r
    return best


def _read_login_shell_path(platform: str, env: dict[str, str]) -> str:
    global _CACHED_LOGIN_SHELL_PATH
    if platform == 'win32':
        return ''
    if _CACHED_LOGIN_SHELL_PATH is not None:
        return _CACHED_LOGIN_SHELL_PATH
    shell = env.get('SHELL') or ('/bin/zsh' if platform == 'darwin' else '/bin/sh')
    try:
        res = subprocess.run(
            [shell, '-lc', 'printf "%s" "$PATH"'],
            capture_output=True,
            text=True,
            timeout=1.5,
            env=env,
            check=False,
        )
        _CACHED_LOGIN_SHELL_PATH = res.stdout.strip() if res.returncode == 0 else ''
    except (OSError, subprocess.SubprocessError):
        _CACHED_LOGIN_SHELL_PATH = ''
    return _CACHED_LOGIN_SHELL_PATH


def _list_versioned_node_bins(root_dir: Path, subpath: tuple[str, ...]) -> list[str]:
    try:
        if not root_dir.exists():
            return []
        entries = sorted(
            (p.name for p in root_dir.iterdir() if p.name and not p.name.startswith('.')),
            reverse=True,
        )
        found: list[str] = []
        for name in entries:
            target = root_dir.joinpath(name, *subpath)
            if target.exists():
                found.append(str(target))
        return found
    except OSError:
        return []


def build_cli_search_dirs(
    platform: str | None = None,
    env: dict[str, str] | None = None,
    home_dir: str | Path | None = None,
    login_shell_path: str | None = None,
) -> list[str]:
    active_platform = sys.platform if platform is None else platform
    active_env = dict(os.environ) if env is None else dict(env)
    home = Path(home_dir) if home_dir is not None else Path.home()
    sep = ';' if active_platform == 'win32' else ':'
    raw_path = active_env.get('PATH') or active_env.get('Path') or ''
    login_path = (
        login_shell_path
        if login_shell_path is not None
        else _read_login_shell_path(active_platform, active_env)
    )

    candidates: list[str] = [p for p in raw_path.split(sep) if p]
    if login_path:
        candidates.extend(p for p in login_path.split(sep) if p)

    if active_platform == 'win32':
        app_data = active_env.get('APPDATA') or str(home / 'AppData' / 'Roaming')
        local_app_data = active_env.get('LOCALAPPDATA') or str(home / 'AppData' / 'Local')
        program_files = active_env.get('ProgramFiles') or 'C:\\Program Files'
        candidates.extend([
            str(Path(app_data) / 'npm'),
            str(Path(local_app_data) / 'pnpm'),
            str(Path(local_app_data) / 'Programs' / 'OpenAI' / 'Codex' / 'bin'),
            str(Path(local_app_data) / 'agy' / 'bin'),
            str(Path(local_app_data) / 'Programs' / 'claude'),
            str(Path(local_app_data) / 'Programs' / 'Antigravity'),
            str(Path(local_app_data) / 'Programs' / 'opencode'),
            str(Path(local_app_data) / 'Programs' / 'qodercli'),
            str(Path(local_app_data) / 'Programs' / 'codebuddy'),
            str(home / '.local' / 'bin'),
            str(home / '.antigravity' / 'bin'),
            str(home / '.opencode' / 'bin'),
            str(home / '.kimi' / 'bin'),
            str(home / '.qoder' / 'bin'),
            str(home / '.qodercli' / 'bin'),
            str(home / '.qwen' / 'bin'),
            str(home / '.iflow' / 'bin'),
            str(home / '.codebuddy' / 'bin'),
            str(home / '.bun' / 'bin'),
            str(home / '.volta' / 'bin'),
            str(home / '.cargo' / 'bin'),
            str(home / 'scoop' / 'shims'),
            str(Path(program_files) / 'nodejs'),
        ])
    else:
        candidates.extend([
            str(home / '.local' / 'bin'),
            str(home / '.antigravity' / 'bin'),
            str(home / '.opencode' / 'bin'),
            str(home / '.kimi' / 'bin'),
            str(home / '.qoder' / 'bin'),
            str(home / '.qodercli' / 'bin'),
            str(home / '.qwen' / 'bin'),
            str(home / '.iflow' / 'bin'),
            str(home / '.codebuddy' / 'bin'),
            str(home / '.bun' / 'bin'),
            str(home / '.npm-global' / 'bin'),
            str(home / '.npm' / 'bin'),
            str(home / '.volta' / 'bin'),
            str(home / '.asdf' / 'shims'),
            str(home / '.mise' / 'shims'),
            str(home / '.cargo' / 'bin'),
            str(home / '.yarn' / 'bin'),
            str(home / '.pnpm'),
            str(home / 'Library' / 'pnpm'),
            '/opt/homebrew/bin',
            '/usr/local/bin',
            '/usr/bin',
            '/bin',
        ])
        candidates.extend(_list_versioned_node_bins(home / '.nvm' / 'versions' / 'node', ('bin',)))
        candidates.extend(_list_versioned_node_bins(home / '.fnm' / 'node-versions', ('installation', 'bin')))

    seen: set[str] = set()
    unique: list[str] = []
    for entry in candidates:
        norm = entry.strip()
        if not norm:
            continue
        key = norm.lower() if active_platform == 'win32' else norm
        if key in seen:
            continue
        seen.add(key)
        unique.append(norm)
    return unique


def resolve_cli_executable(
    command_or_preset: str,
    platform: str | None = None,
    env: dict[str, str] | None = None,
    home_dir: str | Path | None = None,
) -> str:
    raw = str(command_or_preset or '').strip()
    if not raw or _CONTROL_CHAR_RE.search(raw):
        return ''
    active_platform = sys.platform if platform is None else platform
    active_env = dict(os.environ) if env is None else dict(env)

    # Explicit path
    if '/' in raw or '\\' in raw or (active_platform == 'win32' and len(raw) > 2 and raw[1] == ':'):
        candidate = Path(raw).expanduser()
        if candidate.is_file():
            return str(candidate)
        return ''

    dirs = build_cli_search_dirs(platform=active_platform, env=active_env, home_dir=home_dir)
    matches: list[str] = []
    if active_platform == 'win32':
        has_ext = Path(raw).suffix.lower() in {'.exe', '.cmd', '.bat', '.com'}
        exts = ('',) if has_ext else ('.exe', '.cmd', '.bat', '.com')
        for directory in dirs:
            base = Path(directory)
            for ext in exts:
                target = base / f'{raw}{ext}'
                try:
                    if target.is_file():
                        matches.append(str(target))
                except OSError:
                    continue
    else:
        for directory in dirs:
            target = Path(directory) / raw
            try:
                if target.is_file() and os.access(target, os.X_OK):
                    matches.append(str(target))
            except OSError:
                continue

    if matches:
        return pick_preferred_cli_path(matches, platform=active_platform)
    found = shutil.which(raw, path=(';' if active_platform == 'win32' else ':').join(dirs))
    return found or ''


def detect_local_clis(
    platform: str | None = None,
    env: dict[str, str] | None = None,
    home_dir: str | Path | None = None,
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for cli_id in DETECTED_CLI_IDS:
        cmd = resolve_cli_executable(cli_id, platform=platform, env=env, home_dir=home_dir)
        results.append({'id': cli_id, 'available': bool(cmd), 'command': cmd})
    return results


def _normalize_agent_settings(raw: Any) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    provider = src.get('provider')
    cli_preset = src.get('cliPreset')
    endpoint = src.get('endpoint')
    model = src.get('model')
    cli_command = src.get('cliCommand')
    cli_args = src.get('cliArgs')
    encrypted_key = src.get('encryptedKey')
    mcp_enabled = src.get('mcpEnabled')
    active_skills = src.get('activeSkills')

    normalized: dict[str, Any] = dict(src)
    normalized['provider'] = provider if provider in VALID_PROVIDERS else 'openai-compatible'
    normalized['endpoint'] = endpoint if isinstance(endpoint, str) else ''
    normalized['model'] = model if isinstance(model, str) else ''
    normalized['encryptedKey'] = encrypted_key if isinstance(encrypted_key, str) else ''
    normalized['cliPreset'] = cli_preset if cli_preset in CLI_PRESETS else 'claude'
    normalized['cliCommand'] = cli_command if isinstance(cli_command, str) else ''
    normalized['cliArgs'] = cli_args if isinstance(cli_args, str) else ''
    normalized['mcpEnabled'] = mcp_enabled if isinstance(mcp_enabled, bool) else True
    normalized['activeSkills'] = (
        [s.strip() for s in active_skills if isinstance(s, str) and s.strip()]
        if isinstance(active_skills, list)
        else []
    )
    return normalized


def _to_public_cli_config(settings: dict[str, Any]) -> dict[str, Any]:
    return {
        'provider': settings['provider'],
        'cliPreset': settings['cliPreset'],
        'cliCommand': settings['cliCommand'],
        'cliArgs': settings['cliArgs'],
        'endpoint': settings['endpoint'],
        'model': settings['model'],
        'hasKey': bool(settings.get('encryptedKey')),
    }


def read_agent_cli_config(root: Path) -> dict[str, Any]:
    settings_path = Path(root) / 'agent-settings.json'
    try:
        raw = json.loads(settings_path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return _to_public_cli_config(_normalize_agent_settings({}))
    except (OSError, json.JSONDecodeError):
        return _to_public_cli_config(_normalize_agent_settings({}))
    return _to_public_cli_config(_normalize_agent_settings(raw))


def write_agent_cli_config(root: Path, patch: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(patch, dict):
        raise ValueError('Invalid CLI config patch')

    root_path = Path(root)
    root_path.mkdir(parents=True, exist_ok=True)
    settings_path = root_path / 'agent-settings.json'
    try:
        current_raw = json.loads(settings_path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        current_raw = {}
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError('Cannot read agent settings / 无法读取 Agent 设置') from exc

    next_settings = _normalize_agent_settings(current_raw)

    if 'provider' in patch and patch['provider'] is not None:
        provider = patch['provider']
        if provider not in VALID_PROVIDERS:
            raise ValueError(f'Unsupported provider: {provider}')
        next_settings['provider'] = provider

    if 'cliPreset' in patch and patch['cliPreset'] is not None:
        preset = patch['cliPreset']
        if preset not in CLI_PRESETS:
            raise ValueError(f'Unsupported CLI preset: {preset}')
        next_settings['cliPreset'] = preset

    if 'cliCommand' in patch and patch['cliCommand'] is not None:
        cmd = patch['cliCommand']
        if not isinstance(cmd, str) or _CONTROL_CHAR_RE.search(cmd) or len(cmd) > 500:
            raise ValueError('Invalid cliCommand')
        next_settings['cliCommand'] = cmd.strip()

    if 'cliArgs' in patch and patch['cliArgs'] is not None:
        args = patch['cliArgs']
        if not isinstance(args, str) or _CONTROL_CHAR_RE.search(args) or len(args) > 2000:
            raise ValueError('Invalid cliArgs')
        next_settings['cliArgs'] = args

    pending_path = settings_path.with_name(f'.agent-settings-{os.getpid()}-{threading.get_ident()}.pending')
    payload = json.dumps(next_settings, ensure_ascii=False, indent=2)
    try:
        pending_path.write_text(payload, encoding='utf-8')
        if os.name != 'nt':
            try:
                os.chmod(pending_path, 0o600)
            except OSError:
                pass
        for attempt in range(5):
            try:
                os.replace(pending_path, settings_path)
                break
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.05 * (attempt + 1))
    finally:
        if pending_path.exists():
            try:
                pending_path.unlink()
            except OSError:
                pass

    return _to_public_cli_config(next_settings)


def split_cli_args(raw: str) -> list[str]:
    tokens: list[str] = []
    current = ''
    quote: str | None = None
    has_token = False
    i = 0
    text = str(raw or '')
    while i < len(text):
        ch = text[i]
        if quote is not None:
            if ch == '\\' and quote == '"' and i + 1 < len(text) and text[i + 1] == '"':
                current += '"'
                i += 2
                has_token = True
                continue
            if ch == quote:
                quote = None
            else:
                current += ch
            has_token = True
            i += 1
            continue

        if ch in {'"', "'"}:
            quote = ch
            has_token = True
            i += 1
            continue

        if ch.isspace():
            if has_token:
                tokens.append(current)
                current = ''
                has_token = False
            i += 1
            continue

        current += ch
        has_token = True
        i += 1

    if has_token:
        tokens.append(current)
    return tokens


def escape_win_cmd_command(cmd: str) -> str:
    return _WIN_CMD_META_RE.sub(r'^\1', str(cmd or '').replace('/', '\\'))


def escape_win_cmd_arg(raw_arg: str, double_escape_meta_chars: bool = True) -> str:
    arg = re.sub(r'\r?\n', ' ', str(raw_arg or ''))
    arg = re.sub(r'(\\*)"', r'\1\1\\"', arg)
    arg = re.sub(r'(\\*)$', r'\1\1', arg)
    arg = f'"{arg}"'
    arg = _WIN_CMD_META_RE.sub(r'^\1', arg)
    if double_escape_meta_chars:
        arg = _WIN_CMD_META_RE.sub(r'^\1', arg)
    return arg


def build_cli_spawn_spec(
    executable: str,
    args: list[str],
    platform: str | None = None,
    env: dict[str, str] | None = None,
) -> tuple[str | list[str], dict[str, Any]]:
    active_platform = sys.platform if platform is None else platform
    active_env = dict(os.environ) if env is None else dict(env)
    is_win_batch = active_platform == 'win32' and bool(_WIN_BATCH_RE.search(executable))
    if not is_win_batch:
        return [executable, *args], {}

    escaped_cmd = escape_win_cmd_command(executable)
    escaped_args = [escape_win_cmd_arg(a, True) for a in args]
    shell_command = ' '.join([escaped_cmd, *escaped_args])
    comspec = active_env.get('ComSpec') or active_env.get('COMSPEC') or 'cmd.exe'
    return f'"{comspec}" /d /s /c "{shell_command}"', {}


def build_cli_vision_command(
    preset: str,
    command: str,
    cli_args: str,
    prompt: str,
    image_paths: list[Path],
    work_dir: Path,
) -> tuple[str, list[str]]:
    active_preset = preset if preset in CLI_PRESETS else 'custom'
    requested = str(command or '').strip() or ('' if active_preset == 'custom' else active_preset)
    if not requested:
        raise ValueError('Local CLI command is not configured / 未配置本地 CLI 命令')

    executable = resolve_cli_executable(requested)
    if not executable:
        raise ValueError(
            f'Local CLI "{requested}" not found on PATH / 未找到本地 CLI「{requested}」，请在 AI 设置中检查或重新检测'
        )

    img_strs = [str(p) for p in image_paths]
    raw_args = str(cli_args or '').strip()
    use_custom_args = bool(raw_args) and (active_preset == 'custom' or '{{mcpConfig}}' not in raw_args)
    if use_custom_args:
        expanded: list[str] = []
        used_prompt = False
        for token in split_cli_args(raw_args):
            if token == '{{images}}':
                expanded.extend(img_strs)
                continue
            if '{{prompt}}' in token:
                used_prompt = True
            token = (
                token
                .replace('{{prompt}}', prompt)
                .replace('{{imageDir}}', str(work_dir))
                .replace('{{images}}', ' '.join(img_strs))
            )
            expanded.append(token)
        if not used_prompt:
            expanded.append(prompt)
        return executable, expanded

    if active_preset == 'codex':
        args = ['exec', '--skip-git-repo-check', '--ephemeral', '--json', '-s', 'read-only']
        for p in img_strs:
            args.extend(['-i', p])
        args.append(prompt)
        return executable, args

    if active_preset == 'claude':
        return executable, [
            '-p', prompt,
            '--permission-mode', 'dontAsk',
            '--tools', 'Read',
            '--allowedTools', 'Read',
            '--add-dir', str(work_dir),
            '--no-session-persistence',
            '--output-format', 'stream-json',
            '--verbose',
        ]

    if active_preset == 'agy':
        return executable, [
            '-p', prompt,
            '--output-format', 'stream-json',
            '--dangerously-skip-permissions',
            '--disable-slash-commands',
        ]

    if active_preset == 'gemini':
        return executable, ['-p', prompt, '-o', 'stream-json', '--skip-trust']

    if active_preset == 'opencode':
        return executable, ['run', '--format', 'json', prompt]

    if active_preset == 'qwen':
        return executable, ['-p', prompt, '--output-format', 'stream-json', '--yolo']

    if active_preset == 'kimi':
        return executable, ['--print', '--output-format', 'stream-json', '-p', prompt]

    if active_preset == 'codebuddy':
        return executable, ['-p', prompt, '--permission-mode', 'dontAsk', '--output-format', 'stream-json', '--verbose']

    if active_preset == 'iflow':
        return executable, ['-p', prompt, '--yolo']

    if active_preset == 'qodercli':
        return executable, ['-p', prompt, '--output-format', 'stream-json', '--yolo']

    return executable, [prompt]


def _extract_content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and isinstance(item.get('text'), str):
                parts.append(item['text'])
        return '\n'.join(p for p in parts if p)
    if isinstance(content, dict) and isinstance(content.get('text'), str):
        return content['text']
    return ''


def extract_cli_text(stdout: str, stderr: str = '', preset: str = '') -> str:
    streamed_text = ''
    final_result_text = ''
    plain_lines: list[str] = []
    stream_error = ''
    saw_stream_delta = False
    saw_structured_event = False

    def append_delta(text: str) -> None:
        nonlocal streamed_text
        if not text:
            return
        streamed_text += text

    for line in str(stdout or '').splitlines():
        trimmed = line.strip()
        if not trimmed:
            continue
        if trimmed.startswith('{') and trimmed.endswith('}'):
            try:
                obj = json.loads(trimmed)
            except json.JSONDecodeError:
                plain_lines.append(line)
                continue
            if not isinstance(obj, dict):
                plain_lines.append(line)
                continue

            # 0. Antigravity CLI (`event`-keyed JSONL)
            event = obj.get('event')
            if isinstance(event, str):
                saw_structured_event = True
                if event == 'step_update' and isinstance(obj.get('step_update'), dict):
                    step = obj['step_update']
                    if step.get('step_type') == 'agent_response' and isinstance(step.get('text_delta'), str) and step['text_delta']:
                        saw_stream_delta = True
                        append_delta(step['text_delta'])
                elif event == 'result' and isinstance(obj.get('result'), dict):
                    res = obj['result']
                    status = str(res.get('status') or '').upper()
                    if status and status != 'SUCCESS':
                        err = res.get('error')
                        stream_error = (
                            (err if isinstance(err, str) else (err or {}).get('message') if isinstance(err, dict) else '')
                            or str(res.get('message') or '')
                            or stream_error
                            or f'Antigravity CLI failed ({status})'
                        )
                    elif isinstance(res.get('response'), str) and res['response']:
                        final_result_text = res['response'].strip()
                elif event == 'error':
                    err = obj.get('error')
                    stream_error = (
                        ((err or {}).get('message') if isinstance(err, dict) else (err if isinstance(err, str) else ''))
                        or str(obj.get('message') or '')
                        or stream_error
                        or 'Antigravity CLI error'
                    )
                continue

            # 0b. Kimi CLI (`role`-keyed JSONL without `type`)
            role = obj.get('role')
            ev_type = obj.get('type')
            if isinstance(role, str) and not isinstance(ev_type, str):
                saw_structured_event = True
                if role == 'assistant':
                    txt = _extract_content_text(obj.get('content'))
                    if txt:
                        append_delta(f'\n{txt}' if streamed_text else txt)
                continue

            if not isinstance(ev_type, str):
                # Raw JSON output line (e.g. direct drum transcription JSON without CLI envelope)
                plain_lines.append(line)
                continue

            saw_structured_event = True
            if role == 'meta':
                continue

            # 1. Claude Code stream-json
            if ev_type == 'stream_event' and isinstance(obj.get('event'), dict):
                ev = obj['event']
                delta = ev.get('delta')
                if ev.get('type') == 'content_block_delta' and isinstance(delta, dict):
                    if delta.get('type') == 'text_delta' and isinstance(delta.get('text'), str):
                        saw_stream_delta = True
                        append_delta(delta['text'])
                continue

            if ev_type == 'assistant' and isinstance((obj.get('message') or {}).get('content'), list):
                for block in obj['message']['content']:
                    if isinstance(block, dict) and block.get('type') == 'text' and isinstance(block.get('text'), str) and not saw_stream_delta:
                        append_delta(block['text'])
                continue

            # 2. Codex exec --json
            if ev_type == 'turn.failed':
                err = obj.get('error')
                stream_error = (
                    ((err or {}).get('message') if isinstance(err, dict) else '')
                    or str(obj.get('message') or '')
                    or stream_error
                    or 'CLI turn failed'
                )
                continue

            if ev_type == 'item.completed' and isinstance(obj.get('item'), dict):
                item = obj['item']
                if item.get('type') == 'agent_message':
                    txt = item.get('text') if isinstance(item.get('text'), str) else (item.get('message') if isinstance(item.get('message'), str) else '')
                    if txt:
                        append_delta(f'\n{txt}' if streamed_text else txt)
                continue

            # 3. Gemini CLI -o stream-json
            if ev_type == 'message' and role == 'assistant' and isinstance(obj.get('content'), str):
                append_delta(obj['content'])
                continue

            # 4. OpenCode run --format json
            if ev_type == 'text' and isinstance(obj.get('part'), dict) and isinstance(obj['part'].get('text'), str):
                append_delta(obj['part']['text'])
                continue

            # 5. Shared result / error frames
            if ev_type == 'result':
                is_err = bool(obj.get('is_error') or obj.get('subtype') == 'error' or obj.get('status') == 'error')
                if is_err:
                    err = obj.get('error')
                    err_list = obj.get('errors')
                    err_from_arr = '; '.join(str(x) for x in err_list if x) if isinstance(err_list, list) else ''
                    stream_error = (
                        (obj['result'].strip() if isinstance(obj.get('result'), str) and obj['result'].strip() else '')
                        or ((err or {}).get('message') if isinstance(err, dict) else (err if isinstance(err, str) else ''))
                        or err_from_arr
                        or stream_error
                        or 'CLI returned an error'
                    )
                elif isinstance(obj.get('result'), str) and obj['result']:
                    final_result_text = obj['result']
                continue

            if ev_type == 'error':
                err = obj.get('error')
                stream_error = (
                    ((err or {}).get('message') if isinstance(err, dict) else (err if isinstance(err, str) else ''))
                    or str(obj.get('message') or '')
                    or stream_error
                    or 'CLI error'
                )
                continue
        else:
            plain_lines.append(line)

    if stream_error:
        raise ValueError(f'Local CLI ({preset or "cli"}) error: {stream_error}')

    if final_result_text.strip():
        return final_result_text.strip()
    if streamed_text.strip():
        return streamed_text.strip()
    plain_text = '\n'.join(plain_lines).strip()
    if plain_text:
        return plain_text
    if saw_structured_event:
        raise ValueError(f'Local CLI ({preset or "cli"}) returned no text output / 本地 CLI 未返回文本结果')
    filtered_err = _filter_benign_stderr(stderr)
    if filtered_err:
        raise ValueError(f'Local CLI ({preset or "cli"}) failed: {filtered_err[:400]}')
    raise ValueError(f'Local CLI ({preset or "cli"}) returned empty output / 本地 CLI 返回空内容')


def extract_json_object(text: str) -> dict[str, Any]:
    raw = str(text or '').strip()
    if not raw:
        raise ValueError('Local CLI returned empty JSON / 本地 CLI 未返回 JSON')

    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    fenced_dicts: list[dict[str, Any]] = []
    for match in _FENCED_BLOCK_RE.finditer(raw):
        block = match.group(1).strip()
        try:
            parsed = json.loads(block)
            if isinstance(parsed, dict):
                fenced_dicts.append(parsed)
        except json.JSONDecodeError:
            continue
    if fenced_dicts:
        for candidate_obj in reversed(fenced_dicts):
            if 'pattern' in candidate_obj or 'strategy' in candidate_obj:
                return candidate_obj
        return fenced_dicts[-1]

    decoder = json.JSONDecoder()
    found_dicts: list[dict[str, Any]] = []
    idx = raw.find('{')
    while idx != -1:
        try:
            obj, end_idx = decoder.raw_decode(raw, idx)
            if isinstance(obj, dict):
                found_dicts.append(obj)
            idx = raw.find('{', max(idx + 1, end_idx))
        except json.JSONDecodeError:
            idx = raw.find('{', idx + 1)

    if found_dicts:
        for candidate_obj in reversed(found_dicts):
            if 'pattern' in candidate_obj or 'strategy' in candidate_obj:
                return candidate_obj
        return found_dicts[-1]

    raise ValueError('Local CLI did not return a valid JSON object / 本地 CLI 未返回有效的 JSON 对象')


def _kill_process_tree(proc: subprocess.Popen[bytes]) -> None:
    if os.name == 'nt':
        try:
            creation_flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
            subprocess.run(
                ['taskkill', '/F', '/T', '/PID', str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
                creationflags=creation_flags,
                check=False,
            )
        except Exception:
            pass
    else:
        try:
            os.killpg(proc.pid, 9)
        except Exception:
            pass
    try:
        proc.terminate()
    except OSError:
        pass
    try:
        proc.wait(timeout=0.3)
    except Exception:
        try:
            proc.kill()
        except OSError:
            pass


def _build_image_manifest_prompt(base_prompt: str, image_entries: list[tuple[str, Path]]) -> str:
    lines = [
        base_prompt,
        '',
        'Attached/local image files to inspect in order:',
    ]
    for label, path in image_entries:
        lines.append(f'- {label}: {path.name} ({path})')
    lines.extend([
        '',
        'Read/inspect EVERY image listed above before transcribing.',
        'Do NOT modify any files. Return ONLY the single JSON object with no surrounding prose.',
    ])
    return '\n'.join(lines)


def _drain_stream(stream: Any, chunks: list[bytes]) -> None:
    if stream is None:
        return
    try:
        while True:
            chunk = stream.read(8192)
            if not chunk:
                break
            chunks.append(chunk)
    except Exception:
        pass


def run_cli_vision_json(
    preset: str,
    command: str,
    cli_args: str,
    prompt: str,
    images: list[tuple[str, str]],
    *,
    cancel_event: threading.Event | None = None,
    timeout: float = 300.0,
) -> dict[str, Any]:
    if not images:
        raise ValueError('No readable images')

    with tempfile.TemporaryDirectory(prefix='drumaio_ai_cli_') as tmp_name:
        work_dir = Path(tmp_name)
        image_entries: list[tuple[str, Path]] = []
        image_paths: list[Path] = []
        for idx, (label, b64_jpeg) in enumerate(images, start=1):
            img_path = work_dir / f'image_{idx:02d}.jpg'
            img_path.write_bytes(base64.b64decode(b64_jpeg))
            image_entries.append((label, img_path))
            image_paths.append(img_path)

        full_prompt = _build_image_manifest_prompt(prompt, image_entries)
        executable, args = build_cli_vision_command(
            preset, command, cli_args, full_prompt, image_paths, work_dir,
        )
        spawn_cmd, spawn_opts = build_cli_spawn_spec(executable, args)

        popen_kwargs: dict[str, Any] = {
            'cwd': str(work_dir),
            'stdin': subprocess.DEVNULL,
            'stdout': subprocess.PIPE,
            'stderr': subprocess.PIPE,
            **spawn_opts,
        }
        if os.name == 'nt':
            popen_kwargs['creationflags'] = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
        else:
            popen_kwargs['start_new_session'] = True

        if cancel_event is not None and cancel_event.is_set():
            raise CLIAnalysisCancelled('AI analysis cancelled / 已取消 AI 识谱分析')

        try:
            proc = subprocess.Popen(spawn_cmd, **popen_kwargs)
        except OSError as exc:
            raise ValueError(f'Failed to start local CLI "{executable}": {exc} / 启动本地 CLI 失败') from exc

        stdout_chunks: list[bytes] = []
        stderr_chunks: list[bytes] = []
        t_out = threading.Thread(target=_drain_stream, args=(proc.stdout, stdout_chunks), daemon=True)
        t_err = threading.Thread(target=_drain_stream, args=(proc.stderr, stderr_chunks), daemon=True)
        t_out.start()
        t_err.start()

        deadline = time.monotonic() + timeout
        did_kill = False
        try:
            while True:
                rc = proc.poll()
                if rc is not None:
                    break
                if cancel_event is not None and cancel_event.is_set():
                    did_kill = True
                    _kill_process_tree(proc)
                    raise CLIAnalysisCancelled('AI analysis cancelled / 已取消 AI 识谱分析')
                if time.monotonic() >= deadline:
                    did_kill = True
                    _kill_process_tree(proc)
                    raise ValueError(f'Local CLI timed out after {int(timeout)}s / 本地 CLI 执行超时')
                time.sleep(0.15)
        finally:
            if not did_kill and proc.poll() is None:
                _kill_process_tree(proc)
            t_out.join(timeout=1.0)
            t_err.join(timeout=1.0)

        stdout_text = b''.join(stdout_chunks).decode('utf-8', errors='replace')
        stderr_text = b''.join(stderr_chunks).decode('utf-8', errors='replace')

        if cancel_event is not None and cancel_event.is_set():
            raise CLIAnalysisCancelled('AI analysis cancelled / 已取消 AI 识谱分析')

        if proc.returncode not in (0, None):
            filtered = _filter_benign_stderr(stderr_text)
            detail = filtered[:400] if filtered else f'exit code {proc.returncode}'
            raise ValueError(f'Local CLI ({preset}) failed: {detail} / 本地 CLI 执行失败')

        text = extract_cli_text(stdout_text, stderr_text, preset=preset)
        return extract_json_object(text)
