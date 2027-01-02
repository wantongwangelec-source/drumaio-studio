/**
 * State for the first-run loading page, kept free of the DOM so it can be unit tested.
 *
 * The page is deliberately small: one status strip (LED, status text, a thin progress line and the
 * percent) and one collapsible log pane (hidden until the heading is clicked). The four per-stage
 * percentages still arrive from the runtime; they drive the single overall number instead of being
 * shown as separate cards.
 */

import { formatSetupTemplate } from './setup-copy.mjs';

export const LOG_LIMIT = 60000;

const ERROR_PHASES = new Set(['failed', 'stopped', 'timeout']);

function formatTemplate(template, meta = {}, copy = {}, isZhHint) {
  const isZh = typeof isZhHint === 'boolean' ? isZhHint : /[\u3400-\u9fff]/.test(String(copy.failed || ''));
  return formatSetupTemplate(template, meta, isZh);
}

/** Newest text goes last; the oldest lines are dropped first when the cap is reached. */
export function appendLog(existing, chunk) {
  if (!chunk) return existing;
  const next = existing + chunk;
  return next.length > LOG_LIMIT ? next.slice(next.length - LOG_LIMIT) : next;
}

export function viewFor(status, copy, fallbackMode = 'launch') {
  const phase = status.phase || 'starting';
  const isError = ERROR_PHASES.has(phase);
  const mode =
    status.mode === 'setup' || phase === 'preparing' || phase === 'repairing' || isError
      ? 'setup'
      : status.mode === 'launch'
        ? 'launch'
        : fallbackMode;
  const base =
    status.reason === 'recovering'
      ? copy.recovering
      : status.reason === 'unsupported-macos' && copy.unsupportedMacOS
        ? formatTemplate(copy.unsupportedMacOS, status.meta, copy)
        : status.reason === 'wheel-platform-mismatch' && copy.wheelPlatformMismatch
          ? formatTemplate(copy.wheelPlatformMismatch, status.meta, copy)
          : mode === 'launch' && (phase === 'starting' || phase === 'opening')
            ? (copy.launchStatus || copy.opening)
            : (copy[phase] || copy.failed);
  const item = status.currentItem ? String(status.currentItem) : '';
  const pct = Math.max(0, Math.min(100, Number(status.overallPct ?? 0) || 0));
  return {
    mode,
    phase,
    reason: status.reason || undefined,
    meta: status.meta || undefined,
    memoryWarning: status.memoryWarning || undefined,
    status: item ? `${base} · ${item}` : base,
    pct,
    kind: isError ? 'error' : 'busy',
    retryVisible: isError,
  };
}

export const INITIAL_VIEW = Object.freeze({
  mode: 'launch',
  phase: 'starting',
  reason: undefined,
  meta: undefined,
  memoryWarning: undefined,
  status: '',
  pct: 0,
  kind: 'busy',
  retryVisible: false,
  log: '',
});

/**
 * Fold one `setup-status` message into the current view.
 *
 * A message may carry a phase (which resets progress to whatever it reports), or only progress /
 * log output (which must keep the current phase). Overall progress never goes backwards while the
 * same attempt is running, so a late out-of-order percentage cannot make the bar jump back.
 */
export function applyStatus(view, message, copy) {
  let next = { ...view };
  if (message.log) next.log = appendLog(next.log, message.log);
  if (message.error) next.log = appendLog(next.log, `\n${message.error}`);

  const isRetry = message.phase === 'retrying';
  const sameAttempt = message.phase === view.phase || !message.phase;
  const incoming = viewFor(message, copy, view.mode || 'launch');

  if (isRetry) {
    // A new attempt starts from scratch: progress, error state and the log of the failed run.
    next = {
      ...INITIAL_VIEW,
      mode: incoming.mode,
      phase: 'retrying',
      reason: incoming.reason,
      meta: incoming.meta,
      memoryWarning: incoming.memoryWarning ?? view.memoryWarning,
      status: incoming.status,
      pct: incoming.pct,
    };
    return next;
  }

  next.mode = incoming.mode;
  next.phase = message.phase ? incoming.phase : view.phase;
  next.reason = message.phase ? incoming.reason : view.reason;
  next.meta = message.phase ? incoming.meta : view.meta;
  if (message.memoryWarning) next.memoryWarning = message.memoryWarning;
  next.status = message.phase ? incoming.status || view.status : view.status;
  next.kind = message.phase ? incoming.kind : view.kind;
  next.retryVisible = message.phase ? incoming.retryVisible : view.retryVisible;
  // Progress only moves forward within one attempt; a new phase may legitimately report its own value.
  next.pct = sameAttempt ? Math.max(view.pct, incoming.pct) : incoming.pct;
  return next;
}
