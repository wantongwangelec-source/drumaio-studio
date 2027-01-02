import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAgentRuntime } = require('../desktop/agent-runtime.cjs');

/** `reply(body, n)` returns an assistant message, or `{ status, error, headers }`. */
async function run(reply, callTool = async () => ({ ok: true }), { onStart } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      const out = reply(body, requests.length);
      res.writeHead(out.status || 200, { 'Content-Type': 'application/json', ...out.headers });
      res.end(JSON.stringify(out.status ? { error: { message: out.error } } : { choices: [{ message: out }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const events = [];
  const runtime = createAgentRuntime({
    agentSettings: { readInternal: async () => ({ provider: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'm', key: '', activeSkills: [] }) },
    toolRegistry: { listTools: () => [{ name: 'check_score', description: '', inputSchema: {} }, { name: 'get_job_status', description: '', inputSchema: {} }], callTool },
    emitEvent: (e) => { events.push(e); onStart?.(e, runtime); },
    retryBaseMs: 1,
  });
  try {
    const result = await runtime.sendMessage({ text: 'go', history: [] }).catch((error) => ({ error }));
    return { requests, events, result };
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
}
const call = (name, args = {}, id = 'c') => ({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const say = (content) => ({ role: 'assistant', content });
const text = (events) => events.filter((e) => e.type === 'assistant-message').at(-1)?.text;

test('a long transcription is not cut off by a round limit', async () => {
  const { requests, events } = await run((_b, n) => (n <= 60 ? call('check_score', { startBar: n }) : say('done')));
  assert.equal(requests.length, 61);
  assert.equal(text(events), 'done');
});

test('an unproductive loop gets a hint, then a written summary instead of an error', async () => {
  const { requests, events } = await run((b) => (b.tool_choice !== 'none' ? call('check_score', { same: 1 }) : say('stuck on bar 4')));
  assert.equal(text(events), 'stuck on bar 4');
  assert.ok(requests.length < 15);
  assert.ok(requests.some((r) => r.messages.some((m) => m.role === 'user' && /same result/i.test(String(m.content)))));
  assert.equal(events.some((e) => e.type === 'error'), false);
});

test('waiting for a background job is not a loop', async () => {
  const { events } = await run((_b, n) => (n <= 30 ? call('get_job_status', { name: 'x' }) : say('ready')), async () => ({ pct: 40 }));
  assert.equal(text(events), 'ready');
});

const excerpt = async () => ({ __mcpContent: [{ type: 'text', text: 'clip' }, { type: 'audio', data: 'QUJD', mimeType: 'audio/mpeg' }] });
const hasAudio = (b) => b.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'input_audio'));

test('audio clips reach models that can hear them', async () => {
  const { requests } = await run((_b, n) => (n === 1 ? call('check_score') : say('heard')), excerpt);
  const block = requests[1].messages.at(-1).content.find((c) => c.type === 'input_audio');
  assert.deepEqual(block.input_audio, { data: 'QUJD', format: 'mp3' });
});

test('a model without audio is told so once and keeps working', async () => {
  let rejected = 0;
  const { requests, events } = await run((b, n) => {
    if (hasAudio(b)) { rejected++; return { status: 404, error: 'No endpoints found that support input audio' }; }
    return n <= 5 ? call('check_score', { n }) : say('ok');
  }, excerpt);
  assert.equal(text(events), 'ok');
  assert.equal(rejected, 1);
  assert.match(JSON.stringify(requests.at(-1).messages), /cannot hear audio/);
});

test('an unrelated 400 error does not silently strip audio or disable audio for the run', async () => {
  const { requests, events } = await run((b) => {
    if (hasAudio(b)) return { status: 400, error: 'Invalid tool parameter: barIndex must be integer' };
    return call('check_score');
  }, excerpt);
  assert.equal(requests.length, 2);
  assert.ok(events.some((e) => e.type === 'error' && /barIndex/.test(e.error)));
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages), /cannot hear audio/);
});

test('temporary failures are retried and permanent ones are not', async () => {
  const ok = await run((_b, n) => (n < 3 ? { status: n === 1 ? 429 : 503, error: 'busy' } : say('fine')));
  assert.equal(text(ok.events), 'fine');
  const bad = await run(() => ({ status: 401, error: 'bad key' }));
  assert.equal(bad.requests.length, 1);
  assert.ok(bad.events.some((e) => e.type === 'error' && /401/.test(e.error)));
});

test('a full context drops old tool output, keeps recent work and continues', async () => {
  const big = 'x'.repeat(5000);
  let refused = 0;
  const { requests, events } = await run((b, n) => {
    if (JSON.stringify(b.messages).length > 60000) { refused++; return { status: 400, error: 'maximum context length exceeded' }; }
    return n <= 30 ? call('check_score', { n }) : say('finished');
  }, async (_n, a) => ({ n: a.n, big }));
  assert.equal(text(events), 'finished');
  assert.ok(refused >= 1);
  const last = requests.at(-1).messages;
  assert.match(last.find((m) => m.role === 'tool').content, /omitted/);
  assert.ok(last.filter((m) => m.role === 'tool').at(-1).content.includes(big));
  assert.equal(last.find((m) => m.role === 'user').content, 'go');
});

test('stop ends a run that is waiting to retry', async () => {
  const started = Date.now();
  const { events } = await run(() => ({ status: 429, error: 'busy', headers: { 'Retry-After': '30' } }), undefined, {
    onStart: (e, runtime) => { if (e.status === 'retrying') runtime.cancelRun(e.runId); },
  });
  assert.ok(Date.now() - started < 5000);
  assert.ok(events.some((e) => e.type === 'done' || e.type === 'error'));
});

test('Windows batch shims get shorter instructions instead of failing on the command length limit', async () => {
  const { buildSystemPrompt, buildCliSpawnSpec, planCliSpawn, resolvePresetArgs } = require('../desktop/agent-runtime.cjs');
  const skills = { readSkill: async (id) => ({ name: id, content: 'Long skill text. '.repeat(400) }) };
  const full = await buildSystemPrompt(['groove'], skills);
  const compact = await buildSystemPrompt(['groove'], skills, { compact: true });
  const entry = { command: 'C:\\Program Files\\Drumaio Studio\\node.exe', args: ['C:\\Program Files\\Drumaio Studio\\resources\\mcp-stdio.cjs'], env: { DRUMAIO_MCP_URL: 'http://127.0.0.1:43221/mcp', DRUMAIO_MCP_TOKEN: 'x'.repeat(64) } };
  const levelText = '请对工作台里打开的《Faint》做第三层校对：逐处还原录音。'.repeat(6);
  const makeArgs = (preset) => (systemPrompt) => resolvePresetArgs(preset, '', levelText, 'C:\\mcp.json', { systemPrompt, mcpServerEntry: entry });
  const windows = { platform: 'win32', env: { ComSpec: 'cmd.exe' } };
  for (const preset of ['codex', 'gemini', 'opencode', 'qwen', 'kimi']) {
    const args = makeArgs(preset);
    assert.ok(buildCliSpawnSpec('C:\\npm\\cli.cmd', args(full), windows).args.join(' ').length > 8191, preset);
    const spec = planCliSpawn('C:\\npm\\cli.cmd', args, [full, compact], windows);
    assert.ok([spec.command, ...spec.args].join(' ').length < 8191, preset);
    assert.match(spec.args.join(' '), /edit_score_notes/);
    // Every other launcher keeps the full text.
    assert.deepEqual(planCliSpawn('/usr/bin/cli', args, [full, compact], { platform: 'linux', env: {} }).args, args(full));
    assert.deepEqual(planCliSpawn('C:\\npm\\cli.exe', args, [full, compact], windows).args, args(full));
  }
  assert.match(compact, /read_skill/);
  assert.match(compact, /edit_score_notes/);
  assert.match(compact, /groove/);
  assert.throws(() => planCliSpawn('C:\\npm\\cli.cmd', () => ['x'.repeat(9000)], [full, compact], windows), /too long.*太长/s);
});

test('buildSystemPrompt stays concise in minimal mode and appends active skills when enabled', async () => {
  const { buildSystemPrompt } = require('../desktop/agent-runtime.cjs');
  const apiPrompt = await buildSystemPrompt([], { readSkill: async () => null }, { mode: 'openai-compatible' });
  const cliPrompt = await buildSystemPrompt([], { readSkill: async () => null }, { mode: 'local-cli' });
  for (const prompt of [apiPrompt, cliPrompt]) {
    assert.ok(prompt.length < 2500, `Expected ultra-concise minimal prompt, got ${prompt.length}`);
    assert.match(prompt, /minimal mode/i);
    assert.match(prompt, /edit_score_notes/);
    assert.match(prompt, /edit_score_structure/);
    assert.match(prompt, /manage_score_history/);
    assert.match(prompt, /align_song_tempo/);
    assert.match(prompt, /millisecond|timestamps/i);
    assert.doesNotMatch(prompt, /drum-transcription-method/);
  }
  const activePrompt = await buildSystemPrompt(
    ['drum-score-review'],
    { readSkill: async (id) => ({ name: id, content: 'REVIEW_SKILL_ACTIVE' }) },
    { mode: 'openai-compatible' },
  );
  assert.match(activePrompt, /REVIEW_SKILL_ACTIVE/);
  assert.match(activePrompt, /secondary hints/i);
  const activeCompact = await buildSystemPrompt(['drum-score-review'], { readSkill: async () => null }, { compact: true });
  assert.match(activeCompact, /Active skills: drum-score-review/);
  const brokenSkillPrompt = await buildSystemPrompt(
    ['missing-skill'],
    { readSkill: async () => { throw new Error('boom'); } },
    { mode: 'local-cli' },
  );
  assert.match(brokenSkillPrompt, /secondary hints/i);
  assert.match(apiPrompt, /no filesystem or shell tools/i);
  assert.doesNotMatch(cliPrompt, /no filesystem or shell tools/i);
  assert.match(cliPrompt, /read-only/i);
  assert.match(apiPrompt, /get_pdf_pages/);
  assert.match(cliPrompt, /get_pdf_pages/);
});
