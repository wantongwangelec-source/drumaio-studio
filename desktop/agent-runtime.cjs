'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { accessSync, constants: fsConstants, existsSync, readdirSync, statSync } = require('node:fs');
const { mkdir, unlink, writeFile } = require('node:fs/promises');
const { homedir } = require('node:os');
const { delimiter, join } = require('node:path');

const DETECTED_CLI_IDS = Object.freeze(['claude', 'codex', 'gemini', 'opencode']);
const MAX_TOOL_ROUNDS = 8;
const VALID_HISTORY_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

function isLoopbackHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]';
}

function pickPreferredCliPath(matches, platform = process.platform) {
  const cleaned = (Array.isArray(matches) ? matches : [])
    .map((line) => String(line || '').trim())
    .filter(Boolean);
  if (cleaned.length === 0) return '';
  if (platform !== 'win32') return cleaned[0];

  const rank = (p) => {
    const lower = p.toLowerCase();
    if (lower.endsWith('.exe')) return 4;
    if (lower.endsWith('.cmd')) return 3;
    if (lower.endsWith('.bat')) return 2;
    if (lower.endsWith('.com')) return 1;
    return 0;
  };
  let best = cleaned[0];
  let bestRank = rank(best);
  for (const candidate of cleaned.slice(1)) {
    const r = rank(candidate);
    if (r > bestRank) {
      best = candidate;
      bestRank = r;
    }
  }
  return best;
}

let cachedLoginShellPath = null;

function readLoginShellPath(platform = process.platform, env = process.env) {
  if (platform === 'win32') return '';
  if (cachedLoginShellPath !== null) return cachedLoginShellPath;
  const shell = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  try {
    const res = spawnSync(shell, ['-lc', 'printf "%s" "$PATH"'], {
      encoding: 'utf8',
      timeout: 1500,
      env,
      windowsHide: true,
    });
    cachedLoginShellPath = res.status === 0 && typeof res.stdout === 'string' ? res.stdout.trim() : '';
  } catch {
    cachedLoginShellPath = '';
  }
  return cachedLoginShellPath;
}

function listVersionedNodeBins(rootDir, subpath) {
  try {
    if (!existsSync(rootDir)) return [];
    const entries = readdirSync(rootDir)
      .filter((name) => name && !name.startsWith('.'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return entries
      .map((name) => join(rootDir, name, ...subpath))
      .filter((dir) => existsSync(dir));
  } catch {
    return [];
  }
}

function buildCliSearchDirs({
  platform = process.platform,
  env = process.env,
  homeDir = homedir(),
  loginShellPath,
} = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const rawPath = env.PATH || env.Path || '';
  const loginPath =
    loginShellPath !== undefined ? loginShellPath : readLoginShellPath(platform, env);

  const candidates = [
    ...rawPath.split(sep),
    ...(loginPath ? loginPath.split(sep) : []),
  ];

  if (platform === 'win32') {
    const appData = env.APPDATA || (homeDir ? join(homeDir, 'AppData', 'Roaming') : '');
    const localAppData = env.LOCALAPPDATA || (homeDir ? join(homeDir, 'AppData', 'Local') : '');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      appData && join(appData, 'npm'),
      localAppData && join(localAppData, 'pnpm'),
      localAppData && join(localAppData, 'Programs', 'claude'),
      localAppData && join(localAppData, 'Programs', 'opencode'),
      homeDir && join(homeDir, '.local', 'bin'),
      homeDir && join(homeDir, '.opencode', 'bin'),
      homeDir && join(homeDir, '.bun', 'bin'),
      homeDir && join(homeDir, '.volta', 'bin'),
      homeDir && join(homeDir, '.cargo', 'bin'),
      homeDir && join(homeDir, 'scoop', 'shims'),
      join(programFiles, 'nodejs'),
    );
  } else {
    candidates.push(
      homeDir && join(homeDir, '.local', 'bin'),
      homeDir && join(homeDir, '.opencode', 'bin'),
      homeDir && join(homeDir, '.bun', 'bin'),
      homeDir && join(homeDir, '.npm-global', 'bin'),
      homeDir && join(homeDir, '.npm', 'bin'),
      homeDir && join(homeDir, '.volta', 'bin'),
      homeDir && join(homeDir, '.asdf', 'shims'),
      homeDir && join(homeDir, '.mise', 'shims'),
      homeDir && join(homeDir, '.cargo', 'bin'),
      homeDir && join(homeDir, '.yarn', 'bin'),
      homeDir && join(homeDir, '.pnpm'),
      homeDir && join(homeDir, 'Library', 'pnpm'),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.nvm', 'versions', 'node'), ['bin']) : []),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.fnm', 'node-versions'), ['installation', 'bin']) : []),
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      '/opt/local/bin',
      '/usr/bin',
      '/bin',
    );
  }

  const seen = new Set();
  const dirs = [];
  for (const dir of candidates) {
    const cleaned = String(dir || '').trim();
    if (!cleaned) continue;
    const key = platform === 'win32' ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(cleaned);
  }
  return dirs;
}

function isExecutableFile(filePath, platform = process.platform) {
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === 'win32') return true;
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findCliInDirs(id, dirs, platform = process.platform, env = process.env) {
  const matches = [];
  if (platform === 'win32') {
    const exts = String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((ext) => ext.trim())
      .filter(Boolean);
    const suffixes = [...new Set([...exts, ...exts.map((e) => e.toLowerCase()), ''])];
    for (const dir of dirs) {
      for (const suffix of suffixes) {
        const full = join(dir, `${id}${suffix}`);
        if (isExecutableFile(full, platform)) {
          matches.push(full);
        }
      }
      if (matches.length > 0) break;
    }
    return pickPreferredCliPath(matches, platform);
  }

  for (const dir of dirs) {
    const full = join(dir, id);
    if (isExecutableFile(full, platform)) {
      return full;
    }
  }
  return '';
}

function buildEnrichedCliEnv(baseEnv = process.env, platform = process.platform) {
  const dirs = buildCliSearchDirs({ platform, env: baseEnv });
  const sep = platform === 'win32' ? ';' : delimiter;
  const pathKey = platform === 'win32' && 'Path' in baseEnv && !('PATH' in baseEnv) ? 'Path' : 'PATH';
  return {
    ...baseEnv,
    [pathKey]: dirs.join(sep),
  };
}

function detectLocalClis(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const dirs = buildCliSearchDirs({
    platform,
    env,
    homeDir: options.homeDir !== undefined ? options.homeDir : homedir(),
    loginShellPath: options.loginShellPath,
  });
  const locator = platform === 'win32' ? 'where' : 'which';
  const pathSep = platform === 'win32' ? ';' : ':';
  const lookupEnv = { ...env, PATH: dirs.join(pathSep) };

  return DETECTED_CLI_IDS.map((id) => {
    try {
      const direct = findCliInDirs(id, dirs, platform, env);
      if (direct) {
        return { id, available: true, command: direct };
      }
      // Only fall back to system locator when checking the real host environment (not isolated unit mocks)
      if (options.platform && options.platform !== process.platform) {
        return { id, available: false, command: '' };
      }
      const result = spawnSync(locator, [id], {
        encoding: 'utf8',
        timeout: 1500,
        env: lookupEnv,
        windowsHide: true,
      });
      if (result.status !== 0 || !result.stdout) {
        return { id, available: false, command: '' };
      }
      const preferred = pickPreferredCliPath(result.stdout.split(/\r?\n/), platform);
      return {
        id,
        available: Boolean(preferred),
        command: preferred,
      };
    } catch {
      return { id, available: false, command: '' };
    }
  });
}

function splitCliArgs(input) {
  const tokens = [];
  let current = '';
  let quote = null;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && input[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

function resolvePresetArgs(preset, cliArgs, prompt, mcpConfigPath) {
  if (typeof cliArgs === 'string' && cliArgs.trim()) {
    return splitCliArgs(cliArgs).map((token) =>
      token.replaceAll('{{prompt}}', prompt).replaceAll('{{mcpConfig}}', mcpConfigPath),
    );
  }
  switch (preset) {
    case 'claude':
      return ['-p', prompt, '--mcp-config', mcpConfigPath, '--output-format', 'text'];
    case 'codex':
      return ['exec', prompt];
    case 'gemini':
      return ['-p', prompt];
    case 'opencode':
      return ['run', prompt];
    case 'custom':
    default:
      return [prompt];
  }
}

function resolveStdioScriptPath(codeRoot, isPackaged) {
  const builtPath = join(codeRoot, 'build', 'mcp-stdio.cjs');
  const devPath = join(codeRoot, 'desktop', 'mcp-stdio.cjs');
  if (isPackaged || existsSync(builtPath)) {
    return builtPath;
  }
  return devPath;
}

async function buildSystemPrompt(activeSkills, skillsManager) {
  const sections = [
    'You are the built-in AI assistant for Drumaio Studio, a bilingual drum score workbench.',
    'Follow DMO lossless rational-time and tuplet invariants: never round rational tuplets or overwrite tuplet-covered cells with straight grid hits.',
    'Prefer inspecting workbench or score state with tools before proposing or applying edits.',
    'You also own full workspace UI customization via preview_ui_patch, apply_ui_patch, rollback_ui_patch, and reset_ui_patch: you can set layout density, customize any CSS theme token (--*), insert widgets/panels/buttons/metrics/toggles/sliders or sandboxed HTML widgets into slots, hide non-protected controls, and bind custom macros or shortcuts directly from natural-language user requests.',
  ];

  if (skillsManager && typeof skillsManager.readSkill === 'function' && Array.isArray(activeSkills)) {
    for (const skillId of activeSkills) {
      try {
        const skill = await skillsManager.readSkill(skillId);
        if (!skill) continue;
        const body =
          typeof skill === 'string'
            ? skill
            : skill.content || skill.markdown || skill.body || JSON.stringify(skill);
        if (body) {
          const title = typeof skill === 'object' && skill.name ? skill.name : skillId;
          sections.push(`## Active Skill: ${title}\n${body}`);
        }
      } catch {
        // Skip unreadable or missing optional skill without failing the chat run.
      }
    }
  }

  return sections.join('\n\n');
}

function toOpenAiTools(toolRegistry) {
  if (!toolRegistry || typeof toolRegistry.listTools !== 'function') {
    return [];
  }
  const tools = toolRegistry.listTools();
  if (!Array.isArray(tools)) {
    return [];
  }
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.inputSchema || tool.parameters || { type: 'object', properties: {} },
    },
  }));
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) {
    return [];
  }
  const out = [];
  for (const item of history) {
    if (!item || typeof item !== 'object' || !VALID_HISTORY_ROLES.has(item.role)) {
      continue;
    }
    const msg = {
      role: item.role,
      content: typeof item.content === 'string' ? item.content : String(item.content ?? ''),
    };
    if (Array.isArray(item.tool_calls)) {
      msg.tool_calls = item.tool_calls;
    }
    if (typeof item.tool_call_id === 'string') {
      msg.tool_call_id = item.tool_call_id;
    }
    if (typeof item.name === 'string') {
      msg.name = item.name;
    }
    out.push(msg);
  }
  return out;
}

function parseToolArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') {
    return { ok: true, args: rawArgs };
  }
  if (typeof rawArgs !== 'string' || !rawArgs.trim()) {
    return { ok: true, args: {} };
  }
  try {
    return { ok: true, args: JSON.parse(rawArgs) };
  } catch (error) {
    return { ok: false, error: `Invalid JSON arguments: ${error.message}` };
  }
}

function formatCliPrompt(text, history) {
  const cleanHistory = sanitizeHistory(history);
  if (cleanHistory.length === 0) {
    return text;
  }
  const transcript = cleanHistory
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n');
  return `${transcript}\nuser: ${text}`;
}

function createAbortError(message = 'Run cancelled') {
  return Object.assign(new Error(message), { name: 'AbortError', cancelled: true });
}

/**
 * Create the dual-mode chat agent runtime (OpenAI-compatible & Local CLI MCP bridge).
 * @param {object} deps
 */
function createAgentRuntime({
  agentSettings,
  toolRegistry,
  skillsManager,
  mcpServer,
  codeRoot,
  dataRoot,
  emitEvent = () => {},
  execPath = process.execPath,
  isPackaged = false,
}) {
  const activeRuns = new Map();

  const emit = (payload) => {
    if (typeof emitEvent === 'function') {
      emitEvent(payload);
    }
  };

  async function executeToolCall(runId, tc) {
    const fnName = tc?.function?.name || tc?.name || '';
    const parsed = parseToolArguments(tc?.function?.arguments);
    if (!parsed.ok) {
      emit({ runId, type: 'tool-call', tool: fnName, args: {} });
      emit({ runId, type: 'tool-result', tool: fnName, ok: false, error: parsed.error });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: JSON.stringify({ ok: false, error: parsed.error }),
      };
    }

    emit({ runId, type: 'tool-call', tool: fnName, args: parsed.args });
    try {
      const rawResult = await toolRegistry.callTool(fnName, parsed.args, { source: 'chat-agent' });
      if (rawResult && typeof rawResult === 'object' && rawResult.ok === false) {
        const errMsg = String(rawResult.error || 'Tool execution failed');
        emit({ runId, type: 'tool-result', tool: fnName, ok: false, error: errMsg });
        return {
          role: 'tool',
          tool_call_id: tc.id || fnName,
          name: fnName,
          content: JSON.stringify(rawResult),
        };
      }
      const normalized =
        rawResult && typeof rawResult === 'object' && rawResult.ok === true && 'result' in rawResult
          ? rawResult.result
          : rawResult;
      emit({ runId, type: 'tool-result', tool: fnName, ok: true, result: normalized });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: typeof normalized === 'string' ? normalized : JSON.stringify(normalized ?? null),
      };
    } catch (error) {
      const errMsg = error?.message || String(error);
      emit({ runId, type: 'tool-result', tool: fnName, ok: false, error: errMsg });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: JSON.stringify({ ok: false, error: errMsg }),
      };
    }
  }

  async function runOpenAiCompatible(runId, runState, settings, text, history) {
    if (!settings.endpoint) {
      throw new Error('OpenAI-compatible endpoint is required');
    }
    if (!settings.model) {
      throw new Error('Model name is required');
    }
    const endpointUrl = new URL(settings.endpoint);
    if (!settings.key && !isLoopbackHostname(endpointUrl.hostname)) {
      throw new Error('API key is required for non-loopback endpoints');
    }

    const systemPrompt = await buildSystemPrompt(settings.activeSkills, skillsManager);
    const openAiTools = toOpenAiTools(toolRegistry);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...sanitizeHistory(history),
      { role: 'user', content: text },
    ];

    emit({ runId, type: 'status', status: 'running' });

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      if (runState.cancelled || runState.abortController.signal.aborted) {
        throw createAbortError();
      }

      const headers = { 'Content-Type': 'application/json' };
      if (settings.key) {
        headers.Authorization = `Bearer ${settings.key}`;
      }
      const requestBody = {
        model: settings.model,
        messages,
        ...(openAiTools.length > 0 ? { tools: openAiTools } : {}),
      };

      const response = await fetch(endpointUrl.href, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: runState.abortController.signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`LLM request failed (${response.status}): ${errText.slice(0, 400)}`);
      }

      const payload = await response.json();
      const message = payload?.choices?.[0]?.message;
      if (!message || typeof message !== 'object') {
        throw new Error('Invalid LLM response: missing choices[0].message');
      }

      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      const assistantEntry = {
        role: 'assistant',
        content: message.content ?? '',
      };
      if (toolCalls.length > 0) {
        assistantEntry.tool_calls = toolCalls;
      }
      messages.push(assistantEntry);

      if (toolCalls.length === 0) {
        const finalText =
          typeof message.content === 'string' ? message.content : String(message.content ?? '');
        emit({ runId, type: 'assistant-message', text: finalText });
        emit({ runId, type: 'done' });
        return { runId, text: finalText };
      }

      if (round >= MAX_TOOL_ROUNDS) {
        throw new Error(`Maximum tool-calling rounds (${MAX_TOOL_ROUNDS}) exceeded`);
      }

      emit({ runId, type: 'status', status: 'calling-tool' });
      for (const tc of toolCalls) {
        if (runState.cancelled || runState.abortController.signal.aborted) {
          throw createAbortError();
        }
        const toolMessage = await executeToolCall(runId, tc);
        messages.push(toolMessage);
      }
      emit({ runId, type: 'status', status: 'running' });
    }

    throw new Error(`Maximum tool-calling rounds (${MAX_TOOL_ROUNDS}) exceeded`);
  }

  async function runLocalCli(runId, runState, settings, text, history) {
    if (!mcpServer) {
      throw new Error('MCP server is unavailable');
    }
    let mcpStatus = typeof mcpServer.getStatus === 'function' ? mcpServer.getStatus() : null;
    if (!mcpStatus || !mcpStatus.running || !mcpStatus.url || !mcpStatus.token) {
      await mcpServer.start();
      mcpStatus = mcpServer.getStatus();
    }
    if (!mcpStatus?.url || !mcpStatus?.token) {
      throw new Error('Failed to start local MCP server');
    }

    const safeId = String(runId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const mcpConfigPath = join(dataRoot, `tmp-mcp-${safeId}.json`);
    const stdioScript = resolveStdioScriptPath(codeRoot, isPackaged);
    const nodeExec = execPath || process.execPath;

    const mcpConfig = {
      mcpServers: {
        drumaio: {
          command: nodeExec,
          args: [stdioScript],
          env: {
            ELECTRON_RUN_AS_NODE: '1',
            DRUMAIO_MCP_URL: mcpStatus.url,
            DRUMAIO_MCP_TOKEN: mcpStatus.token,
          },
        },
      },
    };

    await mkdir(dataRoot, { recursive: true });
    await writeFile(mcpConfigPath, JSON.stringify(mcpConfig, null, 2), { mode: 0o600 });

    try {
      if (runState.cancelled) {
        throw createAbortError();
      }

      let command = settings.cliCommand ? settings.cliCommand.trim() : '';
      if (!command) {
        if (settings.cliPreset === 'custom') {
          throw new Error('Custom CLI preset requires cliCommand');
        }
        const detected = detectLocalClis().find((item) => item.id === settings.cliPreset);
        command = detected?.available && detected.command ? detected.command : settings.cliPreset;
      }

      const prompt = formatCliPrompt(text, history);
      const args = resolvePresetArgs(settings.cliPreset, settings.cliArgs, prompt, mcpConfigPath);

      emit({ runId, type: 'status', status: 'waiting-cli' });

      const result = await new Promise((resolve, reject) => {
        let stdoutText = '';
        let stderrText = '';
        let settled = false;

        const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
        const child = spawn(command, args, {
          env: {
            ...buildEnrichedCliEnv(process.env),
            DRUMAIO_MCP_URL: mcpStatus.url,
            DRUMAIO_MCP_TOKEN: mcpStatus.token,
            DRUMAIO_MCP_CONFIG: mcpConfigPath,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          shell: useShell,
        });
        runState.child = child;

        child.stdout?.on('data', (chunk) => {
          const str = chunk.toString('utf8');
          stdoutText += str;
          emit({ runId, type: 'assistant-delta', stream: 'stdout', text: str });
        });

        child.stderr?.on('data', (chunk) => {
          const str = chunk.toString('utf8');
          stderrText += str;
          emit({ runId, type: 'assistant-delta', stream: 'stderr', text: str });
        });

        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });

        child.on('close', (code, signal) => {
          if (settled) return;
          settled = true;
          if (runState.cancelled) {
            reject(createAbortError());
            return;
          }
          if (code === 0) {
            resolve({ stdoutText, stderrText });
            return;
          }
          const detail = stderrText.trim() || stdoutText.trim() || `signal ${signal || 'unknown'}`;
          reject(new Error(`Local CLI exited with code ${code}: ${detail}`));
        });
      });

      const finalText = result.stdoutText || result.stderrText || '';
      emit({ runId, type: 'assistant-message', text: finalText });
      emit({ runId, type: 'done' });
      return { runId, text: finalText };
    } finally {
      await unlink(mcpConfigPath).catch(() => {});
    }
  }

  async function sendMessage({ runId: providedRunId, text, history = [], modeOverride } = {}) {
    const runId = providedRunId || randomUUID();
    const abortController = new AbortController();
    const runState = { abortController, child: null, cancelled: false };
    activeRuns.set(runId, runState);

    try {
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error('Message text is required');
      }

      const settings = await agentSettings.readInternal();
      const mode = modeOverride || settings.provider || 'openai-compatible';

      if (mode === 'openai-compatible') {
        return await runOpenAiCompatible(runId, runState, settings, text, history);
      }
      if (mode === 'local-cli') {
        return await runLocalCli(runId, runState, settings, text, history);
      }
      throw new Error(`Unsupported or non-chat agent mode: ${mode}`);
    } catch (error) {
      const errMsg = runState.cancelled ? 'Run cancelled' : error?.message || String(error);
      emit({ runId, type: 'error', error: errMsg });
      emit({ runId, type: 'done' });
      throw runState.cancelled ? createAbortError(errMsg) : error;
    } finally {
      activeRuns.delete(runId);
    }
  }

  function cancelRun(runId) {
    const runState = activeRuns.get(runId);
    if (!runState) {
      return false;
    }
    runState.cancelled = true;
    runState.abortController.abort(createAbortError());
    if (runState.child && !runState.child.killed) {
      try {
        runState.child.kill('SIGTERM');
      } catch {
        // Ignore if process already exited.
      }
    }
    return true;
  }

  return {
    detectLocalClis,
    sendMessage,
    cancelRun,
  };
}

module.exports = {
  DETECTED_CLI_IDS,
  MAX_TOOL_ROUNDS,
  pickPreferredCliPath,
  buildCliSearchDirs,
  buildEnrichedCliEnv,
  detectLocalClis,
  createAgentRuntime,
};
