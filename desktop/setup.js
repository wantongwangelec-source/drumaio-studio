import { setupCopy, systemLanguage } from './setup-copy.mjs';
import { INITIAL_VIEW, applyStatus, viewFor } from './setup-view.mjs';

const setupRoot = document.getElementById('setupRoot');
const strip = document.getElementById('setupStrip');
const heading = document.getElementById('heading');
const status = document.getElementById('status');
const launchFill = document.getElementById('launchFill');
const launchStatus = document.getElementById('launchStatus');
const retry = document.getElementById('retry');
const logWrap = document.getElementById('logWrap');
const log = document.getElementById('log');
const totalFill = document.getElementById('totalFill');
const totalPct = document.getElementById('totalPct');
const totalBar = document.getElementById('totalBar');

let language = systemLanguage([], navigator.language);
let copy = setupCopy(language);
let view = { ...INITIAL_VIEW, status: copy.launchStatus };
let logOpen = false;

function setLogOpen(open) {
  logOpen = Boolean(open);
  if (logWrap) logWrap.hidden = !logOpen;
  if (heading) heading.setAttribute('aria-expanded', String(logOpen));
  if (logOpen && log) log.scrollTop = log.scrollHeight;
}

function render() {
  const mode = view.mode || 'launch';
  if (setupRoot) setupRoot.dataset.mode = mode;
  heading.textContent = mode === 'launch' ? 'Drumaio Studio' : copy.heading;
  strip.dataset.kind = view.kind;
  status.textContent = view.status;
  retry.hidden = !view.retryVisible;

  const pct = Math.max(0, Math.min(100, Math.round(view.pct)));
  totalFill.style.width = `${pct}%`;
  totalPct.textContent = `${pct}%`;
  totalBar.setAttribute('aria-valuenow', String(pct));
  if (launchFill) launchFill.style.width = `${pct}%`;
  if (launchStatus) launchStatus.textContent = view.status;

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
  heading.textContent = view.mode === 'launch' ? 'Drumaio Studio' : copy.heading;
  document.getElementById('description').textContent = copy.description;
  log.setAttribute('aria-label', copy.logs);
  totalBar.setAttribute('aria-label', copy.totalProgress);
  retry.textContent = copy.retry;
  view.status = viewFor({ phase: view.phase, mode: view.mode, overallPct: view.pct }, copy, view.mode).status;
}

window.drumaio.onSetupStatus(receive);
let preferredLang = '';
try {
  const prefs = await window.drumaio.readPreferences?.();
  if (prefs && typeof prefs.language === 'string' && prefs.language !== 'system') {
    preferredLang = prefs.language;
  }
} catch {}
try {
  const sysLang = await window.drumaio.getSystemLanguage();
  language = systemLanguage([preferredLang || sysLang], navigator.language);
  copy = setupCopy(language);
} catch {
  language = systemLanguage([preferredLang], navigator.language);
  copy = setupCopy(language);
}

applyCopy();
setLogOpen(false);
setupRoot.hidden = false;
render();

heading.onclick = () => {
  setLogOpen(!logOpen);
};
heading.onkeydown = (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    setLogOpen(!logOpen);
  }
};

retry.onclick = () => {
  window.drumaio.retrySetup();
};
