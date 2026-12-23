import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDiagnostics } = require('../desktop/diagnostics.cjs');

async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'drumaio-diag-test-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  return dataRoot;
}

test('log writer appends timestamped lines, caps size and rotates old copies', async t => {
  const dataRoot = await fixture(t);
  const diag = createDiagnostics({ dataRoot, app: { getVersion: () => '0.5.4' }, maxLogBytes: 2048 });
  const log = diag.log('backend');
  const writes = [];
  for (let i = 0; i < 40; i += 1) writes.push(log.write(`line ${i} ${'x'.repeat(80)}\n`));
  await Promise.all(writes);
  await log.flush();
  const current = await readFile(join(dataRoot, 'logs', 'backend.log'), 'utf8');
  assert.ok(current.length <= 2048 * 1.5, `current log should stay near the cap, got ${current.length}`);
  assert.ok((await readFile(join(dataRoot, 'logs', 'backend.log.1'), 'utf8')).length > 0, 'rotated copy exists');
  const names = (await readdir(join(dataRoot, 'logs'))).sort();
  assert.ok(names.every(name => /^backend\.log(\.\d+)?$/.test(name)), `unexpected files: ${names}`);
  assert.match(current, /^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] line \d+/);
});

test('export writes a single readable markdown report without secrets or media', async t => {
  const dataRoot = await fixture(t);
  await mkdir(join(dataRoot, 'logs'), { recursive: true });
  await writeFile(join(dataRoot, 'logs', 'backend.log'), '[t] Demucs separating drums\n');
  await writeFile(join(dataRoot, 'logs', 'backend.log.1'), '[t] older run\n');
  await writeFile(join(dataRoot, 'logs', 'main.log'), '[event=boot] ok\n');
  await writeFile(join(dataRoot, 'ai-settings.json'), JSON.stringify({ endpoint: 'https://x', encryptedKey: 'c2VjcmV0' }));
  await mkdir(join(dataRoot, 'music', 'Song'), { recursive: true });
  await writeFile(join(dataRoot, 'music', 'Song', 'Song.audio.mp3'), 'ID3-not-really-an-mp3');
  await writeFile(join(dataRoot, 'music', 'Song', 'job_state.json'), JSON.stringify({ stage: '分离鼓轨（Demucs）', pct: 25 }));
  const diag = createDiagnostics({
    dataRoot,
    app: { getVersion: () => '0.5.4', isPackaged: true },
    platform: 'darwin', arch: 'arm64', nodeVersion: 'v22.0.0', electron: '38.0.0',
    release: () => 'Darwin Kernel Version 24.1.0',
    library: async () => [{ name: 'Song', hasAudio: true, processed: false, job: { stage: '分离鼓轨（Demucs）', pct: 25, error: 'interrupted' } }],
  });
  const out = join(dataRoot, 'drumaio-diagnostics.md');
  const result = await diag.exportBundle({ destination: out });
  assert.equal(result.path, out);

  const text = await readFile(out, 'utf8');
  assert.match(text, /^# Drumaio Studio diagnostics\n/, 'starts with a title');
  assert.match(text, /^## System\n/m);
  assert.match(text, /^## Library\n/m);
  assert.match(text, /^### logs\/backend\.log\.1\n/m, 'oldest rotated copy comes first');
  assert.match(text, /^### logs\/backend\.log\n/m);
  assert.match(text, /^### logs\/main\.log\n/m);
  const older = text.indexOf('### logs/backend.log.1\n');
  const newer = text.indexOf('\n### logs/backend.log\n');
  assert.ok(older > 0 && newer > older, 'chronological order: rotated copy first, live log after');
  assert.match(text, /\| app version \| 0\.5\.4 \|/);
  assert.match(text, /\| platform \| darwin arm64 \|/);
  assert.doesNotMatch(text, /\| python /, 'unknown optional rows are omitted');
  assert.match(text, /\| Song \| /);
  assert.match(text, /25%/);
  assert.match(text, /Demucs separating drums/);
  // Nothing from outside logs/ + the two generated summaries ever enters the report.
  assert.doesNotMatch(text, /c2VjcmV0|ID3-not-really/);
});

test('log bodies are fenced so backticks or fences inside backend output cannot break the page', async t => {
  const dataRoot = await fixture(t);
  await mkdir(join(dataRoot, 'logs'), { recursive: true });
  // A Python traceback that happens to print markdown-looking content.
  await writeFile(join(dataRoot, 'logs', 'backend.log'), 'info `tick`\n```js\nconsole.log("x")\n```\n````\n');
  const diag = createDiagnostics({ dataRoot, app: { getVersion: () => '0.5.4' }, library: async () => [] });
  const out = join(dataRoot, 'drumaio-diagnostics.md');
  await diag.exportBundle({ destination: out });
  const text = await readFile(out, 'utf8');
  const body = text.slice(text.indexOf('### logs/backend.log'));
  // The fence carries a `text` language tag; it must be longer than any backtick run in the log.
  const fence = body.match(/\n(`{3,})text\n/);
  assert.ok(fence, 'a fence opens the log body');
  assert.ok(fence[1].length > 4, 'fence is longer than any backtick run inside the log');
  const inner = body.slice(fence.index + fence[0].length);
  const closing = inner.indexOf(`\n${fence[1]}\n`);
  assert.ok(closing > 0, 'fence is closed');
  assert.match(inner.slice(0, closing), /````/, 'the four-backtick line is kept verbatim inside the fence');
});

test('a song name containing markdown table syntax cannot break the library table', async t => {
  const dataRoot = await fixture(t);
  await mkdir(join(dataRoot, 'logs'), { recursive: true });
  const diag = createDiagnostics({
    dataRoot,
    app: { getVersion: () => '0.5.4' },
    library: async () => [{ name: 'A|B\n\n# fake heading', hasAudio: true, processed: false, job: { stage: 'x | y', pct: 25, error: 'boom | pipe\nnewline' } }],
  });
  const out = join(dataRoot, 'drumaio-diagnostics.md');
  await diag.exportBundle({ destination: out });
  const text = await readFile(out, 'utf8');
  const start = text.indexOf('## Library');
  const end = text.indexOf('## Logs');
  assert.ok(start >= 0 && end > start, 'library section is followed by the logs section');
  const library = text.slice(start, end);
  const rows = library.split('\n').filter(line => line.startsWith('|'));
  // header + separator + exactly one data row
  assert.equal(rows.length, 3);
  // Newlines in user-controlled text were collapsed, so nothing can start a heading of its own
  // (`## Library` itself is the only heading line in this section).
  assert.equal(library.split('\n').filter(line => /^#{1,3} /.test(line)).length, 1);
  assert.ok(rows[2].includes('A\\|B'), 'pipe is escaped');
});

test('export redacts session tokens that leak into backend output', async t => {
  const dataRoot = await fixture(t);
  await mkdir(join(dataRoot, 'logs'), { recursive: true });
  await writeFile(join(dataRoot, 'logs', 'backend.log'), 'spawn DRUMAIO_SESSION=deadbeefdeadbeef\nAuthorization: Bearer abc123\n');
  const diag = createDiagnostics({
    dataRoot,
    app: { getVersion: () => '0.5.4' },
    secrets: ['deadbeefdeadbeef', 'abc123'],
    library: async () => [],
  });
  const out = join(dataRoot, 'drumaio-diagnostics.md');
  await diag.exportBundle({ destination: out });
  const text = await readFile(out, 'utf8');
  assert.doesNotMatch(text, /deadbeef|abc123/);
  assert.match(text, /\[redacted\]/);
});

test('renderer errors are rate limited and bounded before they reach the log', async t => {
  const dataRoot = await fixture(t);
  let fakeNow = 1_000_000;
  const diag = createDiagnostics({ dataRoot, app: { getVersion: () => '0.5.4' }, maxLogBytes: 1 << 20, now: () => fakeNow });
  for (let i = 0; i < 300; i += 1) diag.logRendererError({ message: `boom ${i}`, stack: 'Error: boom\n    at x' });
  // Advance past the 60s window and emit one more error: dropped count should be summarized and reset.
  fakeNow += 61_000;
  diag.logRendererError({ message: 'after window', stack: 'Error: after' });
  fakeNow += 61_000;
  diag.logRendererError({ message: 'next clean window', stack: 'Error: clean' });
  await diag.log('main').flush();
  const text = await readFile(join(dataRoot, 'logs', 'main.log'), 'utf8');
  const count = (text.match(/renderer-error/g) || []).length;
  assert.ok(count <= 120, `renderer errors should be rate limited, got ${count}`);
  assert.match(text, /dropped 240 renderer error/);
  assert.match(text, /after window/);
  assert.match(text, /next clean window/);
  assert.equal((text.match(/dropped 240 renderer error/g) || []).length, 1, 'dropped counter resets after reporting');
});

test('system info reports capabilities without touching the network', async t => {
  const dataRoot = await fixture(t);
  const diag = createDiagnostics({
    dataRoot,
    app: { getVersion: () => '0.5.4' },
    platform: 'win32', arch: 'x64',
    runtimeInfo: async () => ({ python: '3.11.9', torch: '2.4.0', mps: false, cuda: false }),
  });
  const info = await diag.systemInfo();
  assert.match(info, /\| python \| 3\.11\.9 \|/);
  assert.match(info, /\| torch \| 2\.4\.0 \|/);
  assert.match(info, /\| mps \| false \|/);
});

test('the pipe target splits chunked child output into stamped lines and never throws into the pipe', async t => {
  const dataRoot = await fixture(t);
  const diag = createDiagnostics({ dataRoot, app: { getVersion: () => '0.5.4' } });
  const log = diag.log('backend');
  const target = log.stream();
  // A child process never delivers whole lines: "Tra", "ceback...\n[1/3] Dem", "ucs\n".
  target.write('Tra');
  target.write('ceback: boom\n[1/3] Dem');
  target.write('ucs\n');
  await new Promise(resolve => target.end(resolve));
  await log.flush();
  const text = await readFile(join(dataRoot, 'logs', 'backend.log'), 'utf8');
  const lines = text.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[[^\]]+\] Traceback: boom$/);
  assert.match(lines[1], /^\[[^\]]+\] \[1\/3\] Demucs$/);
});
