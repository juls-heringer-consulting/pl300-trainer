// The practice calendar on its own, for embedding in Notion (or any page): embed.html?gist=<id>.
//
// An embedded page gets its own, empty browser storage, so it cannot see the progress of the
// trainer tab. Instead it reads pl300-progress.json from the sync gist (Data page). A secret gist
// can be read by anyone who has its id, so no token is needed (and none must ever be put in a link).
// It reloads every few minutes while visible and when shown again. The last copy it read is kept,
// so GitHub's limit for requests without a token (60 per hour) or a dropped connection only
// leaves the calendar a little behind instead of empty.
import { PROGRESS_FILE } from './gistsync.js';
import { Progress } from './store.js';
import { clear, h } from './ui.js';
import { practiceCalendar } from './views/calendar.js';

const API = 'https://api.github.com';
export const EMBED_CACHE_PREFIX = 'pl300.embed.';
const REFRESH_MS = 5 * 60 * 1000;
const GIST_ID = /^[A-Za-z0-9]{1,64}$/;

export class EmbedError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.code = code; // offline | missing | rate | corrupt | error
  }
}

/** Address of the embeddable calendar for a gist, next to the trainer page `base`. */
export function embedUrl(gistId, base = location.href) {
  const u = new URL('embed.html', base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('gist', gistId);
  return u.href;
}

/** Download the progress from a gist without a token. Resolves to { progress, updated }. */
export async function fetchGistProgress(gistId, { fetch: fetchFn = (...a) => globalThis.fetch(...a), api = API } = {}) {
  const offline = () => new EmbedError('No connection to GitHub.', 'offline');
  let res;
  try {
    res = await fetchFn(`${api}/gists/${encodeURIComponent(gistId)}`,
      { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store' });
  } catch {
    throw offline();
  }
  if (res.status === 404) throw new EmbedError('This gist does not exist (any more). Copy the link again from Data in the trainer.', 'missing');
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new EmbedError('GitHub\'s limit of 60 updates per hour is reached for now.', 'rate');
  }
  if (!res.ok) throw new EmbedError(`GitHub answered with an error (HTTP ${res.status}).`);
  const gist = await res.json();
  const file = gist.files?.[PROGRESS_FILE];
  if (!file) throw new EmbedError(`This gist has no ${PROGRESS_FILE}. Copy the link again from Data in the trainer.`, 'missing');
  let text = file.content ?? '';
  if (file.truncated && file.raw_url) { // the API cuts files above 1 MB; the raw file is complete
    try {
      text = await (await fetchFn(file.raw_url, { cache: 'no-store' })).text();
    } catch {
      throw offline();
    }
  }
  try {
    return { progress: text.trim() ? Progress.fromJSON(JSON.parse(text)) : new Progress(), updated: gist.updated_at ?? null };
  } catch (e) {
    throw new EmbedError(`The progress file in the gist cannot be read (${e.message}).`, 'corrupt');
  }
}

/**
 * Keeps one embedded calendar up to date.
 * @param root     element to draw into
 * @param gistId   the sync gist
 * @param storage  localStorage-like, for the last copy read (may be null)
 * @param now      () => Date (tests)
 */
export class CalendarEmbed {
  constructor({ root, gistId, storage = null, fetch: fetchFn, api, today, now = () => new Date(), trainerUrl = './' }) {
    Object.assign(this, { root, gistId, storage, today, now, trainerUrl });
    this.fetchOpts = { fetch: fetchFn, api };
    this.progress = null;
    this.checked = null; // when the gist was last read successfully
    this.error = null;
    this._loadCache();
  }

  get cacheKey() { return EMBED_CACHE_PREFIX + this.gistId; }

  _loadCache() {
    try {
      const c = JSON.parse(this.storage?.getItem(this.cacheKey) || 'null');
      if (c) { this.progress = Progress.fromJSON(c.progress); this.checked = c.checked; }
    } catch { /* no usable copy */ }
  }

  _saveCache() {
    try {
      this.storage?.setItem(this.cacheKey, JSON.stringify({ progress: this.progress.toJSON(), checked: this.checked }));
    } catch { /* storage full or blocked: just not kept */ }
  }

  /** Read the gist again and redraw. Never throws. */
  async refresh() {
    try {
      const { progress } = await fetchGistProgress(this.gistId, this.fetchOpts);
      this.progress = progress;
      this.checked = this.now().toISOString();
      this.error = null;
      this._saveCache();
    } catch (e) {
      this.error = e instanceof EmbedError ? e : new EmbedError(String(e?.message ?? e));
    }
    this.render();
  }

  render() {
    const time = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const title = h('a', { class: 'embed-title', href: this.trainerUrl, target: '_blank', rel: 'noopener noreferrer' }, 'PL-300 practice');
    if (!this.progress) {
      clear(this.root).append(h('div', { class: 'embed' }, title,
        h('p', { class: this.error ? 'error' : 'muted' }, this.error ? this.error.message : 'Loading…')));
      return;
    }
    const cal = practiceCalendar(this.progress, { today: this.today });
    const status = this.error
      ? `Showing the copy from ${time(this.checked)}. ${this.error.message} It updates by itself later.`
      : `Updated ${time(this.checked)}`;
    clear(this.root).append(h('div', { class: 'embed' },
      h('div', { class: 'embed-head' }, title, h('span', { class: 'muted small' }, `${cal.summary} in the last 12 months`)),
      cal.chart,
      h('div', { class: 'embed-foot' }, cal.legend, h('span', { class: `small ${this.error ? 'warning' : 'muted'}`, role: 'status' }, status))));
  }
}

function boot() {
  const params = new URLSearchParams(location.search);
  const theme = params.get('theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  const root = document.getElementById('embed');
  const gistId = (params.get('gist') || '').trim();
  if (!GIST_ID.test(gistId)) {
    clear(root).append(h('div', { class: 'embed' }, h('p', { class: 'error' },
      'This link has no valid gist. In the trainer, open Data and copy the Notion link from "Sync between your computers".')));
    return;
  }
  let storage = null;
  try { storage = window.localStorage; storage.getItem('x'); } catch { storage = null; }
  const embed = new CalendarEmbed({ root, gistId, storage, trainerUrl: new URL('./#/stats', location.href).href });
  embed.render();
  embed.refresh();
  let last = Date.now();
  const again = () => { last = Date.now(); embed.refresh(); };
  setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - last >= REFRESH_MS) again(); }, 30 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - last > 60 * 1000) again();
  });
  window.addEventListener('online', again);
}

if (typeof document !== 'undefined' && document.documentElement.dataset.page === 'embed') boot();
