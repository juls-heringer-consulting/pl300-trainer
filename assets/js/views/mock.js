// Timed mock exam: 50 questions drawn by exam weights, 100 minutes, explanations only at the end.
// State is saved after every click, so a reload (or a closed tab) does not lose the exam; the clock
// is wall-clock based and keeps running.
import { answerScore, compute, fullMocks, pct, READY_MOCK_SCORE } from '../scoring.js';
import { inSet, LETTERS, mockAllocation, MOCK_MINUTES, MOCK_QUESTIONS, MOCK_SET, pickMock, shuffleOptions } from '../selection.js';
import { nowIso } from '../store.js';
import { badge, button, card, fmtDuration, fmtPct, h, icon, meter } from '../ui.js';
import { questionView } from './question.js';

let lastResult = null;
let reviewing = false;
const custom = { questions: MOCK_QUESTIONS, minutes: MOCK_MINUTES };

export function activeMock(app) {
  return app.store.loadActiveMock();
}

export function mockTimeLeft(state) {
  return Math.max(0, (state.deadline - Date.now()) / 1000);
}

export function renderMock(app) {
  const state = activeMock(app);
  if (state) {
    if (Date.now() >= state.deadline) {
      finish(app, state, { timedOut: true });
      return resultsView(app);
    }
    return runView(app, state);
  }
  if (lastResult) return resultsView(app);
  return introView(app);
}

function introView(app) {
  const { skillsMap } = app.data;
  const alloc = mockAllocation(skillsMap, MOCK_QUESTIONS, () => 0.5);
  const full = custom.questions === MOCK_QUESTIONS && custom.minutes === MOCK_MINUTES;
  const counted = fullMocks(app.store.progress);
  const start = () => {
    const qs = pickMock(app.data.bank, skillsMap, app.store.progress, custom.questions, app.rng);
    const state = {
      id: `mock-${nowIso()}`, started: nowIso(), startedMs: Date.now(),
      deadline: Date.now() + custom.minutes * 60 * 1000, minutes: custom.minutes,
      full: custom.questions === MOCK_QUESTIONS && custom.minutes === MOCK_MINUTES,
      qids: qs.map((q) => q.id), order: Object.fromEntries(qs.map((q) => [q.id, shuffleOptions(q, app.rng).map((o) => o.orig)])),
      answers: {}, flags: [], current: 0,
    };
    reviewing = false;
    app.store.saveActiveMock(state);
    app.render();
    window.scrollTo({ top: 0 });
  };
  const num = (key, min, max) => h('input', { type: 'number', min, max, value: custom[key], class: 'num-input',
    onChange: (e) => { custom[key] = Math.max(min, Math.min(max, Number(e.target.value) || custom[key])); app.render(); } });
  const fromSet = app.data.bank.questions.some((q) => inSet(q, MOCK_SET));
  const pool = app.data.bank.questions.filter((q) => !q.needs_review && (!fromSet || inSet(q, MOCK_SET))).length;
  return h('div', { class: 'view' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Mock exam'),
      h('p', { class: 'muted' }, `${pool} of the ${app.data.bank.questions.length} questions are eligible (the ones flagged needs_review are left out).`)),
    card('Exam conditions',
      h('ul', { class: 'rules' },
        h('li', {}, `${MOCK_QUESTIONS} questions drawn by exam weight (about ${[...alloc.values()].join(' / ')} for Prepare / Model / Visualize / Manage), spread over many skills.`),
        h('li', {}, `${MOCK_MINUTES} minutes. The timer keeps running if you leave this page or close the tab; at 0:00 the exam is submitted automatically.`),
        h('li', {}, 'No feedback until the end. You can go back, change answers and flag questions for review.'),
        h('li', {}, 'Unanswered questions score 0. Questions flagged needs_review are never used.'),
        h('li', {}, `READY needs your last two full mocks at ${READY_MOCK_SCORE}% or more (you have ${counted.length} full mock(s) so far).`)),
      h('details', { class: 'custom-mock' }, h('summary', {}, 'Shorter practice mock'),
        h('div', { class: 'form inline' },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Questions'), num('questions', 5, 60)),
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Minutes'), num('minutes', 5, 180))),
        full ? null : h('p', { class: 'small' }, badge('warning', 'Will not count'), ' Only 50 questions in 100 minutes count as a full mock.')),
      h('div', { class: 'actions' },
        button(full ? 'Start mock exam (100 min)' : `Start practice mock (${custom.questions} q, ${custom.minutes} min)`, start, { kind: 'primary' }))));
}

function questionsOf(app, state) {
  return state.qids.map((id) => app.data.bank.byId.get(id)).filter(Boolean);
}

function shownFor(q, state) {
  const text = new Map(q.options.map(([l, t]) => [l, t]));
  return state.order[q.id].map((orig, i) => ({ disp: LETTERS[i], orig, text: text.get(orig) }));
}

function runView(app, state) {
  const qs = questionsOf(app, state);
  const save = () => app.store.saveActiveMock(state);
  const answeredN = qs.filter((q) => (state.answers[q.id] || []).length).length;
  const flags = new Set(state.flags);

  const timer = h('div', { class: 'timer', 'aria-live': 'off' }, icon('clock'), h('span', { class: 'timer-text' }, fmtDuration(mockTimeLeft(state))));
  app.setInterval(() => {
    const left = mockTimeLeft(state);
    timer.querySelector('.timer-text').textContent = fmtDuration(left);
    timer.classList.toggle('timer-low', left < 600);
    if (left <= 0) { finish(app, state, { timedOut: true }); app.render(); }
  }, 1000);

  if (reviewing) return reviewView(app, state, qs, timer);

  const q = qs[state.current];
  const shown = shownFor(q, state);
  const need = q.answer.length;
  const selected = new Set(state.answers[q.id] || []);
  const toggle = (orig) => {
    if (need === 1) selected.clear();
    if (selected.has(orig)) selected.delete(orig);
    else if (selected.size < need) selected.add(orig);
    state.answers[q.id] = [...selected];
    save();
    app.focusAfter = `input[data-orig="${orig}"]`;
    app.render();
  };
  const go = (i) => { state.current = Math.max(0, Math.min(qs.length - 1, i)); save(); app.render(); window.scrollTo({ top: 0 }); };
  const flagToggle = () => {
    if (flags.has(q.id)) flags.delete(q.id); else flags.add(q.id);
    state.flags = [...flags];
    save();
    app.render();
  };
  app.onKey = (e) => {
    const k = e.key.toUpperCase();
    const i = LETTERS.indexOf(k);
    if (k.length === 1 && i >= 0 && i < shown.length) { toggle(shown[i].orig); e.preventDefault(); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { go(state.current + 1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { go(state.current - 1); e.preventDefault(); }
  };

  const nav = h('nav', { class: 'qnav', 'aria-label': 'Questions' }, qs.map((qq, i) => {
    const ans = (state.answers[qq.id] || []).length > 0;
    const cls = ['qnav-btn', ans ? 'answered' : '', flags.has(qq.id) ? 'flagged' : '', i === state.current ? 'current' : ''].join(' ');
    return h('button', { type: 'button', class: cls, onClick: () => go(i),
      'aria-label': `Question ${i + 1}${ans ? ', answered' : ', not answered'}${flags.has(qq.id) ? ', flagged' : ''}`,
      'aria-current': i === state.current ? 'step' : null }, String(i + 1), flags.has(qq.id) ? icon('flag') : null);
  }));

  return h('div', { class: 'view mock-run' },
    h('div', { class: 'run-head sticky' },
      h('div', {}, h('strong', {}, state.full ? 'Mock exam' : 'Practice mock'),
        h('span', { class: 'muted' }, ` · ${answeredN} of ${qs.length} answered`)),
      timer,
      button('Review & submit', () => { reviewing = true; app.render(); window.scrollTo({ top: 0 }); }, { kind: 'primary' })),
    h('section', { class: 'card' },
      questionView(app, q, { shown, selected, onToggle: toggle, number: state.current + 1, total: qs.length }),
      h('div', { class: 'actions mock-actions' },
        button('Previous', () => go(state.current - 1), { disabled: state.current === 0 }),
        button(flags.has(q.id) ? 'Unflag' : 'Flag for review', flagToggle, { kind: 'ghost' }),
        state.current < qs.length - 1
          ? button('Next', () => go(state.current + 1), { kind: 'primary' })
          : button('Review & submit', () => { reviewing = true; app.render(); }, { kind: 'primary' }))),
    card('All questions', nav,
      h('p', { class: 'muted small legend-line' },
        h('span', { class: 'qnav-key answered' }), ' answered  ', h('span', { class: 'qnav-key' }), ' open  ',
        icon('flag'), ' flagged · Keyboard: A-F choose, ← → move')),
    h('p', { class: 'small' }, h('a', { href: '#/mock', onClick: (e) => { e.preventDefault(); abandon(app, state); } },
      'Abandon this mock exam')));
}

function reviewView(app, state, qs, timer) {
  const open = qs.map((q, i) => [q, i]).filter(([q]) => !(state.answers[q.id] || []).length);
  const flagged = qs.map((q, i) => [q, i]).filter(([q]) => state.flags.includes(q.id));
  const goto = (i) => { reviewing = false; state.current = i; app.store.saveActiveMock(state); app.render(); };
  const list = (items) => h('div', { class: 'chip-row' }, items.map(([, i]) =>
    h('button', { type: 'button', class: 'chip', onClick: () => goto(i) }, `Q${i + 1}`)));
  return h('div', { class: 'view' },
    h('div', { class: 'run-head sticky' }, h('strong', {}, 'Review before submitting'), timer),
    card(null,
      h('p', {}, open.length ? `${open.length} question(s) not answered (they score 0):` : 'Every question is answered.'),
      open.length ? list(open) : null,
      h('p', {}, flagged.length ? `${flagged.length} question(s) flagged for review:` : 'No flagged questions.'),
      flagged.length ? list(flagged) : null,
      h('div', { class: 'actions' },
        button('Back to the exam', () => { reviewing = false; app.render(); }),
        button('Submit exam', () => {
          if (open.length && !window.confirm(`Submit with ${open.length} unanswered question(s)?`)) return;
          finish(app, state, {});
          app.render();
          window.scrollTo({ top: 0 });
        }, { kind: 'primary' }))));
}

function abandon(app, state) {
  if (!window.confirm('Abandon this mock exam? Your answers so far are saved, but the mock will not count.')) return;
  finish(app, state, { aborted: true });
  app.render();
}

/** Score the mock, record attempts and the mock (same format as the command-line trainer). */
export function finish(app, state, { timedOut = false, aborted = false }) {
  const { skillsMap } = app.data;
  const progress = app.store.progress;
  const qs = questionsOf(app, state);
  const results = [];
  for (const q of qs) {
    const picked = state.answers[q.id] || [];
    if (!picked.length) continue;
    const score = answerScore(q.answer, picked);
    progress.addAttempt(q.id, q.skill, score, picked, 'mock', state.id);
    results.push({ q, picked, score });
  }
  const points = results.reduce((a, r) => a + r.score, 0);
  const perDomain = {};
  for (const d of skillsMap.domains) {
    const asked = qs.filter((q) => skillsMap.skills.get(q.skill).domainId === d.id);
    if (asked.length) {
      const got = results.filter((r) => skillsMap.skills.get(r.q.skill).domainId === d.id).reduce((a, r) => a + r.score, 0);
      perDomain[d.id] = Math.round((1000 * got) / asked.length) / 10;
    }
  }
  const complete = !aborted;
  const durationS = Math.floor((Math.min(Date.now(), state.deadline) - state.startedMs) / 1000);
  const mock = {
    id: state.id, started: state.started, ended: nowIso(), questions: qs.length, answered: results.length,
    correct_points: Math.round(points * 100) / 100,
    score_pct: qs.length ? Math.round((1000 * points) / qs.length) / 10 : 0,
    complete, timed_out: timedOut, full: !!(state.full && complete), minutes: state.minutes,
    duration_s: durationS, per_domain: perDomain,
  };
  progress.mocks.push(mock);
  app.store.save();
  app.store.saveActiveMock(null);
  reviewing = false;
  lastResult = { mock, state, results, qs };
  return mock;
}

function resultsView(app) {
  const { mock, state, results, qs } = lastResult;
  const { skillsMap } = app.data;
  const r = compute(skillsMap, app.store.progress);
  const missed = qs.map((q, i) => ({ q, i, res: results.find((x) => x.q.id === q.id) })).filter((x) => !x.res || x.res.score < 1);
  const status = mock.full ? badge('good', 'Counts as a full mock')
    : !mock.complete ? badge('critical', 'Abandoned: does not count') : badge('warning', 'Shortened: does not count');
  const passed = pct(mock.score_pct) >= READY_MOCK_SCORE;
  return h('div', { class: 'view' },
    h('h1', {}, 'Mock exam result'),
    h('section', { class: 'card readiness' },
      h('div', { class: 'readiness-main' },
        h('div', { class: 'label' }, 'Score'),
        h('div', { class: 'readiness-row' }, h('span', { class: 'readiness-value' }, fmtPct(mock.score_pct)), status),
        meter(mock.score_pct, { threshold: READY_MOCK_SCORE, label: 'Mock score' }),
        h('div', { class: 'muted small' },
          `${passed ? 'At or above' : 'Below'} the ${READY_MOCK_SCORE}% target · ${mock.answered} of ${mock.questions} answered · ` +
          `time ${fmtDuration(mock.duration_s)}${mock.timed_out ? ' (time ran out)' : ''}`)),
      h('div', { class: 'domain-list' }, skillsMap.domains.filter((d) => d.id in mock.per_domain).map((d) =>
        h('div', { class: 'domain-row' },
          h('div', { class: 'domain-head' }, h('span', { class: 'domain-name' }, d.name)),
          h('div', { class: 'domain-bar' }, meter(mock.per_domain[d.id], { label: `${d.name} in this mock` }),
            h('span', { class: 'domain-value' }, `${mock.per_domain[d.id].toFixed(0)}%`)))))),
    h('div', { class: 'actions' },
      button('Dashboard', () => { lastResult = null; app.navigate('#/dashboard'); }, { kind: 'primary' }),
      button('New mock exam', () => { lastResult = null; app.render(); }),
      h('span', { class: 'muted small' }, `Overall readiness now ${fmtPct(r.overall)}`)),
    missed.length ? card(`Explanations for the ${missed.length} question(s) you did not get fully right`,
      h('div', { class: 'missed' }, missed.map(({ q, i, res }) => {
        const shown = shownFor(q, state);
        return h('details', { class: 'missed-item' },
          h('summary', {}, res ? badge(res.score === 0 ? 'critical' : 'warning', res.score === 0 ? 'Wrong' : `${Math.round(res.score * 100)}%`)
            : badge('neutral', 'Not answered'), h('span', {}, ` Q${i + 1}: ${q.question.split('\n')[0].slice(0, 120)}${q.question.length > 120 ? '…' : ''}`)),
          questionView(app, q, { shown, selected: new Set(res ? res.picked : []), reveal: { score: res ? res.score : 0 },
                                 number: i + 1, total: qs.length }));
      }))) : card(null, h('p', {}, 'Every question fully correct.')));
}

