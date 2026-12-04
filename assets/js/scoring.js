// Scoring maths and the "ready to book" rules (1:1 port of pl300_prep/core/scoring.py).
//
// - Answer score: single answer 1 or 0. Multiple answer: (right picks - wrong picks) / number right, floored at 0.
// - Skill mastery (0-100): recency-weighted average of the last 5 attempts, weights 1..5 (newest = 5).
//   Fewer than 5 attempts: the empty (oldest) slots count as 0, so one lucky answer gives 33%, not 100%.
// - Domain score = mean mastery of its skills. Overall = sum(domain score x domain weight / 100).
// - READY only if overall >= 85, every domain >= 70, and the last 2 full mock exams were both >= 80.

export const RECENT_N = 5;
export const RECENCY_WEIGHTS = [1, 2, 3, 4, 5];
export const READY_OVERALL = 85;
export const READY_MIN_DOMAIN = 70;
export const READY_MOCK_SCORE = 80;
export const READY_MOCKS_NEEDED = 2;
const WEIGHT_SUM = RECENCY_WEIGHTS.reduce((a, b) => a + b, 0);

export function answerScore(correct, picked) {
  const c = new Set(correct);
  const p = new Set(picked);
  if (c.size === 1) return p.size === 1 && c.has([...p][0]) ? 1 : 0;
  let hits = 0;
  let wrong = 0;
  for (const x of p) (c.has(x) ? hits++ : wrong++);
  return Math.max(0, (hits - wrong) / c.size);
}

export function skillMastery(scores) {
  const recent = scores.slice(-RECENT_N);
  if (!recent.length) return 0;
  const w = RECENCY_WEIGHTS.slice(RECENCY_WEIGHTS.length - recent.length);
  let total = 0;
  recent.forEach((s, i) => { total += w[i] * s; });
  return (100 * total) / WEIGHT_SUM;
}

/** Round the way every display and every threshold comparison does (1 decimal). */
export function pct(x) {
  return Math.round((x + 1e-9) * 10) / 10;
}

export function fullMocks(progress) {
  return progress.mocks
    .filter((m) => m.full && m.complete)
    .sort((a, b) => (a.ended < b.ended ? -1 : a.ended > b.ended ? 1 : 0));
}

/**
 * @returns {{overall:number, domains:Array, checks:Array<{name,passed,detail}>, ready:boolean,
 *            missing:Array, skills:Array}}
 */
export function compute(skillsMap, progress) {
  const bySkill = progress.scoresBySkill();
  const unique = new Map();
  const seen = new Set();
  for (const a of progress.attempts) {
    const key = `${a.skill}\u0000${a.qid}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.set(a.skill, (unique.get(a.skill) || 0) + 1);
    }
  }
  const domains = skillsMap.domains.map((d) => {
    const skills = d.skillIds.map((sid) => {
      const scores = bySkill.get(sid) || [];
      const s = skillsMap.skills.get(sid);
      return { id: sid, name: s.name, domainId: d.id, weight: s.weight, mastery: skillMastery(scores),
               attempts: scores.length, uniqueAnswered: unique.get(sid) || 0 };
    });
    const score = skills.reduce((acc, s) => acc + s.mastery, 0) / skills.length;
    return { id: d.id, name: d.name, weight: d.weight, score, skills };
  });
  const overall = domains.reduce((acc, d) => acc + (d.score * d.weight) / 100, 0);

  const checks = [];
  checks.push({ name: `Overall readiness >= ${READY_OVERALL}%`, passed: pct(overall) >= READY_OVERALL,
                detail: `now ${pct(overall).toFixed(1)}%` });
  const weak = domains.filter((d) => pct(d.score) < READY_MIN_DOMAIN);
  checks.push({ name: `Every domain >= ${READY_MIN_DOMAIN}%`, passed: weak.length === 0,
                detail: weak.length === 0 ? 'all domains pass'
                  : 'below: ' + weak.map((d) => `${d.name} ${pct(d.score).toFixed(1)}%`).join(', ') });
  const mocks = fullMocks(progress);
  const last = mocks.slice(-READY_MOCKS_NEEDED);
  let ok;
  let detail;
  if (last.length < READY_MOCKS_NEEDED) {
    ok = false;
    detail = `only ${mocks.length} full mock exam(s) taken, need ${READY_MOCKS_NEEDED}`;
  } else {
    ok = last.every((m) => pct(m.score_pct) >= READY_MOCK_SCORE);
    detail = 'last two: ' + last.map((m) => `${pct(m.score_pct).toFixed(1)}%`).join(', ');
  }
  checks.push({ name: `Last ${READY_MOCKS_NEEDED} full mock exams >= ${READY_MOCK_SCORE}%`, passed: ok, detail });

  const ready = checks.every((c) => c.passed);
  return { overall, domains, checks, ready, missing: checks.filter((c) => !c.passed),
           skills: domains.flatMap((d) => d.skills) };
}

/** Lowest mastery first; ties: higher exam weight first, then fewer attempts, then id. */
export function weakestSkills(result, n = 5) {
  return [...result.skills].sort((a, b) =>
    pct(a.mastery) - pct(b.mastery) || b.weight - a.weight || a.attempts - b.attempts ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, n);
}
