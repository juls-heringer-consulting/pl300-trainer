// Which questions to ask: quiz, mock exam and review (port of pl300_prep/core/selection.py).
import { skillMastery } from './scoring.js';

export const MOCK_QUESTIONS = 50;
export const MOCK_MINUTES = 100;
export const LETTERS = 'ABCDEF';

/** Seeded RNG (mulberry32) for tests; Math.random otherwise. Returns a function -> [0, 1). */
export function makeRng(seed) {
  if (seed === undefined || seed === null) return Math.random;
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export const ORIGINAL_SET = 'original'; // the trainer's own (untagged) questions
export const FOCUS_SET = 'examtopics';  // the set you train on by default and the only one used in mock exams
export const MOCK_SET = FOCUS_SET;

/** True if q belongs to question set `name` ('original', 'examtopics', ...); empty name = every set. */
export function inSet(q, name) {
  if (!name) return true;
  const tags = q.tags || [];
  return name === ORIGINAL_SET ? tags.length === 0 : tags.includes(name);
}

/** Display names, descriptions and colours (chart series class) of the question sets. */
export const SET_INFO = {
  examtopics: { label: 'ExamTopics', long: 'ExamTopics community questions', series: 's1',
                about: 'Community questions from ExamTopics (#1-413), every answer key re-checked. Your main training set and the source of every mock exam.' },
  original: { label: 'Original', long: 'Original trainer questions', series: 's3',
              about: 'Written for this trainer: every skill of the study guide, with explanations and Microsoft Learn links.' },
};
export function setInfo(name) {
  return SET_INFO[name] || { label: name, long: name, series: 's3', about: '' };
}
/** The set a question belongs to: its first tag, or 'original' when untagged. */
export function setOf(q) {
  return q && q.tags && q.tags.length ? q.tags[0] : ORIGINAL_SET;
}

/** Question sets for display: the focus set first, then the others in bank order. */
export function orderedSets(bank) {
  const sets = questionSets(bank);
  return sets.includes(FOCUS_SET) ? [FOCUS_SET, ...sets.filter((x) => x !== FOCUS_SET)] : sets;
}

/** Question set names in the bank: 'original' first (if any untagged), then every tag, sorted. */
export function questionSets(bank) {
  const tags = new Set();
  let original = false;
  for (const q of bank.questions) {
    if (q.tags && q.tags.length) q.tags.forEach((t) => tags.add(t));
    else original = true;
  }
  return [...(original ? [ORIGINAL_SET] : []), ...[...tags].sort()];
}

function cmp(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

/** Unseen first, then last answered wrong, then least recently seen. */
function freshness(q, last, rng) {
  const a = last.get(q.id);
  if (!a) return [0, '', rng()];
  return [a.score < 1 ? 1 : 2, a.ts, rng()];
}

/** Random order where heavier items tend to come first (Efraimidis-Spirakis). */
function weightedOrder(items, weights, rng) {
  return items
    .map((it) => [it, rng() ** (1 / Math.max(weights.get(it), 1e-9))])
    .sort((x, y) => y[1] - x[1])
    .map((x) => x[0]);
}

function sortedBy(list, keyFn) {
  return list.map((x) => [keyFn(x), x]).sort((p, q) => cmp(p[0], q[0])).map((p) => p[1]);
}

/**
 * Spread n questions over skills, favouring skills where you can gain the most readiness:
 * priority ~ (100 - mastery + 2)^2 x skill weight. Within a skill: unseen, then wrong, then oldest.
 */
export function pickQuiz(bank, skillsMap, progress, n = 10,
  { domain = null, skill = null, difficulty = null, set = null } = {}, rng = Math.random) {
  const pool = bank.questions.filter((q) =>
    (!domain || skillsMap.skills.get(q.skill).domainId === domain) &&
    (!skill || q.skill === skill) &&
    (!difficulty || q.difficulty === difficulty) &&
    inSet(q, set));
  if (!pool.length) return [];
  const last = progress.lastAttemptByQuestion();
  const scores = progress.scoresBySkill();
  const bySkill = new Map();
  for (const q of pool) {
    if (!bySkill.has(q.skill)) bySkill.set(q.skill, []);
    bySkill.get(q.skill).push(q);
  }
  for (const [sid, qs] of bySkill) bySkill.set(sid, sortedBy(qs, (q) => freshness(q, last, rng)));
  const weights = new Map();
  for (const sid of bySkill.keys()) {
    const gap = Math.max(100 - skillMastery(scores.get(sid) || []), 0);
    weights.set(sid, (gap + 2) ** 2 * skillsMap.skills.get(sid).weight);
  }
  const order = weightedOrder([...bySkill.keys()], weights, rng);
  const picked = [];
  while (picked.length < n && [...bySkill.values()].some((qs) => qs.length)) {
    for (const sid of order) {
      const qs = bySkill.get(sid);
      if (qs.length && picked.length < n) picked.push(qs.shift());
    }
  }
  return picked;
}

/**
 * Questions per domain by exam weight: largest remainder, ties broken at random, so every
 * domain hits its exact share on average (50 questions -> 13.75 / 13.75 / 13.75 / 8.75).
 */
export function mockAllocation(skillsMap, n = MOCK_QUESTIONS, rng = Math.random) {
  const exact = new Map(skillsMap.domains.map((d) => [d.id, (d.weight * n) / 100]));
  const alloc = new Map([...exact].map(([k, v]) => [k, Math.floor(v + 1e-9)]));
  const order = skillsMap.domains
    .map((d) => [d, -Math.round((exact.get(d.id) - alloc.get(d.id)) * 1e9) / 1e9, rng()])
    .sort((a, b) => a[1] - b[1] || a[2] - b[2])
    .map((x) => x[0]);
  const rest = n - [...alloc.values()].reduce((a, b) => a + b, 0);
  for (const d of order.slice(0, rest)) alloc.set(d.id, alloc.get(d.id) + 1);
  return alloc;
}

/**
 * n questions drawn by exam weights, spread over skills, never 'needs_review' ones; shuffled.
 * Only questions of MOCK_SET are used (all questions if the bank has none of that set).
 */
export function pickMock(bank, skillsMap, progress, n = MOCK_QUESTIONS, rng = Math.random) {
  const last = progress.lastAttemptByQuestion();
  const fromSet = bank.questions.some((q) => inSet(q, MOCK_SET));
  const trusted = bank.questions.filter((q) => !q.needs_review && (!fromSet || inSet(q, MOCK_SET)));
  const picked = [];
  for (const [did, count] of mockAllocation(skillsMap, n, rng)) {
    const bySkill = new Map();
    for (const q of trusted) {
      if (skillsMap.skills.get(q.skill).domainId !== did) continue;
      if (!bySkill.has(q.skill)) bySkill.set(q.skill, []);
      bySkill.get(q.skill).push(q);
    }
    for (const [sid, qs] of bySkill) bySkill.set(sid, sortedBy(qs, (q) => [last.get(q.id)?.ts ?? '', rng()]));
    const skills = shuffle([...bySkill.keys()], rng);
    let taken = 0;
    while (taken < count && [...bySkill.values()].some((qs) => qs.length)) {
      for (const sid of skills) {
        const qs = bySkill.get(sid);
        if (qs.length && taken < count) { picked.push(qs.shift()); taken++; }
      }
    }
  }
  return shuffle(picked, rng);
}

/** Questions whose most recent attempt was not fully correct, oldest mistake first. */
export function pickReview(bank, progress, n = 10, set = null) {
  const byId = bank.byId;
  const wrong = [...progress.lastAttemptByQuestion().values()]
    .filter((a) => a.score < 1 && byId.has(a.qid) && inSet(byId.get(a.qid), set));
  wrong.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return wrong.slice(0, n).map((a) => byId.get(a.qid));
}

export function countReview(bank, progress, set = null) {
  return pickReview(bank, progress, Infinity, set).length;
}

/** Shuffled option order: [{disp, orig, text}] with display letters A, B, C ... */
export function shuffleOptions(q, rng = Math.random) {
  const opts = shuffle(q.options.map((o) => [...o]), rng);
  return opts.map(([orig, text], i) => ({ disp: LETTERS[i], orig, text }));
}
