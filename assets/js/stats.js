// Learning statistics: pure functions over the progress records (no DOM, no storage).
//
// Everything is derived from what is already saved, so the full history counts, including answers
// given before this page existed:
// - attempts: ts (local time, seconds), qid, skill, score, mode, session; newer practice answers
//   also carry `secs` (time from showing the question to submitting it)
// - mocks: started, ended, duration_s
// Study time is exact for mocks and for practice answers with `secs`. Older practice answers are
// estimated from the gap to the previous answer in the same session; a gap longer than BREAK_S is
// a break, and that answer counts the session's typical (median) answer time instead.
import { skillMastery } from './scoring.js';
import { inSet, orderedSets, setOf } from './selection.js';
import { nowIso } from './store.js';

export const RANGES = [
  { id: 'all', label: 'All time', days: null },
  { id: '90', label: '90 days', days: 90 },
  { id: '30', label: '30 days', days: 30 },
  { id: '7', label: '7 days', days: 7 },
];
export const BREAK_S = 600;
export const DEFAULT_S = 60;
export const MAX_SECS = 900;
export const ROLLING_N = 50;
export const WEEKLY_AFTER_DAYS = 120;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAYPARTS = [
  { id: 'night', label: 'Night (0–6)', from: 0, to: 6 },
  { id: 'morning', label: 'Morning (6–12)', from: 6, to: 12 },
  { id: 'afternoon', label: 'Afternoon (12–18)', from: 12, to: 18 },
  { id: 'evening', label: 'Evening (18–24)', from: 18, to: 24 },
];
export const TYPE_LABELS = { single: 'Single answer', multiple: 'Multiple answers', scenario: 'Scenario',
                             feature: 'Which feature?', code: 'Code reading' };
export const DIFFICULTY_LABELS = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };
export const MODE_LABELS = { quiz: 'Practice', review: 'Review', mock: 'Mock exam' };
export const MASTERY_BUCKETS = [
  { label: 'Not started' }, { label: '0–19%', lo: 0, hi: 20 }, { label: '20–39%', lo: 20, hi: 40 },
  { label: '40–59%', lo: 40, hi: 60 }, { label: '60–79%', lo: 60, hi: 80 }, { label: '80–100%', lo: 80, hi: 101 },
];

// ---------------------------------------------------------------- calendar days ('YYYY-MM-DD', local)
const p2 = (n) => String(n).padStart(2, '0');
export function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon: daylight-saving changes never shift the date
}
export function dayKey(date) {
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`;
}
export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
export const dayDiff = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
export const weekdayIndex = (key) => (parseDay(key).getDay() + 6) % 7; // Monday = 0
export const weekStart = (key) => addDays(key, -weekdayIndex(key));

const isTs = (ts) => typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(ts);
const byTs = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0);
const scoreOf = (a) => Math.max(0, Math.min(1, Number(a.score) || 0));
const mockDay = (m) => (isTs(m.started) ? m.started : m.ended).slice(0, 10);
const mean = (pts, n) => (n ? (100 * pts) / n : null);

/** Seconds spent on each non-mock attempt (Map attempt -> seconds). `sorted` must be in time order. */
export function attemptSeconds(sorted) {
  const bySession = new Map();
  for (const a of sorted) {
    if (a.mode === 'mock') continue; // mock time comes from the mock record
    const k = String(a.session ?? '');
    if (!bySession.has(k)) bySession.set(k, []);
    bySession.get(k).push(a);
  }
  const out = new Map();
  for (const list of bySession.values()) {
    const gaps = list.map((a, i) => (i ? (Date.parse(a.ts) - Date.parse(list[i - 1].ts)) / 1000 : NaN));
    const thinking = gaps.filter((g) => g >= 0 && g <= BREAK_S).sort((x, y) => x - y);
    const typical = thinking.length ? thinking[Math.floor(thinking.length / 2)] : DEFAULT_S;
    list.forEach((a, i) => {
      const own = Number(a.secs);
      let sec;
      if (a.secs !== undefined && a.secs !== null && Number.isFinite(own) && own >= 0) sec = Math.min(own, MAX_SECS);
      else if (gaps[i] >= 0 && gaps[i] <= BREAK_S) sec = gaps[i];
      else sec = typical;
      out.set(a, sec);
    });
  }
  return out;
}

/** Current and longest run of consecutive days with at least one answer or mock. */
export function streaks(dayKeys, today) {
  const days = [...new Set(dayKeys)].sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev && dayDiff(prev, d) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  // A streak is still alive when the last practice day was yesterday (today is not over yet).
  const current = prev && dayDiff(prev, today) <= 1 && dayDiff(prev, today) >= 0 ? run : 0;
  return { current, longest };
}

function tally() {
  return { answers: 0, points: 0, correct: 0, partial: 0, wrong: 0, seconds: 0 };
}
function count(t, a) {
  const s = scoreOf(a);
  t.answers++;
  t.points += s;
  if (s >= 1) t.correct++;
  else if (s > 0) t.partial++;
  else t.wrong++;
}

/**
 * All statistics for one time range.
 * @param data {skillsMap, bank}
 * @param progress Progress
 * @param range 'all' | '90' | '30' | '7', or any number of days
 * @param today 'YYYY-MM-DD' (tests pass a fixed day)
 */
/** Valid records in time order, study seconds per answer, first day and last shown day ('to'). */
function records(progress, today) {
  const all = progress.attempts.filter((a) => a && isTs(a.ts)).sort(byTs);
  const mocks = progress.mocks.filter((m) => m && (isTs(m.started) || isTs(m.ended)));
  const secs = attemptSeconds(all);
  const activity = [...all.map((a) => a.ts.slice(0, 10)), ...mocks.map(mockDay)];
  const firstDay = activity.length ? activity.reduce((x, y) => (y < x ? y : x)) : today;
  const lastDay = activity.length ? activity.reduce((x, y) => (y > x ? y : x)) : today;
  return { all, mocks, secs, activity, firstDay, to: lastDay > today ? lastDay : today };
}

/** Answers, results and study time per day from `from` to `to` (continuous, zero days included). */
function perDay({ all, mocks, secs }, from, to) {
  const inRange = (key) => key >= from && key <= to;
  const atts = all.filter((a) => inRange(a.ts.slice(0, 10)));
  const rangeMocks = mocks.filter((m) => inRange(mockDay(m)));
  const nDays = dayDiff(from, to) + 1;
  const daily = Array.from({ length: nDays }, (_, i) => ({ day: addDays(from, i), ...tally() }));
  const at = (key) => daily[dayDiff(from, key)];
  const totals = tally();
  for (const a of atts) {
    const d = at(a.ts.slice(0, 10));
    count(d, a);
    count(totals, a);
    const sec = secs.get(a) || 0;
    d.seconds += sec;
    totals.seconds += sec;
  }
  for (const m of rangeMocks) {
    const sec = Math.max(0, Number(m.duration_s) || 0);
    at(mockDay(m)).seconds += sec;
    totals.seconds += sec;
  }
  return { atts, rangeMocks, nDays, daily, totals };
}

/**
 * Just the days for the practice calendar: the last `days` days, ending today (or on the last
 * practice day, if that is later). Needs no question bank, so the Notion embed can use it.
 */
export function calendarStats(progress, { days, today = nowIso().slice(0, 10) }) {
  const rec = records(progress, today);
  return { today, daily: perDay(rec, addDays(rec.to, -(days - 1)), rec.to).daily };
}

export function buildStats(data, progress, { range = 'all', today = nowIso().slice(0, 10) } = {}) {
  const { skillsMap, bank } = data;
  const rec = records(progress, today);
  const { all, secs, activity, firstDay, to } = rec;
  const def = RANGES.find((r) => r.id === String(range)) ||
    (Number(range) > 0 ? { id: String(range), days: Math.floor(Number(range)) } : RANGES[0]);
  const from = def.days ? addDays(to, -(def.days - 1)) : (firstDay < to ? firstDay : to);
  const inRange = (key) => key >= from && key <= to;
  const { atts, rangeMocks, nDays, daily, totals } = perDay(rec, from, to);
  const weekly = nDays > WEEKLY_AFTER_DAYS;
  let buckets = daily.map((d) => ({ ...d, key: d.day }));
  if (weekly) {
    const map = new Map();
    for (const d of daily) {
      const k = weekStart(d.day);
      if (!map.has(k)) map.set(k, { key: k, day: k, ...tally() });
      const b = map.get(k);
      for (const f of ['answers', 'points', 'correct', 'partial', 'wrong', 'seconds']) b[f] += d[f];
    }
    buckets = [...map.values()];
  }

  // ---- readiness, coverage and accuracy over time: replay every answer ever given, day by day
  const setIds = orderedSets(bank);
  const setTotals = Object.fromEntries(setIds.map((id) => [id, bank.questions.filter((q) => inSet(q, id)).length]));
  const seenBySet = Object.fromEntries(setIds.map((id) => [id, 0]));
  const scores = new Map();
  const seen = new Set();
  const started = new Set();
  const recent = [];
  const timeline = [];
  const replayFrom = from < firstDay ? from : firstDay;
  let i = 0;
  for (let day = replayFrom; day <= to; day = addDays(day, 1)) {
    let n = 0;
    let pts = 0;
    while (i < all.length && all[i].ts.slice(0, 10) <= day) {
      const a = all[i++];
      const s = scoreOf(a);
      if (!scores.has(a.skill)) scores.set(a.skill, []);
      scores.get(a.skill).push(Number(a.score));
      if (bank.byId.has(a.qid) && !seen.has(a.qid)) {
        seen.add(a.qid);
        const sid = setOf(bank.byId.get(a.qid));
        if (sid in seenBySet) seenBySet[sid]++;
      }
      if (skillsMap.skills.has(a.skill)) started.add(a.skill);
      recent.push(s);
      if (recent.length > ROLLING_N) recent.shift();
      n++;
      pts += s;
    }
    if (day < from) continue;
    const domains = {};
    let overall = 0;
    for (const d of skillsMap.domains) {
      const sc = d.skillIds.reduce((acc, sid) => acc + skillMastery(scores.get(sid) || []), 0) / d.skillIds.length;
      domains[d.id] = sc;
      overall += (sc * d.weight) / 100;
    }
    timeline.push({
      day, overall, domains, answers: n,
      seen: seen.size, seenPct: (100 * seen.size) / Math.max(1, bank.questions.length),
      setSeen: { ...seenBySet },
      setSeenPct: Object.fromEntries(setIds.map((id) => [id, (100 * seenBySet[id]) / Math.max(1, setTotals[id])])),
      skillsStarted: started.size, skillsPct: (100 * started.size) / Math.max(1, skillsMap.skills.size),
      dayAccuracy: mean(pts, n),
      rolling: recent.length ? (100 * recent.reduce((x, y) => x + y, 0)) / recent.length : null,
    });
  }

  // ---- when: weekday x hour, and part of the day
  const punch = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ answers: 0, points: 0 })));
  const dayparts = DAYPARTS.map((p) => ({ ...p, ...tally() }));
  const weekdays = WEEKDAYS.map((label) => ({ label, ...tally() }));
  for (const a of atts) {
    const key = a.ts.slice(0, 10);
    const hour = Math.min(23, Math.max(0, Number(a.ts.slice(11, 13)) || 0));
    const wd = weekdayIndex(key);
    const cell = punch[wd][hour];
    cell.answers++;
    cell.points += scoreOf(a);
    count(dayparts.find((p) => hour >= p.from && hour < p.to), a);
    count(weekdays[wd], a);
    weekdays[wd].seconds += secs.get(a) || 0;
  }
  for (const m of rangeMocks) weekdays[weekdayIndex(mockDay(m))].seconds += Math.max(0, Number(m.duration_s) || 0);
  const activeDays = new Set([...atts.map((a) => a.ts.slice(0, 10)), ...rangeMocks.map(mockDay)]);
  for (const w of weekdays) w.days = 0;
  for (const d of activeDays) weekdays[weekdayIndex(d)].days++;

  // ---- what: domain, difficulty, question type, mode
  const domainRows = skillsMap.domains.map((d) => ({ id: d.id, name: d.name, weight: d.weight, ...tally() }));
  const diffRows = [1, 2, 3].map((lv) => ({ id: lv, label: DIFFICULTY_LABELS[lv], ...tally() }));
  const typeRows = Object.keys(TYPE_LABELS).map((t) => ({ id: t, label: TYPE_LABELS[t], ...tally() }));
  const modeRows = Object.keys(MODE_LABELS).map((m) => ({ id: m, label: MODE_LABELS[m], ...tally() }));
  for (const a of atts) {
    const sk = skillsMap.skills.get(a.skill);
    const dr = sk && domainRows.find((d) => d.id === sk.domainId);
    if (dr) count(dr, a);
    const q = bank.byId.get(a.qid);
    if (q) {
      const df = diffRows.find((r) => r.id === q.difficulty);
      if (df) count(df, a);
      const tr = typeRows.find((r) => r.id === q.type);
      if (tr) count(tr, a);
    }
    const mr = modeRows.find((r) => r.id === a.mode);
    if (mr) {
      count(mr, a);
      mr.seconds += secs.get(a) || 0;
    }
  }
  const mockRow = modeRows.find((r) => r.id === 'mock');
  for (const m of rangeMocks) mockRow.seconds += Math.max(0, Number(m.duration_s) || 0);
  for (const d of domainRows) d.share = totals.answers ? (100 * d.answers) / totals.answers : 0;

  // ---- learning effect: first answers vs repeats, and whether a mistake was fixed next time
  const history = new Map();
  for (const a of all) {
    if (!history.has(a.qid)) history.set(a.qid, []);
    history.get(a.qid).push(a);
  }
  const first = tally();
  const repeat = tally();
  let retried = 0;
  let fixed = 0;
  for (const list of history.values()) {
    list.forEach((a, k) => {
      if (!inRange(a.ts.slice(0, 10))) return;
      count(k === 0 ? first : repeat, a);
      if (scoreOf(a) < 1 && k + 1 < list.length) {
        retried++;
        if (scoreOf(list[k + 1]) >= 1) fixed++;
      }
    });
  }
  let open = 0;
  for (const list of history.values()) if (scoreOf(list[list.length - 1]) < 1) open++;

  // ---- question sets: answers in the period, questions seen and open mistakes (all time)
  const sets = setIds.map((id) => ({ id, total: setTotals[id], seen: 0, seenInRange: 0, open: 0, ...tally() }));
  const setRow = (qid) => (bank.byId.has(qid) ? sets.find((r) => r.id === setOf(bank.byId.get(qid))) : null);
  const seenInRange = new Set();
  for (const a of atts) {
    const r = setRow(a.qid);
    if (!r) continue;
    count(r, a);
    r.seconds += secs.get(a) || 0;
    if (!seenInRange.has(a.qid)) { seenInRange.add(a.qid); r.seenInRange++; }
  }
  for (const [qid, list] of history) {
    const r = setRow(qid);
    if (!r) continue;
    r.seen++;
    if (scoreOf(list[list.length - 1]) < 1) r.open++;
  }
  for (const r of sets) r.share = totals.answers ? (100 * r.answers) / totals.answers : 0;

  // ---- skills by mastery now (all time)
  const mastery = MASTERY_BUCKETS.map((b) => ({ ...b, skills: 0 }));
  for (const d of skillsMap.domains) {
    for (const sid of d.skillIds) {
      const sc = scores.get(sid) || [];
      const m = skillMastery(sc);
      const b = !sc.length ? mastery[0] : mastery.find((x, k) => k > 0 && m >= x.lo && m < x.hi);
      b.skills++;
    }
  }

  // ---- sessions (practice, review and mock), newest first
  const sessMap = new Map();
  for (const a of atts) {
    const k = String(a.session ?? '');
    if (!sessMap.has(k)) sessMap.set(k, { id: k, mode: a.mode, start: a.ts, end: a.ts, sets: new Set(), ...tally() });
    const s = sessMap.get(k);
    count(s, a);
    if (bank.byId.has(a.qid)) s.sets.add(setOf(bank.byId.get(a.qid)));
    s.seconds += secs.get(a) || 0;
    if (a.ts < s.start) s.start = a.ts;
    if (a.ts > s.end) s.end = a.ts;
  }
  for (const m of rangeMocks) {
    const k = String(m.id);
    if (!sessMap.has(k)) sessMap.set(k, { id: k, mode: 'mock', start: m.started || m.ended, end: m.ended || m.started, sets: new Set(), ...tally() });
    const s = sessMap.get(k);
    s.mode = 'mock';
    s.start = m.started || s.start;
    s.seconds = Math.max(0, Number(m.duration_s) || 0);
    s.scorePct = Number(m.score_pct);
    s.mock = m;
  }
  const sessions = [...sessMap.values()].sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));

  const allStreaks = streaks(activity, today);
  return {
    range: { id: def.id, from, to, days: nDays, weekly },
    today,
    firstDay: activity.length ? firstDay : null,
    empty: atts.length === 0 && rangeMocks.length === 0,
    totals: {
      ...totals,
      accuracy: mean(totals.points, totals.answers),
      activeDays: activeDays.size,
      perActiveDay: activeDays.size ? totals.answers / activeDays.size : 0,
      uniqueQuestions: new Set(atts.map((a) => a.qid)).size,
      sessions: sessions.length,
      mocks: rangeMocks.length,
    },
    allTime: {
      answers: all.length,
      seen: seen.size,
      bankSize: bank.questions.length,
      skillsStarted: started.size,
      skills: skillsMap.skills.size,
      streak: allStreaks,
      openMistakes: open,
    },
    daily,
    buckets,
    timeline,
    punch,
    dayparts,
    weekdays,
    domains: domainRows,
    difficulty: diffRows,
    types: typeRows,
    modes: modeRows,
    sets,
    learning: { first, repeat, retried, fixed },
    mastery,
    sessions,
  };
}

/** Accuracy (0-100) of a tally, or null when there were no answers. */
export const accuracyOf = (t) => mean(t.points, t.answers);
