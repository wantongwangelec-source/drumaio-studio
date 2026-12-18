import { setupCopy, systemLanguage } from './setup-copy.mjs';
import { INITIAL_VIEW, applyStatus } from './setup-view.mjs';

const strip = document.getElementById('setupStrip');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
const log = document.getElementById('log');
const totalFill = document.getElementById('totalFill');
const totalPct = document.getElementById('totalPct');
const totalBar = document.getElementById('totalBar');

let language = systemLanguage([], navigator.language);
let copy = setupCopy(language);
let view = { ...INITIAL_VIEW };

function render() {
  strip.dataset.kind = view.kind;
  status.textContent = view.status;
  retry.hidden = !view.retryVisible;

  const pct = Math.max(0, Math.min(100, Math.round(view.pct)));
  totalFill.style.width = `${pct}%`;
  totalPct.textContent = `${pct}%`;
  totalBar.setAttribute('aria-valuenow', String(pct));

  log.textContent = view.log;
  // Keep the newest line in view as output streams in.
  log.scrollTop = log.scrollHeight;
}

function receive(message) {
  if (!message) return;
  view = applyStatus(view, message, copy);
  render();
}

function applyCopy() {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  document.getElementById('heading').textContent = copy.heading;
  document.getElementById('description').textContent = copy.description;
  document.getElementById('logsLabel').textContent = copy.logs;
  totalBar.setAttribute('aria-label', copy.totalProgress);
  retry.textContent = copy.retry;
  view.status = copy[view.phase] || copy.failed;
}

window.drumaio.onSetupStatus(receive);
try {
  language = await window.drumaio.getSystemLanguage();
  copy = setupCopy(language);
} catch {}

applyCopy();
document.getElementById('setupRoot').hidden = false;
render();

retry.onclick = () => {
  window.drumaio.retrySetup();
};
