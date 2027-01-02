import { formatSetupTemplate, setupCopy, systemLanguage } from './setup-copy.mjs';
import { INITIAL_VIEW, applyStatus, viewFor } from './setup-view.mjs';

const setupRoot = document.getElementById('setupRoot');
const strip = document.getElementById('setupStrip');
const heading = document.getElementById('heading');
const status = document.getElementById('status');
const launchFill = document.getElementById('launchFill');
const launchStatus = document.getElementById('launchStatus');
const retry = document.getElementById('retry');
const exportLogs = document.getElementById('exportLogs');
const exportLogsStatus = document.getElementById('exportLogsStatus');
const logWrap = document.getElementById('logWrap');
const log = document.getElementById('log');
const totalFill = document.getElementById('totalFill');
const totalPct = document.getElementById('totalPct');
const totalBar = document.getElementById('totalBar');
const memoryNotice = document.getElementById('memoryNotice');
const memoryNoticeText = document.getElementById('memoryNoticeText');
const memoryNoticeDismiss = document.getElementById('memoryNoticeDismiss');

let language = systemLanguage([], navigator.language);
let copy = setupCopy(language);
let view = { ...INITIAL_VIEW, status: copy.launchStatus };
let logOpen = false;
let memoryNoticeDismissed = false;

function formatMemoryWarning(warning) {
  if (!warning || !warning.lowMemory) return '';
  const isZh = language === 'zh';
  if (warning.lowMemoryReason === 'low-total' && copy.lowMemoryTotal) {
    return formatSetupTemplate(copy.lowMemoryTotal, warning, isZh);
  }
  if (copy.lowMemoryAvailable) {
    return formatSetupTemplate(copy.lowMemoryAvailable, warning, isZh);
  }
  return '';
}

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
  // The crash page is exactly when a user needs to send us something; offer the bundle here too.
  if (exportLogs) exportLogs.hidden = !(view.retryVisible && exportLogsAvailable());

  const pct = Math.max(0, Math.min(100, Math.round(view.pct)));
  totalFill.style.width = `${pct}%`;
  totalPct.textContent = `${pct}%`;
  totalBar.setAttribute('aria-valuenow', String(pct));
  if (launchFill) launchFill.style.width = `${pct}%`;
  if (launchStatus) launchStatus.textContent = view.status;

  log.textContent = view.log;
  // Keep the newest line in view as output streams in.
  log.scrollTop = log.scrollHeight;

  if (memoryNotice && memoryNoticeText) {
    const warnText = !memoryNoticeDismissed && mode === 'setup' ? formatMemoryWarning(view.memoryWarning) : '';
    memoryNoticeText.textContent = warnText;
    memoryNotice.hidden = !warnText;
  }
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
  if (exportLogs) exportLogs.textContent = copy.exportLogs;
  if (memoryNoticeDismiss) memoryNoticeDismiss.setAttribute('aria-label', copy.dismissNotice || 'Dismiss');
  view.status = viewFor({ phase: view.phase, mode: view.mode, reason: view.reason, meta: view.meta, overallPct: view.pct }, copy, view.mode).status;
}

window.drumaio.onSetupStatus(receive);
const SETUP_THEMES = {
  Paper: { scheme: 'light', bg: '#F6F1E7', card: '#FFFCF5', bg2: '#ECE4D3', text: '#2C241B', sec: '#5A4E3E', dim: '#726452', border: '#D8CCB8', pri: '#B85C28', priH: '#9D4B1D', onPri: '#ffffff' },
  Sage: { scheme: 'light', bg: '#F1F6F3', card: '#FFFFFF', bg2: '#E0ECE5', text: '#182C26', sec: '#3E5A50', dim: '#547065', border: '#C1D5CB', pri: '#1F7A65', priH: '#176251', onPri: '#ffffff' },
  Mist: { scheme: 'light', bg: '#F3F3F8', card: '#FFFFFF', bg2: '#E5E5F1', text: '#222136', sec: '#4B4A66', dim: '#61607D', border: '#CCCBE0', pri: '#5452C9', priH: '#4341B2', onPri: '#ffffff' },
  Peach: { scheme: 'light', bg: '#F9F2F0', card: '#FFFFFF', bg2: '#F1E3DE', text: '#332227', sec: '#61464E', dim: '#785C64', border: '#E0C9C4', pri: '#C2455D', priH: '#A8354C', onPri: '#ffffff' },
  Dracula: { scheme: 'dark', bg: '#282a36', card: '#44475a', bg2: '#21222c', text: '#f8f8f2', sec: '#acb8dd', dim: '#8a94b0', border: '#434b62', pri: '#bd93f9', priH: '#ff79c6', onPri: '#0f172a', warn: '#f2f28c' },
  One: { scheme: 'dark', bg: '#282c34', card: '#21252b', bg2: '#1e2227', text: '#c6cedd', sec: '#8c96a8', dim: '#8e96a9', border: '#464b55', pri: '#61afef', priH: '#7aa6f2', onPri: '#0f172a', warn: '#d19a66' },
  Gruvbox: { scheme: 'dark', bg: '#282828', card: '#3c3836', bg2: '#1d2021', text: '#ebdbb2', sec: '#afa499', dim: '#9c9085', border: '#5c554d', pri: '#fe8019', priH: '#d65e0e', onPri: '#0f172a', warn: '#fabd2f' },
  Monokai: { scheme: 'dark', bg: '#272822', card: '#3e3d32', bg2: '#1e1f1a', text: '#f8f8f2', sec: '#aaaaa0', dim: '#95917b', border: '#5a584c', pri: '#a6e22e', priH: '#66d9ef', onPri: '#0f172a', warn: '#e6db74' },
  Campbell: { scheme: 'dark', bg: '#000000', card: '#1f1f1f', bg2: '#080808', text: '#cccccc', sec: '#a0a0a0', dim: '#767676', border: '#444444', pri: '#3a96dd', priH: '#5cb3ff', onPri: '#0f172a', warn: '#c19c00' },
  Solarized: { scheme: 'dark', bg: '#002b36', card: '#073642', bg2: '#001e26', text: '#a8bdc1', sec: '#8b9fa6', dim: '#7b949c', border: '#2e5159', pri: '#268bd2', priH: '#2aa198', onPri: '#0f172a', warn: '#c59500' },
  Nord: { scheme: 'dark', bg: '#2e3440', card: '#3b4252', bg2: '#242933', text: '#d8dee9', sec: '#a3be8c', dim: '#95a0b4', border: '#505969', pri: '#88c0d0', priH: '#8fbcbb', onPri: '#0f172a', warn: '#ebcb8b' },
  Night: { scheme: 'dark', bg: '#1a1b26', card: '#24283b', bg2: '#16161e', text: '#c0caf5', sec: '#a9b1d6', dim: '#7f86aa', border: '#414868', pri: '#7aa2f7', priH: '#7dcfff', onPri: '#0f172a', warn: '#e0af68' },
  Rose: { scheme: 'dark', bg: '#191724', card: '#26233a', bg2: '#131118', text: '#e0def4', sec: '#c4a7e7', dim: '#908caa', border: '#403d52', pri: '#c4a7e7', priH: '#9ccfd8', onPri: '#0f172a', warn: '#f6c177' },
  Yellow: { scheme: 'dark', bg: '#2b2620', card: '#3a332a', bg2: '#1f1b17', text: '#f2e6d4', sec: '#d4c4b0', dim: '#a89b8a', border: '#5a5044', pri: '#7fb3d5', priH: '#5dade2', onPri: '#0f172a', warn: '#f9d784' },
};

function applyTheme(themeName) {
  const t = SETUP_THEMES[themeName];
  if (!t) return;
  const r = document.documentElement.style;
  r.colorScheme = t.scheme;
  r.setProperty('--bg-color', t.bg);
  r.setProperty('--color-bg', t.bg);
  r.setProperty('--card-bg', t.card);
  r.setProperty('--color-bg-secondary', t.bg2);
  r.setProperty('--color-text', t.text);
  r.setProperty('--color-text-secondary', t.sec);
  r.setProperty('--color-text-dim', t.dim);
  r.setProperty('--color-border', t.border);
  r.setProperty('--color-primary', t.pri);
  r.setProperty('--color-primary-hover', t.priH);
  r.setProperty('--ui-on-primary', t.onPri);
  if (t.warn) {
    r.setProperty('--warning-text', t.warn);
    r.setProperty('--warning-bg', `color-mix(in srgb, ${t.warn} 12%, ${t.bg})`);
    r.setProperty('--warning-border', `color-mix(in srgb, ${t.warn} 35%, ${t.border})`);
  }
}

let preferredLang = '';
try {
  const prefs = await window.drumaio.readPreferences?.();
  if (prefs && typeof prefs.language === 'string' && prefs.language !== 'system') {
    preferredLang = prefs.language;
  }
  if (prefs && typeof prefs.theme === 'string') {
    applyTheme(prefs.theme);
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

if (memoryNoticeDismiss) {
  memoryNoticeDismiss.onclick = () => {
    memoryNoticeDismissed = true;
    if (memoryNotice) memoryNotice.hidden = true;
  };
}

function exportLogsAvailable() {
  return typeof window.drumaio.exportDiagnostics === 'function';
}

exportLogs.onclick = async () => {
  if (!exportLogsAvailable()) {
    exportLogsStatus.textContent = copy.exportLogsUnavailable;
    return;
  }
  exportLogs.disabled = true;
  exportLogsStatus.textContent = '';
  try {
    const result = await window.drumaio.exportDiagnostics();
    if (!result.canceled && result.path) exportLogsStatus.textContent = copy.exportLogsDone;
  } catch (error) {
    exportLogsStatus.textContent = copy.exportLogsFailed + (error && error.message ? error.message : String(error));
  } finally {
    exportLogs.disabled = false;
  }
};
