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
  const libraryNotifications = [];
  const notifyLibraryChanged = overrides.notifyLibraryChanged || ((info) => {
    libraryNotifications.push(info);
  });

  const registry = createToolRegistry({
    policy,
    requestApproval,
    workspaceUI,
    skillsManager,
    dispatchWorkbench,
    callBackend,
    notifyLibraryChanged,
  });

  return {
    registry,
    auditLog,
    sessionGrants,
    backendCalls,
    workbenchActions,
    libraryNotifications,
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

test('ToolRegistry lists all 61 expected tools with categories and schemas', () => {
  const { registry } = createHarness();
  const tools = registry.listTools();
  const names = tools.map((t) => t.name);
  const expected = [
    'list_songs',
    'get_capabilities',
    'list_rhythm_packs',
    'create_draft_song',
    'get_song',
    'get_song_media',
    'check_score',
    'compare_score_audio',
    'suggest_sticking',
    'simplify_score',
    'analyze_timbre',
    'get_bar_evidence',
    'judge_strokes',
    'get_bar_spectrogram',
    'match_groove',
    'review_layers',
    'get_bar_images',
    'get_pdf_pages',
    'get_song_media_excerpt',
    'rename_song',
    'delete_song',
    'restore_song_original',
    'fetch_video_url',
    'get_job_status',
    'process_video',
    'align_song_tempo',
    'convert_song_info',
    'export_song',
    'manage_stems',
    'manage_lan_share',
    'get_workbench_state',
    'open_song',
    'edit_score_notes',
    'edit_score_structure',
    'manage_score_history',
    'set_playback',
    'configure_practice',
    'configure_drum_kit',
    'control_workbench_view',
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

test('ToolRegistry routes fetch_video_url, process_video, groove_feel, and tuplet ops', async () => {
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

  await h.registry.callTool('edit_score_structure', { op: 'groove_feel', grooveFeel: 'shuffle-8' });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'set_groove_feel', grooveFeel: 'shuffle-8' });

  await h.registry.callTool('edit_score_notes', { op: 'tuplet', barIndex: 0, start: 12, len: 4, count: 3 });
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
  await h.registry.callTool('edit_score_notes', {
    op: 'cells',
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
  await h.registry.callTool('edit_score_structure', { op: 'insert_bar', afterBarIndex: 1 });
  assert.deepEqual(h.sessionGrants, ['editor.mutate']);
  assert.equal(h.workbenchActions.at(-1).afterBarIndex, 1);

  // ask -> deny
  nextApproval = 'deny';
  await assert.rejects(() => h.registry.callTool('manage_score_history', { action: 'undo' }), /User denied action/);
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
  await h.registry.callTool('edit_score_structure', { op: 'bar_bpm', barIndex: 0, bpm: null });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'edit_bar_bpm', barIndex: 0, bpm: null });
  await h.registry.callTool('edit_score_structure', { op: 'delete_bar', barIndex: 1 });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'delete_bar', barIndex: 1 });
  await h.registry.callTool('edit_score_structure', { op: 'tempo', bpm: 135, offsetMs: -12 });
  assert.deepEqual(h.workbenchActions.at(-1), { type: 'set_tempo', bpm: 135, offsetMs: -12 });
  await h.registry.callTool('manage_score_history', { action: 'save' });
  assert.equal(h.workbenchActions.at(-1).type, 'save_current_song');
  await h.registry.callTool('manage_score_history', { action: 'redo' });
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
    assert.equal(listToolsRes.json.result.tools.length, 48);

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
    assert.equal(online.lines[1].result.tools.length, 48);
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

test('get_job_status, optional-name fetch_video_url, align_song_tempo, and library-changed notifications', async () => {
  const seen = [];
  const h = createHarness({
    callBackend: async (path, options = {}) => {
      seen.push({ path, options });
      if (path === '/api/fetch-url') {
        return { ok: true, name: 'Nirvana - Smells Like Teen Spirit', platform: 'bilibili', route: 'auto', resolvedTitle: true };
      }
      if (path.startsWith('/api/status?')) {
        return { stage: '逐行识别鼓谱（15/31 行）', pct: 79, error: null, running: true, done: false };
      }
      if (path === '/api/auto-tempo-map') {
        return {
          ok: true,
          name: 'Nirvana - Smells Like Teen Spirit',
          applied: true,
          barBpm: { '15': 115.8, '16': 115.8 },
          segments: [{ startBar: 4, endBar: 14, bpm: 117.6 }, { startBar: 15, endBar: 27, bpm: 115.8 }],
          beforeMaxDriftMs: 1273,
          afterMaxDriftMs: 75,
        };
      }
      return { ok: true };
    },
  });

  // 1. fetch_video_url works without explicit name and notifies renderer with resolved jobName
  const fetchRes = await h.registry.callTool('fetch_video_url', {
    url: 'https://www.bilibili.com/video/BV1Zj421S7Dc',
  });
  assert.equal(fetchRes.name, 'Nirvana - Smells Like Teen Spirit');
  assert.equal(seen[0].path, '/api/fetch-url');
  assert.deepEqual(seen[0].options.body, { url: 'https://www.bilibili.com/video/BV1Zj421S7Dc' });
  assert.equal(h.libraryNotifications.at(-1)?.jobName, 'Nirvana - Smells Like Teen Spirit');

  // 2. get_job_status forwards waitSeconds and previous stage/pct cleanly
  const statusRes = await h.registry.callTool('get_job_status', {
    name: 'Nirvana - Smells Like Teen Spirit',
    waitSeconds: 10,
    sinceStage: '抽帧（视频采样）',
    sincePct: 10,
  });
  assert.equal(statusRes.pct, 79);
  assert.equal(statusRes.running, true);
  assert.match(seen[1].path, /^\/api\/status\?/);
  assert.match(seen[1].path, /wait=10/);
  assert.match(seen[1].path, /since_pct=10/);

  // 3. align_song_tempo calls /api/auto-tempo-map and notifies renderer to refresh open song
  const alignRes = await h.registry.callTool('align_song_tempo', {
    name: 'Nirvana - Smells Like Teen Spirit',
    apply: true,
  });
  assert.equal(alignRes.afterMaxDriftMs, 75);
  assert.equal(seen[2].path, '/api/auto-tempo-map');
  assert.deepEqual(seen[2].options.body, { name: 'Nirvana - Smells Like Teen Spirit', apply: true });
  assert.equal(h.libraryNotifications.at(-1)?.reloadedSongName, 'Nirvana - Smells Like Teen Spirit');

  // 4. process_video and rename_song also notify renderer
  await h.registry.callTool('process_video', { name: 'Test Beat', route: 'omr' });
  assert.equal(h.libraryNotifications.at(-1)?.jobName, 'Test Beat');
  await h.registry.callTool('rename_song', { oldName: 'Test Beat', newName: 'Renamed Beat' });
  assert.equal(h.libraryNotifications.at(-1)?.action, 'rename');
});

test('full-workbench MCP tools, dynamic categories, and expanded resources cover all workbench capabilities', async () => {
  const seen = [];
  const categoriesSeen = [];
  const h = createHarness({
    policy: {
      evaluate({ category, action }) {
        categoriesSeen.push({ action, category });
        return { decision: 'allow' };
      },
      grantSessionAllow() {},
      recordAudit() {},
    },
    callBackend: async (path, options = {}) => {
      seen.push({ path, options });
      if (path === '/api/capabilities') return { ok: true, omr: true, adt: true, missingAdt: [] };
      if (path.startsWith('/api/consensus?')) return { bars: 12, consensusRate: 0.96 };
      if (path.startsWith('/api/rhythm-packs')) return { packs: [{ id: 'rock-basics', patterns: [] }] };
      if (path === '/api/draft') return { ok: true, name: options.body.name };
      if (path === '/api/export-file') return { ok: true, format: options.body.format, path: '/tmp/exports/Demo.dmo', bytes: 1234 };
      if (path === '/api/sounds') return { kits: ['rock', 'jazz', 'funk'], sounds: {} };
      if (path.startsWith('/api/stem-status')) return { ok: true, ready: ['no_drums'] };
      if (path === '/api/separate-stems') return { ok: true, queued: true };
      if (path === '/api/lan/receive/status') return { listening: false };
      if (path === '/api/delete-annotated') return { ok: true };
      if (path === '/api/videos') return { videos: [{ name: 'Demo' }] };
      return { ok: true };
    },
  });

  // Backend-backed full-workbench tools
  const caps = await h.registry.callTool('get_capabilities', { songName: 'Demo' });
  assert.equal(caps.adt, true);
  assert.equal(caps.consensus.bars, 12);

  const packs = await h.registry.callTool('list_rhythm_packs', { lang: 'zh' });
  assert.equal(packs.packs.length, 1);

  const draft = await h.registry.callTool('create_draft_song', { name: 'Funk 16', bars: 16, meter: [7, 8], bpm: 108 });
  assert.equal(draft.name, 'Funk 16');
  assert.equal(h.workbenchActions.at(-1)?.type, 'open_song');

  const exp = await h.registry.callTool('export_song', { name: 'Funk 16', format: 'dmo' });
  assert.equal(exp.bytes, 1234);

  // Dynamic risk category checks
  await h.registry.callTool('manage_stems', { action: 'status', name: 'Demo' });
  await h.registry.callTool('manage_stems', { action: 'separate', name: 'Demo' });
  await h.registry.callTool('manage_stems', { action: 'select', stem: 'no_drums' });
  await h.registry.callTool('manage_lan_share', { action: 'receive_status' });
  await h.registry.callTool('configure_drum_kit', { listCatalog: true });
  await h.registry.callTool('configure_drum_kit', { drumKit: 'jazz', drumMix: { 'Hi-Hat Closed': { volume: 65 } } });

  assert.equal(categoriesSeen.find((c) => c.action === 'manage_stems' && c.category === 'read.library')?.category, 'read.library');
  assert.equal(categoriesSeen.find((c) => c.action === 'manage_stems' && c.category === 'library.write')?.category, 'library.write');
  assert.equal(categoriesSeen.find((c) => c.action === 'manage_stems' && c.category === 'ui.layout')?.category, 'ui.layout');
  assert.equal(categoriesSeen.find((c) => c.action === 'configure_drum_kit' && c.category === 'read.library')?.category, 'read.library');
  assert.equal(categoriesSeen.find((c) => c.action === 'configure_drum_kit' && c.category === 'ui.theme')?.category, 'ui.theme');

  // Workbench editor & view tools dispatch cleanly
  await h.registry.callTool('edit_score_structure', { op: 'copy_bars', sourceStartBar: 0, sourceEndBar: 1, repeatCount: 2 });
  await h.registry.callTool('edit_score_structure', { op: 'bar_meter', barIndex: 0, meter: [6, 8] });
  await h.registry.callTool('edit_score_notes', { op: 'techniques', edits: [{ barIndex: 0, drum: 'Snare', cell: 4, technique: 'snare-rimshot' }] });
  await h.registry.callTool('edit_score_notes', { op: 'sticking', edits: [{ barIndex: 0, drum: 'Snare', cell: 4, hand: 'R' }] });
  await h.registry.callTool('edit_score_notes', { op: 'dynamics', action: 'add', startBar: 0, startCell: 0, len: 16, mode: 'crescendo' });
  await h.registry.callTool('edit_score_structure', { op: 'layout', scoreTitle: 'Title', systemBreaks: [5, 9] });
  await h.registry.callTool('configure_practice', { loopRange: [0, 3], metronome: true, speedLadder: { step: 0.05, every: 2, target: 1 } });
  await h.registry.callTool('control_workbench_view', { showNotation: true, openModal: 'performance' });
  await h.registry.callTool('restore_song_original', { name: 'Demo' });

  // Verify new MCP resources & dynamic package version
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-mcp-resources-'));
  const server = createMcpServer({
    dataRoot,
    toolRegistry: h.registry,
    workspaceUI: h.workspaceUI,
    skillsManager: h.skillsManager,
  });
  try {
    const { url, token } = await server.start();
    const port = Number(new URL(url).port);
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const init = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(init.json.result.serverInfo.version, pkg.version);

    const listRes = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 2, method: 'resources/list' },
    });
    const uris = listRes.json.result.resources.map((r) => r.uri);
    for (const uri of ['drumaio://library/songs', 'drumaio://capabilities', 'drumaio://sounds/catalog', 'drumaio://rhythm-packs']) {
      assert.ok(uris.includes(uri), `Missing resource ${uri}`);
      const readRes = await sendHttp({
        port,
        hostHeader: `127.0.0.1:${port}`,
        token,
        body: { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri } },
      });
      assert.equal(readRes.status, 200);
      assert.ok(readRes.json.result.contents[0].text.length > 2);
    }
  } finally {
    await server.stop().catch(() => {});
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('MCP tools/call passes through multimodal __mcpContent blocks and get_bar_images emits text + image blocks', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-mcp-media-'));
  const sampleB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S8AAAAASUVORK5CYII=';
  const h = createHarness({
    callBackend: async (path) => {
      if (path.startsWith('/api/song-media/bar-images')) {
        return {
          ok: true,
          name: 'TestBeat',
          bars: [
            {
              bar: 1,
              imgBar: 1,
              hasImage: true,
              mimeType: 'image/png',
              width: 100,
              height: 50,
              startSec: 0,
              endSec: 2,
              hits: { Kick: [[0, 1]] },
              tuplets: [],
              dataBase64: sampleB64,
            },
          ],
        };
      }
      if (path.startsWith('/api/song-media/pdf-pages')) {
        return {
          ok: true,
          name: 'TestBeat',
          totalPages: 5,
          truncated: true,
          pages: [
            {
              page: 1,
              mimeType: 'image/jpeg',
              width: 800,
              height: 1100,
              dataBase64: sampleB64,
            },
          ],
        };
      }
      if (path.startsWith('/api/song-media?')) {
        return { ok: true, name: 'TestBeat', totalBars: 1, video: { exists: true, path: '/tmp/a.mp4' } };
      }
      return { ok: true };
    },
  });
  const server = createMcpServer({
    dataRoot,
    toolRegistry: h.registry,
    workspaceUI: h.workspaceUI,
    skillsManager: h.skillsManager,
  });
  try {
    const { url, token } = await server.start();
    const port = Number(new URL(url).port);

    const mediaRes = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'get_song_media', arguments: { name: 'TestBeat' } } },
    });
    assert.equal(mediaRes.status, 200);
    assert.equal(JSON.parse(mediaRes.json.result.content[0].text).video.path, '/tmp/a.mp4');

    const imgRes = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'get_bar_images', arguments: { name: 'TestBeat', bars: [1] } } },
    });
    assert.equal(imgRes.status, 200);
    const content = imgRes.json.result.content;
    assert.equal(content[0].type, 'text');
    assert.ok(!content[0].text.includes(sampleB64), 'Summary JSON must not duplicate base64 image data');
    assert.equal(content[1].type, 'text');
    assert.match(content[1].text, /Bar #1/);
    assert.equal(content[2].type, 'image');
    assert.equal(content[2].mimeType, 'image/png');
    assert.equal(content[2].data, sampleB64);

    const pdfRes = await sendHttp({
      port,
      hostHeader: `127.0.0.1:${port}`,
      token,
      body: { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'get_pdf_pages', arguments: { name: 'TestBeat', pages: '1-5' } } },
    });
    assert.equal(pdfRes.status, 200);
    const pdfContent = pdfRes.json.result.content;
    assert.equal(pdfContent[0].type, 'text');
    assert.ok(!pdfContent[0].text.includes(sampleB64), 'PDF summary JSON must not duplicate base64 image data');
    assert.equal(JSON.parse(pdfContent[0].text).truncated, true);
    assert.equal(pdfContent[1].type, 'text');
    assert.match(pdfContent[1].text, /Page #1/);
    assert.equal(pdfContent[2].type, 'image');
    assert.equal(pdfContent[2].mimeType, 'image/jpeg');
    assert.equal(pdfContent[2].data, sampleB64);

    // Check read.library category on all 4 media tools and updated excerpt schema
    const list = h.registry.listTools();
    for (const toolName of ['get_song_media', 'get_bar_images', 'get_pdf_pages', 'get_song_media_excerpt']) {
      const t = list.find((item) => item.name === toolName);
      assert.ok(t, `Missing tool ${toolName}`);
      assert.equal(t.category, 'read.library');
    }
    const excerptTool = list.find((item) => item.name === 'get_song_media_excerpt');
    assert.deepEqual(excerptTool.inputSchema.properties.audioQuality.enum, ['high', 'compact']);
    assert.equal(excerptTool.inputSchema.properties.frameCount.maximum, 12);
  } finally {
    await server.stop().catch(() => {});
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('score tools read the live score by default, the saved one by name, and gate only the writes', async () => {
  const categories = [];
  const finding = (i, severity) => ({ id: `f${i}`, bar: i, severity, code: 'x' });
  const backend = [];
  const h = createHarness({
    policy: {
      evaluate: ({ action, category, opCount }) => { categories.push([action, category, opCount]); return { decision: 'allow' }; },
      recordAudit() {},
    },
    callBackend: async (path, options = {}) => { backend.push([path, options.body]); return { ok: true, findings: [], summary: {} }; },
    dispatchWorkbench: async (cmd) => {
      if (cmd.type === 'get_workbench_state') return { song: { name: 'Open' } };
      if (cmd.type === 'get_live_song') return { name: 'Open', total: 1, cellsPerBar: 16, drums: ['Kick'], grid: [Array(16).fill(1)], bars: [{}], live: true };
      if (cmd.type === 'score_tool' && cmd.action === 'audio') {
        return { ok: true, timing: {}, families: { kick: { matched: 1, missing: Array(90).fill({ bar: 1 }), extra: [] } } };
      }
      return { ok: true, cmd, findings: [...Array(80)].map((_, i) => finding(i, i === 79 ? 'error' : 'info')), summary: { error: 1, info: 79 } };
    },
  });
  const live = await h.registry.callTool('check_score', {});
  assert.equal(live.findings.length, 60);
  assert.equal(live.findings[0].severity, 'error', 'errors must survive the size limit');
  assert.equal(live.totalFindings, 80);
  const rest = await h.registry.callTool('check_score', { offset: live.nextOffset });
  assert.equal(new Set([...live.findings, ...rest.findings].map((f) => f.id)).size, 80, 'every finding is reachable');
  assert.equal(rest.nextOffset, undefined);
  assert.deepEqual((await h.registry.callTool('check_score', { startBar: 3, endBar: 4 })).findings.map((f) => f.bar), [3, 4]);
  assert.deepEqual((await h.registry.callTool('check_score', { name: 'Open', severity: 'error' })).findings.map((f) => f.id), ['f79']);
  await h.registry.callTool('check_score', { name: 'Saved' });
  assert.deepEqual(backend.at(-1), ['/api/score-tools/check', { name: 'Saved' }]);
  await assert.rejects(h.registry.callTool('check_score', { name: 'Saved', applyFixes: ['f1'] }), /open/i);
  await h.registry.callTool('check_score', { applyFixes: ['f1', 'f2'] });
  await h.registry.callTool('suggest_sticking', { startBar: 1, endBar: 2 });
  await h.registry.callTool('suggest_sticking', { startBar: 1, endBar: 2, apply: true });
  await h.registry.callTool('simplify_score', { options: ['ghosts'], apply: true });
  const audio = await h.registry.callTool('compare_score_audio', {});
  assert.equal(audio.families.kick.missing.length, 40);
  assert.equal(audio.families.kick.missingCount, 90);
  assert.equal((await h.registry.callTool('compare_score_audio', { offset: 80, family: 'kick' })).families.kick.missing.length, 10);
  assert.deepEqual(categories, [
    ...Array(5).fill(['check_score', 'read.library', 1]),
    ['check_score', 'editor.mutate', 1], ['check_score', 'editor.mutate', 2],
    ['suggest_sticking', 'read.library', 1], ['suggest_sticking', 'editor.mutate', 1],
    ['simplify_score', 'editor.mutate', 1], ['compare_score_audio', 'read.library', 1], ['compare_score_audio', 'read.library', 1],
  ]);
  const song = await h.registry.callTool('get_song', { name: 'Open', source: 'live' });
  assert.equal(song.live, true);
  await assert.rejects(h.registry.callTool('get_song', { name: 'Saved', source: 'live' }), /open/i);
});

test('tool schemas describe what the workbench does', () => {
  const tools = Object.fromEntries(createHarness().registry.listTools().map((t) => [t.name, t]));
  assert.equal(tools.edit_score_structure.inputSchema.properties.reflow, undefined);
  assert.deepEqual(tools.edit_score_structure.inputSchema.properties.bpm, { type: ['number', 'null'], minimum: 20, maximum: 360 });
  for (const text of [tools.manage_stems.inputSchema.properties.stem.description, tools.configure_practice.inputSchema.properties.backingStem.description]) {
    assert.doesNotMatch(text, /vocals|bass|other/);
    assert.match(text, /kick/);
  }
  assert.ok(tools.edit_score_structure.inputSchema.properties.sectionMarks);
  assert.ok(tools.set_playback.inputSchema.properties.listenFocus);
});

test('listTools and callTool enforce skill gating for non-objective tools', async () => {
  const seenCats = [];
  const h = createHarness({
    policy: { evaluate: ({ category }) => { seenCats.push(category); return { decision: 'allow' }; }, recordAudit() {} },
  });
  const minimal = h.registry.listTools({ activeSkills: [] }).map((t) => t.name);
  assert.equal(minimal.length, 17);
  assert.ok(minimal.includes('get_bar_spectrogram'));
  assert.ok(minimal.includes('get_song_media_excerpt'));
  assert.ok(minimal.includes('align_song_tempo'));
  assert.ok(minimal.includes('edit_score_notes'));
  assert.ok(minimal.includes('edit_score_structure'));
  assert.ok(minimal.includes('manage_score_history'));
  assert.ok(!minimal.includes('check_score'));
  assert.ok(!minimal.includes('manage_stems'));
  assert.ok(!minimal.includes('compare_score_audio'));
  assert.ok(!minimal.includes('match_groove'));
  assert.ok(!minimal.includes('patch_ui_spec'));

  await h.registry.callTool('align_song_tempo', { name: 'Demo', apply: false }, { activeSkills: [] });
  await h.registry.callTool('align_song_tempo', { name: 'Demo', apply: true }, { activeSkills: [] });
  assert.deepEqual(seenCats, ['read.library', 'library.write']);

  await assert.rejects(
    () => h.registry.callTool('check_score', {}, { activeSkills: [] }),
    /requires enabling a matching skill pack/i,
  );

  const audioUnlocked = h.registry.listTools({ activeSkills: ['audio-stem-analysis'] }).map((t) => t.name);
  assert.ok(audioUnlocked.includes('manage_stems'));
  assert.ok(audioUnlocked.includes('compare_score_audio'));
  assert.ok(audioUnlocked.includes('get_bar_evidence'));
  assert.ok(audioUnlocked.includes('analyze_timbre'));
  assert.ok(audioUnlocked.includes('align_song_tempo'));
  assert.ok(!audioUnlocked.includes('check_score'));
});

test('MCP server applies dynamic getActiveSkills filtering on tools/list and tools/call', async () => {
  let activeSkills = [];
  const h = createHarness();
  const server = createMcpServer({
    toolRegistry: h.registry,
    getActiveSkills: async () => activeSkills,
  });
  try {
    const status = await server.start();
    const port = Number(new URL(status.url).port);
    const listRes1 = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(listRes1.json.result.tools.length, 17);

    const deniedCall = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'manage_stems', arguments: { action: 'status' } } },
    });
    assert.equal(deniedCall.json.result.isError, true);
    assert.match(deniedCall.json.result.content[0].text, /audio-stem-analysis/);

    activeSkills = ['audio-stem-analysis'];
    const listRes2 = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    });
    const names2 = listRes2.json.result.tools.map((t) => t.name);
    assert.ok(names2.includes('manage_stems'));
    assert.ok(!names2.includes('patch_ui_spec'));

    const stillDenied = await sendHttp({
      port,
      path: '/mcp',
      token: status.token,
      body: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'patch_ui_spec', arguments: { ops: [] } } },
    });
    assert.equal(stillDenied.json.result.isError, true);
  } finally {
    await server.stop();
  }
});

test('consolidated edit tools validate inputs, opCount, dynamic policy categories, and trimToDrums sync', async () => {
  const categories = [];
  const backendCalls = [];
  const h = createHarness({
    policy: {
      evaluate: ({ category }) => {
        categories.push(category);
        return { decision: 'allow' };
      },
      recordAudit() {},
    },
    callBackend: async (url, options) => {
      backendCalls.push({ url, options });
      if (url === '/api/start-mode') throw new Error('offline');
      return { ok: true };
    },
    dispatchWorkbench: async (cmd) => {
      if (cmd.type === 'edit_score_layout') return { ok: true, name: 'DemoSong' };
      return { ok: true, cmd };
    },
  });

  // edit_score_notes validation branches
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'unknown' }), /Unsupported edit_score_notes op/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'cells', barIndex: -1, edits: [{ drum: 'Kick', cell: 0, state: 1 }] }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'cells', barIndex: 0, edits: [] }), /non-empty/);
  await assert.rejects(
    () => h.registry.callTool('edit_score_notes', { op: 'cells', barIndex: 0, edits: Array.from({ length: 129 }, () => ({ drum: 'Kick', cell: 0, state: 1 })) }),
    /128/,
  );
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'cells', barEdits: [{ barIndex: -1, edits: [{ drum: 'Kick', cell: 0, state: 1 }] }] }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'cells', barEdits: [{ barIndex: 0, edits: [] }] }), /non-empty/);
  await assert.rejects(
    () => h.registry.callTool('edit_score_notes', { op: 'cells', barEdits: [{ barIndex: 0, edits: Array.from({ length: 129 }, () => ({ drum: 'Kick', cell: 0, state: 1 })) }] }),
    /128/,
  );
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'tuplet', barIndex: -1, start: 0, len: 2, count: 3 }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'tuplet', barIndex: 0, start: 0, len: 0, count: 3 }), /start and len/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'tuplet', barIndex: 0, start: 0, len: 2, count: 13 }), /0\.\.12/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'techniques', edits: [] }), /non-empty/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'sticking', edits: [] }), /non-empty/);
  await assert.rejects(() => h.registry.callTool('edit_score_notes', { op: 'dynamics', action: 'bogus' }), /action must be/);
  await h.registry.callTool('edit_score_notes', { op: 'tuplet', barIndex: 0, start: 0, len: 2, count: 0, restoreNotes: true, rows: ['Snare'] });

  // edit_score_structure validation branches + layout trimToDrums sync tolerates backend error
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'unknown' }), /Unsupported edit_score_structure op/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'copy_bars', sourceStartBar: -1 }), /sourceStartBar/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'copy_bars', sourceStartBar: 2, sourceEndBar: 1 }), /sourceEndBar/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'copy_bars', sourceStartBar: 0, mode: 'overwrite', targetBarIndex: -1 }), /targetBarIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'copy_bars', sourceStartBar: 0, repeatCount: 17 }), /repeatCount/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'insert_bar', afterBarIndex: -2 }), /afterBarIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'delete_bar', barIndex: -1 }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'bar_bpm', barIndex: -1, bpm: 120 }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'bar_bpm', barIndex: 0, bpm: 0 }), /bpm/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'bar_meter', meter: [0, 4] }), /meter/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'bar_meter', meter: [4, 4], barIndex: -1 }), /barIndex/);
  await assert.rejects(() => h.registry.callTool('edit_score_structure', { op: 'groove_feel', grooveFeel: 'latin' }), /grooveFeel/);
  await h.registry.callTool('edit_score_structure', { op: 'tempo', bpm: 130, offsetMs: -12 });
  const layoutRes = await h.registry.callTool('edit_score_structure', { op: 'layout', trimToDrums: true });
  assert.equal(layoutRes.ok, true);
  assert.equal(backendCalls[0].url, '/api/start-mode');
  assert.deepEqual(backendCalls[0].options.body, { name: 'DemoSong', trimToDrums: true });

  // manage_score_history categories and unknown action
  categories.length = 0;
  await h.registry.callTool('manage_score_history', { action: 'save' });
  await h.registry.callTool('manage_score_history', { action: 'undo' });
  await h.registry.callTool('manage_score_history', { action: 'redo' });
  await assert.rejects(() => h.registry.callTool('manage_score_history', { action: 'squash' }), /Unsupported manage_score_history action/);
  assert.deepEqual(categories, ['library.write', 'editor.mutate', 'editor.mutate', 'editor.mutate']);
});

test('spectrogram is returned as an image and layer progress is gated as an edit', async () => {
  const seen = [];
  const h = createHarness({
    policy: { evaluate: ({ category }) => { seen.push(category); return { decision: 'allow' }; }, recordAudit() {} },
    dispatchWorkbench: async (cmd) => (cmd.action === 'spectrogram' ? { ok: true, dataBase64: 'UE5H', mimeType: 'image/png', startSec: 1 } : { ok: true, cmd }),
  });
  const { __mcpContent: content } = await h.registry.callTool('get_bar_spectrogram', { startBar: 2 });
  assert.deepEqual(content[1], { type: 'image', data: 'UE5H', mimeType: 'image/png' });
  assert.equal(JSON.parse(content[0].text).endBar, 2);
  assert.doesNotMatch(content[0].text, /UE5H/);
  await h.registry.callTool('review_layers', {});
  await h.registry.callTool('review_layers', { show: 'skeleton' });
  await h.registry.callTool('review_layers', { done: ['skeleton'] });
  assert.deepEqual(seen, ['read.library', 'read.workbench', 'ui.layout', 'editor.mutate']);
});

test('configure_practice and control_workbench_view never let args.type override the command', async () => {
  const seen = [];
  const h = createHarness({
    dispatchWorkbench: async (cmd) => { seen.push(cmd); return { ok: true }; },
  });
  await h.registry.callTool('configure_practice', { type: 'delete_bar', requestId: 'evil', metronome: true });
  await h.registry.callTool('control_workbench_view', { type: 'edit_cells', requestId: 'evil', showNotation: false });
  assert.equal(seen[0].type, 'configure_practice');
  assert.equal(seen[0].metronome, true);
  assert.equal(seen[0].requestId, undefined);
  assert.equal(seen[1].type, 'control_workbench_view');
  assert.equal(seen[1].showNotation, false);
  assert.equal(seen[1].requestId, undefined);
});
