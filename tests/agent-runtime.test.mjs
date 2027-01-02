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
      cliModel: '',
      cliEffort: '',
      mcpEnabled: true,
      activeSkills: [],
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
      cliModel: 'gpt-6.3-astra',
      cliEffort: 'high',
      mcpEnabled: false,
      activeSkills: ['drum-score-review'],
    });

    assert.equal(written.hasKey, true);
    assert.equal('key' in written, false);
    assert.equal('encryptedKey' in written, false);
    assert.equal(written.model, 'gpt-4o-mini');
    assert.equal(written.cliModel, 'gpt-6.3-astra');
    assert.equal(written.cliEffort, 'high');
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
    await assert.rejects(settings.write({ cliModel: 'x'.repeat(201) }));
    await assert.rejects(settings.write({ cliModel: 'bad\nmodel' }));
    await assert.rejects(settings.write({ cliEffort: 'turbo' }));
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
      ['claude', 'codex', 'agy', 'gemini', 'opencode', 'qwen', 'kimi', 'codebuddy', 'iflow', 'qodercli'],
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
        ctx: { source: 'chat-agent', activeSkills: ['drum-score-review'] },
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
    assert.equal(parsed.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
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
    const kimiBin = join(fakeHome, '.kimi', 'bin');
    const qoderBin = join(fakeHome, '.qoder', 'bin');
    await mkdir(localBin, { recursive: true });
    await mkdir(bunBin, { recursive: true });
    await mkdir(nvmBin, { recursive: true });
    await mkdir(kimiBin, { recursive: true });
    await mkdir(qoderBin, { recursive: true });

    const claudePath = join(localBin, 'claude');
    const agyPath = join(localBin, 'agy');
    const opencodePath = join(bunBin, 'opencode');
    const geminiPath = join(nvmBin, 'gemini');
    const qwenPath = join(nvmBin, 'qwen');
    const kimiPath = join(kimiBin, 'kimi');
    const codebuddyPath = join(nvmBin, 'codebuddy');
    const iflowPath = join(nvmBin, 'iflow');
    const qoderPath = join(qoderBin, 'qodercli');
    for (const p of [
      claudePath,
      agyPath,
      opencodePath,
      geminiPath,
      qwenPath,
      kimiPath,
      codebuddyPath,
      iflowPath,
      qoderPath,
    ]) {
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
    assert.ok(dirs.includes(kimiBin));
    assert.ok(dirs.includes(qoderBin));

    const detected = detectLocalClis({
      platform: 'darwin',
      homeDir: fakeHome,
      env: { PATH: '/usr/bin:/bin' },
      loginShellPath: '',
    });
    const byId = Object.fromEntries(detected.map((d) => [d.id, d]));
    assert.equal(byId.claude.available, true);
    assert.equal(byId.claude.command, claudePath);
    assert.equal(byId.agy.available, true);
    assert.equal(byId.agy.command, agyPath);
    assert.equal(byId.opencode.available, true);
    assert.equal(byId.opencode.command, opencodePath);
    assert.equal(byId.gemini.available, true);
    assert.equal(byId.gemini.command, geminiPath);
    assert.equal(byId.qwen.available, true);
    assert.equal(byId.qwen.command, qwenPath);
    assert.equal(byId.kimi.available, true);
    assert.equal(byId.kimi.command, kimiPath);
    assert.equal(byId.codebuddy.available, true);
    assert.equal(byId.codebuddy.command, codebuddyPath);
    assert.equal(byId.iflow.available, true);
    assert.equal(byId.iflow.command, iflowPath);
    assert.equal(byId.qodercli.available, true);
    assert.equal(byId.qodercli.command, qoderPath);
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
    `const { readFileSync, writeFileSync } = require('node:fs');
const argv = process.argv.slice(2);
const sysIdx = argv.indexOf('--append-system-prompt-file');
const systemPrompt = sysIdx >= 0 ? readFileSync(argv[sysIdx + 1], 'utf8') : '';
writeFileSync(${JSON.stringify(capturedPath)}, JSON.stringify({ argv, systemPrompt, cwd: process.cwd() }));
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
    assert.ok(argv.includes('--append-system-prompt-file'));
    assert.ok(captured.systemPrompt.includes('SKILL_CLAUDE_MARKER'));
    assert.match(captured.systemPrompt, /Do not add.*sectionMarks/i);
    await assert.rejects(readFile(argv[argv.indexOf('--append-system-prompt-file') + 1], 'utf8'));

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
    assert.equal(geminiCap.settings.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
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
const argv = process.argv.slice(2);
const sysIdx = argv.indexOf('--append-system-prompt-file');
const systemPrompt = sysIdx >= 0 ? fs.readFileSync(argv[sysIdx + 1], 'utf8') : '';
fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ argv, systemPrompt }));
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
    const sysIdx = captured.argv.indexOf('--append-system-prompt-file');
    assert.ok(sysIdx >= 0);
    const sysPrompt = captured.systemPrompt;
    assert.match(sysPrompt, /edit_score_notes/);
    assert.match(sysPrompt, /edit_score_structure/);
    assert.match(sysPrompt, /manage_score_history/);
    assert.match(sysPrompt, /startBar/);
    assert.doesNotMatch(sysPrompt, /preview_ui_patch|apply_ui_patch|edit_cells|edit_tuplet/);
    assert.match(sysPrompt, /read-only/i);
    assert.doesNotMatch(sysPrompt, /no filesystem or shell tools are needed or available/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('resolveMcpStdioSpec avoids ELECTRON_RUN_AS_NODE in MCP env for Node, system Node, and Electron launcher fallbacks', async () => {
  const { resolveMcpStdioSpec } = require('../desktop/mcp-launcher.cjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-mcp-launcher-'));

  try {
    const stdioScript = join(dataRoot, 'mcp-stdio.cjs');
    await writeFile(stdioScript, '// stub', 'utf8');

    // 1. Plain node executable -> direct invocation without ELECTRON_RUN_AS_NODE
    const plainNode = resolveMcpStdioSpec({
      execPath: process.execPath,
      stdioScript,
      dataRoot,
    });
    assert.equal(plainNode.command, process.execPath);
    assert.deepEqual(plainNode.args, [stdioScript]);
    assert.equal(plainNode.needsElectronEnv, false);

    // 2. Electron executable + detected system node -> uses system node directly
    const withSystemNode = resolveMcpStdioSpec({
      execPath: '/Applications/Drumaio Studio.app/Contents/MacOS/Drumaio Studio',
      stdioScript,
      dataRoot,
      platform: 'darwin',
      findNodeBinary: () => '/opt/homebrew/bin/node',
    });
    assert.equal(withSystemNode.command, '/opt/homebrew/bin/node');
    assert.deepEqual(withSystemNode.args, [stdioScript]);
    assert.equal(withSystemNode.needsElectronEnv, false);

    // 3. Electron executable + no system node on Unix -> generates executable .sh wrapper
    const unixFallback = resolveMcpStdioSpec({
      execPath: "/Applications/Drumaio Studio.app/Contents/MacOS/Drumaio Studio",
      stdioScript,
      dataRoot,
      platform: 'darwin',
      findNodeBinary: () => '',
    });
    assert.equal(unixFallback.needsElectronEnv, false);
    assert.equal(unixFallback.command, join(dataRoot, 'mcp-stdio-launcher.sh'));
    assert.deepEqual(unixFallback.args, []);
    const shBody = await readFile(unixFallback.command, 'utf8');
    assert.match(shBody, /export ELECTRON_RUN_AS_NODE=1/);
    assert.match(shBody, /Drumaio Studio/);
    assert.match(shBody, /mcp-stdio\.cjs/);

    // 4. Electron executable + no system node on Windows -> generates .cmd wrapper launched via cmd.exe
    const winFallback = resolveMcpStdioSpec({
      execPath: 'C:\\Program Files\\Drumaio Studio\\Drumaio Studio.exe',
      stdioScript: 'C:\\Program Files\\Drumaio Studio\\resources\\app\\build\\mcp-stdio.cjs',
      dataRoot,
      platform: 'win32',
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      findNodeBinary: () => '',
    });
    assert.equal(winFallback.needsElectronEnv, false);
    assert.equal(winFallback.command, 'C:\\Windows\\System32\\cmd.exe');
    assert.deepEqual(winFallback.args, ['/d', '/c', join(dataRoot, 'mcp-stdio-launcher.cmd')]);
    const cmdBody = await readFile(join(dataRoot, 'mcp-stdio-launcher.cmd'), 'utf8');
    assert.match(cmdBody, /set "ELECTRON_RUN_AS_NODE=1"/);
    assert.match(cmdBody, /Drumaio Studio\.exe/);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('local-cli Chinese CLI presets (qwen, kimi, codebuddy, iflow, qodercli) inject MCP config and parse structured output', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-cn-clis-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  // 1. Qwen Code (.qwen/settings.json + Gemini-style stream-json)
  const qwenCapture = join(root, 'qwen-capture.json');
  const fakeQwen = await writeFakeCli(
    root,
    'fake-qwen',
    `const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const settings = JSON.parse(readFileSync(join(process.cwd(), '.qwen', 'settings.json'), 'utf8'));
writeFileSync(${JSON.stringify(qwenCapture)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), settings }));
for (const l of [
  { type: 'init', session_id: 'q1' },
  { type: 'tool_use', tool_id: 'qt1', tool_name: 'drumaio__get_workbench_state', parameters: {} },
  { type: 'tool_result', tool_id: 'qt1', status: 'success', output: '{"bpm":112}' },
  { type: 'message', role: 'assistant', content: 'Qwen checked 112 BPM.' },
  { type: 'result', status: 'success' },
]) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  // 2. Kimi CLI (--mcp-config-file + Kimi JSONL role/tool_calls/tool/meta)
  const kimiCapture = join(root, 'kimi-capture.json');
  const fakeKimi = await writeFakeCli(
    root,
    'fake-kimi',
    `const { readFileSync, writeFileSync } = require('node:fs');
const argv = process.argv.slice(2);
const cfgIdx = argv.indexOf('--mcp-config-file');
const mcpCfg = cfgIdx >= 0 ? JSON.parse(readFileSync(argv[cfgIdx + 1], 'utf8')) : null;
writeFileSync(${JSON.stringify(kimiCapture)}, JSON.stringify({ argv, mcpCfg }));
for (const l of [
  { role: 'assistant', tool_calls: [{ id: 'km1', type: 'function', function: { name: 'mcp__drumaio__list_songs', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: 'km1', content: '{"videos":["Rock1"]}' },
  { role: 'assistant', content: 'Kimi found Rock1.' },
  { role: 'meta', type: 'session.resume_hint', session_id: 's1' },
]) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  // 3. CodeBuddy (--mcp-config + Claude-compatible stream-json)
  const codebuddyCapture = join(root, 'codebuddy-capture.json');
  const fakeCodebuddy = await writeFakeCli(
    root,
    'fake-codebuddy',
    `const { readFileSync, writeFileSync } = require('node:fs');
const argv = process.argv.slice(2);
const cfgIdx = argv.indexOf('--mcp-config');
const mcpCfg = cfgIdx >= 0 ? JSON.parse(readFileSync(argv[cfgIdx + 1], 'utf8')) : null;
writeFileSync(${JSON.stringify(codebuddyCapture)}, JSON.stringify({ argv, mcpCfg }));
for (const l of [
  { type: 'system', subtype: 'init' },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'cb1', name: 'mcp__drumaio__get_workbench_state', input: {} }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'cb1', content: '{"bars":16}' }] } },
  { type: 'result', subtype: 'success', is_error: false, result: 'CodeBuddy checked 16 bars.' },
]) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  // 4. iFlow CLI (.iflow/settings.json + plain stdout)
  const iflowCapture = join(root, 'iflow-capture.json');
  const fakeIflow = await writeFakeCli(
    root,
    'fake-iflow',
    `const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const settings = JSON.parse(readFileSync(join(process.cwd(), '.iflow', 'settings.json'), 'utf8'));
writeFileSync(${JSON.stringify(iflowCapture)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), settings }));
process.stdout.write('iFlow reviewed the groove.\\n');
`,
  );

  // 5. Qoder CLI (.qoder/settings.json + .mcp.json + stream-json)
  const qoderCapture = join(root, 'qoder-capture.json');
  const fakeQoder = await writeFakeCli(
    root,
    'fake-qodercli',
    `const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const settings = JSON.parse(readFileSync(join(process.cwd(), '.qoder', 'settings.json'), 'utf8'));
const dotMcp = JSON.parse(readFileSync(join(process.cwd(), '.mcp.json'), 'utf8'));
writeFileSync(${JSON.stringify(qoderCapture)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), settings, dotMcp }));
for (const l of [
  { type: 'tool_use', tool_id: 'qd1', tool_name: 'drumaio__get_workbench_state', parameters: {} },
  { type: 'tool_result', tool_id: 'qd1', status: 'success', output: '{"bars":4}' },
  { type: 'result', subtype: 'success', is_error: false, result: 'Qoder checked 4 bars.' },
]) process.stdout.write(JSON.stringify(l) + '\\n');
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
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43230/mcp', token: 'tok-cn' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      execPath: process.execPath,
      emitEvent: (ev) => events.push(ev),
    });

    // Qwen
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'qwen', cliCommand: fakeQwen, cliArgs: '' });
    const qwenRes = await runtime.sendMessage({ runId: 'qwen-1', text: 'Check tempo' });
    assert.equal(qwenRes.text, 'Qwen checked 112 BPM.');
    const qwenCap = JSON.parse(await readFile(qwenCapture, 'utf8'));
    assert.equal(qwenCap.argv[qwenCap.argv.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(qwenCap.argv[qwenCap.argv.indexOf('--allowed-mcp-server-names') + 1], 'drumaio');
    assert.ok(qwenCap.argv.includes('--yolo'));
    assert.equal(qwenCap.settings.mcpServers.drumaio.trust, true);
    assert.equal(qwenCap.settings.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    await assert.rejects(access(qwenCap.cwd), { code: 'ENOENT' });
    assert.ok(events.some((e) => e.runId === 'qwen-1' && e.type === 'tool-call' && e.tool === 'get_workbench_state'));

    // Kimi
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'kimi', cliCommand: fakeKimi, cliArgs: '' });
    const kimiRes = await runtime.sendMessage({ runId: 'kimi-1', text: 'List songs' });
    assert.equal(kimiRes.text, 'Kimi found Rock1.');
    const kimiCap = JSON.parse(await readFile(kimiCapture, 'utf8'));
    assert.ok(kimiCap.argv.includes('--print'));
    assert.equal(kimiCap.argv[kimiCap.argv.indexOf('--output-format') + 1], 'stream-json');
    assert.ok(kimiCap.argv.includes('--mcp-config-file'));
    assert.equal(kimiCap.mcpCfg.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(kimiCap.mcpCfg.mcpServers.drumaio.env.DRUMAIO_MCP_TOKEN, 'tok-cn');
    assert.ok(events.some((e) => e.runId === 'kimi-1' && e.type === 'tool-call' && e.tool === 'list_songs'));
    assert.ok(events.some((e) => e.runId === 'kimi-1' && e.type === 'tool-result' && e.tool === 'list_songs' && e.ok === true));
    assert.equal(
      events.some((e) => e.runId === 'kimi-1' && e.type === 'assistant-delta' && e.text.includes('session.resume_hint')),
      false,
    );

    // CodeBuddy
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'codebuddy', cliCommand: fakeCodebuddy, cliArgs: '' });
    const cbRes = await runtime.sendMessage({ runId: 'cb-1', text: 'Check bars' });
    assert.equal(cbRes.text, 'CodeBuddy checked 16 bars.');
    const cbCap = JSON.parse(await readFile(codebuddyCapture, 'utf8'));
    assert.equal(cbCap.argv[cbCap.argv.indexOf('--permission-mode') + 1], 'dontAsk');
    assert.equal(cbCap.argv[cbCap.argv.indexOf('--allowedTools') + 1], 'mcp__drumaio__*');
    assert.ok(cbCap.argv.includes('--mcp-config'));
    assert.equal(cbCap.argv[cbCap.argv.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(cbCap.mcpCfg.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.ok(events.some((e) => e.runId === 'cb-1' && e.type === 'tool-call' && e.tool === 'get_workbench_state'));

    // iFlow
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'iflow', cliCommand: fakeIflow, cliArgs: '' });
    const iflowRes = await runtime.sendMessage({ runId: 'iflow-1', text: 'Review groove' });
    assert.equal(iflowRes.text, 'iFlow reviewed the groove.');
    const iflowCap = JSON.parse(await readFile(iflowCapture, 'utf8'));
    assert.ok(iflowCap.argv.includes('-p'));
    assert.ok(iflowCap.argv.includes('--yolo'));
    assert.equal(iflowCap.settings.mcpServers.drumaio.trust, true);
    assert.equal(iflowCap.settings.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    await assert.rejects(access(iflowCap.cwd), { code: 'ENOENT' });

    // Qoder CLI
    await agentSettings.write({ provider: 'local-cli', cliPreset: 'qodercli', cliCommand: fakeQoder, cliArgs: '' });
    const qoderRes = await runtime.sendMessage({ runId: 'qoder-1', text: 'Check score' });
    assert.equal(qoderRes.text, 'Qoder checked 4 bars.');
    const qoderCap = JSON.parse(await readFile(qoderCapture, 'utf8'));
    assert.equal(qoderCap.argv[qoderCap.argv.indexOf('--output-format') + 1], 'stream-json');
    assert.ok(qoderCap.argv.includes('--yolo'));
    assert.equal(qoderCap.settings.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(qoderCap.dotMcp.mcpServers.drumaio.env.DRUMAIO_MCP_TOKEN, 'tok-cn');
    await assert.rejects(access(qoderCap.cwd), { code: 'ENOENT' });
    assert.ok(events.some((e) => e.runId === 'qoder-1' && e.type === 'tool-call' && e.tool === 'get_workbench_state'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-cli agy preset injects workspace MCP plugin + AGENTS.md rules and parses Antigravity stream-json events', async () => {
  const { createAgentSettings } = require('../desktop/agent-settings.cjs');
  const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-agent-agy-'));
  const dataRoot = join(root, 'data');
  const codeRoot = join(root, 'code');
  await mkdir(dataRoot, { recursive: true });
  await mkdir(join(codeRoot, 'desktop'), { recursive: true });
  await writeFile(join(codeRoot, 'desktop', 'mcp-stdio.cjs'), '// stub');

  const agyCapture = join(root, 'agy-capture.json');
  const fakeAgy = await writeFakeCli(
    root,
    'fake-agy',
    `const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const pluginDir = join(process.cwd(), '.agents', 'plugins', 'drumaio');
const pluginJson = JSON.parse(readFileSync(join(pluginDir, 'plugin.json'), 'utf8'));
const mcpConfig = JSON.parse(readFileSync(join(pluginDir, 'mcp_config.json'), 'utf8'));
const rulesMd = readFileSync(join(pluginDir, 'rules', 'AGENTS.md'), 'utf8');
writeFileSync(${JSON.stringify(agyCapture)}, JSON.stringify({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  pluginJson,
  mcpConfig,
  rulesMd,
}));
for (const l of [
  { event: 'init', conversation_id: 'conv-1', init: { cwd: process.cwd() } },
  { event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response' } },
  { event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { name: 'call_mcp_tool', parameters: { ServerName: 'drumaio_drumaio', ToolName: 'get_workbench_state', Arguments: { includeBars: true } } } } },
  { event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { name: 'call_mcp_tool', parameters: { ServerName: 'drumaio_drumaio', ToolName: 'get_workbench_state', Arguments: { includeBars: true } }, output: '{"song":"RockAgy","bpm":124}' } } },
  { event: 'step_update', step_update: { step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'RockAgy is ' } },
  { event: 'step_update', step_update: { step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: '124 BPM.' } },
  { event: 'result', result: { conversation_id: 'conv-1', status: 'SUCCESS', response: 'RockAgy is 124 BPM.\\n' } },
]) process.stdout.write(JSON.stringify(l) + '\\n');
`,
  );

  try {
    const agentSettings = createAgentSettings({ dataRoot, safeStorage: createMockSafeStorage() });
    await agentSettings.write({
      provider: 'local-cli',
      cliPreset: 'agy',
      cliCommand: fakeAgy,
      cliArgs: '',
      activeSkills: ['drum-score-review'],
    });

    const events = [];
    const runtime = createAgentRuntime({
      agentSettings,
      toolRegistry: { listTools: () => [], callTool: async () => ({}) },
      skillsManager: {
        readSkill: async (id) => ({ id, name: id, content: 'SKILL_AGY_MARKER' }),
      },
      mcpServer: {
        getStatus: () => ({ running: true, url: 'http://127.0.0.1:43240/mcp', token: 'tok-agy' }),
        start: async () => {},
      },
      codeRoot,
      dataRoot,
      execPath: process.execPath,
      emitEvent: (ev) => events.push(ev),
    });

    const res = await runtime.sendMessage({ runId: 'agy-1', text: 'Check tempo in 4/4' });
    assert.equal(res.text, 'RockAgy is 124 BPM.');

    const cap = JSON.parse(await readFile(agyCapture, 'utf8'));
    assert.equal(cap.argv[0], '-p');
    assert.equal(cap.argv[1], 'Check tempo in 4/4');
    assert.equal(cap.argv[cap.argv.indexOf('--output-format') + 1], 'stream-json');
    assert.ok(cap.argv.includes('--dangerously-skip-permissions'));
    assert.ok(cap.argv.includes('--disable-slash-commands'));
    assert.equal(cap.pluginJson.name, 'drumaio');
    assert.equal(cap.mcpConfig.mcpServers.drumaio.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(cap.mcpConfig.mcpServers.drumaio.env.DRUMAIO_MCP_TOKEN, 'tok-agy');
    assert.match(cap.rulesMd, /SKILL_AGY_MARKER/);
    assert.match(cap.rulesMd, /edit_score_notes/);

    // Temp cwd for agy must be cleaned up
    await assert.rejects(access(cap.cwd), { code: 'ENOENT' });

    // Streamed deltas and unwrapped MCP tool call/result events
    const deltas = events.filter((e) => e.runId === 'agy-1' && e.type === 'assistant-delta');
    assert.equal(deltas.map((d) => d.text).join(''), 'RockAgy is 124 BPM.');
    const tc = events.find((e) => e.runId === 'agy-1' && e.type === 'tool-call');
    assert.ok(tc);
    assert.equal(tc.tool, 'get_workbench_state');
    assert.deepEqual(tc.args, { includeBars: true });
    const tr = events.find((e) => e.runId === 'agy-1' && e.type === 'tool-result');
    assert.ok(tr);
    assert.equal(tr.tool, 'get_workbench_state');
    assert.equal(tr.ok, true);
    assert.deepEqual(tr.result, { song: 'RockAgy', bpm: 124 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('buildCliModelEffortArgs and resolvePresetArgs inject model/effort without clobbering defaults', () => {
  const { buildCliModelEffortArgs, resolvePresetArgs } = require('../desktop/agent-runtime.cjs');

  assert.deepEqual(buildCliModelEffortArgs('claude', 'sonnet', 'high'), [
    '--model',
    'sonnet',
    '--effort',
    'high',
  ]);
  // Unsupported effort for claude ('none') is skipped while model is preserved
  assert.deepEqual(buildCliModelEffortArgs('claude', 'opus', 'none'), ['--model', 'opus']);
  assert.deepEqual(buildCliModelEffortArgs('codex', 'gpt-6.3-astra', 'xhigh'), [
    '-m',
    'gpt-6.3-astra',
    '-c',
    'model_reasoning_effort=xhigh',
  ]);
  assert.deepEqual(buildCliModelEffortArgs('agy', 'gemini-4-neon-high', 'max'), [
    '--model',
    'gemini-4-neon-high',
    '--effort',
    'max',
  ]);
  assert.deepEqual(buildCliModelEffortArgs('opencode', 'openai/gpt-5', 'medium'), [
    '-m',
    'openai/gpt-5',
    '--variant',
    'medium',
  ]);
  assert.deepEqual(buildCliModelEffortArgs('gemini', 'gemini-2.5-pro', 'high'), [
    '--model',
    'gemini-2.5-pro',
  ]);

  const claudeArgs = resolvePresetArgs('claude', '--verbose', 'Hello', '/tmp/mcp.json', {
    cliModel: 'opus',
    cliEffort: 'high',
  });
  assert.ok(claudeArgs.includes('--mcp-config'));
  assert.ok(claudeArgs.includes('stream-json'));
  assert.equal(claudeArgs[claudeArgs.indexOf('--model') + 1], 'opus');
  assert.equal(claudeArgs[claudeArgs.indexOf('--effort') + 1], 'high');
  assert.ok(claudeArgs.includes('--verbose'));

  const codexArgs = resolvePresetArgs('codex', '', 'Build beat', '/tmp/mcp.json', {
    cliModel: 'gpt-6.3-astra',
    cliEffort: 'medium',
  });
  assert.equal(codexArgs[0], 'exec');
  assert.equal(codexArgs[codexArgs.indexOf('-m') + 1], 'gpt-6.3-astra');
  assert.ok(codexArgs.includes('model_reasoning_effort=medium'));
  assert.equal(codexArgs.at(-1), 'Build beat');

  const opencodeArgs = resolvePresetArgs('opencode', '--agent build', 'Fix bar', '/tmp/mcp.json', {
    cliModel: 'openai/gpt-5',
    cliEffort: 'low',
  });
  assert.equal(opencodeArgs[0], 'run');
  assert.equal(opencodeArgs[opencodeArgs.indexOf('-m') + 1], 'openai/gpt-5');
  assert.equal(opencodeArgs[opencodeArgs.indexOf('--variant') + 1], 'low');
  assert.ok(opencodeArgs.includes('--agent'));
  assert.equal(opencodeArgs.at(-1), 'Fix bar');

  const customArgs = resolvePresetArgs(
    'custom',
    '--m {{model}} --e {{effort}} --mcp {{mcpConfig}} --p {{prompt}}',
    'Go',
    '/tmp/m.json',
    { cliModel: 'my-model', cliEffort: 'high' },
  );
  assert.deepEqual(customArgs, [
    '--m',
    'my-model',
    '--e',
    'high',
    '--mcp',
    '/tmp/m.json',
    '--p',
    'Go',
  ]);
});

test('discoverCliModels supports agy, codex cache, opencode timeout/noise filter, and claude settings', async () => {
  const { discoverCliModels } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-cli-discover-'));
  const isWin = process.platform === 'win32';
  const makeScript = async (name, body) => {
    const jsPath = join(root, `${name}.cjs`);
    await writeFile(jsPath, body, 'utf8');
    if (isWin) {
      const p = join(root, `${name}.cmd`);
      await writeFile(p, `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`, 'utf8');
      return p;
    }
    const p = join(root, name);
    await writeFile(p, `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, 'utf8');
    await chmod(p, 0o755);
    return p;
  };

  try {
    // 1. agy models TSV output
    const agyCmd = await makeScript(
      'fake-agy',
      "process.stdout.write('\\x1b[32mgemini-4-neon-high\\tGemini Neon (High)\\nclaude-opus-5-5-high\\tClaude Opus 5.5 (High)\\n\\x1b[0m');",
    );
    const agyRes = await discoverCliModels('agy', { command: agyCmd, homeDir: root, env: process.env });
    assert.equal(agyRes.source, 'command');
    assert.equal(agyRes.supportsEffort, true);
    assert.deepEqual(agyRes.efforts, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    assert.deepEqual(
      agyRes.models.map((m) => [m.id, m.label]),
      [
        ['gemini-4-neon-high', 'Gemini Neon (High)'],
        ['claude-opus-5-5-high', 'Claude Opus 5.5 (High)'],
      ],
    );

    // 2. codex models_cache.json + config.toml
    const codexHome = join(root, 'codex-home');
    await mkdir(codexHome, { recursive: true });
    await writeFile(
      join(codexHome, 'models_cache.json'),
      JSON.stringify({
        models: [
          {
            slug: 'gpt-6.3-astra',
            display_name: 'GPT-6.3-Astra',
            visibility: 'list',
            default_reasoning_level: 'low',
            supported_reasoning_levels: [
              { effort: 'low', description: 'Fast' },
              { effort: 'high', description: 'Deep' },
            ],
          },
          {
            slug: 'hidden-model',
            display_name: 'Hidden',
            visibility: 'hide',
            supported_reasoning_levels: [{ effort: 'low' }],
          },
        ],
      }),
      'utf8',
    );
    await writeFile(
      join(codexHome, 'config.toml'),
      'model = "gpt-6.3-astra"\n[profiles.fast]\nmodel = "ignored"\n',
      'utf8',
    );
    const codexRes = await discoverCliModels('codex', {
      homeDir: root,
      env: { ...process.env, CODEX_HOME: codexHome },
    });
    assert.equal(codexRes.source, 'cache');
    assert.equal(codexRes.defaultModel, 'gpt-6.3-astra');
    assert.equal(codexRes.supportsEffort, true);
    assert.equal(codexRes.models.length, 1);
    assert.equal(codexRes.models[0].id, 'gpt-6.3-astra');
    assert.deepEqual(codexRes.models[0].efforts, ['low', 'high']);

    // 3. opencode filters INFO logs and respects timeout
    const opencodeCmd = await makeScript(
      'fake-opencode',
      "process.stdout.write('INFO 2026-12-20 service=models.dev refreshing\\nopenai/gpt-5\\nanthropic/claude-sonnet-4\\n');",
    );
    const ocRes = await discoverCliModels('opencode', {
      command: opencodeCmd,
      homeDir: root,
      env: process.env,
    });
    assert.equal(ocRes.source, 'command');
    assert.equal(ocRes.supportsEffort, true);
    assert.deepEqual(ocRes.efforts, ['minimal', 'low', 'medium', 'high', 'max']);
    assert.deepEqual(
      ocRes.models.map((m) => m.id),
      ['openai/gpt-5', 'anthropic/claude-sonnet-4'],
    );

    const slowOpencode = await makeScript('slow-opencode', 'setTimeout(() => {}, 10000);');
    const started = Date.now();
    const slowRes = await discoverCliModels('opencode', {
      command: slowOpencode,
      homeDir: root,
      env: process.env,
      timeoutMs: 300,
    });
    assert.ok(Date.now() - started < 3000, 'Hanging CLI must be killed promptly');
    assert.equal(slowRes.source, 'none');
    assert.ok(slowRes.error);

    // 4. claude aliases + ~/.claude/settings.json model
    const claudeDir = join(root, '.claude');
    await mkdir(claudeDir, { recursive: true });
    await writeFile(join(claudeDir, 'settings.json'), JSON.stringify({ model: 'claude-custom-1' }), 'utf8');
    const claudeRes = await discoverCliModels('claude', { homeDir: root, env: process.env });
    assert.equal(claudeRes.source, 'preset');
    assert.equal(claudeRes.defaultModel, 'claude-custom-1');
    assert.equal(claudeRes.supportsEffort, true);
    assert.deepEqual(claudeRes.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.ok(claudeRes.models.some((m) => m.id === 'claude-custom-1'));
    assert.ok(claudeRes.models.some((m) => m.id === 'sonnet'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('buildCliSpawnSpec unwraps Windows npm .cmd shims directly and falls back for custom .cmd files', async () => {
  const { buildCliSpawnSpec } = require('../desktop/agent-runtime.cjs');
  const root = await mkdtemp(join(tmpdir(), 'drumaio-cmd-unwrap-'));
  try {
    // 1. Direct .exe npm shim (like claude.cmd)
    const exeDir = join(root, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
    await mkdir(exeDir, { recursive: true });
    const fakeExe = join(exeDir, 'claude.exe');
    await writeFile(fakeExe, 'MZ', 'utf8');
    const exeCmd = join(root, 'claude.cmd');
    await writeFile(
      exeCmd,
      '@ECHO off\r\nSETLOCAL\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n',
      'utf8',
    );
    const exeSpec = buildCliSpawnSpec(exeCmd, ['-p', 'hello'], { platform: 'win32' });
    assert.equal(exeSpec.command, fakeExe);
    assert.deepEqual(exeSpec.args, ['-p', 'hello']);
    assert.deepEqual(exeSpec.options, {});

    // 2. Node .js npm shim
    const pkgDir = join(root, 'node_modules', 'demo-cli');
    await mkdir(pkgDir, { recursive: true });
    const fakeJs = join(pkgDir, 'cli.js');
    await writeFile(fakeJs, 'console.log("ok")', 'utf8');
    const fakeNode = join(root, 'node.exe');
    await writeFile(fakeNode, 'MZ', 'utf8');
    const jsCmd = join(root, 'demo.cmd');
    await writeFile(
      jsCmd,
      '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\demo-cli\\cli.js" %*\r\n',
      'utf8',
    );
    const jsSpec = buildCliSpawnSpec(jsCmd, ['--help'], { platform: 'win32' });
    assert.equal(jsSpec.command, fakeNode);
    assert.deepEqual(jsSpec.args, [fakeJs, '--help']);
    assert.deepEqual(jsSpec.options, {});

    // 3. Custom / non-matching .cmd falls back to cmd.exe /d /s /c
    const customCmd = join(root, 'custom.cmd');
    await writeFile(customCmd, '@echo off\r\necho custom %*\r\n', 'utf8');
    const customSpec = buildCliSpawnSpec(customCmd, ['hi'], {
      platform: 'win32',
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    });
    assert.equal(customSpec.command, 'C:\\Windows\\System32\\cmd.exe');
    assert.deepEqual(customSpec.args.slice(0, 3), ['/d', '/s', '/c']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('resolvePresetArgs supports systemPromptFile and promptViaStdin for claude', () => {
  const { resolvePresetArgs } = require('../desktop/agent-runtime.cjs');
  const args = resolvePresetArgs('claude', '', 'Very long prompt', '/tmp/mcp.json', {
    systemPrompt: 'Long system instructions',
    systemPromptFile: '/tmp/sysprompt.txt',
    promptViaStdin: true,
  });
  assert.equal(args[0], '-p');
  assert.equal(args[1], '--permission-mode');
  assert.ok(!args.includes('Very long prompt'));
  const fileIdx = args.indexOf('--append-system-prompt-file');
  assert.ok(fileIdx >= 0);
  assert.equal(args[fileIdx + 1], '/tmp/sysprompt.txt');
  assert.ok(!args.includes('--append-system-prompt'));
});

test('decodeCliOutput decodes valid UTF-8 and falls back to GBK on Windows cmd.exe errors', () => {
  const { decodeCliOutput } = require('../desktop/agent-runtime.cjs');
  const utf8Buf = Buffer.from('错误：UTF-8 正常', 'utf8');
  assert.equal(decodeCliOutput([utf8Buf], 'win32'), '错误：UTF-8 正常');
  // GBK bytes for "命令行太长。"
  const gbkBuf = Buffer.from([0xc3, 0xfc, 0xc1, 0xee, 0xd0, 0xd0, 0xcc, 0xab, 0xb3, 0xa4, 0xa1, 0xa3]);
  assert.equal(decodeCliOutput([gbkBuf], 'win32'), '命令行太长。');
});

test('discoverCliModels includes codex contextWindow and readCliUsage parses codex, agy, opencode, and claude safely', async () => {
  const { discoverCliModels, readCliUsage } = require('../desktop/agent-runtime.cjs');
  const home = await mkdtemp(join(tmpdir(), 'drumaio-cli-usage-'));
  try {
    // 1. Codex models_cache + rollout jsonl
    const codexDir = join(home, '.codex');
    const codexSessions = join(codexDir, 'sessions', '2026', '12', '30');
    await mkdir(codexSessions, { recursive: true });
    await writeFile(
      join(codexDir, 'models_cache.json'),
      JSON.stringify({
        models: [
          {
            slug: 'gpt-6.3-astra',
            display_name: 'GPT-6.3-Astra',
            context_window: 272000,
            supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
          },
        ],
      }),
    );
    await writeFile(
      join(codexSessions, 'rollout-1.jsonl'),
      [
        JSON.stringify({ type: 'other', payload: {} }),
        JSON.stringify({
          timestamp: '2026-12-30T15:00:00Z',
          payload: {
            rate_limits: {
              plan_type: 'plus',
              primary: { used_percent: 4, window_minutes: 300, resets_at: 1798137968 },
              secondary: { used_percent: 81, window_minutes: 10080, resets_at: 1798552681 },
              credits: { has_credits: true, unlimited: false, balance: '12.50' },
            },
          },
        }),
      ].join('\n'),
    );
    const codexModels = await discoverCliModels('codex', { homeDir: home, env: {} });
    assert.equal(codexModels.models[0].contextWindow, 272000);

    const codexUsage = await readCliUsage('codex', { homeDir: home, env: {} });
    assert.equal(codexUsage.source, 'session');
    assert.equal(codexUsage.plan, 'plus');
    assert.equal(codexUsage.credits, '12.50');
    assert.equal(codexUsage.windows.length, 2);
    assert.equal(codexUsage.windows[0].usedPercent, 4);
    assert.equal(codexUsage.windows[0].remainingPercent, 96);
    assert.equal(codexUsage.windows[1].usedPercent, 81);
    assert.equal(codexUsage.windows[1].remainingPercent, 19);

    // 2. Antigravity CLI (`agy usage`) tab-separated output
    const agyUsage = await readCliUsage('agy', {
      homeDir: home,
      env: {},
      runProbe: async () => ({
        ok: true,
        stdout: [
          'Gemini Models\tWeekly Limit Remaining\t94%\t2027-01-03T01:55:34Z',
          'Gemini Models\tFive Hour Limit Remaining\t83%\t2026-12-30T20:49:38Z',
        ].join('\n'),
        stderr: '',
      }),
    });
    assert.equal(agyUsage.source, 'command');
    assert.equal(agyUsage.windows.length, 2);
    assert.equal(agyUsage.windows[0].group, 'Gemini Models');
    assert.equal(agyUsage.windows[0].remainingPercent, 94);
    assert.equal(agyUsage.windows[0].usedPercent, 6);
    assert.equal(agyUsage.windows[0].resetsAt, '2027-01-03T01:55:34Z');

    // 3. OpenCode `stats --pure --days 7` table output
    const opencodeUsage = await readCliUsage('opencode', {
      homeDir: home,
      env: {},
      runProbe: async () => ({
        ok: true,
        stdout: [
          '│Sessions                                              5 │',
          '│Messages                                             42 │',
          '│Total Cost                                        $1.23 │',
          '│Input                                             12000 │',
          '│Output                                             3400 │',
        ].join('\n'),
        stderr: '',
      }),
    });
    assert.equal(opencodeUsage.source, 'command');
    assert.deepEqual(
      opencodeUsage.stats.map((s) => [s.label, s.value]),
      [
        ['Sessions', '5'],
        ['Messages', '42'],
        ['Total Cost', '$1.23'],
        ['Input', '12000'],
        ['Output', '3400'],
      ],
    );

    // 4. Claude Code non-secret stats-cache.json only
    const claudeDir = join(home, '.claude');
    await mkdir(claudeDir, { recursive: true });
    await writeFile(join(claudeDir, '.credentials.json'), JSON.stringify({ oauth: 'MUST_NOT_READ' }));
    await writeFile(
      join(claudeDir, 'stats-cache.json'),
      JSON.stringify({
        lastComputedDate: '2026-12-28',
        totalSessions: 9,
        totalMessages: 120,
        modelUsage: {
          'claude-sonnet': { inputTokens: 1000, outputTokens: 500, cacheReadInputTokens: 2000, costUSD: 0 },
        },
      }),
    );
    const claudeUsage = await readCliUsage('claude', { homeDir: home, env: {} });
    assert.equal(claudeUsage.source, 'cache');
    assert.equal(claudeUsage.updatedAt, '2026-12-28');
    assert.ok(claudeUsage.stats.some((s) => s.label === 'Sessions' && s.value === '9'));
    assert.ok(!JSON.stringify(claudeUsage).includes('MUST_NOT_READ'));

    // 5. Codex skips newer empty-window rate_limits (e.g. limit_id: "premium") to recover real windows
    const codexMixedHome = await mkdtemp(join(tmpdir(), 'drumaio-codex-mixed-'));
    try {
      const mixedSessions = join(codexMixedHome, '.codex', 'sessions', '2027', '01', '02');
      await mkdir(mixedSessions, { recursive: true });
      await writeFile(
        join(mixedSessions, 'rollout-mixed.jsonl'),
        [
          JSON.stringify({
            timestamp: '2027-01-02T04:33:29Z',
            payload: {
              type: 'token_count',
              rate_limits: {
                limit_id: 'codex',
                plan_type: 'plus',
                primary: { used_percent: 100, window_minutes: 300, resets_at: 1798879264 },
                secondary: { used_percent: 36, window_minutes: 10080, resets_at: 1799379342 },
              },
            },
          }),
          JSON.stringify({
            timestamp: '2027-01-02T04:33:30Z',
            payload: {
              type: 'token_count',
              rate_limits: {
                limit_id: 'premium',
                plan_type: 'plus',
                primary: null,
                secondary: null,
                credits: { has_credits: true, unlimited: false, balance: '4.00' },
              },
            },
          }),
        ].join('\n'),
      );
      const mixedUsage = await readCliUsage('codex', { homeDir: codexMixedHome, env: {} });
      assert.equal(mixedUsage.source, 'session');
      assert.equal(mixedUsage.plan, 'plus');
      assert.equal(mixedUsage.credits, '4.00');
      assert.equal(mixedUsage.updatedAt, '2027-01-02T04:33:29Z');
      assert.equal(mixedUsage.windows.length, 2);
      assert.equal(mixedUsage.windows[0].remainingPercent, 0);
      assert.equal(mixedUsage.windows[1].remainingPercent, 64);
    } finally {
      await rm(codexMixedHome, { recursive: true, force: true });
    }

    // 6. Codex with only metadata and no windows returns hint: 'codex /status'
    const codexEmptyHome = await mkdtemp(join(tmpdir(), 'drumaio-codex-empty-'));
    try {
      const emptySessions = join(codexEmptyHome, '.codex', 'sessions', '2027', '01', '02');
      await mkdir(emptySessions, { recursive: true });
      await writeFile(
        join(emptySessions, 'rollout-empty.jsonl'),
        JSON.stringify({
          timestamp: '2027-01-02T04:33:30Z',
          payload: {
            type: 'token_count',
            rate_limits: { limit_id: 'premium', plan_type: 'plus', primary: null, secondary: null },
          },
        }),
      );
      const emptyUsage = await readCliUsage('codex', { homeDir: codexEmptyHome, env: {} });
      assert.equal(emptyUsage.windows.length, 0);
      assert.equal(emptyUsage.plan, 'plus');
      assert.equal(emptyUsage.hint, 'codex /status');
    } finally {
      await rm(codexEmptyHome, { recursive: true, force: true });
    }

    // 7. Cross-file Codex merge + unlimited credits + missing timestamp mtime fallback
    const codexCrossHome = await mkdtemp(join(tmpdir(), 'drumaio-codex-cross-'));
    try {
      const crossSessions = join(codexCrossHome, '.codex', 'sessions', '2027', '01', '02');
      await mkdir(crossSessions, { recursive: true });
      const olderFile = join(crossSessions, 'rollout-older.jsonl');
      const newerFile = join(crossSessions, 'rollout-newer.jsonl');
      await writeFile(
        olderFile,
        JSON.stringify({
          payload: {
            type: 'token_count',
            rate_limits: {
              limit_id: 'codex',
              primary: { used_percent: 25, window_minutes: 300, resets_at: 1798879264 },
            },
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 25));
      await writeFile(
        newerFile,
        JSON.stringify({
          timestamp: '2027-01-02T06:00:00Z',
          payload: {
            type: 'token_count',
            rate_limits: {
              limit_id: 'premium',
              plan_type: 'pro',
              credits: { unlimited: true },
              primary: null,
              secondary: null,
            },
          },
        }),
      );
      const crossUsage = await readCliUsage('codex', { homeDir: codexCrossHome, env: {} });
      assert.equal(crossUsage.plan, 'pro');
      assert.equal(crossUsage.credits, 'unlimited');
      assert.equal(crossUsage.windows.length, 1);
      assert.equal(crossUsage.windows[0].remainingPercent, 75);
      assert.ok(typeof crossUsage.updatedAt === 'string' && !Number.isNaN(Date.parse(crossUsage.updatedAt)));
    } finally {
      await rm(codexCrossHome, { recursive: true, force: true });
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
