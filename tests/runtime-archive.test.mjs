import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractRuntimeArchive } from '../tools/runtime-archive.mjs';

const zip = process.platform === 'win32';
const archiveName = zip ? 'uv-x86_64-pc-windows-msvc.zip' : 'uv-x86_64-unknown-linux-gnu.tar.gz';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'drumaio-archive-'));
  const src = join(root, 'src');
  const dest = join(root, 'dest');
  const archive = join(root, archiveName);
  await mkdir(join(src, 'payload'), { recursive: true });
  await writeFile(join(src, 'payload', zip ? 'uv.exe' : 'uv'), 'fake-uv');
  await writeFile(join(src, 'README.md'), 'readme');
  if (zip) {
    // 用 zip 格式打包（不依赖 PowerShell），模拟 uv 的 Windows 发行包
    execFileSync('tar', ['-a', '-cf', archive, '-C', src, '.']);
  } else {
    execFileSync('tar', ['-czf', archive, '-C', src, '.']);
  }
  return { root, dest, archive };
}

test('extracts the runtime archive into the destination with the system tar', async () => {
  const f = await fixture();
  await mkdir(f.dest, { recursive: true });
  extractRuntimeArchive(f.archive, f.dest);
  assert.equal(await readFile(join(f.dest, 'payload', zip ? 'uv.exe' : 'uv'), 'utf8'), 'fake-uv');
});

test('a missing or corrupt archive fails loudly instead of continuing silently', async () => {
  const root = await mkdtemp(join(tmpdir(), 'drumaio-archive-'));
  const bad = join(root, 'bad-archive');
  await writeFile(bad, 'this is not an archive');
  assert.throws(() => extractRuntimeArchive(bad, root));
});
