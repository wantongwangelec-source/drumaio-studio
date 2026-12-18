import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

test('vite.config.ts configures keep-alive /api proxy, optimizeDeps pre-bundling, warmup, and watch ignores', () => {
  const src = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.match(src, /keepAlive:\s*true/, 'Vite /api proxy should reuse loopback TCP sockets with keepAlive');
  assert.match(src, /agent:\s*\w+/, 'Vite /api proxy should attach the keep-alive http.Agent');
  assert.match(src, /optimizeDeps:\s*\{/, 'Vite should explicitly pre-bundle heavy dev dependencies');
  assert.match(src, /["']lucide-react["']/, 'optimizeDeps.include should pre-bundle lucide-react');
  assert.match(src, /["']vexflow["']/, 'optimizeDeps.include should pre-bundle vexflow');
  assert.match(src, /warmup:\s*\{/, 'Vite dev server should warm up core entry modules');
  assert.match(src, /watch:\s*\{[\s\S]*ignored:/, 'Vite file watcher should ignore backend/build/cache directories');
});
