// Sync your progress between your own computers through a secret gist in your GitHub account.
//
// Setup per computer: paste a GitHub token that has only the "gist" permission. The trainer finds
// (or creates) one secret gist holding pl300-progress.json, the same format as the command-line
// trainer's progress.json. Syncing = download the gist, merge it with this browser's progress
// (records are only ever added, duplicates skipped), upload if the gist was missing something.
// The browser copy stays the working copy, so the trainer works offline and catches up later.
import { ITEM_KEYS, nowIso, Progress } from './store.js';

export const GIST_KEY = 'pl300.gist.v1';
export const PROGRESS_FILE = 'pl300-progress.json';
export const META_FILE = 'pl300-sync.json';
export const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=PL-300%20Trainer%20sync';
const API = 'https://api.github.com';
const LISTS = ['attempts', 'sessions', 'mocks', 'tasks'];

export class SyncError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.code = code; // offline | auth | scope | missing | rate | corrupt | error
  }
}

function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  return JSON.stringify(x ?? null);
}

/** A practice session record is updated after every answer: the copy further along wins. */
function newerSession(a, b) {
  if ((a.answered ?? 0) !== (b.answered ?? 0)) return (a.answered ?? 0) > (b.answered ?? 0) ? a : b;
  return String(a.ended ?? '') >= String(b.ended ?? '') ? a : b;
}

/**
 * Merge remote into local (in place). Returns whether local changed and whether remote lacks
 * something local has (so it needs an upload).
 */
export function mergeProgress(local, remote) {
  let localChanged = false;
  let remoteBehind = false;
  for (const list of LISTS) {
    const key = ITEM_KEYS[list];
    const mine = new Map(local[list].map((x) => [key(x), x]));
    const theirs = new Map(remote[list].map((x) => [key(x), x]));
    for (const [k, r] of theirs) {
      const l = mine.get(k);
      if (!l) {
        local[list].push(r);
        localChanged = true;
      } else if (list === 'sessions' && canonical(l) !== canonical(r)) {
        if (newerSession(l, r) === r) { Object.assign(l, r); localChanged = true; } else remoteBehind = true;
      }
    }
    for (const k of mine.keys()) if (!theirs.has(k)) remoteBehind = true;
  }
  return { localChanged, remoteBehind };
}

export class GistSync {
  /**
   * @param store    the app's Store (progress in this browser)
   * @param storage  localStorage-like, holds the token and gist id
   * @param onStatus called with the status whenever it changes
   * @param onPulled called after progress from another computer was merged in
   */
  constructor({ store, storage, fetch: fetchFn = null, onStatus = () => {}, onPulled = () => {}, delayMs = 2000,
                timers = globalThis, api = API }) {
    Object.assign(this, { store, storage, onStatus, onPulled, delayMs, timers, api });
    this.fetch = fetchFn || ((...a) => globalThis.fetch(...a));
    this.cfg = this._load();
    this._chain = Promise.resolve();
    this._timer = null;
    this.status = { state: this.connected ? 'idle' : 'off', message: '', lastSynced: this.cfg?.lastSynced ?? null, dirty: false };
  }

  get connected() {
    return !!(this.cfg?.token && this.cfg?.gistId);
  }

  get login() { return this.cfg?.login ?? null; }
  get gistUrl() { return this.cfg?.gistUrl ?? null; }
  get gistId() { return this.cfg?.gistId ?? null; }

  // ------------------------------------------------------------------ settings in this browser
  _load() {
    try {
      const c = JSON.parse(this.storage?.getItem(GIST_KEY) || 'null');
      return c && c.token ? c : null;
    } catch {
      return null;
    }
  }

  _save() {
    try {
      if (this.cfg) this.storage?.setItem(GIST_KEY, JSON.stringify(this.cfg));
      else this.storage?.removeItem(GIST_KEY);
    } catch { /* storage unavailable: connection lasts until reload */ }
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatus(this.status);
  }

  // ------------------------------------------------------------------ GitHub API
  async _req(method, path, body) {
    const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.cfg.token}`,
                      'X-GitHub-Api-Version': '2022-11-28' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await this.fetch(this.api + path, { method, headers, cache: 'no-store',
                                                body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new SyncError('No connection to GitHub. Your progress is kept in this browser and synced later.', 'offline');
    }
    if (res.ok) return res.status === 204 ? null : res.json();
    if (res.status === 401) {
      throw new SyncError('GitHub did not accept the token (wrong, expired or deleted). Create a new token and connect again.', 'auth');
    }
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
      throw new SyncError('GitHub\'s request limit is reached for now. Sync continues automatically later.', 'rate');
    }
    const err = new SyncError(`GitHub answered with an error (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }

  async _findGist() {
    for (let page = 1; page <= 10; page++) {
      const list = await this._req('GET', `/gists?per_page=100&page=${page}`);
      const hit = list.find((g) => g.files && g.files[PROGRESS_FILE]);
      if (hit) return hit;
      if (list.length < 100) return null;
    }
    return null;
  }

  async _download() {
    let gist;
    try {
      gist = await this._req('GET', `/gists/${this.cfg.gistId}`);
    } catch (e) {
      if (e.status === 404) throw new SyncError('The sync gist no longer exists on GitHub. Disconnect and connect again.', 'missing');
      throw e;
    }
    const file = gist.files?.[PROGRESS_FILE];
    let text = file?.content ?? '';
    if (file?.truncated && file.raw_url) { // the API cuts files above 1 MB; the raw file is complete
      try {
        text = await (await this.fetch(file.raw_url, { cache: 'no-store' })).text();
      } catch {
        throw new SyncError('No connection to GitHub. Your progress is kept in this browser and synced later.', 'offline');
      }
    }
    let progress;
    try {
      progress = text.trim() ? Progress.fromJSON(JSON.parse(text)) : new Progress();
    } catch (e) {
      throw new SyncError(`The progress file in your gist cannot be read (${e.message}). It was not changed; ` +
        'fix or delete it on GitHub, then sync again.', 'corrupt');
    }
    let meta = {};
    try { meta = JSON.parse(gist.files?.[META_FILE]?.content || '{}'); } catch { /* treated as no reset */ }
    return { progress, resetId: meta.reset_id ?? null };
  }

  _files(progress, resetId) {
    return {
      [PROGRESS_FILE]: { content: JSON.stringify(progress.toJSON()) },
      [META_FILE]: { content: JSON.stringify({ app: 'PL-300 Trainer', reset_id: resetId, updated: nowIso() }) },
    };
  }

  async _upload(progress, resetId) {
    await this._req('PATCH', `/gists/${this.cfg.gistId}`, { files: this._files(progress, resetId) });
  }

  // ------------------------------------------------------------------ actions
  /** Connect this browser with a token: find the gist (other computer) or create it, then sync. */
  async connect(token) {
    token = String(token || '').trim();
    if (!token) throw new SyncError('Please paste your GitHub token.', 'auth');
    const previous = this.cfg;
    this.cfg = { token };
    try {
      const user = await this._req('GET', '/user');
      let gist;
      try {
        gist = await this._findGist();
        if (!gist) {
          gist = await this._req('POST', '/gists', { description: 'PL-300 Trainer progress (synced by the trainer, do not edit)',
                                                     public: false, files: this._files(this.store.progress, null) });
        }
      } catch (e) {
        if (e.status === 403 || e.status === 404) {
          throw new SyncError('This token is not allowed to use gists. Create a token with the "gist" permission ticked.', 'scope');
        }
        throw e;
      }
      this.cfg = { token, gistId: gist.id, gistUrl: gist.html_url, login: user.login };
      this._save();
    } catch (e) {
      this.cfg = previous;
      throw e;
    }
    return this.syncNow();
  }

  /** Forget token and gist in this browser. Progress in the browser and in the gist stays. */
  disconnect() {
    if (this._timer) this.timers.clearTimeout(this._timer);
    this._timer = null;
    this.cfg = null;
    this._save();
    this._setStatus({ state: 'off', message: '', lastSynced: null, dirty: false });
  }

  /** Sync a moment after local changes (several answers in a row become one upload). */
  schedule(delay = this.delayMs) {
    if (!this.connected) return;
    this._setStatus({ dirty: true });
    if (this._timer) this.timers.clearTimeout(this._timer);
    this._timer = this.timers.setTimeout(() => { this._timer = null; this.syncNow(); }, delay);
  }

  /** Run a scheduled sync now (e.g. when the tab is being hidden). */
  flush() {
    if (!this._timer) return this._chain;
    this.timers.clearTimeout(this._timer);
    this._timer = null;
    return this.syncNow();
  }

  /** Download, merge, upload if needed. Never runs twice at the same time. Resolves to the status. */
  syncNow() {
    return this._queue(async () => {
      const { progress: remote, resetId } = await this._download();
      const local = this.store.progress;
      if (this.cfg.resetId === undefined) {
        this.cfg.resetId = resetId; // first sync of this browser: combine both sides
      } else if (resetId !== this.cfg.resetId) {
        // all progress was deleted on another computer: take the gist as it is now
        this.cfg.resetId = resetId;
        this.store.progress = remote;
        this.store.save({ notify: false });
        this.onPulled();
        return;
      }
      const { localChanged, remoteBehind } = mergeProgress(local, remote);
      if (localChanged) {
        this.store.save({ notify: false });
        this.onPulled();
      }
      if (remoteBehind) await this._upload(local, resetId);
    });
  }

  /** Delete all progress here and in the gist; the other computers follow at their next sync. */
  resetAll() {
    return this._queue(async () => {
      const resetId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await this._upload(new Progress(), resetId);
      this.cfg.resetId = resetId;
      this.store.reset();
    });
  }

  _queue(fn) {
    const run = async () => {
      if (!this.connected) return this.status;
      this._setStatus({ state: 'syncing', message: '' });
      try {
        await fn();
        this.cfg.lastSynced = nowIso();
        this._save();
        this._setStatus({ state: 'synced', message: '', lastSynced: this.cfg.lastSynced, dirty: !!this._timer });
      } catch (e) {
        if (this.connected) this._save();
        this._setStatus({ state: e.code === 'offline' ? 'offline' : 'error', message: e.message });
      }
      return this.status;
    };
    this._chain = this._chain.then(run, run);
    return this._chain;
  }
}

/** Short and long status text for the top bar and the Data page. */
export function syncLabel(sync) {
  if (!sync?.connected) return null;
  const st = sync.status;
  const last = st.lastSynced ? ` Last synced ${st.lastSynced.slice(0, 16).replace('T', ' ')}.` : '';
  switch (st.state) {
    case 'syncing': return { short: 'Syncing…', long: 'Syncing with your gist…', kind: 'busy' };
    case 'offline': return { short: 'Offline', long: `${st.message}${last}`, kind: 'warning' };
    case 'error': return { short: 'Sync problem', long: `${st.message}${last}`, kind: 'warning' };
    default:
      if (st.dirty) return { short: 'Saving…', long: `New progress is about to be synced.${last}`, kind: 'busy' };
      return { short: 'Synced', long: `Your progress is in sync with your GitHub gist.${last}`, kind: 'good' };
  }
}
