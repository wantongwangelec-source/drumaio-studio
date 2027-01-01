import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import test from 'node:test';

const require = createRequire(import.meta.url);

async function launchShell(t, { setupFailure = false, smoke = false, singleInstance = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'drumaio-shell-test-'));
  // Log writes are queued asynchronously; let Windows-only file handles settle before cleanup.
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 40 }));
  const previousData = process.env.DRUMAIO_DATA_DIR;
  const previousSmoke = process.env.DRUMAIO_SMOKE_EXIT;
  process.env.DRUMAIO_DATA_DIR = root;
  if (smoke) process.env.DRUMAIO_SMOKE_EXIT = '1';
  else delete process.env.DRUMAIO_SMOKE_EXIT;
  t.after(() => {
    if (previousData === undefined) delete process.env.DRUMAIO_DATA_DIR;
    else process.env.DRUMAIO_DATA_DIR = previousData;
    if (previousSmoke === undefined) delete process.env.DRUMAIO_SMOKE_EXIT;
    else process.env.DRUMAIO_SMOKE_EXIT = previousSmoke;
  });
  const events = new EventEmitter();
  const handlers = new Map();
  const ipc = new EventEmitter();
  ipc.handle = (name, handler) => handlers.set(name, handler);
  let window, permissions, auth, serverConfig, tools, agent, backend, spawnOptions, diagnostics;
  const spawns = [];
  let prepares = 0, mcpRunning = false;
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false, getPath: () => root, setPath: t.mock.fn(),
    getPreferredSystemLanguages: () => ['zh-HK'], getLocale: () => 'en-US',
    requestSingleInstanceLock: () => singleInstance, whenReady: async () => {},
    getVersion: () => '0.3.0', quit: t.mock.fn(() => events.emit('quit')),
  });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      window = this;
      this.options = options;
      const mainFrame = { url: '' };
      this.webContents = Object.assign(new EventEmitter(), {
        id: 7, mainFrame, getURL: () => mainFrame.url,
        send: (channel, payload) => events.emit(channel, payload),
        setWindowOpenHandler: handler => { this.openWindow = handler; },
        executeJavaScript: async () => true,
        session: Object.assign(new EventEmitter(), {
          webRequest: { onBeforeSendHeaders: (filter, handler) => { auth = { filter, handler }; } },
        }),
      });
    }
    setMenuBarVisibility() {}
    removeMenu() {}
    show() { this.shown = true; }
    getTitle() { return this.options.title; }
    isDestroyed() { return false; }
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; }
    async loadURL(url) { this.webContents.mainFrame.url = url; }
  }
  const storage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
    encryptString: value => Buffer.from(`sealed:${value}`),
    decryptString: value => value.toString().slice('sealed:'.length),
  };
  const electron = {
    app, BrowserWindow, ipcMain: ipc, safeStorage: storage,
    crashReporter: { start: t.mock.fn() },
    dialog: { showMessageBox: t.mock.fn(async () => {}), showSaveDialog: t.mock.fn(async () => ({ canceled: true })) },
    Menu: { setApplicationMenu: t.mock.fn() }, shell: {},
    session: { defaultSession: { setPermissionRequestHandler: value => { permissions = value; } } },
  };
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (new URL(url).pathname) {
      case '/api/songs': return Response.json([]);
      case '/api/videos': return Response.json({ videos: [{ name: 'Fixture', processed: false, hasAudio: true, job: { stage: '分离鼓轨（Demucs）', pct: 25, error: 'interrupted' } }] });
      case '/api/capabilities': return Response.json({ ok: true, adt: true, missingAdt: [], runtime: { python: '3.11.9', torch: '2.4.0', mps: true, cuda: false } });
      case '/api/import-score': return Response.json({ name: init.body.get('file').name });
      case '/api/echo': return Response.json({ received: JSON.parse(init.body) });
      case '/api/problem': return Response.json({ ok: false, detail: 'Score is unavailable' }, { status: 404 });
      default: throw new Error(`Unexpected request: ${url}`);
    }
  });
  const replacements = {
    electron,
    './runtime.cjs': {
      resolveSharedRuntimeRoot: () => root,
      readSystemMemory: () => ({ totalMemBytes: 16 * 1024 ** 3, availableMemBytes: 6 * 1024 ** 3 }),
      evaluateMemoryStatus: mem => ({
        ...mem,
        totalMemGiB: 16,
        availableMemGiB: 6,
        lowMemory: false,
        lowMemoryReason: null,
      }),
      async prepareRuntime(_code, _data, progress) {
        prepares += 1;
        if (setupFailure && prepares === 1) throw new Error('network unavailable');
        progress({ phase: 'sync' });
        return { python: 'test-python', env: {} };
      },
    },
    './update-manager.cjs': {
      createUpdateManager: () => ({
        ready: async () => events.emit('ready'),
        failed: async () => events.emit('update-failed'),
      }),
    },
    './tool-registry.cjs': { createToolRegistry: options => { tools = options; return {}; } },
    // The real diagnostics module, wrapped so a test can await the log queue deterministically
    // instead of guessing with a sleep (the writes are serialised and async).
    './diagnostics.cjs': {
      ...require('../desktop/diagnostics.cjs'),
      createDiagnostics: options => { diagnostics = require('../desktop/diagnostics.cjs').createDiagnostics(options); return diagnostics; },
    },
    './mcp-server.cjs': {
      createMcpServer: options => {
        serverConfig = options;
        return {
          start: async () => { mcpRunning = true; },
          stop: async () => { mcpRunning = false; },
          getStatus: () => ({ running: mcpRunning }),
        };
      },
    },
    './agent-runtime.cjs': {
      createAgentRuntime: options => {
        agent = options;
        return { sendMessage: payload => ({ payload }), cancelRun: id => ({ id, cancelled: true }) };
      },
      detectLocalClis: () => ['test-agent'],
    },
    'node:child_process': {
      spawn: (_command, _args, options) => {
        spawnOptions = options;
        spawns.push(options);
        // Real child streams are Readables; the shell tees them into the rolling log.
        backend = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(), stderr: new PassThrough(), kill: t.mock.fn(),
        });
        return backend;
      },
    },
  };
  const load = Module._load;
  const main = require.resolve('../desktop/main.cjs');
  t.mock.method(Module, '_load', function (specifier, parent, isMain) {
    if (parent?.filename === main && Object.hasOwn(replacements, specifier)) return replacements[specifier];
    return load.call(this, specifier, parent, isMain);
  });
  delete require.cache[main];
  t.after(() => { delete require.cache[main]; });
  const settled = once(events, smoke || !singleInstance ? 'quit' : setupFailure ? 'update-failed' : 'ready');
  require(main);
  await settled;
  const trusted = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  return {
    app, root, events, handlers, ipc, electron, storage, fetch,
    tools, agent, serverConfig, trusted,
    invoke: (name, ...args) => handlers.get(name)(trusted(), ...args),
    get window() { return window; }, get backend() { return backend; },
    get spawnOptions() { return spawnOptions; }, get spawns() { return spawns; }, get auth() { return auth; },
    get diagnostics() { return diagnostics; },
    askPermission: (...args) => permissions(...args),
  };
}

test('desktop boot scopes backend authentication to the workbench and opens selected documents', async t => {
  const shell = await launchShell(t);
  const { window, events, app } = shell;
  const prefs = window.options.webPreferences;
  assert.deepEqual([prefs.nodeIntegration, prefs.contextIsolation, prefs.sandbox], [false, true, true]);
  assert.deepEqual(window.openWindow(), { action: 'deny' });
  assert.match(window.webContents.getURL(), /^http:\/\/127\.0\.0\.1:\d+$/);
  const token = shell.spawnOptions.env.DRUMAIO_SESSION;
  assert.equal(token.length, 64);
  assert.equal(shell.fetch.mock.calls[0].arguments[1].headers['X-Drumaio-Session'], token);
  assert.deepEqual(shell.auth.filter.urls, [`${window.webContents.getURL()}/*`]);
  for (const id of [window.webContents.id, 9]) {
    shell.auth.handler({ webContentsId: id, requestHeaders: { Accept: '*/*' } }, ({ requestHeaders }) => {
      assert.equal(requestHeaders['X-Drumaio-Session'], id === window.webContents.id ? token : undefined);
      assert.equal(requestHeaders.Accept, '*/*');
    });
  }
  for (const [protocolEvent, url, denied] of [
    ['will-navigate', window.webContents.getURL(), false],
    ['will-redirect', 'https://example.invalid/', true],
  ]) {
    const preventDefault = t.mock.fn();
    window.webContents.emit(protocolEvent, { preventDefault }, url);
    assert.equal(preventDefault.mock.callCount(), Number(denied));
  }
  shell.askPermission(window.webContents, 'media', allowed => assert.equal(allowed, true));
  shell.askPermission(window.webContents, 'notifications', allowed => assert.equal(allowed, false));
  const file = join(shell.root, 'drum lesson.dmo');
  await writeFile(file, 'synthetic document fixture');
  const imported = once(events, 'library-changed');
  const preventDefault = t.mock.fn();
  app.emit('open-file', { preventDefault }, file);
  assert.equal(preventDefault.mock.callCount(), 1);
  assert.deepEqual(await imported, [{ importedName: basename(file) }]);
  assert.equal(shell.fetch.mock.calls.at(-1).arguments[1].headers['X-Drumaio-Session'], token);

  app.emit('second-instance', {}, [join(shell.root, 'missing.dmo')]);
  const [, importError] = await new Promise(resolve => {
    const show = shell.electron.dialog.showMessageBox;
    shell.electron.dialog.showMessageBox = (...args) => { resolve(args); return show(...args); };
  });
  assert.equal(window.shown, true);
  assert.equal(importError.type, 'error');
  assert.match(importError.detail, /missing\.dmo/);
  const quit = once(events, 'quit');
  app.emit('before-quit', { preventDefault: () => {} });
  await quit;
  assert.equal(shell.backend.kill.mock.callCount(), 1);
  assert.equal(shell.invoke('mcp-status-read').running, false);
});

test('desktop IPC accepts only the workbench frame and keeps preferences, skills and edits scoped to it', async t => {
  const shell = await launchShell(t);
  const { handlers, window, invoke, ipc, events } = shell;
  const subframe = { sender: window.webContents, senderFrame: { url: window.webContents.getURL() } };
  assert.throws(() => handlers.get('ui-overlay-read')(subframe), /Forbidden/);
  await assert.rejects(handlers.get('preferences-write')(subframe, { language: 'zh' }), /Forbidden/);
  assert.equal(await invoke('system-language'), 'zh-HK');
  assert.deepEqual(await invoke('preferences-read'), {});
  const values = {
    language: 'en', theme: 'Light', naturalSpacing: true, defaultRoute: 'adt',
    showDrumLabels: false, barsPerRow: '3', cursorStep: 'beat', onboardingCompleted: true,
    pdfImportMode: 'ai-vision', videoImportMode: 'local-omr',
  };
  await invoke('preferences-write', values);
  await invoke('preferences-write', {
    language: 'invalid', theme: '', barsPerRow: '0', cursorStep: 'quarter', onboardingCompleted: 'yes',
    pdfImportMode: 'local-adt', videoImportMode: 'magic',
  });
  assert.deepEqual(await invoke('preferences-read'), values);
  await assert.rejects(invoke('preferences-write', null), /Invalid preferences/);
  assert.equal((await invoke('ai-settings-read')).key, '');
  // Falls back to agent-settings.json when ai-settings.json has not been saved yet
  await invoke('agent-settings-write', { endpoint: 'https://agent.invalid/v1/chat', model: 'agent-model', key: 'agent-secret' });
  assert.deepEqual(await invoke('ai-settings-read'), {
    endpoint: 'https://agent.invalid/v1/chat',
    model: 'agent-model',
    key: 'agent-secret',
  });
  const ai = { endpoint: 'https://example.invalid/v1/chat', model: 'vision', key: 'fixture-secret' };
  await assert.rejects(invoke('ai-settings-write', { ...ai, endpoint: 'file:///local' }), /Invalid endpoint/);
  shell.storage.isEncryptionAvailable = () => false;
  await assert.rejects(invoke('ai-settings-write', ai), /storage unavailable/);
  shell.storage.isEncryptionAvailable = () => true;
  await invoke('ai-settings-write', ai);
  assert.doesNotMatch(await readFile(join(shell.root, 'ai-settings.json'), 'utf8'), /fixture-secret/);
  assert.equal((await invoke('ai-settings-read')).key, ai.key);
  assert.equal((await invoke('ui-overlay-read')).revision, 0);
  let changed = once(events, 'workspace-ui-changed');
  await invoke('ui-overlay-patch', [{ op: 'setDensity', density: 'compact' }]);
  assert.equal((await changed)[0].spec.density, 'compact');
  await invoke('ui-overlay-patch', { ops: [{ op: 'setDensity', density: 'spacious' }] });
  assert.equal((await invoke('ui-overlay-rollback', 1)).spec.density, 'compact');
  assert.equal((await invoke('ui-overlay-reset')).spec.density, 'default');
  const skill = { id: 'fixture-skill', name: 'Fixture', description: 'A test skill', body: 'Review the score.' };
  await invoke('skills-save', skill);
  assert.ok(invoke('skills-list').some(value => value.id === skill.id));
  assert.match(invoke('skills-read', skill.id).body, /Review the score/);
  await invoke('skills-delete', skill.id);
  assert.equal(invoke('skills-list').some(value => value.id === skill.id), false);
  assert.ok(invoke('agent-policy-read'));
  assert.ok(await invoke('agent-policy-write', invoke('agent-policy-read')));
  assert.ok(Array.isArray(invoke('agent-audit-read')));
  assert.equal((await invoke('mcp-toggle', false)).running, false);
  assert.equal((await invoke('agent-settings-read')).mcpEnabled, false);
  await invoke('agent-settings-write', { mcpEnabled: true });
  assert.equal((await invoke('mcp-toggle', true)).running, true);
  assert.deepEqual(invoke('agent-detect-clis'), ['test-agent']);
  assert.deepEqual(invoke('agent-send', { text: 'Review' }), { payload: { text: 'Review' } });
  assert.deepEqual(invoke('agent-cancel', 'p1'), { id: 'p1', cancelled: true });
  changed = once(events, 'agent-event');
  shell.agent.emitEvent({ type: 'test' });
  assert.deepEqual(await changed, [{ type: 'test' }]);

  let sent = once(events, 'workbench-command');
  const requested = shell.serverConfig.getWorkbenchState();
  const [{ requestId }] = await sent;
  ipc.emit('workbench-command-result', subframe, { requestId, ok: true, result: 'ignored' });
  ipc.emit('workbench-command-result', shell.trusted(), { requestId, ok: true, result: { song: 'Drums' } });
  assert.deepEqual(await requested, { song: 'Drums' });
  sent = once(events, 'agent-approval-request');
  const approval = shell.tools.requestApproval({ category: 'edit' });
  ipc.emit('agent-approval-response', shell.trusted(), { requestId: (await sent)[0].requestId, decision: 'allow' });
  assert.equal(await approval, 'allow');
  assert.deepEqual(await shell.tools.callBackend('/api/echo', { method: 'POST', body: { note: 36 } }), { received: { note: 36 } });
  await assert.rejects(shell.tools.callBackend('/api/problem'), /Score is unavailable/);
  const pending = shell.serverConfig.getWorkbenchState();
  const pendingApproval = shell.tools.requestApproval({ category: 'edit' });
  window.emit('closed');
  await assert.rejects(pending, /window closed/);
  assert.equal(await pendingApproval, 'deny');
});

test('desktop setup can retry after runtime provisioning fails', async t => {
  const shell = await launchShell(t, { setupFailure: true });
  assert.match(shell.window.webContents.getURL(), /setup\.html$/);
  await assert.rejects(shell.tools.callBackend('/api/songs'), /not ready/);
  const ready = once(shell.events, 'ready');
  shell.invoke('retry-setup');
  await ready;
  const stopped = once(shell.events, 'setup-status');
  shell.backend.emit('exit', 1);
  assert.deepEqual(await stopped, [{ phase: 'stopped' }]);
});

test('an out-of-memory kill relaunches the backend in safe mode once, without a "stopped" page', { timeout: 5000 }, async t => {
  const shell = await launchShell(t);
  const logsDir = join(shell.root, 'logs');
  // Wrap (don't replace) the renderer channel so the test still sees what the page would.
  const statuses = [];
  const originalSend = shell.window.webContents.send;
  shell.window.webContents.send = (channel, payload) => { statuses.push(payload); originalSend.call(shell.window.webContents, channel, payload); };
  assert.equal(shell.spawns.length, 1);
  assert.equal(shell.spawns[0].env.DRUMAIO_ADT_SAFE, undefined, 'the first launch is a normal one');
  // SIGKILL = the OS memory-pressure killer. 137 is how Node reports it on Windows.
  const relaunched = once(shell.events, 'ready');
  shell.backend.emit('exit', 137);
  await relaunched;

  assert.equal(shell.spawns.length, 2);
  assert.equal(shell.spawns[1].env.DRUMAIO_ADT_SAFE, '1', 'the relaunch asks the backend for memory-safe separation');
  // The user is told the app is recovering, never that it crashed.
  assert.ok(statuses.some(s => s.phase === 'retrying'), `expected a retrying status, got ${JSON.stringify(statuses.map(s => s.phase))}`);
  assert.ok(!statuses.some(s => s.phase === 'stopped'), 'the "backend stopped" page must not be shown');
  await shell.diagnostics.flush();
  const mainLog = await readFile(join(logsDir, 'main.log'), 'utf8');
  assert.match(mainLog, /\[event=backend-exit\].*code=137.*signal=9/);
  assert.match(mainLog, /\[event=backend-exit\].*freemem=\d/);
  assert.match(mainLog, /\[event=backend-exit\].*totalmem=\d/);
  assert.match(mainLog, /\[event=oom-recovery\]/);

  // A second kill means safe mode did not help either: stop and show the page, never loop.
  const stopped = once(shell.events, 'setup-status');
  shell.backend.emit('exit', 137);
  const [payload] = await stopped;
  assert.equal(payload.phase, 'stopped');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shell.spawns.length, 2, 'no relaunch loop');
});

test('a plain backend crash is not mistaken for an out-of-memory kill', { timeout: 5000 }, async t => {
  const shell = await launchShell(t);
  const stopped = once(shell.events, 'setup-status');
  shell.backend.emit('exit', 1);
  const [payload] = await stopped;
  assert.equal(payload.phase, 'stopped');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shell.spawns.length, 1, 'a normal crash is not retried automatically');
});

test('system-status-read reports memory status and safeModeRecovered after an OOM relaunch', { timeout: 5000 }, async t => {
  const shell = await launchShell(t);
  const initial = await shell.invoke('system-status-read');
  assert.equal(typeof initial.totalMemBytes, 'number');
  assert.equal(typeof initial.availableMemBytes, 'number');
  assert.equal(typeof initial.lowMemory, 'boolean');
  assert.equal(initial.safeModeRecovered, false);

  const relaunched = once(shell.events, 'ready');
  shell.backend.emit('exit', 137);
  await relaunched;
  const recovered = await shell.invoke('system-status-read');
  assert.equal(recovered.safeModeRecovered, true);
});

test('package.json declares macOS 13 minimumSystemVersion and uv.lock has no macOS 14+-only arm64 wheels', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.build.mac.minimumSystemVersion, '13.0');
  const lock = await readFile(new URL('../backend/uv.lock', import.meta.url), 'utf8');
  const packages = lock.split(/^\[\[package\]\]\s*$/m).slice(1);
  const incompatible = [];
  for (const block of packages) {
    const name = block.match(/^name = "([^"]+)"/m)?.[1];
    const ver = block.match(/^version = "([^"]+)"/m)?.[1];
    const armWheels = [...block.matchAll(/url = "[^"]*macosx_(\d+)_(\d+)_arm64\.whl"/g)].map(m => Number(m[1]));
    if (armWheels.length > 0 && Math.min(...armWheels) >= 14) {
      incompatible.push(`${name}==${ver}`);
    }
  }
  assert.deepEqual(incompatible, []);
});

test('desktop tees backend output to a rolling log and records crashes for export', async t => {
  const shell = await launchShell(t);
  const logsDir = join(shell.root, 'logs');
  // Python block-buffers stdout/stderr when they are pipes, so without this the last lines
  // before a SIGKILL (exactly the ones a crash report needs) would still sit in its buffer.
  assert.equal(shell.spawnOptions.env.PYTHONUNBUFFERED, '1');
  shell.backend.stderr.write('Traceback: Demucs on mps failed\n');
  shell.backend.stdout.write('[1/3] Demucs separating drums\n[1/3] done\n');
  // stdout closing before stderr must not close the shared log writer and drop stderr's tail.
  shell.backend.stdout.end();
  await new Promise(resolve => setImmediate(resolve));
  shell.backend.stderr.write('last gasp before exit\n');
  const stopped = once(shell.events, 'setup-status');
  // Not a signal: a plain crash still shows the "backend stopped" page (see the recovery test).
  shell.backend.emit('exit', 1);
  await stopped;
  await shell.diagnostics.flush();
  const backendLog = await readFile(join(logsDir, 'backend.log'), 'utf8');
  assert.match(backendLog, /Demucs on mps failed/);
  assert.match(backendLog, /\[1\/3\] Demucs separating drums/);
  assert.match(backendLog, /\[1\/3\] done/);
  assert.match(backendLog, /last gasp before exit/);
  const mainLog = await readFile(join(logsDir, 'main.log'), 'utf8');
  assert.match(mainLog, /\[event=backend-exit\].*code=1/);
  assert.match(mainLog, /\[event=boot\]/);
  // A plain crash carries no signal, so nothing may be dressed up as an out-of-memory kill.
  assert.doesNotMatch(mainLog, /signal=/);

  // Export is privileged: only the trusted workbench frame may write a bundle.
  const subframe = { sender: shell.window.webContents, senderFrame: { url: shell.window.webContents.getURL() } };
  await assert.rejects(shell.handlers.get('diagnostics-export')(subframe, {}), /Forbidden/);
  const destination = join(shell.root, 'support.md');
  const evilDestination = join(shell.root, 'should-not-exist.md');
  shell.electron.dialog.showSaveDialog.mock.mockImplementationOnce(async () => ({ canceled: false, filePath: destination }));
  const result = await shell.invoke('diagnostics-export', { destination: evilDestination });
  assert.equal(result.path, destination);
  assert.equal(shell.electron.dialog.showSaveDialog.mock.calls.length, 1);
  assert.ok(result.bytes > 0);
  const report = await readFile(destination, 'utf8');
  assert.match(report, /^## System\n/m);
  assert.match(report, /^## Library\n/m);
  assert.match(report, /^## Logs\n/m);
  assert.match(report, /^### logs\/backend\.log\n/m);
  assert.match(report, /^### logs\/main\.log\n/m);
  assert.match(report, /\| app version \| 0\.3\.0 \|/);
  assert.match(report, /\| adt available \| true \|/);
  // Runtime versions and the accelerator the backend actually has: what tells an MPS driver
  // crash apart from an out-of-memory kill on a Mac.
  assert.match(report, /\| python \| 3\.11\.9 \|/);
  assert.match(report, /\| torch \| 2\.4\.0 \|/);
  assert.match(report, /\| mps \| yes \|/);
  assert.match(report, /\| cuda \| no \|/);
  // The library table shows the interrupted job the way the user saw it.
  assert.match(report, /\| Fixture \| FAILED 25% — 分离鼓轨（Demucs） — interrupted \|/);
  // The per-process session token never leaves the machine in a report.
  assert.ok(!report.includes(shell.spawnOptions.env.DRUMAIO_SESSION));
});

test('renderer error forwarding is trusted-frame only and rate limited', async t => {
  const shell = await launchShell(t);
  const subframe = { sender: shell.window.webContents, senderFrame: { url: shell.window.webContents.getURL() } };
  const count = () => (readFileSync(join(shell.root, 'logs', 'main.log'), 'utf8').match(/\[renderer-error\]/g) || []).length;
  // Not a trusted frame: dropped silently (it is fire-and-forget, so nothing to reject).
  for (let i = 0; i < 20; i += 1) shell.ipc.emit('renderer-error', subframe, { message: `evil ${i}` });
  for (let i = 0; i < 500; i += 1) shell.ipc.emit('renderer-error', shell.trusted(), { message: `boom ${i}`, stack: 'Error: boom' });
  // Wait for the queued writes to actually reach disk rather than sleeping a guessed interval.
  await shell.diagnostics.flush();
  const text = readFileSync(join(shell.root, 'logs', 'main.log'), 'utf8');
  const seen = count();
  assert.ok(seen > 0 && seen <= 120, `renderer errors should be rate limited, got ${seen}`);
  assert.match(text, /rate limit reached/);
  assert.doesNotMatch(text, /evil/);
});

test('a duplicate desktop instance exits without creating a window', async t => {
  const shell = await launchShell(t, { singleInstance: false });
  assert.equal(shell.app.quit.mock.callCount(), 1);
  assert.equal(shell.window, undefined);
});

test('desktop smoke mode waits for workbench readiness and writes its result to user data', async t => {
  const shell = await launchShell(t, { smoke: true });
  const report = JSON.parse(await readFile(join(shell.root, 'smoke-passed.json'), 'utf8'));
  assert.equal(shell.window.options.show, false);
  assert.equal(report.spa, true);
  assert.equal(report.mcpRunning, true);
  assert.equal(report.uiOrigin, shell.window.webContents.getURL());
});
