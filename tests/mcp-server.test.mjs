import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(fileURLToPath(import.meta.url), '../..');
const { createToolRegistry } = require('../desktop/tool-registry.cjs');
const { createMcpServer } = require('../desktop/mcp-server.cjs');

function createHarness(overrides = {}) {
  const auditLog = [];
  const sessionGrants = [];
  const backendCalls = [];
  const workbenchActions = [];
  const appliedPatches = [];
  const savedSkills = [];
  const deletedSkills = [];

  const policy = overrides.policy || {
    evaluate({ category }) {
      if (category === 'library.destructive') return { decision: 'deny', reason: 'Destructive disabled' };
      if (category === 'editor.mutate' || category === 'ui.widget' || category === 'ui.interaction') {
        return { decision: 'ask', reason: 'Confirmation required' };
      }
      return { decision: 'allow' };
    },
    grantSessionAllow(category) {
      sessionGrants.push(category);
    },
    recordAudit(entry) {
      auditLog.push(entry);
    },
  };

  const workspaceUI = overrides.workspaceUI || {
    getState() {
      return { schemaVersion: 1, revision: 3, density: 'default', themeTokens: {}, slots: {}, nodes: {} };
    },
    previewDiff(ops) {
      return { summary: `Preview ${ops.length} op(s)`, changes: ops };
    },
    applyPatch({ ops, summary, source }) {
      const rec = { ops, summary, source, revision: 4 };
      appliedPatches.push(rec);
      return { ok: true, revision: 4, spec: { schemaVersion: 1, revision: 4 } };
    },
    listHistory() {
      return [{ revision: 3, summary: 'Earlier' }];
    },
    rollback(revision) {
      return { ok: true, revision };
    },
    reset() {
      return { ok: true, revision: 5 };
    },
  };

  const skillsManager = overrides.skillsManager || {
    listSkills() {
      return [
        { id: 'drum-score-review', name: 'Drum Score Review', description: 'Review drum scores' },
        { id: 'user-groove', name: 'User Groove', description: 'Custom groove skill' },
      ];
    },
    readSkill(id) {
      if (id === 'missing') throw new Error('Skill not found');
      return {
        id,
        name: id === 'drum-score-review' ? 'Drum Score Review' : 'User Groove',
        description: 'Skill description for ' + id,
        body: `# Skill ${id}\nFollow DMO rules.`,
      };
    },
    saveUserSkill(skill) {
      savedSkills.push(skill);
      return { ok: true, id: skill.id };
    },
    deleteUserSkill(id) {
      deletedSkills.push(id);
      return { ok: true, id };
    },
  };

  const dispatchWorkbench = overrides.dispatchWorkbench || (async (action) => {
    workbenchActions.push(action);
    if (action.type === 'get_workbench_state') {
      return { song: 'Test Beat', bpm: 120, bars: 4 };
    }
    return { ok: true, action: action.type };
  });

  const callBackend = overrides.callBackend || (async (path, options = {}) => {
    backendCalls.push({ path, options });
    if (path === '/api/videos') return { videos: [{ name: 'Test Beat' }] };
    if (path.startsWith('/api/song?name=')) {
      const name = decodeURIComponent(path.split('=')[1]);
      if (name === 'Missing') throw new Error('Song not found');
      return { name, total: 4, tempo: { bpm: 120, ts: 4 }, bars: [{ tuplets: [] }] };
    }
    return { ok: true };
  });

  const requestApproval = overrides.requestApproval || (async () => 'allow-once');

  const registry = createToolRegistry({
    policy,
    requestApproval,
    workspaceUI,
    skillsManager,
    dispatchWorkbench,
    callBackend,
  });

  return {
    registry,
    auditLog,
    sessionGrants,
    backendCalls,
    workbenchActions,
    appliedPatches,
    savedSkills,
    deletedSkills,
    workspaceUI,
    skillsManager,
  };
}

function sendHttp({ port, hostHeader, path = '/mcp', method = 'POST', token, body }) {
  return new Promise((resolvePromise, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(hostHeader ? { Host: hostHeader } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolvePromise({ status: res.statusCode, text, json });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

test('ToolRegistry lists all 29 expected tools with categories and schemas', () => {
  const { registry } = createHarness();
  const tools = registry.listTools();
  const names = tools.map((t) => t.name);
  const expected = [
    'list_songs',
    'get_song',
    'rename_song',
    'delete_song',
    'fetch_video_url',
    'process_video',
    'convert_song_info',
    'get_workbench_state',
    'open_song',
    'edit_cells',
    'edit_bar_bpm',
    'insert_bar',
    'delete_bar',
    'set_tempo',
    'set_groove_feel',
    'edit_tuplet',
    'set_playback',
    'save_current_song',
    'undo_editor',
    'redo_editor',
    'get_ui_spec',
    'patch_ui_spec',
    'list_ui_history',
    'rollback_ui_spec',
    'reset_ui_spec',
    'list_skills',
    'read_skill',
    'save_user_skill',
    'delete_user_skill',
  ];
  assert.equal(tools.length, expected.length);
  for (const name of expected) {
    assert.ok(names.includes(name), `Missing tool: ${name}`);
  }
  for (const t of tools) {
    assert.equal(typeof t.description, 'string');
    assert.ok(t.description.length > 0);
    assert.equal(typeof t.category, 'string');
    assert.equal(t.inputSchema?.type, 'object');
  }
});

test('ToolRegistry routes fetch_video_url, process_video, set_groove_feel, and edit_tuplet', async () => {
  const h = createHarness();

  await h.registry.callTool('fetch_video_url', { url: 'https://www.bilibili.com/video/BV1igWGzqERG', name: 'lemon' });
  assert.deepEqual(h.backendCalls.at(-1), {
    path: '/api/fetch-url',
    options: { method: 'POST', body: { url: 'https://www.bilibili.com/video/BV1igWGzqERG', name: 'lemon' } },
  });

  await h.registry.callTool('fetch_video_url', {
    url: 'https://www.bilibili.com/video/BV1rZ421K7zZ',
    name: 'delusion',
    route: 'adt',
    step: 4,
  });
  assert.deepEqual(h.backendCalls.at(-1), {
    path: '/api/fetch-url',
    options: {
      method: 'POST',
      body: { url: 'https://www.bilibili.com/video/BV1rZ421K7zZ', name: 'delusion', route: 'adt', step: 4 },
    },
  });

  await h.registry.callTool('process_video', { name: 'lemon', route: 'omr', step: 8 });
  assert.deepEqual(h.backendCalls.at(-1), {
    path: '/api/process',
    options: { method: 'POST', body: { name: 'lemon', route: 'omr', step: 8 } },
  });

  await h.registry.callTool('set_groove_feel', { grooveFeel: 'shuffle-8' });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'set_groove_feel', grooveFeel: 'shuffle-8' });

  await h.registry.callTool('edit_tuplet', { barIndex: 0, start: 12, len: 4, count: 3 });
  assert.deepEqual(h.workbenchActions.at(-1), {
    type: 'edit_tuplet',
    barIndex: 0,
    start: 12,
    len: 4,
    count: 3,
  });
});

test('ToolRegistry enforces allow, ask (allow-once / allow-session / deny), deny, and audits', async () => {
  const approvalCalls = [];
  let nextApproval = 'allow-once';
  const h = createHarness({
    requestApproval: async (req) => {
      approvalCalls.push(req);
      return nextApproval;
    },
  });

  await assert.rejects(() => h.registry.callTool('nonexistent_tool', {}), /Unknown tool: nonexistent_tool/);

  // allow
  const songs = await h.registry.callTool('list_songs', {}, { source: 'mcp' });
  assert.deepEqual(songs, { videos: [{ name: 'Test Beat' }] });
  assert.equal(h.auditLog.at(-1).ok, true);

  // get_song URL encoding
  const song = await h.registry.callTool('get_song', { name: 'Rock & Roll' });
  assert.equal(song.name, 'Rock & Roll');
  assert.equal(h.backendCalls.at(-1).path, '/api/song?name=Rock%20%26%20Roll');

  // rename_song & delete_song payloads
  await h.registry.callTool('rename_song', { oldName: 'A', newName: 'B' });
  assert.equal(h.backendCalls.at(-1).path, '/api/rename');
  assert.equal(h.backendCalls.at(-1).options.method, 'POST');
  assert.deepEqual(h.backendCalls.at(-1).options.body, { old: 'A', new: 'B' });

  // deny from policy
  await assert.rejects(() => h.registry.callTool('delete_song', { name: 'A' }), /Denied: Destructive disabled/);
  assert.equal(h.auditLog.at(-1).ok, false);
  assert.equal(h.backendCalls.some((c) => c.path === '/api/delete-song'), false);

  // ask -> allow-once
  nextApproval = 'allow-once';
  await h.registry.callTool('edit_cells', {
    barIndex: 0,
    edits: [
      { drum: 'kick', cell: 0, state: 1 },
      { drum: 'snare', cell: 8, state: 10 },
    ],
  });
  assert.equal(approvalCalls.length, 1);
  assert.equal(approvalCalls[0].category, 'editor.mutate');
  assert.equal(h.sessionGrants.length, 0);
  assert.equal(h.workbenchActions.at(-1).type, 'edit_cells');

  // ask -> allow-session
  nextApproval = { decision: 'allow-session' };
  await h.registry.callTool('insert_bar', { afterBarIndex: 1 });
  assert.deepEqual(h.sessionGrants, ['editor.mutate']);
  assert.equal(h.workbenchActions.at(-1).afterBarIndex, 1);

  // ask -> deny
  nextApproval = 'deny';
  await assert.rejects(() => h.registry.callTool('undo_editor', {}), /User denied action/);
  assert.equal(h.auditLog.at(-1).ok, false);
  assert.equal(h.auditLog.at(-1).decision, 'deny');

  // handler error records audit { ok: false, error } and rethrows
  await assert.rejects(() => h.registry.callTool('get_song', { name: 'Missing' }), /Song not found/);
  assert.equal(h.auditLog.at(-1).ok, false);
  assert.match(h.auditLog.at(-1).error, /Song not found/);

  // remaining workbench, ui, and skills tools
  nextApproval = 'allow-once';
  await h.registry.callTool('open_song', { name: 'Test Beat' });
  assert.equal(h.workbenchActions.at(-1).type, 'open_song');
  await h.registry.callTool('edit_bar_bpm', { barIndex: 0, bpm: null });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'edit_bar_bpm', barIndex: 0, bpm: null });
  await h.registry.callTool('delete_bar', { barIndex: 1 });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'delete_bar', barIndex: 1 });
  await h.registry.callTool('set_tempo', { bpm: 135, offsetMs: -12 });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'set_tempo', bpm: 135, offsetMs: -12 });
  await h.registry.callTool('save_current_song', {});
  assert.equal(h.workbenchActions.at(-1).type, 'save_current_song');
  await h.registry.callTool('redo_editor', {});
  assert.equal(h.workbenchActions.at(-1).type, 'redo_editor');

  assert.equal((await h.registry.callTool('get_ui_spec', {})).revision, 3);
  assert.equal((await h.registry.callTool('list_ui_history', {})).length, 1);
  assert.equal((await h.registry.callTool('rollback_ui_spec', { revision: 3 })).revision, 3);
  assert.equal((await h.registry.callTool('reset_ui_spec', {})).ok, true);

  assert.equal((await h.registry.callTool('list_skills', {})).length, 2);
  assert.equal((await h.registry.callTool('read_skill', { id: 'drum-score-review' })).id, 'drum-score-review');
  await h.registry.callTool('save_user_skill', {
    id: 'my-skill',
    name: 'My Skill',
    description: 'Custom',
    body: '# Custom',
  });
  assert.equal(h.savedSkills.at(-1).id, 'my-skill');
  await h.registry.callTool('delete_user_skill', { id: 'my-skill' });
  assert.equal(h.deletedSkills.at(-1), 'my-skill');
});

test('ToolRegistry routes convert_song_info without writing files and computes patch_ui_spec dynamic risk categories', async () => {
  const policyEvaluations = [];
  const approvals = [];
  const h = createHarness({
    policy: {
      evaluate(info) {
        policyEvaluations.push(info);
        return { decision: 'ask', reason: 'Confirm UI patch' };
      },
      grantSessionAllow() {},
      recordAudit() {},
    },
    requestApproval: async (req) => {
      approvals.push(req);
      return 'allow-once';
    },
  });

  const info = await h.registry.callTool('convert_song_info', { name: 'Test Beat', format: 'midi' });
  assert.equal(info.exists, true);
  assert.equal(info.format, 'midi');
  assert.equal(info.supported, true);
  assert.equal(h.backendCalls.every((c) => !c.options?.method || c.options.method === 'GET'), true);

  // 1. theme op -> ui.theme
  await h.registry.callTool(
    'patch_ui_spec',
    { ops: [{ type: 'setThemeTokens', tokens: { '--bg-color': '#111' } }], summary: 'Darken bg' },
    { source: 'agent' }
  );
  assert.equal(policyEvaluations.at(-1).category, 'ui.theme');
  assert.equal(policyEvaluations.at(-1).opCount, 1);
  assert.equal(h.appliedPatches.at(-1).source, 'agent');

  // 2. layout op -> ui.layout
  await h.registry.callTool('patch_ui_spec', {
    ops: [
      { type: 'setThemeTokens', tokens: { '--bg-color': '#111' } },
      { type: 'setDensity', density: 'compact' },
    ],
    summary: 'Compact layout',
  });
  assert.equal(policyEvaluations.at(-1).category, 'ui.layout');
  assert.equal(policyEvaluations.at(-1).opCount, 2);

  // 3. interaction op -> ui.interaction
  await h.registry.callTool('patch_ui_spec', {
    ops: [
      { type: 'upsertNode', node: { id: 'n1' } },
      { type: 'setShortcut', key: 'Alt+1', action: 'play' },
    ],
    summary: 'Add shortcut',
  });
  assert.equal(policyEvaluations.at(-1).category, 'ui.interaction');

  // 4. widget/macro op -> ui.widget (highest risk)
  await h.registry.callTool('patch_ui_spec', {
    ops: [
      { type: 'setState', key: 'x', value: 1 },
      { type: 'upsertWidget', id: 'metronome-flash', html: '<div></div>' },
    ],
    summary: 'Add widget',
  });
  assert.equal(policyEvaluations.at(-1).category, 'ui.widget');
  assert.equal(approvals.at(-1).category, 'ui.widget');
});

test('McpServer binds 127.0.0.1, enforces Host & Bearer token, writes/cleans bridge file, and serves MCP endpoints', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-mcp-test-'));
  const h = createHarness({
    policy: {
      evaluate() {
        return { decision: 'allow' };
      },
      grantSessionAllow() {},
      recordAudit() {},
    },
  });

  const server = createMcpServer({
    dataRoot,
    toolRegistry: h.registry,
    workspaceUI: h.workspaceUI,
    skillsManager: h.skillsManager,
    getWorkbenchState: () => ({ song: 'Live Beat', bpm: 132 }),
    port: 0,
    execPath: process.execPath,
    isPackaged: false,
    codeRoot: root,
  });

  try {
    const status = await server.start();
    assert.equal(status.running, true);
    assert.match(status.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.match(status.token, /^[a-f0-9]{64}$/);
    assert.ok(status.clientConfig?.mcpServers?.drumaio?.command);
    assert.equal(status.clientConfig?.mcpServers?.drumaio?.env?.ELECTRON_RUN_AS_NODE, undefined);

    // Even with a simulated packaged Electron execPath, clientConfig must not expose ELECTRON_RUN_AS_NODE in env
    const electronServer = createMcpServer({
      dataRoot,
      toolRegistry: h.registry,
      workspaceUI: h.workspaceUI,
      skillsManager: h.skillsManager,
      execPath: '/Applications/Drumaio Studio.app/Contents/MacOS/Drumaio Studio',
      isPackaged: true,
      codeRoot: root,
    });
    const electronClientCfg = electronServer.getClientConfigSnippet();
    assert.ok(electronClientCfg?.mcpServers?.drumaio?.command);
    assert.equal(electronClientCfg?.mcpServers?.drumaio?.env?.ELECTRON_RUN_AS_NODE, undefined);

    const parsedUrl = new URL(status.url);
    const port = Number(parsedUrl.port);

    // Bridge file written with discovery details
    const bridge = JSON.parse(await readFile(status.bridgePath, 'utf8'));
    assert.equal(bridge.url, status.url);
    assert.equal(bridge.token, status.token);
    assert.equal(bridge.protocolVersion, '2025-03-26');
    if (process.platform !== 'win32') {
      const st = await stat(status.bridgePath);
      assert.equal(st.mode & 0o777, 0o600);
    }

    // Host header validation -> 403
    const badHost = await sendHttp({
      port,
      hostHeader: 'evil.example.com:' + port,
      path: '/health',
      method: 'GET',
      token: status.token,
    });
    assert.equal(badHost.status, 403);

    // Accepted loopback host variants
    const localhostHealth = await sendHttp({
      port,
      hostHeader: 'localhost:' + port,
      path: '/health',
      method: 'GET',
      token: status.token,
    });
    assert.equal(localhostHealth.status, 200);
    assert.deepEqual(localhostHealth.json, { ok: true, protocolVersion: '2025-03-26' });

    const ipv6Health = await sendHttp({
      port,
      hostHeader: '[::1]:' + port,
      path: '/health',
      method: 'GET',
      token: status.token,
    });
    assert.equal(ipv6Health.status, 200);

    // Auth validation -> 401
    const noAuth = await sendHttp({ port, path: '/mcp', body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    assert.equal(noAuth.status, 401);
    const wrongLenAuth = await sendHttp({
      port,
      path: '/mcp',
      token: 'short',
      body: { jsonrpc: '2.0', id: 1, method: 'ping' },
    });
    assert.equal(wrongLenAuth.status, 401);

    // Body > 2MB -> 413
    const oversized = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: 'x'.repeat(2 * 1024 * 1024 + 100),
    });
    assert.equal(oversized.status, 413);

    // initialize
    const initRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(initRes.status, 200);
    assert.equal(initRes.json.result.protocolVersion, '2025-03-26');
    assert.equal(initRes.json.result.serverInfo.name, 'drumaio-studio');
    assert.ok(initRes.json.result.capabilities.tools);
    assert.ok(initRes.json.result.capabilities.resources);
    assert.ok(initRes.json.result.capabilities.prompts);

    // notifications/initialized
    const notifRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    assert.ok(notifRes.status === 202 || notifRes.status === 204);

    // ping
    const pingRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 2, method: 'ping' },
    });
    assert.deepEqual(pingRes.json, { jsonrpc: '2.0', id: 2, result: {} });

    // tools/list & tools/call
    const listToolsRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    });
    assert.equal(listToolsRes.json.result.tools.length, 29);

    const callToolRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'set_playback', arguments: { action: 'play', barIndex: 2 } },
      },
    });
    assert.equal(callToolRes.json.result.isError, undefined);
    assert.match(callToolRes.json.result.content[0].text, /set_playback/);

    // tools/call error returns isError: true per MCP spec
    const errToolRes = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'unknown_tool', arguments: {} },
      },
    });
    assert.equal(errToolRes.json.result.isError, true);
    assert.match(errToolRes.json.result.content[0].text, /Unknown tool/);

    // resources/list & resources/read
    const resList = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 6, method: 'resources/list' },
    });
    const uris = resList.json.result.resources.map((r) => r.uri);
    assert.ok(uris.includes('drumaio://state/workbench'));
    assert.ok(uris.includes('drumaio://ui/spec'));
    assert.ok(uris.includes('drumaio://skills/drum-score-review'));

    const resReadState = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'drumaio://state/workbench' } },
    });
    assert.equal(JSON.parse(resReadState.json.result.contents[0].text).song, 'Live Beat');

    const resReadSkill = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'drumaio://skills/drum-score-review' } },
    });
    assert.match(resReadSkill.json.result.contents[0].text, /Follow DMO rules/);

    // prompts/list & prompts/get
    const promptsList = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 9, method: 'prompts/list' },
    });
    assert.ok(promptsList.json.result.prompts.some((p) => p.name === 'skill:drum-score-review'));

    const promptGet = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 10, method: 'prompts/get', params: { name: 'skill:drum-score-review' } },
    });
    assert.equal(promptGet.json.result.messages[0].role, 'user');
    assert.match(promptGet.json.result.messages[0].content.text, /Follow DMO rules/);

    await server.stop();
    assert.equal(server.getStatus().running, false);
    await assert.rejects(() => readFile(status.bridgePath, 'utf8'));
  } finally {
    await server.stop().catch(() => {});
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('mcp-stdio.cjs end-to-end bridges NDJSON stdin/stdout to live McpServer and reports offline error', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-stdio-test-'));
  const h = createHarness({
    policy: {
      evaluate() {
        return { decision: 'allow' };
      },
      grantSessionAllow() {},
      recordAudit() {},
    },
  });

  const server = createMcpServer({
    dataRoot,
    toolRegistry: h.registry,
    workspaceUI: h.workspaceUI,
    skillsManager: h.skillsManager,
    getWorkbenchState: () => ({ song: 'Stdio Beat', bpm: 110 }),
    port: 0,
  });

  async function runStdioSession(requests, extraEnv = {}) {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(process.execPath, [join(root, 'desktop/mcp-stdio.cjs')], {
        env: { ...process.env, DRUMAIO_DATA_DIR: dataRoot, ...extraEnv },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (code) => {
        const lines = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        resolvePromise({ code, lines, stderr });
      });

      for (const req of requests) {
        child.stdin.write(JSON.stringify(req) + '\n');
      }
      child.stdin.end();
    });
  }

  try {
    await server.start();

    const online = await runStdioSession([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_workbench_state', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'drumaio://ui/spec' } },
      { jsonrpc: '2.0', id: 5, method: 'prompts/get', params: { name: 'skill:drum-score-review' } },
    ]);

    assert.equal(online.code, 0, online.stderr);
    // Notification should not produce a line, so 5 responses for ids 1..5
    assert.equal(online.lines.length, 5);
    assert.equal(online.lines[0].id, 1);
    assert.equal(online.lines[0].result.protocolVersion, '2025-03-26');
    assert.equal(online.lines[1].id, 2);
    assert.equal(online.lines[1].result.tools.length, 29);
    assert.equal(online.lines[2].id, 3);
    assert.match(online.lines[2].result.content[0].text, /Test Beat/);
    assert.equal(online.lines[3].id, 4);
    assert.equal(JSON.parse(online.lines[3].result.contents[0].text).revision, 3);
    assert.equal(online.lines[4].id, 5);
    assert.match(online.lines[4].result.messages[0].content.text, /Follow DMO rules/);

    // Explicit env URL + token override works even if DRUMAIO_DATA_DIR points elsewhere
    const status = server.getStatus();
    const envOverride = await runStdioSession(
      [{ jsonrpc: '2.0', id: 77, method: 'ping' }],
      {
        DRUMAIO_DATA_DIR: join(dataRoot, 'nonexistent'),
        DRUMAIO_MCP_URL: status.url,
        DRUMAIO_MCP_TOKEN: status.token,
      }
    );
    assert.equal(envOverride.code, 0, envOverride.stderr);
    assert.deepEqual(envOverride.lines, [{ jsonrpc: '2.0', id: 77, result: {} }]);

    // Now stop server -> stdio bridge should emit JSON-RPC -32000 error for requests with id
    await server.stop();

    const offline = await runStdioSession([
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 99, method: 'ping' },
    ]);
    assert.equal(offline.code, 0, offline.stderr);
    assert.equal(offline.lines.length, 1);
    assert.equal(offline.lines[0].id, 99);
    assert.equal(offline.lines[0].error.code, -32000);
  } finally {
    await server.stop().catch(() => {});
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('get_song returns compact lossless sparseBars for 125-bar songs, supports startBar/endBar slicing, and MCP serializes compact JSON', async () => {
  const drums = [
    'China', 'Crash 1', 'Crash 2', 'Hi-Hat Open', 'Hi-Hat Closed',
    'Ride', 'Tom 1', 'Tom 2', 'Snare', 'Tom 3', 'Kick',
  ];
  const total = 125;
  const cellsPerBar = 16;
  const grid = drums.map((_, di) =>
    Array.from({ length: total * cellsPerBar }, (__, col) => {
      const c = col % cellsPerBar;
      if (di === 4 && c % 2 === 0) return 1; // Hi-Hat Closed 8ths
      if (di === 8 && (c === 4 || c === 12)) return 1; // Snare 2 & 4
      if (di === 10 && (c === 0 || c === 8)) return 1; // Kick 1 & 3
      return 0;
    }),
  );
  const bars = Array.from({ length: total }, (_, i) => ({
    bar: i + 1,
    imgBar: i + 1,
    img: true,
    mr: 0,
    ins: false,
    tuplets: i === 10 ? [{ start: 12, len: 4, count: 3, rows: ['Snare'], hits: [{ slot: 0, drums: { Snare: 1 } }] }] : [],
  }));
  const largeSong = {
    name: 'Long Rock Epic',
    total,
    drums,
    cellsPerBar,
    bpm: 128,
    ts: 4,
    meter: [4, 4],
    offsetMs: -120,
    barBpm: { '65': 140 },
    grid,
    bars,
    dynamics: [],
    systemBreaks: [],
    hasAudio: true,
    hasVideo: false,
  };

  const h = createHarness({
    callBackend: async (path) => {
      if (path.startsWith('/api/song?name=')) return largeSong;
      return { ok: true };
    },
  });

  // 1. Default get_song on a 125-bar song omits redundant dense 2D grid and returns compact lossless sparseBars
  const sparse = await h.registry.callTool('get_song', { name: 'Long Rock Epic' });
  assert.equal(sparse.name, 'Long Rock Epic');
  assert.equal(sparse.total, 125);
  assert.equal(sparse.gridOmitted, true);
  assert.equal(sparse.format, 'sparse-bars');
  assert.equal(sparse.grid, undefined);
  assert.equal(sparse.sparseBars.length, 125);
  assert.deepEqual(sparse.sparseBars[0].hits.Kick, [[0, 1], [8, 1]]);
  assert.deepEqual(sparse.sparseBars[0].hits.Snare, [[4, 1], [12, 1]]);
  assert.equal(sparse.sparseBars[10].tuplets.length, 1);
  assert.equal(sparse.sparseBars[64].bpm, 140);

  // Serialized size must easily stay well below external CLI spill thresholds (~48 KB)
  const serialized = JSON.stringify(sparse);
  assert.ok(serialized.length < 40_000, `Expected compact sparse song < 40KB, got ${serialized.length}`);

  // 2. Explicit startBar/endBar slice returns dense grid for the requested window
  const slice = await h.registry.callTool('get_song', { name: 'Long Rock Epic', startBar: 10, endBar: 11 });
  assert.deepEqual(slice.range, { startBar: 10, endBar: 11, total: 125 });
  assert.equal(slice.bars.length, 2);
  assert.equal(slice.grid.length, drums.length);
  assert.equal(slice.grid[0].length, 2 * cellsPerBar);
  assert.equal(slice.grid[10][0], 1);

  // 3. MCP HTTP tools/call serializes compact JSON without pretty-print newline bloat
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-mcp-compact-'));
  const server = createMcpServer({
    dataRoot,
    toolRegistry: h.registry,
    workspaceUI: h.workspaceUI,
    skillsManager: h.skillsManager,
  });
  try {
    const { url, token } = await server.start();
    const port = Number(new URL(url).port);
    const res = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_song', arguments: { name: 'Long Rock Epic' } } },
    });
    assert.equal(res.status, 200);
    const text = res.json.result.content[0].text;
    assert.equal(text.includes('\n  '), false, 'tools/call should use compact JSON');
    assert.ok(text.length < 40_000, `MCP tools/call payload should stay < 40KB, got ${text.length}`);
    assert.equal(JSON.parse(text).sparseBars.length, 125);
  } finally {
    await server.stop().catch(() => {});
    await rm(dataRoot, { recursive: true, force: true });
  }
});
