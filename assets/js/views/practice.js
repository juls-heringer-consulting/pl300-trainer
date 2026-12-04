// Practice quiz and review: feedback and explanation after every answer.
import { answerScore, compute } from '../scoring.js';
import { countReview, FOCUS_SET, LETTERS, pickQuiz, pickReview, questionSets, shuffleOptions } from '../selection.js';
import { nowIso } from '../store.js';
import { badge, button, card, externalLink, fmtPct, h } from '../ui.js';
import { questionView } from './question.js';

let quiz = null;
const setup = { n: 10, domain: '', skill: '', difficulty: '' };

/**
 * Start a practice quiz or review. `set`: a question set, null = every set, left out = the focus set
 * (ExamTopics), falling back to every set when the focus set has no matching question.
 */
export function startQuiz(app, { n = 10, domain = null, skill = null, difficulty = null, set, review = false } = {}) {
  const { bank, skillsMap } = app.data;
  const progress = app.store.progress;
  const pick = (s) => (review ? pickReview(bank, progress, n, s)
    : pickQuiz(bank, skillsMap, progress, n, { domain, skill, difficulty, set: s }, app.rng));
  const explicit = set !== undefined;
  if (!explicit) set = questionSets(bank).includes(FOCUS_SET) ? FOCUS_SET : null;
  let questions = pick(set);
  if (!questions.length && !explicit && set) {
    set = null;
    questions = pick(null);
  }
  if (!questions.length) {
    app.toast(review ? 'Nothing to review: your latest answer to every question you have seen is correct.'
      : 'No questions match these filters.');
    return;
  }
  const mode = review ? 'review' : 'quiz';
  quiz = {
    mode, questions, idx: 0, selected: new Set(), reveal: null, results: [],
    shown: questions.map((q) => shuffleOptions(q, app.rng)),
    sessionId: `${mode}-${nowIso()}`, session: null,
    settings: { n, domain, skill, difficulty, set, review },
    overallBefore: compute(skillsMap, progress).overall,
    shownAt: Date.now(),
  };
  app.navigate('#/practice/run');
}

export function renderPractice(app, sub) {
  if (sub === 'run' && quiz) return runView(app);
  if (sub === 'done' && quiz) return resultsView(app);
  return setupView(app);
}

function setupView(app) {
  const { skillsMap, bank } = app.data;
  const reviewN = countReview(bank, app.store.progress);
  const domainSel = h('select', { id: 'f-domain', onChange: (e) => { setup.domain = e.target.value; setup.skill = ''; app.render(); } },
    h('option', { value: '' }, 'All domains'),
    skillsMap.domains.map((d) => h('option', { value: d.id, selected: setup.domain === d.id ? true : null }, d.name)));
  const skillSel = h('select', { id: 'f-skill', onChange: (e) => { setup.skill = e.target.value; } },
    h('option', { value: '' }, 'All skills (adaptive)'),
    skillsMap.domains.filter((d) => !setup.domain || d.id === setup.domain).map((d) =>
      h('optgroup', { label: d.name }, d.skillIds.map((sid) =>
        h('option', { value: sid, selected: setup.skill === sid ? true : null }, skillsMap.skills.get(sid).name)))));
  const diffSel = h('select', { id: 'f-diff', onChange: (e) => { setup.difficulty = e.target.value; } },
    [['', 'Any difficulty'], ['1', 'Easy'], ['2', 'Medium'], ['3', 'Hard']].map(([v, t]) =>
      h('option', { value: v, selected: setup.difficulty === v ? true : null }, t)));
  const sizes = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Number of questions' },
    [5, 10, 20, 40].map((n) => h('label', { class: setup.n === n ? 'seg on' : 'seg' },
      h('input', { type: 'radio', name: 'n', value: n, checked: setup.n === n, onChange: () => { setup.n = n; app.render(); } }),
      String(n))));
  const start = () => startQuiz(app, { n: setup.n, domain: setup.domain || null, skill: setup.skill || null,
                                       difficulty: setup.difficulty ? Number(setup.difficulty) : null });
  return h('div', { class: 'view' },
    h('h1', {}, 'Practice'),
    card('Practice quiz',
      h('p', { class: 'muted' }, 'You get the explanation after every answer. Without filters the trainer picks the skills ' +
        'where you can gain the most readiness: low mastery and high exam weight first, unseen questions before repeats.'),
      h('div', { class: 'form' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Questions'), sizes),
        h('label', { class: 'field', for: 'f-domain' }, h('span', { class: 'field-label' }, 'Domain'), domainSel),
        h('label', { class: 'field', for: 'f-skill' }, h('span', { class: 'field-label' }, 'Skill'), skillSel),
        h('label', { class: 'field', for: 'f-diff' }, h('span', { class: 'field-label' }, 'Difficulty'), diffSel)),
      h('div', { class: 'actions' }, button('Start practice', start, { kind: 'primary' }))),
    card('Review mistakes',
      h('p', { class: 'muted' }, reviewN
        ? `${reviewN} question(s) where your latest answer was not fully correct. Oldest mistakes come first.`
        : 'No mistakes to review right now.'),
      h('div', { class: 'actions' }, button('Start review', () => startQuiz(app, { review: true, n: 10 }),
        { disabled: !reviewN }))),
    h('p', { class: 'muted small' }, 'Keyboard: press A-F to choose, Enter to submit and to go to the next question.'));
}

function runView(app) {
  const q = quiz.questions[quiz.idx];
  const shown = quiz.shown[quiz.idx];
  const need = q.answer.length;
  const last = quiz.idx === quiz.questions.length - 1;

  const toggle = (orig) => {
    if (quiz.reveal) return;
    if (need === 1) quiz.selected = new Set([orig]);
    else if (quiz.selected.has(orig)) quiz.selected.delete(orig);
    else if (quiz.selected.size < need) quiz.selected.add(orig);
    app.focusAfter = `input[data-orig="${orig}"]`;
    app.render();
  };
  const submit = () => {
    if (quiz.reveal || quiz.selected.size !== need) return;
    const picked = [...quiz.selected];
    const score = answerScore(q.answer, picked);
    const progress = app.store.progress;
    const rec = progress.addAttempt(q.id, q.skill, score, picked, quiz.mode, quiz.sessionId);
    rec.secs = Math.max(0, Math.round((Date.now() - quiz.shownAt) / 1000)); // time on this question (Statistics page)
    quiz.results.push({ q, score, picked, shown });
    if (!quiz.session) {
      quiz.session = { id: quiz.sessionId, mode: quiz.mode, started: nowIso(), ended: nowIso(), answered: 0, score_pct: 0 };
      progress.sessions.push(quiz.session);
    }
    const points = quiz.results.reduce((a, r) => a + r.score, 0);
    Object.assign(quiz.session, { ended: nowIso(), answered: quiz.results.length,
                                  score_pct: Math.round((1000 * points) / quiz.results.length) / 10 });
    app.store.save();
    quiz.reveal = { score };
    app.focusAfter = '.feedback';
    app.render();
  };
  const next = () => {
    if (last) { app.navigate('#/practice/done'); return; }
    quiz.idx++;
    quiz.selected = new Set();
    quiz.reveal = null;
    quiz.shownAt = Date.now();
    app.render();
    window.scrollTo({ top: 0 });
  };
  app.onKey = (e) => {
    const k = e.key.toUpperCase();
    const i = LETTERS.indexOf(k);
    if (k.length === 1 && i >= 0 && i < shown.length && !quiz.reveal) { toggle(shown[i].orig); e.preventDefault(); }
    else if (e.key === 'Enter') { quiz.reveal ? next() : submit(); e.preventDefault(); }
  };

  const done = quiz.results.length;
  const correct = quiz.results.filter((r) => r.score === 1).length;
  return h('div', { class: 'view practice-run' },
    h('div', { class: 'run-head' },
      h('div', {}, h('strong', {}, quiz.mode === 'review' ? 'Review' : 'Practice'),
        h('span', { class: 'muted' }, ` · ${correct} of ${done} correct so far`)),
      button('End', () => app.navigate(done ? '#/practice/done' : '#/practice'), { kind: 'ghost' })),
    h('div', { class: 'progressbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': quiz.questions.length,
               'aria-valuenow': quiz.idx + (quiz.reveal ? 1 : 0), 'aria-label': 'Quiz progress' },
      h('div', { style: { width: `${(100 * (quiz.idx + (quiz.reveal ? 1 : 0))) / quiz.questions.length}%` } })),
    h('section', { class: 'card' },
      questionView(app, q, { shown, selected: quiz.selected, onToggle: toggle, reveal: quiz.reveal,
                             number: quiz.idx + 1, total: quiz.questions.length }),
      h('div', { class: 'actions sticky-actions' },
        quiz.reveal
          ? button(last ? 'See results' : 'Next question', next, { kind: 'primary' })
          : button(need > 1 ? `Submit (${quiz.selected.size}/${need} chosen)` : 'Submit answer', submit,
            { kind: 'primary', disabled: quiz.selected.size !== need }))));
}

function resultsView(app) {
  const { skillsMap } = app.data;
  const results = quiz.results;
  const points = results.reduce((a, r) => a + r.score, 0);
  const after = compute(skillsMap, app.store.progress).overall;
  const delta = after - quiz.overallBefore;
  const again = () => startQuiz(app, quiz.settings);
  return h('div', { class: 'view' },
    h('h1', {}, quiz.mode === 'review' ? 'Review finished' : 'Practice finished'),
    card(null,
      h('div', { class: 'result-row' },
        h('div', {}, h('div', { class: 'label' }, 'Score'),
          h('div', { class: 'result-value' }, results.length ? fmtPct((100 * points) / results.length, 0) : '–'),
          h('div', { class: 'muted' }, `${points % 1 ? points.toFixed(2) : points} of ${results.length} point(s)`)),
        h('div', {}, h('div', { class: 'label' }, 'Overall readiness'),
          h('div', { class: 'result-value' }, fmtPct(after)),
          h('div', { class: 'muted' }, `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} points this session`))),
      h('div', { class: 'actions' },
        button(quiz.mode === 'review' ? 'Review more' : `Another ${quiz.settings.n} questions`, again, { kind: 'primary' }),
        button('Dashboard', () => app.navigate('#/dashboard')))),
    results.length ? card('Your answers', h('ol', { class: 'answer-list' }, results.map((r) => {
      const sk = skillsMap.skills.get(r.q.skill);
      const kind = r.score === 1 ? 'good' : r.score === 0 ? 'critical' : 'warning';
      return h('li', {},
        badge(kind, r.score === 1 ? 'Correct' : r.score === 0 ? 'Wrong' : `${Math.round(r.score * 100)}%`),
        h('details', {}, h('summary', {}, h('span', { class: 'answer-q' }, r.q.question.split('\n')[0].slice(0, 140) +
          (r.q.question.length > 140 ? '…' : '')), h('span', { class: 'muted small' }, ` · ${sk.name}`)),
          h('p', {}, h('strong', {}, 'Correct: '), r.shown.filter((o) => r.q.answer.includes(o.orig)).map((o) => o.text).join(' | ')),
          h('p', { class: 'muted' }, r.q.explanation),
          h('p', {}, externalLink('Microsoft Learn', r.q.learn_url))));
    }))) : null);
}
