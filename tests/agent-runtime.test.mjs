import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, rm, access, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

function createMockSafeStorage({ available = true, backend = 'gnome_libsecret' } = {}) {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
    decryptString: (buf) => {
      const str = buf.toString('utf8');
      if (!str.startsWith('enc:')) throw new Error('Invalid ciphertext');
      return str.slice(4);
    },
  };
}

function startHttpServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

test('agentSettings: defaults, encryption, readPublic secrecy, validation, and clearKey', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-agent-settings-'));
  const safeStorage = createMockSafeStorage();

  try {
    const settings = createAgentSettings({ dataRoot, safeStorage });

    const initial = await settings.readPublic();
    assert.deepEqual(initial, {
      provider: 'openai-compatible',
      endpoint: '',
      model: '',
      hasKey: false,
      cliPreset: 'claude',
      cliCommand: '',
      cliArgs: '',
      mcpEnabled: true,
      activeSkills: ['drum-score-review', 'workbench-customize'],
    });
    assert.equal('key' in initial, false);
    assert.equal('encryptedKey' in initial, false);

    const written = await settings.write({
      provider: 'openai-compatible',
      endpoint: 'https://api.example.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      key: 'sk-secret-value',
      cliPreset: 'codex',
      cliCommand: '',
      cliArgs: '',
      mcpEnabled: false,
      activeSkills: ['drum-score-review'],
    });

    assert.equal(written.hasKey, true);
    assert.equal('key' in written, false);
    assert.equal('encryptedKey' in written, false);
    assert.equal(written.model, 'gpt-4o-mini');
    assert.equal(written.mcpEnabled, false);
    assert.deepEqual(written.activeSkills, ['drum-score-review']);

    const rawOnDisk = JSON.parse(await readFile(join(dataRoot, 'agent-settings.json'), 'utf8'));
    assert.equal(rawOnDisk.key, undefined);
    assert.ok(typeof rawOnDisk.encryptedKey === 'string' && rawOnDisk.encryptedKey.length > 0);
    assert.equal(rawOnDisk.encryptedKey.includes('sk-secret-value'), false);

    const pub = await settings.readPublic();
    assert.equal(pub.hasKey, true);
    assert.equal('key' in pub, false);
    assert.equal('encryptedKey' in pub, false);

    const internal = await settings.readInternal();
    assert.equal(internal.key, 'sk-secret-value');
    assert.equal(internal.hasKey, true);

    // Partial update without key keeps existing encryptedKey
    const partial = await settings.write({ model: 'gpt-4.1' });
    assert.equal(partial.hasKey, true);
    assert.equal(partial.model, 'gpt-4.1');
    assert.equal((await settings.readInternal()).key, 'sk-secret-value');

    // Validation failures
    await assert.rejects(settings.write({ provider: 'unknown-provider' }));
    await assert.rejects(settings.write({ endpoint: 'ftp://example.com/v1' }));
    await assert.rejects(settings.write({ endpoint: 'not-a-valid-url' }));
    await assert.rejects(settings.write({ endpoint: 'https://user:pass@example.com/v1' }));
    await assert.rejects(settings.write({ model: 'x'.repeat(201) }));
    await assert.rejects(settings.write({ cliPreset: 'invalid-cli' }));
    await assert.rejects(settings.write({ mcpEnabled: 'yes' }));
    await assert.rejects(settings.write({ activeSkills: ['ok', 123] }));

    // Clear key
    const cleared = await settings.write({ clearKey: true });
    assert.equal(cleared.hasKey, false);
    assert.equal((await settings.readInternal()).key, '');

    // Encryption unavailable blocks saving a key
    const noEncSettings = createAgentSettings({
      dataRoot,
      safeStorage: createMockSafeStorage({ available: false }),
    });
    await assert.rejects(noEncSettings.write({ key: 'sk-fail' }));
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('detectLocalClis returns structured status for all supported CLIs without throwing', async () => {
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-agent-cli-detect-'));

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: { getStatus: () => ({ running: false }), start: async () => {} },
      codeRoot: process.cwd(),
      dataRoot,
      emitEvent: () => {},
    });

    const detected = runtime.detectLocalClis();
    assert.equal(Array.isArray(detected), true);
    assert.deepEqual(
      detected.map((d) => d.id),
      ['claude', 'codex', 'gemini', 'opencode'],
    );
    for (const item of detected) {
      assert.equal(typeof item.available, 'boolean');
      assert.equal(typeof item.command, 'string');
    }
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('openai-compatible mode executes multi-turn tool calls with skills & tools and emits events', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-agent-openai-'));

  const requests = [];
  const srv = await startHttpServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ headers: req.headers, url: req.url, body });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (requests.length === 1) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_workbench_state',
                      arguments: JSON.stringify({ includeBars: true }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'Bar 1 looks clean with 4/4 timing at 120 BPM.',
            },
          },
        ],
      }),
    );
  });

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'openai-compatible',
      endpoint: `${srv.url}/v1/chat/completions`,
      model: 'mock-model',
      key: 'sk-test-123',
      activeSkills: ['drum-score-review'],
    });

    const toolCalls = [];
    const toolRegistry = {
      listTools: () => [
        {
          name: 'get_workbench_state',
          description: 'Read current workbench score state',
          inputSchema: {
            type: 'object',
            properties: { includeBars: { type: 'boolean' } },
          },
        },
      ],
      callTool: async (name, args, ctx) => {
        toolCalls.push({ name, args, ctx });
        return { bpm: 120, bars: 4 };
      },
    };

    const skillsManager = {
      readSkill: async (id) => ({
        id,
        name: id,
        content: 'SKILL_MARKER: Always preserve DMO tuplet invariants.',
      }),
    };

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry,
      skillsManager,
      mcpServer: { getStatus: () => ({ running: false }), start: async () => {} },
      codeRoot: process.cwd(),
      dataRoot,
      emitEvent: (ev) => events.push(ev),
    });

    const result = await runtime.sendMessage({
      runId: 'run-openai-1',
      text: 'Review the score',
      history: [{ role: 'user', content: 'Previous question' }],
    });

    assert.equal(result.runId, 'run-openai-1');
    assert.equal(result.text, 'Bar 1 looks clean with 4/4 timing at 120 BPM.');
    assert.equal(requests.length, 2);

    // Check first request headers, system prompt skill injection, and tool definitions
    assert.equal(requests[0].headers.authorization, 'Bearer sk-test-123');
    assert.equal(requests[0].body.model, 'mock-model');
    assert.equal(requests[0].body.tools.length, 1);
    assert.equal(requests[0].body.tools[0].function.name, 'get_workbench_state');
    const sysMsg = requests[0].body.messages.find((m) => m.role === 'system');
    assert.ok(sysMsg.content.includes('SKILL_MARKER: Always preserve DMO tuplet invariants.'));
    assert.ok(requests[0].body.messages.some((m) => m.content === 'Previous question'));

    // Check tool execution context
    assert.deepEqual(toolCalls, [
      {
        name: 'get_workbench_state',
        args: { includeBars: true },
        ctx: { source: 'chat-agent' },
      },
    ]);

    // Check second request includes tool result
    const toolMsg = requests[1].body.messages.find((m) => m.role === 'tool');
    assert.equal(toolMsg.tool_call_id, 'call_1');
    assert.ok(toolMsg.content.includes('120'));

    // Check emitted events
    assert.ok(events.some((e) => e.runId === 'run-openai-1' && e.type === 'status' && e.status === 'running'));
    assert.ok(events.some((e) => e.runId === 'run-openai-1' && e.type === 'status' && e.status === 'calling-tool'));
    assert.ok(events.some((e) => e.type === 'tool-call' && e.tool === 'get_workbench_state'));
    assert.ok(events.some((e) => e.type === 'tool-result' && e.tool === 'get_workbench_state' && e.ok === true));
    assert.ok(events.some((e) => e.type === 'assistant-message' && e.text === result.text));
    assert.ok(events.some((e) => e.type === 'done'));

    // Loopback endpoint allows empty key (Ollama/LM Studio)
    await agentSettings.write({ clearKey: true });
    requests.length = 0;
    const loopbackRes = await runtime.sendMessage({ text: 'Quick check' });
    assert.ok(loopbackRes.runId);
    assert.equal(requests[0].headers.authorization, undefined);
  } finally {
    await srv.close();
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('openai-compatible mode rejects non-loopback endpoint without key', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-agent-nokey-'));

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'openai-compatible',
      endpoint: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: { getStatus: () => ({ running: false }), start: async () => {} },
      codeRoot: process.cwd(),
      dataRoot,
      emitEvent: (ev) => events.push(ev),
    });

    await assert.rejects(runtime.sendMessage({ runId: 'no-key-run', text: 'hi' }), /key/i);
    assert.ok(events.some((e) => e.runId === 'no-key-run' && e.type === 'error'));
    assert.ok(events.some((e) => e.runId === 'no-key-run' && e.type === 'done'));
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('local-cli mode injects MCP config & env, streams output, and cleans up temp config', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-localcli-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  const fakeCliPath = join(root, 'fake-cli.mjs');
  await writeFile(
    fakeCliPath,
    `
import { readFileSync } from 'node:fs';
const cfgPath = process.env.DRUMAIO_MCP_CONFIG;
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const payload = {
  url: process.env.DRUMAIO_MCP_URL,
  token: process.env.DRUMAIO_MCP_TOKEN,
  cfgPath,
  mcpServers: cfg.mcpServers,
  argv: process.argv.slice(2),
};
process.stdout.write(JSON.stringify(payload));
`,
  );

  let mcpStarted = false;
  let mcpRunning = false;
  const mcpServer = {
    getStatus: () =>
      mcpRunning
        ? { running: true, url: 'http://127.0.0.1:43210/mcp', token: 'tok-local-cli' }
        : { running: false },
    start: async () => {
      mcpStarted = true;
      mcpRunning = true;
      return { url: 'http://127.0.0.1:43210/mcp', token: 'tok-local-cli' };
    },
  };

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'custom',
      cliCommand: process.execPath,
      cliArgs: `"${fakeCliPath}" --mcp {{mcpConfig}} --prompt {{prompt}}`,
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer,
      codeRoot,
      dataRoot,
      execPath: process.execPath,
      isPackaged: false,
      emitEvent: (ev) => events.push(ev),
    });

    const res = await runtime.sendMessage({ runId: 'cli-1', text: 'Inspect bar 2' });
    assert.equal(mcpStarted, true);
    assert.equal(res.runId, 'cli-1');

    const parsed = JSON.parse(res.text);
    assert.equal(parsed.url, 'http://127.0.0.1:43210/mcp');
    assert.equal(parsed.token, 'tok-local-cli');
    assert.equal(parsed.mcpServers.drumaio.command, process.execPath);
    assert.equal(parsed.mcpServers.drumaio.args[0], join(codeRoot, 'desktop', 'mcp-stdio.cjs'));
    assert.equal(parsed.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(parsed.mcpServers.drumaio.env.DRUMAIO_MCP_URL, 'http://127.0.0.1:43210/mcp');
    assert.equal(parsed.mcpServers.drumaio.env.DRUMAIO_MCP_TOKEN, 'tok-local-cli');
    assert.deepEqual(parsed.argv, ['--mcp', parsed.cfgPath, '--prompt', 'Inspect bar 2']);

    // Temp MCP config file must be deleted after exit
    await assert.rejects(access(parsed.cfgPath), { code: 'ENOENT' });

    assert.ok(events.some((e) => e.runId === 'cli-1' && e.type === 'status' && e.status === 'waiting-cli'));
    assert.ok(events.some((e) => e.runId === 'cli-1' && e.type === 'assistant-message' && e.text === res.text));
    assert.ok(events.some((e) => e.runId === 'cli-1' && e.type === 'done'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-cli mode emits error + done and cleans up temp config on non-zero exit', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-clifail-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'build'), { recursive: true });
  await writeFile(join(codeRoot, 'build', 'mcp-stdio.cjs'), '// built stub');

  const failCliPath = join(root, 'fail-cli.mjs');
  await writeFile(
    failCliPath,
    `
process.stderr.write('CLI crashed intentionally');
process.exit(2);
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'custom',
      cliCommand: process.execPath,
      cliArgs: `"${failCliPath}" {{prompt}}`,
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43211/mcp', token: 'tok' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      emitEvent: (ev) => events.push(ev),
    });

    await assert.rejects(runtime.sendMessage({ runId: 'cli-fail', text: 'boom' }), /2|crashed/i);
    await assert.rejects(access(join(dataRoot, 'tmp-mcp-cli-fail.json')), { code: 'ENOENT' });
    assert.ok(events.some((e) => e.runId === 'cli-fail' && e.type === 'error' && e.error.includes('CLI crashed intentionally')));
    assert.ok(events.some((e) => e.runId === 'cli-fail' && e.type === 'done'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cancelRun aborts active openai-compatible fetch and kills active local-cli child process', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-cancel-'));
  const dataRoot = join(root, 'data');
  await mkdir(dataRoot, { recursive: true });

  let pendingRes = null;
  const slowServer = await startHttpServer((req, res) => {
    pendingRes = res;
  });

  const sleepCliPath = join(root, 'sleep-cli.mjs');
  await writeFile(
    sleepCliPath,
    `
process.stdout.write('started');
setTimeout(() => {}, 30000);
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43212/mcp', token: 'tok' }),
        start: async () => {},
      },
      codeRoot: root,
      dataRoot,
      emitEvent: (ev) => events.push(ev),
    });

    // 1. Cancel OpenAI-compatible request
    await agentSettings.write({
      provider: 'openai-compatible',
      endpoint: `${slowServer.url}/v1/chat/completions`,
      model: 'slow-model',
    });

    const p1 = runtime.sendMessage({ runId: 'cancel-http', text: 'wait forever' });
    setTimeout(() => {
      assert.equal(runtime.cancelRun('cancel-http'), true);
    }, 50);

    await assert.rejects(p1, /cancel|abort/i);
    assert.ok(events.some((e) => e.runId === 'cancel-http' && e.type === 'error'));
    assert.ok(events.some((e) => e.runId === 'cancel-http' && e.type === 'done'));

    // 2. Cancel Local CLI process
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'custom',
      cliCommand: process.execPath,
      cliArgs: `"${sleepCliPath}" {{prompt}}`,
    });

    const p2 = runtime.sendMessage({ runId: 'cancel-cli', text: 'sleep' });
    setTimeout(() => {
      assert.equal(runtime.cancelRun('cancel-cli'), true);
    }, 150);

    await assert.rejects(p2, /cancel|abort/i);
    await assert.rejects(access(join(dataRoot, 'tmp-mcp-cancel-cli.json')), { code: 'ENOENT' });
    assert.ok(events.some((e) => e.runId === 'cancel-cli' && e.type === 'error'));
    assert.ok(events.some((e) => e.runId === 'cancel-cli' && e.type === 'done'));

    // Unknown runId returns false
    assert.equal(runtime.cancelRun('does-not-exist'), false);
  } finally {
    if (pendingRes) pendingRes.destroy();
    await slowServer.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('pickPreferredCliPath prefers Windows .exe/.cmd/.bat over extensionless shims', () => {
  const { pickPreferredCliPath } = require('../desktop/agent-runtime.cjs');
  assert.equal(typeof pickPreferredCliPath, 'function');

  assert.equal(
    pickPreferredCliPath([
      'C:\\Users\\xtong\\AppData\\Roaming\\npm\\claude',
      'C:\\Users\\xtong\\AppData\\Roaming\\npm\\claude.cmd',
    ], 'win32'),
    'C:\\Users\\xtong\\AppData\\Roaming\\npm\\claude.cmd',
  );

  assert.equal(
    pickPreferredCliPath([
      'C:\\bin\\tool.bat',
      'C:\\bin\\tool.cmd',
      'C:\\bin\\tool.exe',
    ], 'win32'),
    'C:\\bin\\tool.exe',
  );

  assert.equal(
    pickPreferredCliPath(['/usr/local/bin/claude', '/opt/bin/claude'], 'linux'),
    '/usr/local/bin/claude',
  );
});

test('detectLocalClis discovers CLIs in user/package-manager directories even when GUI PATH is minimal', async () => {
  const { detectLocalClis, buildCliSearchDirs } = require('../desktop/agent-runtime.cjs');
  assert.equal(typeof buildCliSearchDirs, 'function');

  const fakeHome = await mkdtemp(join(tmpdir(), 'drumaio-cli-home-'));
  try {
    const localBin = join(fakeHome, '.local', 'bin');
    const bunBin = join(fakeHome, '.bun', 'bin');
    const nvmBin = join(fakeHome, '.nvm', 'versions', 'node', 'v24.12.0', 'bin');
    await mkdir(localBin, { recursive: true });
    await mkdir(bunBin, { recursive: true });
    await mkdir(nvmBin, { recursive: true });

    const claudePath = join(localBin, 'claude');
    const opencodePath = join(bunBin, 'opencode');
    const geminiPath = join(nvmBin, 'gemini');
    for (const p of [claudePath, opencodePath, geminiPath]) {
      await writeFile(p, '#!/bin/sh\necho ok\n', 'utf8');
      await chmod(p, 0o755);
    }

    const dirs = buildCliSearchDirs({
      platform: 'darwin',
      homeDir: fakeHome,
      env: { PATH: '/usr/bin:/bin' },
      loginShellPath: '',
    });
    assert.ok(dirs.includes(localBin));
    assert.ok(dirs.includes(bunBin));
    assert.ok(dirs.includes(nvmBin));

    const detected = detectLocalClis({
      platform: 'darwin',
      homeDir: fakeHome,
      env: { PATH: '/usr/bin:/bin' },
      loginShellPath: '',
    });
    const byId = Object.fromEntries(detected.map((d) => [d.id, d]));
    assert.equal(byId.claude.available, true);
    assert.equal(byId.claude.command, claudePath);
    assert.equal(byId.opencode.available, true);
    assert.equal(byId.opencode.command, opencodePath);
    assert.equal(byId.gemini.available, true);
    assert.equal(byId.gemini.command, geminiPath);
  } finally {
    await rm(fakeHome, { recursive: true, force: true });
  }
});

async function writeFakeCli(dir, name, jsBody) {
  if (process.platform === 'win32') {
    const scriptPath = join(dir, `${name}.cjs`);
    const cmdPath = join(dir, `${name}.cmd`);
    await writeFile(scriptPath, jsBody, 'utf8');
    await writeFile(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
    return cmdPath;
  }
  const binPath = join(dir, name);
  await writeFile(binPath, `#!/usr/bin/env node\n${jsBody}`, 'utf8');
  await chmod(binPath, 0o755);
  return binPath;
}

test('buildCliSpawnSpec safely escapes Windows .cmd/.bat shims with cmd.exe /d /s /c and leaves direct binaries untouched', () => {
  const { buildCliSpawnSpec } = require('../desktop/agent-runtime.cjs');
  assert.equal(typeof buildCliSpawnSpec, 'function');

  const direct = buildCliSpawnSpec('/usr/local/bin/claude', ['-p', 'hello', '--tools', ''], {
    platform: 'darwin',
  });
  assert.equal(direct.command, '/usr/local/bin/claude');
  assert.deepEqual(direct.args, ['-p', 'hello', '--tools', '']);
  assert.deepEqual(direct.options, {});

  const winExe = buildCliSpawnSpec('C:\\Users\\demo\\claude.exe', ['-p', 'hello'], {
    platform: 'win32',
  });
  assert.equal(winExe.command, 'C:\\Users\\demo\\claude.exe');
  assert.deepEqual(winExe.args, ['-p', 'hello']);
  assert.deepEqual(winExe.options, {});

  const winCmd = buildCliSpawnSpec(
    'C:\\Users\\My Name\\npm\\claude.cmd',
    ['-p', 'line1\nline2', '--tools', '', '--allowedTools', 'mcp__drumaio__*'],
    { platform: 'win32', env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' } },
  );
  assert.equal(winCmd.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(winCmd.options.windowsVerbatimArguments, true);
  assert.deepEqual(winCmd.args.slice(0, 3), ['/d', '/s', '/c']);
  const cmdLine = winCmd.args[3];
  assert.equal(cmdLine.includes('\n'), false);
  assert.ok(cmdLine.includes('^^^"^^^"'));
  assert.ok(cmdLine.includes('mcp__drumaio__^^^*'));
});

test('local-cli claude preset overrides auto mode, restricts tools to drumaio MCP, parses stream-json, and isolates stderr', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-claude-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  const capturedPath = join(root, 'captured-argv.json');
  const fakeClaudePath = await writeFakeCli(
    root,
    'fake-claude',
    `const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(capturedPath)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
process.stderr.write('[claude-code:unrecognized_model] {"model":"glm-5.4","query_source":"sdk"}\\n');
const lines = [
  { type: 'system', subtype: 'init', tools: ['mcp__drumaio__get_workbench_state'] },
  { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu_1', name: 'mcp__drumaio__get_workbench_state', input: { includeBars: true } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: [{ type: 'text', text: '{"song":"Rock1","bpm":120}' }] }] } },
  { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Bar 1 ' } } },
  { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'is 120 BPM.' } } },
  { type: 'result', subtype: 'success', is_error: false, result: 'Bar 1 is 120 BPM.' },
];
for (const line of lines) {
  process.stdout.write(JSON.stringify(line) + '\\n');
}
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'claude',
      cliCommand: fakeClaudePath,
      cliArgs: '',
      activeSkills: ['drum-score-review'],
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: {
        readSkill: async (id) => ({ id, name: id, content: 'SKILL_CLAUDE_MARKER' }),
      },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43220/mcp', token: 'tok-claude' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      execPath: process.execPath,
      emitEvent: (ev) => events.push(ev),
    });

    const res = await runtime.sendMessage({ runId: 'claude-run-1', text: 'Check bar 1' });
    assert.equal(res.text, 'Bar 1 is 120 BPM.');

    const captured = JSON.parse(await readFile(capturedPath, 'utf8'));
    const argv = captured.argv;
    assert.ok(argv.includes('--permission-mode'));
    assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'dontAsk');
    assert.ok(argv.includes('--tools'));
    assert.equal(argv[argv.indexOf('--tools') + 1], '');
    assert.ok(argv.includes('--allowedTools'));
    assert.equal(argv[argv.indexOf('--allowedTools') + 1], 'mcp__drumaio__*');
    assert.ok(argv.includes('--strict-mcp-config'));
    assert.ok(argv.includes('--mcp-config'));
    assert.ok(argv.includes('--no-session-persistence'));
    assert.equal(argv[argv.indexOf('--output-format') + 1], 'stream-json');
    assert.ok(argv.includes('--verbose'));
    assert.ok(argv.includes('--include-partial-messages'));
    assert.ok(argv.includes('--append-system-prompt'));
    assert.ok(argv[argv.indexOf('--append-system-prompt') + 1].includes('SKILL_CLAUDE_MARKER'));

    // Stderr must NEVER appear in assistant deltas or final message
    const deltas = events.filter((e) => e.type === 'assistant-delta');
    assert.equal(deltas.map((d) => d.text).join(''), 'Bar 1 is 120 BPM.');
    assert.equal(deltas.some((d) => d.text.includes('unrecognized_model')), false);

    // Structured tool events have normalized tool names
    const toolCall = events.find((e) => e.type === 'tool-call');
    assert.ok(toolCall);
    assert.equal(toolCall.tool, 'get_workbench_state');
    assert.deepEqual(toolCall.args, { includeBars: true });

    const toolResult = events.find((e) => e.type === 'tool-result');
    assert.ok(toolResult);
    assert.equal(toolResult.tool, 'get_workbench_state');
    assert.equal(toolResult.ok, true);
    assert.deepEqual(toolResult.result, { song: 'Rock1', bpm: 120 });

    assert.ok(events.some((e) => e.type === 'status' && e.status === 'thinking'));
    assert.ok(events.some((e) => e.type === 'status' && e.status === 'calling-tool'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-cli codex, gemini, and opencode presets inject Drumaio MCP config and parse JSON streams', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-presets-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  // 1. Fake Codex CLI
  const codexCapture = join(root, 'codex-capture.json');
  const fakeCodex = await writeFakeCli(
    root,
    'fake-codex',
    `const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(codexCapture)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
process.stderr.write('Reading additional input from stdin. Close stdin to start the turn.\\n');
const lines = [
  { type: 'thread.started', thread_id: 't1' },
  { type: 'turn.started' },
  { type: 'item.started', item: { id: 'it1', type: 'mcp_tool_call', server: 'drumaio', tool: 'list_songs', arguments: {} } },
  { type: 'item.completed', item: { id: 'it1', type: 'mcp_tool_call', server: 'drumaio', tool: 'list_songs', status: 'completed', result: ['BeatA'] } },
  { type: 'item.completed', item: { id: 'it2', type: 'agent_message', text: 'Found 1 song: BeatA.' } },
  { type: 'turn.completed' },
];
for (const l of lines) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  // 2. Fake Gemini CLI
  const geminiCapture = join(root, 'gemini-capture.json');
  const fakeGemini = await writeFakeCli(
    root,
    'fake-gemini',
    `const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const settings = JSON.parse(readFileSync(join(process.cwd(), '.gemini', 'settings.json'), 'utf8'));
writeFileSync(${JSON.stringify(geminiCapture)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), settings }));
process.stderr.write('Warning: Basic terminal detected (TERM=dumb).\\n');
const lines = [
  { type: 'init', session_id: 'g1' },
  { type: 'tool_use', tool_id: 'gt1', tool_name: 'drumaio__get_workbench_state', parameters: {} },
  { type: 'tool_result', tool_id: 'gt1', status: 'success', output: '{"bpm":95}' },
  { type: 'message', role: 'assistant', content: 'Tempo is 95 BPM.', delta: true },
  { type: 'result', status: 'success' },
];
for (const l of lines) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  // 3. Fake OpenCode CLI
  const opencodeCapture = join(root, 'opencode-capture.json');
  const fakeOpencode = await writeFakeCli(
    root,
    'fake-opencode',
    `const { writeFileSync } = require('node:fs');
const oc = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || '{}');
writeFileSync(${JSON.stringify(opencodeCapture)}, JSON.stringify({ argv: process.argv.slice(2), config: oc }));
const lines = [
  { type: 'tool_use', part: { callID: 'oc1', tool: 'drumaio_get_workbench_state', state: { status: 'completed', input: {}, output: '{"bars":8}' } } },
  { type: 'text', part: { text: 'Score has 8 bars.' } },
];
for (const l of lines) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43221/mcp', token: 'tok-preset' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      execPath: process.execPath,
      emitEvent: (ev) => events.push(ev),
    });

    // Codex
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'codex', cliCommand: fakeCodex, cliArgs: '' });
    const codexRes = await runtime.sendMessage({ runId: 'codex-1', text: 'List songs' });
    assert.equal(codexRes.text, 'Found 1 song: BeatA.');
    const codexCap = JSON.parse(await readFile(codexCapture, 'utf8'));
    assert.equal(codexCap.argv[0], 'exec');
    assert.ok(codexCap.argv.includes('--json'));
    assert.ok(codexCap.argv.includes('--skip-git-repo-check'));
    assert.ok(codexCap.argv.some((a) => a.startsWith('mcp_servers.drumaio.command=')));
    assert.ok(codexCap.argv.some((a) => a.startsWith('mcp_servers.drumaio.env=')));
    assert.ok(events.some((e) => e.runId === 'codex-1' && e.type === 'tool-call' && e.tool === 'list_songs'));
    assert.ok(events.some((e) => e.runId === 'codex-1' && e.type === 'tool-result' && e.tool === 'list_songs' && e.ok === true));

    // Gemini
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'gemini', cliCommand: fakeGemini, cliArgs: '' });
    const geminiRes = await runtime.sendMessage({ runId: 'gemini-1', text: 'Check tempo' });
    assert.equal(geminiRes.text, 'Tempo is 95 BPM.');
    const geminiCap = JSON.parse(await readFile(geminiCapture, 'utf8'));
    assert.ok(geminiCap.argv.includes('-o'));
    assert.equal(geminiCap.argv[geminiCap.argv.indexOf('-o') + 1], 'stream-json');
    assert.equal(geminiCap.settings.mcpServers.drumaio.trust, true);
    assert.equal(geminiCap.settings.mcpServers.drumaio.env.DRUMAIO_MCP_TOKEN, 'tok-preset');
    // Temp cwd for gemini must be cleaned up
    await assert.rejects(access(geminiCap.cwd), { code: 'ENOENT' });
    assert.ok(events.some((e) => e.runId === 'gemini-1' && e.type === 'tool-call' && e.tool === 'get_workbench_state'));

    // OpenCode
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'opencode', cliCommand: fakeOpencode, cliArgs: '' });
    const ocRes = await runtime.sendMessage({ runId: 'opencode-1', text: 'Count bars' });
    assert.equal(ocRes.text, 'Score has 8 bars.');
    const ocCap = JSON.parse(await readFile(opencodeCapture, 'utf8'));
    assert.equal(ocCap.argv[0], 'run');
    assert.ok(ocCap.argv.includes('--format'));
    assert.equal(ocCap.argv[ocCap.argv.indexOf('--format') + 1], 'json');
    assert.equal(ocCap.config.mcp.servers.drumaio.type, 'local');
    assert.equal(ocCap.config.mcp.servers.drumaio.environment.DRUMAIO_MCP_TOKEN, 'tok-preset');
    assert.equal(ocCap.config.mcp.servers.drumaio.disabled, false);
    assert.ok(events.some((e) => e.runId === 'opencode-1' && e.type === 'tool-result' && e.ok === true));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-cli strips benign stderr noise on failure and keeps stderr out of assistant deltas', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-clierr-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  const failCodex = await writeFakeCli(
    root,
    'fail-codex',
    `process.stderr.write('[claude-code:unrecognized_model] {"model":"glm-5.4"}\\nReading additional input from stdin. Close stdin to start the turn.\\n');
process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'Usage limit reached' } }) + '\\n');
process.exit(1);
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'codex',
      cliCommand: failCodex,
      cliArgs: '',
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43222/mcp', token: 'tok' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      emitEvent: (ev) => events.push(ev),
    });

    await assert.rejects(runtime.sendMessage({ runId: 'err-clean-1', text: 'hi' }), /Usage limit reached/);
    assert.equal(events.filter((e) => e.type === 'assistant-delta').length, 0);
    const errEv = events.find((e) => e.type === 'error');
    assert.ok(errEv);
    assert.equal(errEv.error, 'Usage limit reached');
    assert.ok(typeof errEv.details === 'string' && errEv.details.includes('unrecognized_model'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-cli system prompt tells external CLIs they can directly edit scores via Drumaio MCP without file/shell tools', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-sysprompt-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  const capturePath = join(root, 'sysprompt.json');
  const fakeClaude = await writeFakeCli(
    root,
    'fake-claude-sysprompt',
    `const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ argv: process.argv.slice(2) }));
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok' }) + '\\n');
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'claude',
      cliCommand: fakeClaude,
      cliArgs: '',
      activeSkills: [],
    });

    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: { readSkill: async () => null },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43223/mcp', token: 'tok' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
    });

    await runtime.sendMessage({ runId: 'sysprompt-1', text: 'Edit bar 1' });
    const captured = JSON.parse(await readFile(capturePath, 'utf8'));
    const sysIdx = captured.argv.indexOf('--append-system-prompt');
    assert.ok(sysIdx >= 0);
    const sysPrompt = captured.argv[sysIdx + 1];
    assert.match(sysPrompt, /edit_cells/);
    assert.match(sysPrompt, /edit_tuplet/);
    assert.match(sysPrompt, /save_current_song/);
    assert.match(sysPrompt, /startBar/);
    assert.match(sysPrompt, /patch_ui_spec/);
    assert.doesNotMatch(sysPrompt, /preview_ui_patch|apply_ui_patch/);
    assert.match(sysPrompt, /no filesystem|shell tools are not needed/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
