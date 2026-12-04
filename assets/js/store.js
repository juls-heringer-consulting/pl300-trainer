// Progress storage in the browser (localStorage). Same JSON format as the command-line
// trainer's progress.json, so files can be exported/imported in both directions.

export const PROGRESS_KEY = 'pl300.progress.v1';
export const ACTIVE_MOCK_KEY = 'pl300.activeMock.v1';
export const VERSION = 1;

export function nowIso(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T` +
    `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

function byTs(a, b) {
  return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0;
}

const round4 = (x) => Math.round(Number(x) * 1e4) / 1e4;

/** Identity of a record in each list. Import/merge and device sync both dedupe on these keys. */
export const ITEM_KEYS = {
  attempts: (a) => `${a.ts}|${a.qid}|${a.session}|${a.mode}|${a.score}`,
  sessions: (s) => String(s.id),
  mocks: (m) => String(m.id),
  tasks: (t) => `${t.ts}|${t.task}|${t.passed}|${t.score}`,
};

export class Progress {
  constructor(data = {}) {
    this.attempts = data.attempts ? [...data.attempts] : [];
    this.sessions = data.sessions ? [...data.sessions] : [];
    this.mocks = data.mocks ? [...data.mocks] : [];
    this.tasks = data.tasks ? [...data.tasks] : [];
  }

  static fromJSON(obj) {
    if (!obj || typeof obj !== 'object') throw new Error('not a progress file');
    if (obj.version !== VERSION) throw new Error(`unknown progress version ${JSON.stringify(obj.version)}`);
    for (const k of ['attempts', 'sessions', 'mocks', 'tasks']) {
      if (obj[k] !== undefined && !Array.isArray(obj[k])) throw new Error(`'${k}' must be a list`);
    }
    return new Progress(obj);
  }

  toJSON() {
    return { version: VERSION, attempts: this.attempts, sessions: this.sessions, mocks: this.mocks, tasks: this.tasks };
  }

  addAttempt(qid, skill, score, picked, mode, session, ts = nowIso()) {
    const rec = { ts, qid, skill, score: round4(score), picked: [...picked].sort(), mode, session };
    this.attempts.push(rec);
    return rec;
  }

  addTaskResult(task, passed, score, selfScored, reason, ts = nowIso()) {
    const rec = { ts, task, passed: !!passed, score: round4(score), self_scored: !!selfScored, reason };
    this.tasks.push(rec);
    return rec;
  }

  /** Chronological attempt scores (0..1) per skill. */
  scoresBySkill() {
    const out = new Map();
    for (const a of [...this.attempts].sort(byTs)) {
      if (!out.has(a.skill)) out.set(a.skill, []);
      out.get(a.skill).push(Number(a.score));
    }
    return out;
  }

  lastAttemptByQuestion() {
    const out = new Map();
    for (const a of [...this.attempts].sort(byTs)) out.set(a.qid, a);
    return out;
  }

  latestTaskResults() {
    const out = new Map();
    for (const t of [...this.tasks].sort(byTs)) out.set(t.task, t);
    return out;
  }

  /** Merge another progress (e.g. the CLI's progress.json); duplicates are skipped. */
  merge(other) {
    const add = (list, items, keyFn) => {
      const keys = new Set(list.map(keyFn));
      let n = 0;
      for (const it of items) {
        const k = keyFn(it);
        if (!keys.has(k)) { keys.add(k); list.push(it); n++; }
      }
      return n;
    };
    return {
      attempts: add(this.attempts, other.attempts, ITEM_KEYS.attempts),
      sessions: add(this.sessions, other.sessions, ITEM_KEYS.sessions),
      mocks: add(this.mocks, other.mocks, ITEM_KEYS.mocks),
      tasks: add(this.tasks, other.tasks, ITEM_KEYS.tasks),
    };
  }
}

/** Persistence wrapper. In demo mode nothing is written. */
export class Store {
  constructor(storage, { demo = null } = {}) {
    this.storage = storage;
    this.demo = !!demo;
    this.error = null;
    this.onSave = null; // called after every successful save (device sync hooks in here)
    if (demo) {
      this.progress = demo;
      return;
    }
    let raw = null;
    try {
      raw = storage?.getItem(PROGRESS_KEY) ?? null;
    } catch (e) {
      this.error = `Browser storage is not available (${e.message}). Progress cannot be saved in this window.`;
    }
    try {
      this.progress = raw ? Progress.fromJSON(JSON.parse(raw)) : new Progress();
    } catch (e) {
      this.error = `Your saved progress could not be read (${e.message}). It has NOT been overwritten: ` +
        'export it from the Data page, then reset.';
      this.corruptRaw = raw;
      this.progress = new Progress();
    }
  }

  get canSave() {
    return !this.demo && !this.error;
  }

  /** notify=false is used by the sync itself, so data it just downloaded does not trigger another upload. */
  save({ notify = true } = {}) {
    if (!this.canSave) return false;
    try {
      this.storage.setItem(PROGRESS_KEY, JSON.stringify(this.progress.toJSON()));
      if (notify) this.onSave?.();
      return true;
    } catch (e) {
      this.error = `Saving failed (${e.message}).`;
      return false;
    }
  }

  reset() {
    this.progress = new Progress();
    this.error = null;
    this.corruptRaw = null;
    if (!this.demo) {
      try {
        this.storage.removeItem(PROGRESS_KEY);
        this.storage.removeItem(ACTIVE_MOCK_KEY);
      } catch { /* ignore */ }
    }
  }

  loadActiveMock() {
    if (this.demo) return this._demoMock ?? null;
    try {
      const raw = this.storage.getItem(ACTIVE_MOCK_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  saveActiveMock(state) {
    if (this.demo) { this._demoMock = state; return; }
    try {
      if (state) this.storage.setItem(ACTIVE_MOCK_KEY, JSON.stringify(state));
      else this.storage.removeItem(ACTIVE_MOCK_KEY);
    } catch { /* ignore: the mock still runs, it just cannot survive a reload */ }
  }
}
