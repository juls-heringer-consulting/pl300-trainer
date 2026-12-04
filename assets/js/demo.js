// Demo mode (?demo): sample progress kept in memory only, to preview the dashboard.
import { makeRng } from './selection.js';
import { Progress } from './store.js';

export function makeDemoProgress(data) {
  const rng = makeRng(7);
  const p = new Progress();
  const skill = { prepare: 0.82, model: 0.74, visualize: 0.86, manage: 0.62 };
  const qs = data.bank.questions;
  let t = Date.UTC(2026, 9, 20, 7, 0, 0);
  const iso = () => new Date(t).toISOString().slice(0, 19);
  const breaks = [23, 10, 14, 30, 22, 9, 47]; // hours between sessions: varied times of day, some days off
  for (let i = 0; i < 620; i++) {
    const block = Math.floor(i / 25);
    t += 60 * 1000 * (1 + Math.floor(rng() * 3)) + (i % 25 === 24 ? breaks[block % breaks.length] * 3600 * 1000 : 0);
    const q = qs[Math.floor(rng() * qs.length)];
    const acc = skill[data.skillsMap.skills.get(q.skill).domainId] + i / 6000;
    const score = rng() < acc ? 1 : q.answer.length > 1 && rng() < 0.5 ? 0.5 : 0;
    p.addAttempt(q.id, q.skill, score, ['A'], block % 4 === 3 ? 'review' : 'quiz', `demo-${block}`, iso());
  }
  [[71.5, true], [64, false], [78, true], [83, true]].forEach(([score, complete], i) => {
    t += 26 * 3600 * 1000;
    p.mocks.push({ id: `demo-mock-${i}`, started: iso(), ended: iso(), questions: 50, answered: complete ? 50 : 21,
                   correct_points: score / 2, score_pct: score, complete, timed_out: false, full: complete, minutes: 100,
                   duration_s: complete ? 5400 : 1500, per_domain: { prepare: score + 4, model: score - 3, visualize: score + 6, manage: score - 9 } });
  });
  for (const id of ['prep-parameter', 'model-date-table', 'model-yoy', 'viz-sync-slicers', 'sec-rls-static']) {
    p.addTaskResult(id, true, 1, false, 'demo', iso());
  }
  return p;
}
