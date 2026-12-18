import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';

const require = createRequire(import.meta.url);
// The launcher destructures `spawn` when it is loaded, so the property has to be replaced on the
// builtin module *before* the launcher is required. Each test installs its fake, loads a fresh
// copy of the launcher, and restores both afterwards.
const childProcess = require('node:child_process');
const launcherPath = require.resolve('../desktop/update-launcher.cjs');

function withFakedSpawn(fake, run) {
  const originalSpawn = childProcess.spawn;
  const originalLauncher = require.cache[launcherPath];
  childProcess.spawn = fake;
  delete require.cache[launcherPath];
  return Promise.resolve().then(() => run(require(launcherPath).launchMacHelper)).finally(() => {
    childProcess.spawn = originalSpawn;
    if (originalLauncher) require.cache[launcherPath] = originalLauncher; else delete require.cache[launcherPath];
  });
}

function fakeShell(onSpawn) {
  return (command, args, options) => {
    const child = new EventEmitter();
    child.unref = () => {};
    child.kill = () => true;
    process.nextTick(() => { child.emit('spawn'); onSpawn(); });
    return child;
  };
}

async function withTemp(prefix, run) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    // The launcher makes the helper owner-executable before running it, so it must already exist.
    await writeFile(join(dir, 'helper.sh'), '#!/bin/sh\n');
    return await run(dir);
  } finally { await rm(dir, {recursive: true, force: true}); }
}

function job(dir, extra = {}) {
  return {target: '/Applications/Drumaio Studio.app', candidate: join(dir, 'candidate.zip'), backup: '/Applications/.drumaio-backup.app',
    status: join(dir, 'status.json'), nonce: 'nonce-1', version: '0.3.0', size: 123456, sha256: 'ab'.repeat(32), parentPid: 777, ...extra};
}

test('macOS helper is launched with the full install contract and handed off only once it is waiting', async () => {
  let launched;
  await withTemp('drumaio-mac-launch-', async dir => withFakedSpawn((command, args, options) => {
    launched = {command, args, options};
    return fakeShell(async () => {
      // A real helper writes this once it holds the candidate and awaits the parent's exit.
      await writeFile(join(dir, 'status.json'), JSON.stringify({nonce: 'nonce-1', status: 'waiting', helperPid: 4242}));
    })(command, args, options);
  }, async launchMacHelper => {
    const ready = await launchMacHelper({root: dir, helper: join(dir, 'helper.sh'), job: job(dir), timeout: 2000});
    // The parent only continues once the helper has announced itself, and can still stop it.
    assert.equal(ready.pid, 4242);
    assert.equal(typeof ready.kill, 'function');

    assert.equal(launched.command, '/bin/sh');
    assert.deepEqual(launched.args, [join(dir, 'helper.sh'),
      '--target', '/Applications/Drumaio Studio.app', '--candidate', join(dir, 'candidate.zip'),
      '--backup', '/Applications/.drumaio-backup.app', '--status', join(dir, 'status.json'), '--nonce', 'nonce-1',
      '--version', '0.3.0', '--size', '123456', '--sha256', 'ab'.repeat(32), '--parent-pid', '777']);
    assert.equal(launched.options.cwd, dir);
    assert.equal(launched.options.detached, true);
    // Its output goes to a private diagnostic log rather than the app's console.
    assert.ok(launched.options.stdio[1] > 0);
    assert.equal(await readFile(join(dir, 'launch-nonce-1.log'), 'utf8'), '');
  }));
});

test('a macOS helper that never reports readiness times out instead of letting the parent quit', async () => {
  await withTemp('drumaio-mac-stall-', dir => withFakedSpawn(fakeShell(() => {}), async launchMacHelper => {
    await assert.rejects(launchMacHelper({root: dir, helper: join(dir, 'helper.sh'), job: job(dir), timeout: 150}), /readiness timed out/);
  }));
});

test('a macOS helper that dies before readiness fails loudly with its exit code', async () => {
  await withTemp('drumaio-mac-die-', dir => withFakedSpawn(() => {
    const child = new EventEmitter();
    child.unref = () => {};
    child.kill = () => true;
    // A real child cannot exit in the same tick it is spawned in: its exit arrives on a later
    // turn of the event loop, which is when the launcher has its exit listener in place.
    process.nextTick(() => child.emit('spawn'));
    setTimeout(() => child.emit('exit', 3), 20);
    return child;
  }, async launchMacHelper => {
    await assert.rejects(launchMacHelper({root: dir, helper: join(dir, 'helper.sh'), job: job(dir), timeout: 2000}), /exited before readiness \(3\)/);
  }));
});

test('a macOS helper that reports an error while preparing surfaces its message', async () => {
  await withTemp('drumaio-mac-err-', dir => withFakedSpawn(fakeShell(async () => {
    await writeFile(join(dir, 'status.json'), JSON.stringify({nonce: 'nonce-1', status: 'error', message: 'candidate digest mismatch'}));
  }), async launchMacHelper => {
    await assert.rejects(launchMacHelper({root: dir, helper: join(dir, 'helper.sh'), job: job(dir), timeout: 2000}), /candidate digest mismatch/);
  }));
});
