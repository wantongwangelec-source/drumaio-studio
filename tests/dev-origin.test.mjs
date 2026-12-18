import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveDevConfig } = require('../desktop/dev-origin.cjs');

test('packaged builds always ignore DRUMAIO_DEV_URL and DRUMAIO_DEV_BACKEND_PORT', () => {
  const cfg = resolveDevConfig({
    isPackaged: true,
    env: { DRUMAIO_DEV_URL: 'http://127.0.0.1:5173', DRUMAIO_DEV_BACKEND_PORT: '18731' },
  });
  assert.deepEqual(cfg, { devOrigin: null, backendPort: null });
});

test('unpackaged dev mode accepts loopback dev URL and valid backend port', () => {
  const cfg = resolveDevConfig({
    isPackaged: false,
    env: { DRUMAIO_DEV_URL: 'http://127.0.0.1:5173/some/path', DRUMAIO_DEV_BACKEND_PORT: '18731' },
  });
  assert.deepEqual(cfg, { devOrigin: 'http://127.0.0.1:5173', backendPort: 18731 });
});

test('unpackaged dev mode rejects non-loopback or credentialed dev URLs', () => {
  assert.equal(
    resolveDevConfig({ isPackaged: false, env: { DRUMAIO_DEV_URL: 'https://evil.example.com' } }).devOrigin,
    null
  );
  assert.equal(
    resolveDevConfig({ isPackaged: false, env: { DRUMAIO_DEV_URL: 'http://user:pass@127.0.0.1:5173' } }).devOrigin,
    null
  );
  assert.equal(
    resolveDevConfig({ isPackaged: false, env: { DRUMAIO_DEV_BACKEND_PORT: '80' } }).backendPort,
    null
  );
});
