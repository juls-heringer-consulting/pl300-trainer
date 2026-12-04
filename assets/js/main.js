// App shell: data loading, hash router, top navigation, theme, keyboard and toasts.
import { loadData } from './data.js';
import { makeDemoProgress } from './demo.js';
import { GistSync, syncLabel } from './gistsync.js';
import { Store } from './store.js';
import { clear, fmtDuration, h } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderData } from './views/data.js';
import { activeMock, mockTimeLeft, renderMock } from './views/mock.js';
import { renderPractice } from './views/practice.js';
import { renderSkills } from './views/skills.js';
import { renderStats } from './views/stats.js';
import { renderTasks } from './views/tasks.js';
import { unlock } from './views/unlock.js';

const root = document.getElementById('app');
const THEME_KEY = 'pl300.theme';

const app = {
  data: null,
  store: null,
  sync: null, // GistSync: progress synced between your computers via a GitHub gist (Data page)
  rng: Math.random,
  onKey: null,
  focusAfter: null,
  scrollTo: null,
  intervals: [],
  navigate(hash) {
    if (location.hash === hash) app.render();
    else location.hash = hash;
  },
  setInterval(fn, ms) {
    app.intervals.push(window.setInterval(fn, ms));
  },
  toast(message, kind = 'info') {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = `toast toast-${kind}`;
    el.hidden = false;
    clearTimeout(app._toastTimer);
    app._toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? 9000 : 5000);
  },
  render,
};
window.pl300 = app; // handy for debugging in the browser console

function parseHash() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
  return [parts[0], parts.slice(1).join('/') || null];
}

const TITLES = { dashboard: 'Dashboard', stats: 'Statistics', practice: 'Practice', mock: 'Mock exam', skills: 'Skills', tasks: 'Tasks', data: 'Data' };
// Views that only display progress: re-rendered when progress from another computer arrives.
const PASSIVE_VIEWS = new Set(['dashboard', 'stats', 'skills', 'data']);

function render() {
  app.intervals.forEach((id) => clearInterval(id));
  app.intervals = [];
  app.onKey = null;
  const [name, sub] = parseHash();
  let view;
  try {
    switch (name) {
      case 'practice': view = renderPractice(app, sub); break;
      case 'mock': view = renderMock(app); break;
      case 'stats': view = renderStats(app); break;
      case 'skills': view = renderSkills(app, sub); break;
      case 'tasks': view = renderTasks(app, sub); break;
      case 'data': view = renderData(app); break;
      default: view = renderDashboard(app);
    }
  } catch (e) {
    console.error(e);
    view = h('div', { class: 'view' }, h('section', { class: 'card' }, h('h2', {}, 'Something went wrong'),
      h('p', { class: 'error' }, String(e?.message ?? e)), h('a', { href: '#/dashboard' }, 'Back to the dashboard')));
  }
  clear(root).append(view);
  for (const a of document.querySelectorAll('.mainnav a')) {
    if (a.dataset.route === (TITLES[name] ? name : 'dashboard')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = `${TITLES[name] ?? 'Dashboard'} · PL-300 Trainer`;
  if (app.focusAfter) {
    root.querySelector(app.focusAfter)?.focus({ preventScroll: true });
    app.focusAfter = null;
  }
  if (app.scrollTo) {
    root.querySelector(app.scrollTo)?.scrollIntoView({ block: 'start' });
    app.scrollTo = null;
  }
  updateMockPill();
  updateSyncPill();
}

function updateSyncPill() {
  const pill = document.getElementById('sync-pill');
  const label = syncLabel(app.sync);
  if (!label) { pill.hidden = true; return; }
  pill.hidden = false;
  pill.className = `sync-pill sync-${label.kind}`;
  pill.title = label.long;
  pill.textContent = label.short;
  for (const el of document.querySelectorAll('[data-sync-status]')) el.textContent = label.long;
}

function initSync() {
  if (!app.store.canSave) return; // demo mode or unreadable progress: never sync
  app.sync = new GistSync({
    store: app.store,
    storage: app.store.storage,
    onStatus: updateSyncPill,
    onPulled: () => {
      const [name] = parseHash();
      if (PASSIVE_VIEWS.has(name)) render();
    },
  });
  app.store.onSave = () => app.sync.schedule();
  window.addEventListener('online', () => { if (app.sync.connected) app.sync.syncNow(); });
  let lastSync = 0;
  document.addEventListener('visibilitychange', () => {
    if (!app.sync.connected) return;
    if (document.visibilityState === 'hidden') app.sync.flush(); // upload before the laptop is closed
    else if (Date.now() - lastSync > 30 * 1000) { lastSync = Date.now(); app.sync.syncNow(); }
  });
}

function updateMockPill() {
  const pill = document.getElementById('mock-pill');
  const state = app.store && activeMock(app);
  const [name] = parseHash();
  if (!state || name === 'mock') { pill.hidden = true; return; }
  pill.hidden = false;
  pill.textContent = `Mock running · ${fmtDuration(mockTimeLeft(state))} left`;
}

function initTheme() {
  const btn = document.getElementById('theme-btn');
  const label = () => {
    const t = document.documentElement.dataset.theme || 'auto';
    btn.textContent = `Theme: ${t[0].toUpperCase()}${t.slice(1)}`;
  };
  btn.addEventListener('click', () => {
    const order = ['auto', 'light', 'dark'];
    const cur = document.documentElement.dataset.theme || 'auto';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    if (next === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    try {
      if (next === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next);
    } catch { /* ignore */ }
    label();
  });
  label();
}

function safeStorage() {
  try {
    const s = window.localStorage;
    s.getItem('x');
    return s;
  } catch {
    return null;
  }
}

document.addEventListener('keydown', (e) => {
  if (!app.onKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const t = e.target;
  const tag = t?.tagName;
  const typing = tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable ||
    (tag === 'INPUT' && !['radio', 'checkbox'].includes(t.type));
  if (typing) return;
  if (e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY')) return;
  app.onKey(e);
});

async function boot() {
  initTheme();
  try {
    // On the public site the question bank is encrypted: ask for the password first (views/unlock.js).
    app.data = await loadData('./data/', { unlock: (box) => unlock(root, box, safeStorage()) });
  } catch (e) {
    clear(root).append(h('section', { class: 'card' }, h('h2', {}, 'Could not load the question bank'),
      h('p', { class: 'error' }, String(e.message)),
      h('p', { class: 'muted' }, 'If you opened index.html directly from disk, serve the folder over http instead ' +
        '(for example: python -m http.server) or use the GitHub Pages site.')));
    return;
  }
  const demo = new URLSearchParams(location.search).has('demo');
  app.store = new Store(safeStorage(), { demo: demo ? makeDemoProgress(app.data) : null });
  const banner = document.getElementById('banner');
  if (demo) {
    banner.append(h('div', { class: 'banner' }, 'Demo mode: sample progress, nothing is saved. ',
      h('a', { href: location.pathname }, 'Leave demo mode')));
  } else if (app.store.error) {
    banner.append(h('div', { class: 'banner banner-error' }, app.store.error, ' ', h('a', { href: '#/data' }, 'Go to Data')));
  }
  if (!demo) initSync();
  window.addEventListener('hashchange', () => { render(); window.scrollTo({ top: 0 }); });
  setInterval(updateMockPill, 1000);
  render();
  document.documentElement.dataset.ready = 'true';
  if (app.sync?.connected) app.sync.syncNow();
}

boot();
