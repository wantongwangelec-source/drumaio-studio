'use strict';
// Diagnostics: rolling on-disk logs + a single markdown report the user can send us when something
// goes wrong (readable as-is, pasteable into a chat, no unzip step). Everything here is
// deliberately dumb and never throws into the caller — logging must not be able to take the app down.
const { appendFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } = require('node:fs/promises');
const { Writable } = require('node:stream');
const { basename, join } = require('node:path');
const os = require('node:os');

const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;
const DEFAULT_LOG_COPIES = 3;
// A renderer bug can throw thousands of times a second; keep the main log readable.
const RENDERER_ERROR_WINDOW_MS = 60_000;
const RENDERER_ERROR_MAX_PER_WINDOW = 60;
const RENDERER_ERROR_MAX_STACK = 2000;

function timestamp() {
  // Second precision UTC, e.g. 2026-12-23T13:05:35Z — unambiguous about the zone.
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

async function exists(path) {
  try { await stat(path); return true; } catch { return false; }
}

/** A plain `mkdir -p` that tolerates concurrent callers (boot + retry). */
async function ensureDir(path) {
  await mkdir(path, { recursive: true });
}

/**
 * Create a log file handle that appends lines and rotates when the file grows past
 * `maxLogBytes`. The file is only kept as `.1`, `.2`, … up to `copies`.
 */
function createRotatingLog({ dir, name, maxLogBytes = DEFAULT_MAX_LOG_BYTES, copies = DEFAULT_LOG_COPIES }) {
  const path = join(dir, name);
  let chain = Promise.resolve();

  function rotateIfNeeded() {
    return (async () => {
      let size;
      try { size = (await stat(path)).size; } catch { return; }
      if (size < maxLogBytes) return;
      for (let i = copies - 1; i > 0; i -= 1) {
        const from = i === 1 ? path : `${path}.${i - 1}`;
        const to = `${path}.${i}`;
        if (await exists(from)) await rename(from, to).catch(() => {});
      }
      // The last copy is simply dropped by the shift above; make sure nothing older lingers.
      const overflow = `${path}.${copies}`;
      if (await exists(overflow)) await unlink(overflow).catch(() => {});
    })();
  }

  function serialize(task) {
    // Serialise writes so two fast chunks can't interleave half-lines or race the rotation.
    const run = chain.then(task, task);
    chain = run.catch(() => {});
    return run;
  }

  return {
    path,
    write(text) {
      const line = String(text ?? '');
      if (!line) return chain;
      const stamped = line
        .split('\n')
        .map(part => (part ? `[${timestamp()}] ${part}` : part))
        .join('\n');
      return serialize(async () => {
        await ensureDir(dir);
        await rotateIfNeeded();
        await appendFile(path, stamped.endsWith('\n') ? stamped : stamped + '\n').catch(() => {});
      });
    },
    /** A Writable for piping a child process's stdout/stderr; lines are stamped one by one. */
    stream() {
      const self = this;
      let pending = '';
      return new Writable({
        write(chunk, _enc, cb) {
          pending += chunk.toString();
          let idx;
          while ((idx = pending.indexOf('\n')) >= 0) {
            self.write(pending.slice(0, idx));
            pending = pending.slice(idx + 1);
          }
          cb();
        },
        final(cb) {
          if (pending.trim()) self.write(pending);
          pending = '';
          cb();
        },
      });
    },
    flush: () => chain,
  };
}

function redact(text, secrets) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join('[redacted]');
  }
  // Defensive: common credential shapes that a third-party tool might print.
  out = out.replace(/(authorization\s*[:=]\s*bearer\s+)[^\s]+/gi, '$1[redacted]');
  out = out.replace(/((?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]');
  return out;
}

function createDiagnostics({
  dataRoot,
  app,
  platform = process.platform,
  arch = process.arch,
  nodeVersion = process.versions.node,
  electron = process.versions.electron || '',
  release = () => os.release(),
  totalmem = () => os.totalmem(),
  freemem = () => os.freemem(),
  maxLogBytes = DEFAULT_MAX_LOG_BYTES,
  copies = DEFAULT_LOG_COPIES,
  secrets = [],
  runtimeInfo = null,
  library = null,
  now = () => Date.now(),
}) {
  const logsDir = join(dataRoot, 'logs');
  const logs = new Map();
  const rendererErrors = [];
  let rendererDropped = 0;

  function log(name) {
    const key = `${name}.log`;
    if (!logs.has(key)) {
      logs.set(key, createRotatingLog({ dir: logsDir, name: key, maxLogBytes, copies }));
    }
    return logs.get(key);
  }

  function record(event, fields = {}) {
    const detail = Object.entries(fields)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
      .join(' ');
    return log('main').write(`[event=${event}]${detail ? ' ' + detail : ''}`);
  }

  function logRendererError(error) {
    const current = now();
    while (rendererErrors.length && current - rendererErrors[0] > RENDERER_ERROR_WINDOW_MS) rendererErrors.shift();
    if (rendererErrors.length >= RENDERER_ERROR_MAX_PER_WINDOW) {
      rendererDropped += 1;
      // One summary line per window rather than one per error.
      if (rendererErrors.length === RENDERER_ERROR_MAX_PER_WINDOW) {
        rendererErrors.push(current);
        log('main').write(`[renderer-error] rate limit reached; further errors in this minute are counted only`);
      }
      return;
    }
    if (rendererDropped > 0) {
      const dropped = rendererDropped;
      rendererDropped = 0;
      log('main').write(`[renderer-error] dropped ${dropped} renderer error(s) in previous rate-limit window`);
    }
    rendererErrors.push(current);
    const message = String(error?.message ?? error ?? '').slice(0, 500);
    const stack = String(error?.stack ?? '').slice(0, RENDERER_ERROR_MAX_STACK);
    const where = error?.source ? ` ${error.source}:${error?.lineno ?? 0}:${error?.colno ?? 0}` : '';
    log('main').write(`[renderer-error]${where} ${message}\n${stack}`);
  }

  /** Key/value rows for the System table; `null`/`undefined` rows are dropped. */
  async function systemRows() {
    const cpus = os.cpus();
    const gb = bytes => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
    const rows = [
      ['generated', new Date().toISOString()],
      ['app version', app?.getVersion?.() ?? 'unknown'],
      ['packaged', Boolean(app?.isPackaged) ? 'yes' : 'no'],
      ['platform', `${platform} ${arch}`],
      ['os release', release()],
      ['electron', electron || 'n/a'],
      ['node', nodeVersion],
      ['memory', `total ${gb(totalmem())}, free ${gb(freemem())}`],
      ['cpu', `${cpus?.[0]?.model ?? 'unknown'} (${cpus?.length ?? '?'} cores)`],
      ['data dir', dataRoot],
    ];
    if (runtimeInfo) {
      try {
        for (const [key, value] of Object.entries((await runtimeInfo()) || {})) rows.push([key, value]);
      } catch (error) {
        rows.push(['runtime info', `unavailable (${error?.message ?? error})`]);
      }
    }
    return rows.filter(([, value]) => value !== undefined && value !== null && value !== '');
  }

  async function systemInfo() {
    const rows = await systemRows();
    return ['## System', '', ...table(['key', 'value'], rows), ''].join('\n');
  }

  async function librarySummary() {
    if (!library) return ['## Library', '', 'unavailable', ''].join('\n');
    let items;
    try {
      items = await library();
    } catch (error) {
      return ['## Library', '', `unavailable (${error?.message ?? error})`, ''].join('\n');
    }
    if (!Array.isArray(items)) return ['## Library', '', 'unavailable', ''].join('\n');
    const rows = items.map(item => {
      const job = item.job;
      const state = !job
        ? 'idle'
        : job.error
          ? `FAILED ${job.pct ?? 0}% — ${String(job.stage ?? '').replace(/\s+/g, ' ').trim()} — ${String(job.error ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)}`
          : (job.pct ?? 0) < 100
            ? `RUNNING ${job.pct ?? 0}% — ${String(job.stage ?? '').trim()}`
            : 'done';
      return [
        item.name,
        state,
        item.processed ? 'yes' : 'no',
        item.hasAudio ? 'yes' : 'no',
        item.hasVideo ? 'yes' : 'no',
        item.hasPdf ? 'yes' : 'no',
      ];
    });
    return ['## Library', '', `${items.length} item(s)`, '', ...table(['song', 'state', 'processed', 'audio', 'video', 'pdf'], rows), ''].join('\n');
  }

  async function listLogFiles() {
    if (!(await exists(logsDir))) return [];
    const names = (await readdir(logsDir)).filter(name => /\.log(\.\d+)?$/.test(name));
    // Oldest first: `backend.log.2`, `backend.log.1`, then the live `backend.log`.
    names.sort((a, b) => {
      const [baseA, copyA] = a.match(/^(.*\.log)(?:\.(\d+))?$/).slice(1);
      const [baseB, copyB] = b.match(/^(.*\.log)(?:\.(\d+))?$/).slice(1);
      return baseA === baseB ? Number(copyB ?? 0) - Number(copyA ?? 0) : baseA.localeCompare(baseB);
    });
    return names.map(name => join(logsDir, name));
  }

  /**
   * Write one markdown report to `destination`: a System table, a Library table, then every
   * `logs/*.log*` in chronological order. Only these generated files are read — never song
   * media, preferences or key material.
   */
  async function exportBundle({ destination }) {
    const parts = ['# Drumaio Studio diagnostics', ''];
    parts.push(await systemInfo());
    parts.push(await librarySummary());
    // Flush any log writes still queued so the report includes the latest lines.
    await flush();
    const files = await listLogFiles();
    parts.push('## Logs', '');
    if (!files.length) parts.push('No log files yet.', '');
    for (const file of files) {
      const text = redact(await readFile(file, 'utf8'), secrets);
      parts.push(`### logs/${mdText(basename(file))}`, '', fenced(text), '');
    }
    const report = parts.join('\n') + '\n';
    const tmp = `${destination}.tmp`;
    await writeFile(tmp, report, { mode: 0o600 });
    await rename(tmp, destination);
    return { path: destination, bytes: Buffer.byteLength(report) };
  }

  async function flush() {
    await Promise.all([...logs.values()].map(entry => entry.flush()));
  }

  return { log, record, logRendererError, systemInfo, librarySummary, exportBundle, flush, logsDir };
}

/** Escape markdown that would otherwise change how a table cell is rendered. */
function mdCell(value) {
  return mdText(value).replace(/\|/g, '\\|');
}

function mdText(value) {
  return String(value ?? '')
    .replace(/\r/g, '')
    .replace(/\n/g, ' ')
    .replace(/([\\`*_\[\]])/g, '\\$1');
}

/** A markdown table whose cells can't break out of their row. */
function table(headers, rows) {
  const line = cells => `| ${cells.map(mdCell).join(' | ')} |`;
  return [line(headers), `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(line)];
}

/**
 * Wrap `text` in a fenced code block. The fence is one backtick longer than the longest
 * backtick run inside, so log output that itself contains ``` cannot close it early.
 */
function fenced(text) {
  const longest = (String(text).match(/`+/g) || []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [fence + 'text', String(text).replace(/\n+$/, ''), fence].join('\n');
}

module.exports = { createDiagnostics, createRotatingLog, redact };
