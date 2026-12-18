import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_PORTS, resolveDevDataDir, resolveDevPorts } from '../tools/dev-ports.mjs';
import { createDevSession, devSessionPlugin } from '../tools/dev-proxy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, '..', rel), 'utf8');

//
// Fixed local development ports and commands (`npm run dev:web` / `npm run dev:electron`).
//
test('package.json exposes one web command and one electron command on fixed ports', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['dev:web'], 'node tools/dev.mjs --web', 'web mode must not launch Electron');
  assert.equal(pkg.scripts['dev:electron'], 'node tools/dev.mjs --electron');
  assert.equal(pkg.scripts.dev, pkg.scripts['dev:electron'], 'bare `npm run dev` keeps opening the full client');
});

test('dev ports are fixed constants shared by tools/dev.mjs, vite.config.ts and the backend', () => {
  assert.deepEqual(DEV_PORTS, { vite: 5173, backend: 8731 });

  // Every place that needs a port takes it from the one table, so the proxy and the backend cannot drift.
  assert.match(read('vite.config.ts'), /from "\.\/tools\/dev-ports\.mjs"/, 'vite config uses the shared table');
  assert.match(read('vite.config.ts'), /port:\s*vitePort/);
  assert.match(read('vite.config.ts'), /http:\/\/127\.0\.0\.1:\$\{backendPort\}/);
  assert.match(read('tools/dev.mjs'), /from "\.\/dev-ports\.mjs"/, 'dev.mjs uses the shared table');
  assert.doesNotMatch(read('tools/dev.mjs'), /freePort|listen\(0/, 'ports are fixed, never "find a free one"');
  // The backend's own default (used when it is started on its own) is the same number.
  assert.match(read('scripts/omr_studio.py'), new RegExp(`os\\.environ\\.get\\("PORT",\\s*"${DEV_PORTS.backend}"\\)`));
});

test('dev-ports.mjs honours an explicit port from the environment and rejects unusable ones', () => {
  assert.deepEqual(resolveDevPorts({}), { vite: 5173, backend: 8731 });
  assert.deepEqual(resolveDevPorts({ DRUMAIO_DEV_VITE_PORT: '6001', DRUMAIO_DEV_BACKEND_PORT: '6002' }), {
    vite: 6001,
    backend: 6002,
  });
  // Out-of-range values fall back to the fixed port instead of producing an unusable config.
  assert.deepEqual(resolveDevPorts({ DRUMAIO_DEV_VITE_PORT: '80', DRUMAIO_DEV_BACKEND_PORT: 'nope' }), {
    vite: 5173,
    backend: 8731,
  });
});

test('resolveDevDataDir defaults to the packaged app userData directory and honors DRUMAIO_DATA_DIR', () => {
  assert.equal(
    resolveDevDataDir({ env: { DRUMAIO_DATA_DIR: 'D:\\custom-data' }, platform: 'win32', homeDir: 'C:\\Users\\demo' }),
    'D:\\custom-data',
  );
  assert.equal(
    resolveDevDataDir({ env: { DRUMAIO_DATA_DIR: '/var/tmp/drumaio-qa' }, platform: 'linux', homeDir: '/home/demo' }),
    '/var/tmp/drumaio-qa',
  );
  assert.equal(
    resolveDevDataDir({ env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' }, platform: 'win32', homeDir: 'C:\\Users\\demo' }),
    'C:\\Users\\demo\\AppData\\Roaming\\Drumaio Studio',
  );
  assert.equal(
    resolveDevDataDir({ env: {}, platform: 'darwin', homeDir: '/Users/demo' }),
    '/Users/demo/Library/Application Support/Drumaio Studio',
  );
  assert.equal(
    resolveDevDataDir({ env: { XDG_CONFIG_HOME: '/home/demo/.cfg' }, platform: 'linux', homeDir: '/home/demo' }),
    '/home/demo/.cfg/Drumaio Studio',
  );
  assert.equal(
    resolveDevDataDir({ env: {}, platform: 'linux', homeDir: '/home/demo' }),
    '/home/demo/.config/Drumaio Studio',
  );
});

//
// Web mode: a development-only session token, stamped onto /api by the Vite dev server so a plain
// browser tab can reach the local backend. Nothing here is reachable from a packaged build.
//
test('dev sessions are fresh 32-byte hex secrets', () => {
  const a = createDevSession();
  const b = createDevSession();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b, 'every run gets its own session');
});

test('the dev session plugin stamps /api requests and leaves every other path alone', () => {
  const token = createDevSession();
  const plugin = devSessionPlugin(token);
  assert.equal(plugin.name, 'drumaio-dev-session');

  const installed = [];
  plugin.configureServer({ middlewares: { use: (path, fn) => installed.push({ path, fn }) } });
  assert.equal(installed.length, 1);
  assert.equal(installed[0].path, '/api', 'scoped to /api only');

  const stamped = { headers: {}, originalUrl: '/api/songs' };
  installed[0].fn(stamped, {}, () => {});
  assert.equal(stamped.headers['x-drumaio-session'], token);

  // A header the page tried to set itself is replaced, never merged: the page cannot choose a token.
  const spoofed = { headers: { 'x-drumaio-session': 'attacker' } };
  installed[0].fn(spoofed, {}, () => {});
  assert.equal(spoofed.headers['x-drumaio-session'], token);
});

test('without a session the plugin installs nothing, so Electron mode keeps its own secret', () => {
  for (const session of [undefined, null, '', 'not-hex', 'abc123']) {
    const installed = [];
    devSessionPlugin(session).configureServer({ middlewares: { use: (path, fn) => installed.push({ path, fn }) } });
    assert.equal(installed.length, 0, `session ${JSON.stringify(session)} must not install a middleware`);
  }
});

test('web mode hands the same session to Vite and to the backend; electron mode hands it to neither', () => {
  const source = read('tools/dev.mjs');
  assert.match(source, /DRUMAIO_DEV_SESSION:\s*session/, 'Vite receives the session through the environment');
  assert.match(source, /DRUMAIO_SESSION:\s*session/, 'the backend must compare against the same session');
  // The session is minted inside the `mode === "web"` branch only, before Vite is started.
  const webBranch = source.search(/if \(mode === "web"\) \{\s*session = createDevSession\(\);/);
  const sessionAt = source.indexOf('session = createDevSession()');
  const viteSpawn = source.indexOf('const vite = spawn(');
  assert.ok(webBranch >= 0 && webBranch < sessionAt, 'session is minted inside the web branch');
  assert.ok(sessionAt < viteSpawn, 'session exists before Vite is spawned');
  assert.match(source, /"uv",\s*\["run", "--frozen", "--project", "backend", "python", "scripts\/omr_studio\.py"\]/);
  // Both web and electron dev modes share the packaged app's userData directory by default.
  assert.match(source, /resolveDevDataDir\(/);
  assert.match(source, /DRUMAIO_DATA_DIR:\s*dataDir/);
});
