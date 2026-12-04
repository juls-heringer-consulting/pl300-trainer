// Dashboard: what to do next, a short summary, readiness and its rules, domains, weakest skills, mock history.
import { compute, fullMocks, pct, READY_MIN_DOMAIN, READY_MOCK_SCORE, READY_OVERALL, weakestSkills } from '../scoring.js';
import { buildStats } from '../stats.js';
import { badge, button, card, externalLink, fmtDate, fmtDuration, fmtPct, h, icon, linkButton, meter, s } from '../ui.js';
import { startQuiz } from './practice.js';

export const PRACTICE_ASSESSMENT_URL = 'https://aka.ms/PL300-PA';

export function renderDashboard(app) {
  const { skillsMap, bank } = app.data;
  const progress = app.store.progress;
  const r = compute(skillsMap, progress);
  const st = buildStats(app.data, progress, { range: 'all' });
  const days = new Set(progress.attempts.map((a) => a.ts.slice(0, 10)));
  const sum = (k) => st.sets.reduce((acc, x) => acc + x[k], 0);
  const seen = sum('seen');
  const answers = sum('answers');
  const open = sum('open');
  const accuracy = answers ? `${((100 * sum('points')) / answers).toFixed(0)}%` : '–';

  const readiness = h('section', { class: 'card readiness' },
    h('div', { class: 'readiness-main' },
      h('div', { class: 'label' }, 'Overall readiness'),
      h('div', { class: 'readiness-row' },
        h('span', { class: 'readiness-value' }, fmtPct(r.overall)),
        r.ready ? badge('good', 'Ready to book') : badge('neutral', 'Not ready yet')),
      meter(r.overall, { threshold: READY_OVERALL, label: 'Overall readiness' }),
      h('div', { class: 'muted small' }, `The marker shows the ${READY_OVERALL}% needed.`)),
    h('ul', { class: 'checklist', 'aria-label': 'Ready-to-book conditions' },
      r.checks.map((c) => h('li', { class: c.passed ? 'ok' : 'missing' },
        icon(c.passed ? 'check' : 'dash', c.passed ? 'met' : 'not met'),
        h('div', {}, h('div', {}, c.name.replace('>=', '≥')), h('div', { class: 'muted small' }, c.detail))))));

  const summary = h('section', { class: 'tiles', 'aria-label': 'Summary' },
    tile('Questions seen', `${seen.toLocaleString('en-US')} / ${bank.questions.length.toLocaleString('en-US')}`),
    tile('Accuracy', accuracy),
    tile('Open mistakes', open.toLocaleString('en-US')),
    tile('Days practised', String(days.size)));

  const actions = h('div', { class: 'actions' },
    button('Practice 10 questions', () => startQuiz(app, { n: 10 }), { kind: 'primary' }),
    button(open ? `Review mistakes (${open})` : 'Review mistakes', () => startQuiz(app, { review: true, n: 10 }), { disabled: !open }),
    linkButton('Mock exam', '#/mock'));

  const domains = card('Domains',
    h('p', { class: 'muted small' }, `Each domain must reach ${READY_MIN_DOMAIN}% (marker). Overall = sum of domain score × exam weight.`),
    h('div', { class: 'domain-list' }, r.domains.map((d) => {
      const ok = pct(d.score) >= READY_MIN_DOMAIN;
      return h('div', { class: 'domain-row' },
        h('div', { class: 'domain-head' },
          h('a', { href: `#/skills/${d.id}`, class: 'domain-name' }, d.name),
          h('span', { class: 'muted small' }, `exam weight ${d.weight.toFixed(1)}%`)),
        h('div', { class: 'domain-bar' },
          meter(d.score, { threshold: READY_MIN_DOMAIN, label: `${d.name} score` }),
          h('span', { class: 'domain-value' }, fmtPct(d.score)),
          h('span', { class: `domain-status ${ok ? 'ok' : 'missing'}` }, ok ? 'passes' : `below ${READY_MIN_DOMAIN}%`)));
    })));

  const weakest = card('Weakest skills',
    h('p', { class: 'muted small' }, 'Lowest mastery first. Mastery = your last 5 answers on a skill, newest counts most.'),
    h('ol', { class: 'weak-list' }, weakestSkills(r).map((sk) => h('li', {},
      h('div', { class: 'weak-name' }, sk.name,
        h('div', { class: 'muted small' }, `${skillsMap.domain(sk.domainId).name} · ${sk.attempts} attempt(s)`)),
      h('div', { class: 'weak-bar' }, meter(sk.mastery, { size: 'sm', label: `${sk.name} mastery` }),
        h('span', { class: 'weak-value' }, `${pct(sk.mastery).toFixed(0)}%`)),
      button('Practice', () => startQuiz(app, { n: 5, skill: sk.id }), { kind: 'ghost' })))));

  return h('div', { class: 'view dashboard' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Dashboard'),
      h('p', { class: 'muted' }, nextHint(r, progress))),
    actions,
    summary,
    readiness,
    domains,
    h('div', { class: 'grid-2' }, weakest, mockHistory(app, progress)),
    r.ready ? h('p', { class: 'muted small' }, 'Before you book, take Microsoft’s free ',
      externalLink('Practice Assessment', PRACTICE_ASSESSMENT_URL), ' as an independent check.') : null,
    h('p', { class: 'disclaimer muted small' },
      'Self-assessment only, not an official predictor of your exam result. ',
      h('a', { href: '#/stats' }, 'More statistics')));
}

function nextHint(r, progress) {
  if (!progress.attempts.length) return 'Start with 10 questions. The trainer picks the skills where you can gain the most.';
  if (r.ready) return 'All conditions are met. Keep your skills fresh and check yourself with the official Practice Assessment.';
  if (pct(r.overall) < 75) return 'Keep practising: each skill needs 5 answers to reach full mastery.';
  if (fullMocks(progress).length < 2) return 'You are getting close. Take a full mock exam (50 questions, 100 minutes) to test yourself under exam conditions.';
  return 'Close the gaps in your weakest skills, then take another mock exam.';
}

function tile(label, value) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value));
}

function mockHistory(app, progress) {
  const mocks = [...progress.mocks].sort((a, b) => (a.ended < b.ended ? -1 : 1));
  if (!mocks.length) {
    return card('Mock exam history', h('p', { class: 'muted' },
      `No mock exams yet. You need two full mock exams of ${READY_MOCK_SCORE}% or more in a row.`),
      linkButton('Start a mock exam', '#/mock', 'secondary'));
  }
  const counted = new Set(fullMocks(progress).map((m) => m.id));
  const { skillsMap } = app.data;
  const table = h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, ['Date', 'Score', 'Answered', 'Time', 'Counts'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, [...mocks].reverse().map((m) => h('tr', {},
      h('td', {}, fmtDate(m.ended)),
      h('td', { class: 'num' }, fmtPct(m.score_pct)),
      h('td', { class: 'num' }, `${m.answered}/${m.questions}${m.timed_out ? ' (time up)' : ''}`),
      h('td', { class: 'num' }, fmtDuration(m.duration_s || 0)),
      h('td', {}, counted.has(m.id) ? 'yes' : m.complete ? 'no (shortened)' : 'no (abandoned)'),
    ))));
  return card('Mock exam history', mockChart(mocks, counted),
    h('details', { class: 'table-view' }, h('summary', {}, 'Table view'), table,
      h('p', { class: 'muted small' }, 'Per domain (latest): ',
        Object.entries(mocks[mocks.length - 1].per_domain || {}).map(([d, v]) =>
          `${skillsMap.domain(d)?.name ?? d} ${v.toFixed(0)}%`).join(' · '))));
}

/** Single-series column chart of mock scores with an 80% target line; hover/focus tooltip. */
function mockChart(mocks, counted) {
  const W = 440;
  const H = 220;
  const m = { l: 32, r: 76, t: 16, b: 26 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const y = (v) => m.t + ph - (v / 100) * ph;
  const band = pw / Math.max(mocks.length, 1);
  const bw = Math.min(24, band * 0.6);
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  const showTip = (mk, i, ev) => {
    tip.replaceChildren(
      h('strong', {}, fmtPct(mk.score_pct)),
      h('div', {}, `Mock #${i + 1} · ${fmtDate(mk.ended)}`),
      h('div', { class: 'muted' }, counted.has(mk.id) ? 'counts as full mock' : mk.complete ? 'shortened, does not count' : 'abandoned, does not count'));
    tip.hidden = false;
    const box = ev.currentTarget.closest('.chart').getBoundingClientRect();
    const r = ev.currentTarget.getBoundingClientRect();
    tip.style.left = `${Math.min(r.left - box.left + r.width / 2, box.width - 90)}px`;
    tip.style.top = `${Math.max(r.top - box.top - 8, 0)}px`;
  };
  const hideTip = () => { tip.hidden = true; };

  const grid = [0, 20, 40, 60, 80, 100].map((v) => s('g', {},
    s('line', { x1: m.l, x2: m.l + pw, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'gridline' }),
    s('text', { x: m.l - 6, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, String(v))));
  const bars = mocks.map((mk, i) => {
    const cx = m.l + band * i + band / 2;
    const v = Math.max(0, Math.min(100, mk.score_pct));
    const top = y(v);
    const base = y(0);
    const rad = Math.min(4, base - top);
    const x0 = cx - bw / 2;
    const d = `M${x0},${base} V${top + rad} Q${x0},${top} ${x0 + rad},${top} H${x0 + bw - rad} Q${x0 + bw},${top} ${x0 + bw},${top + rad} V${base} Z`;
    const label = `Mock ${i + 1}, ${fmtDate(mk.ended)}: ${fmtPct(mk.score_pct)}, ${counted.has(mk.id) ? 'counts' : 'does not count'}`;
    return s('g', { class: `bar ${counted.has(mk.id) ? 'bar-counted' : 'bar-other'}`, tabindex: 0, role: 'img', 'aria-label': label,
                    onPointerenter: (e) => showTip(mk, i, e), onPointerleave: hideTip, onFocus: (e) => showTip(mk, i, e), onBlur: hideTip },
      s('rect', { x: m.l + band * i, y: m.t, width: band, height: ph, class: 'hit' }),
      v > 0 ? s('path', { d, class: 'bar-mark' }) : null,
      mocks.length <= 12 ? s('text', { x: cx, y: H - 8, class: 'tick', 'text-anchor': 'middle' }, `#${i + 1}`) : null);
  });
  const last = mocks[mocks.length - 1];
  const lastX = m.l + band * (mocks.length - 1) + band / 2;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'group', 'aria-label': 'Mock exam scores' },
    ...grid,
    ...bars,
    s('line', { x1: m.l, x2: m.l + pw, y1: y(READY_MOCK_SCORE), y2: y(READY_MOCK_SCORE), class: 'refline' }),
    s('text', { x: m.l + pw + 6, y: y(READY_MOCK_SCORE) + 4, class: 'refline-label' }, `${READY_MOCK_SCORE}% target`),
    s('text', { x: lastX, y: y(Math.min(100, last.score_pct)) - 6, class: 'value-label', 'text-anchor': 'middle' }, fmtPct(last.score_pct, 0)));
  const anyOther = mocks.some((mk) => !counted.has(mk.id));
  return h('div', { class: 'chart' },
    anyOther ? h('div', { class: 'legend' },
      h('span', { class: 'legend-item' }, h('span', { class: 'swatch swatch-counted' }), 'Full mock (counts)'),
      h('span', { class: 'legend-item' }, h('span', { class: 'swatch swatch-other' }), 'Shortened or abandoned')) : null,
    svg, tip);
}
