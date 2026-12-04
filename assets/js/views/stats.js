// Statistics: when and how much you practised, how readiness developed, and what you practised.
// Everything is computed from the saved progress (stats.js); nothing new needs to be recorded,
// so the full history is shown, including answers given before this page existed.
import { barRows, columnChart, heatGrid, heatLegend, legend, lineChart, tableView, tipRow } from '../charts.js';
import { READY_MIN_DOMAIN, READY_OVERALL } from '../scoring.js';
import { accuracyOf, BREAK_S, buildStats, MODE_LABELS, parseDay, RANGES, ROLLING_N, WEEKDAYS, WEEKLY_AFTER_DAYS } from '../stats.js';
import { card, fmtDate, h, linkButton } from '../ui.js';
import { dayLong, fmtAcc, fmtN, fmtStudy, plural, practiceCalendar } from './calendar.js';

const RANGE_KEY = 'pl300.statsRange';
const SESSIONS_SHOWN = 30;
let range = null;

function currentRange() {
  if (range) return range;
  try { range = localStorage.getItem(RANGE_KEY); } catch { /* storage blocked: default below */ }
  if (!RANGES.some((r) => r.id === range)) range = 'all';
  return range;
}

function setRange(app, id) {
  range = id;
  try { localStorage.setItem(RANGE_KEY, id); } catch { /* not remembered, still applied */ }
  app.render();
}

// ---------------------------------------------------------------- formatting
const fmtPct1 = (x) => `${x.toFixed(1)}%`;
const dayShort = (key) => parseDay(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export { fmtStudy };
const DOMAIN_CLS = ['s1', 's2', 's3', 's4'];

function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value),
    sub ? h('div', { class: 'tile-sub muted small' }, sub) : null);
}

function chartCard(title, sub, ...children) {
  return h('section', { class: 'card' }, h('h2', { class: 'card-title' }, title),
    sub ? h('p', { class: 'muted small chart-sub' }, sub) : null, ...children);
}

export function renderStats(app) {
  const { skillsMap } = app.data;
  const progress = app.store.progress;
  const rid = currentRange();
  const st = buildStats(app.data, progress, { range: rid });

  const head = [h('h1', {}, 'Statistics'),
    h('p', { class: 'muted' }, 'When and how much you practised, how your readiness developed and what you practised. ' +
      'Built from every answer you have saved, on all your computers if you sync.')];

  if (!st.allTime.answers && !st.sessions.length) {
    return h('div', { class: 'view stats' }, ...head,
      card('No practice yet', h('p', { class: 'muted' }, 'Answer a few questions and your statistics appear here.'),
        h('div', { class: 'actions' }, linkButton('Start practising', '#/practice', 'primary'))));
  }

  const filter = h('div', { class: 'filter-bar' },
    h('span', { class: 'field-label' }, 'Period'),
    h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Period' },
      RANGES.map((r) => h('label', { class: rid === r.id ? 'seg on' : 'seg' },
        h('input', { type: 'radio', name: 'stats-range', value: r.id, checked: rid === r.id, onChange: () => setRange(app, r.id) }),
        r.label))),
    h('span', { class: 'muted small' }, `${dayShort(st.range.from)} – ${dayShort(st.range.to)} · ${plural(st.range.days, 'day')}`));

  return h('div', { class: 'view stats' }, ...head,
    calendarCard(app),
    filter,
    st.empty ? h('p', { class: 'notice' }, 'No answers in this period. The charts below show the whole period anyway; choose a longer period to see more.') : null,
    tiles(st),
    h('div', { class: 'grid-even' }, answersCard(st), timeCard(st)),
    readinessCard(st, skillsMap),
    domainTrendCard(st, skillsMap),
    h('div', { class: 'grid-even' }, accuracyCard(st), coverageCard(st)),
    h('div', { class: 'grid-even' }, punchCard(st), daypartCard(st)),
    h('div', { class: 'grid-even' }, domainCard(st), difficultyCard(st)),
    h('div', { class: 'grid-even' }, learningCard(st), masteryCard(st)),
    sessionsCard(st),
    methodCard());
}

// ---------------------------------------------------------------- tiles
function tiles(st) {
  const t = st.totals;
  const a = st.allTime;
  const L = st.learning;
  return h('section', { class: 'tiles', 'aria-label': 'Totals for the period' },
    tile('Answers', fmtN(t.answers), `${fmtN(t.correct)} correct · ${fmtN(t.partial)} partly · ${fmtN(t.wrong)} wrong`),
    tile('Study time', fmtStudy(t.seconds), t.mocks ? `including ${plural(t.mocks, 'mock exam')}` : 'practice and review'),
    tile('Active days', fmtN(t.activeDays), `of ${plural(st.range.days, 'day')} in this period`),
    tile('Streak', plural(a.streak.current, 'day'), `longest ${plural(a.streak.longest, 'day')}`),
    tile('Accuracy', fmtAcc(t.accuracy), 'average score per answer'),
    tile('Questions seen', `${fmtN(a.seen)} / ${fmtN(a.bankSize)}`, `${fmtN(t.uniqueQuestions)} different ones in this period`),
    tile('Per active day', t.activeDays ? `${fmtN(t.perActiveDay)} answers` : '–',
      t.activeDays ? `${fmtStudy(t.seconds / t.activeDays)} on average` : 'no active days'),
    tile('Mistakes fixed', L.retried ? fmtAcc((100 * L.fixed) / L.retried) : '–',
      L.retried ? `${fmtN(L.fixed)} of ${fmtN(L.retried)} right on the next try · ${fmtN(a.openMistakes)} open` : `${fmtN(a.openMistakes)} open mistakes`));
}

// ---------------------------------------------------------------- calendar (always the last 12 months)
function calendarCard(app) {
  const cal = practiceCalendar(app.store.progress);
  return chartCard('Practice calendar', cal.sub, cal.legend, cal.chart, cal.table);
}

// ---------------------------------------------------------------- answers and time per day
function bucketName(st, b) {
  return st.range.weekly ? `Week of ${dayShort(b.key)}` : dayLong(b.key);
}

function answersCard(st) {
  const series = [{ name: 'Correct', cls: 'c-correct' }, { name: 'Partly correct', cls: 'c-partial' }, { name: 'Wrong', cls: 'c-wrong' }];
  const per = st.range.weekly ? 'week' : 'day';
  return chartCard(`Answers per ${per}`, 'Stacked by result. Partly correct = some of several right answers chosen.',
    legend(series),
    columnChart({
      rows: st.buckets.map((b) => ({ values: [b.correct, b.partial, b.wrong] })),
      series,
      label: (i) => dayShort(st.buckets[i].key),
      aria: `Answers per ${per}, stacked by correct, partly correct and wrong`,
      tipFor: (i) => {
        const b = st.buckets[i];
        return [h('div', { class: 'tip-title' }, bucketName(st, b)),
          tipRow(null, plural(b.answers, 'answer'), b.answers ? `accuracy ${fmtAcc(accuracyOf(b))}` : ''),
          b.answers ? tipRow('c-correct', fmtN(b.correct), 'correct') : null,
          b.partial ? tipRow('c-partial', fmtN(b.partial), 'partly') : null,
          b.answers ? tipRow('c-wrong', fmtN(b.wrong), 'wrong') : null];
      },
    }),
    tableView([st.range.weekly ? 'Week of' : 'Day', 'Answers', 'Correct', 'Partly', 'Wrong', 'Accuracy'],
      st.buckets.filter((b) => b.answers).reverse().map((b) => [st.range.weekly ? dayShort(b.key) : dayLong(b.key),
        fmtN(b.answers), fmtN(b.correct), fmtN(b.partial), fmtN(b.wrong), fmtAcc(accuracyOf(b))]),
      { numeric: [1, 2, 3, 4, 5] }));
}

function timeCard(st) {
  const per = st.range.weekly ? 'week' : 'day';
  const mins = st.buckets.map((b) => b.seconds / 60);
  return chartCard(`Study time per ${per}`, 'Minutes spent answering, including mock exams.',
    columnChart({
      rows: mins.map((m) => ({ values: [m] })),
      series: [{ name: 'Minutes', cls: 's1' }],
      integer: true,
      label: (i) => dayShort(st.buckets[i].key),
      aria: `Study minutes per ${per}`,
      tipFor: (i) => {
        const b = st.buckets[i];
        return [h('div', { class: 'tip-title' }, bucketName(st, b)), tipRow(null, fmtStudy(b.seconds), plural(b.answers, 'answer'))];
      },
    }),
    tableView([st.range.weekly ? 'Week of' : 'Day', 'Study time', 'Answers'],
      st.buckets.filter((b) => b.seconds > 0).reverse().map((b) => [st.range.weekly ? dayShort(b.key) : dayLong(b.key), fmtStudy(b.seconds), fmtN(b.answers)]),
      { numeric: [1, 2] }));
}

// ---------------------------------------------------------------- readiness and domains over time
function readinessCard(st, skillsMap) {
  const tl = st.timeline;
  const first = tl[0];
  const last = tl[tl.length - 1];
  const delta = last && first ? last.overall - first.overall : 0;
  return chartCard('Readiness over time',
    `Overall readiness at the end of each day, recalculated from your answers up to that day. ` +
    `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} points in this period; now ${fmtPct1(last?.overall ?? 0)}.`,
    lineChart({
      rows: tl.map((p) => ({ values: [p.overall] })),
      series: [{ name: 'Overall readiness', cls: 's1', area: true }],
      refs: [{ value: READY_OVERALL, label: `${READY_OVERALL}% needed` }],
      label: (i) => dayShort(tl[i].day),
      aria: 'Overall readiness per day',
      tipFor: (i) => {
        const p = tl[i];
        const prev = tl[i - 1];
        const ch = prev ? p.overall - prev.overall : null;
        return [h('div', { class: 'tip-title' }, dayLong(p.day)), tipRow('s1', fmtPct1(p.overall), 'overall readiness'),
          ch !== null && Math.abs(ch) >= 0.05 ? h('div', { class: 'muted' }, `${ch > 0 ? '+' : ''}${ch.toFixed(1)} points that day`) : null,
          h('div', { class: 'muted' }, plural(p.answers, 'answer'))];
      },
    }),
    tableView(['Day', 'Overall', ...skillsMap.domains.map((d) => d.name), 'Answers'],
      tl.filter((p, i) => p.answers || i === tl.length - 1).reverse().map((p) => [dayLong(p.day), fmtPct1(p.overall),
        ...skillsMap.domains.map((d) => fmtPct1(p.domains[d.id])), fmtN(p.answers)]),
      { numeric: [1, 2, 3, 4, 5, 6], summary: 'Table view (days with answers)' }));
}

function domainTrendCard(st, skillsMap) {
  const tl = st.timeline;
  const series = skillsMap.domains.map((d, k) => ({ name: d.name, cls: DOMAIN_CLS[k] || 's1' }));
  return chartCard('Domain scores over time', `Each domain needs ${READY_MIN_DOMAIN}% for READY.`,
    legend(series.map((x) => ({ ...x, kind: 'line' }))),
    lineChart({
      rows: tl.map((p) => ({ values: skillsMap.domains.map((d) => p.domains[d.id]) })),
      series,
      refs: [{ value: READY_MIN_DOMAIN, label: `${READY_MIN_DOMAIN}% per domain` }],
      label: (i) => dayShort(tl[i].day),
      aria: 'Domain scores per day',
      tipFor: (i) => [h('div', { class: 'tip-title' }, dayLong(tl[i].day)),
        ...skillsMap.domains.map((d, k) => ({ d, k, v: tl[i].domains[d.id] })).sort((a, b) => b.v - a.v)
          .map(({ d, k, v }) => tipRow(series[k].cls, fmtPct1(v), d.name))],
    }));
}

// ---------------------------------------------------------------- accuracy and coverage
function accuracyCard(st) {
  const tl = st.timeline;
  const series = [{ name: 'Accuracy that day', cls: 'c-muted', kind: 'dots' }, { name: `Last ${ROLLING_N} answers`, cls: 's1' }];
  return chartCard('Accuracy trend', `Dots: average score of each day’s answers. Line: average of your ${ROLLING_N} most recent answers.`,
    legend([{ ...series[0], kind: 'dot' }, { ...series[1], kind: 'line' }]),
    lineChart({
      rows: tl.map((p) => ({ values: [p.dayAccuracy, p.rolling] })),
      series,
      label: (i) => dayShort(tl[i].day),
      aria: 'Accuracy per day and rolling accuracy',
      tipFor: (i) => {
        const p = tl[i];
        return [h('div', { class: 'tip-title' }, dayLong(p.day)),
          p.answers ? tipRow('c-muted', fmtAcc(p.dayAccuracy), `that day (${plural(p.answers, 'answer')})`) : h('div', { class: 'muted' }, 'no answers that day'),
          p.rolling !== null ? tipRow('s1', fmtAcc(p.rolling), `last ${ROLLING_N} answers`) : null];
      },
    }));
}

function coverageCard(st) {
  const tl = st.timeline;
  const a = st.allTime;
  const series = [{ name: 'Questions seen', cls: 's1', area: true }, { name: 'Skills started', cls: 'c-muted' }];
  return chartCard('Coverage', `Share of the ${fmtN(a.bankSize)} questions and ${a.skills} skills you have answered at least once.`,
    legend(series.map((x) => ({ ...x, kind: 'line' }))),
    lineChart({
      rows: tl.map((p) => ({ values: [p.seenPct, p.skillsPct] })),
      series,
      label: (i) => dayShort(tl[i].day),
      aria: 'Questions seen and skills started over time',
      tipFor: (i) => {
        const p = tl[i];
        return [h('div', { class: 'tip-title' }, dayLong(p.day)),
          tipRow('s1', `${fmtN(p.seen)} / ${fmtN(a.bankSize)}`, 'questions seen'),
          tipRow('c-muted', `${p.skillsStarted} / ${a.skills}`, 'skills started')];
      },
    }));
}

// ---------------------------------------------------------------- when
function punchCard(st) {
  const hours = Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? String(i).padStart(2, '0') : ''));
  return chartCard('When you practise', 'Answers by weekday and hour of the day.',
    heatLegend(),
    heatGrid({
      rowLabels: WEEKDAYS,
      colLabels: hours,
      cellMax: 22,
      cellMin: 7,
      aria: 'Answers by weekday and hour',
      cell: (r, c) => {
        const x = st.punch[r][c];
        return { v: x.answers, tip: [h('strong', {}, plural(x.answers, 'answer')),
          h('div', {}, `${WEEKDAYS[r]} ${String(c).padStart(2, '0')}:00–${String(c + 1).padStart(2, '0')}:00`),
          x.answers ? h('div', { class: 'muted' }, `accuracy ${fmtAcc((100 * x.points) / x.answers)}`) : null] };
      },
    }),
    tableView(['Weekday', 'Answers', 'Active days', 'Study time', 'Accuracy'],
      st.weekdays.map((w) => [w.label, fmtN(w.answers), fmtN(w.days), fmtStudy(w.seconds), fmtAcc(accuracyOf(w))]),
      { numeric: [1, 2, 3, 4] }));
}

function daypartCard(st) {
  const maxP = Math.max(1, ...st.dayparts.map((p) => p.answers));
  const maxW = Math.max(1, ...st.weekdays.map((w) => w.answers));
  const best = [...st.dayparts].filter((p) => p.answers >= 10).sort((a, b) => accuracyOf(b) - accuracyOf(a))[0];
  return chartCard('Time of day and weekday', best ? `Your best time of day: ${best.label.split(' ')[0].toLowerCase()} ` +
    `(${fmtAcc(accuracyOf(best))} accuracy).` : 'Answers and accuracy by time of day and weekday.',
    h('h3', { class: 'sub-head' }, 'Time of day'),
    barRows(st.dayparts.map((p) => ({ label: p.label, sub: p.answers ? `accuracy ${fmtAcc(accuracyOf(p))}` : 'no answers',
      bars: [{ value: p.answers, cls: 's1', text: fmtN(p.answers) }] })), { max: maxP }),
    h('h3', { class: 'sub-head' }, 'Weekday'),
    barRows(st.weekdays.map((w) => ({ label: w.label, sub: w.answers ? `accuracy ${fmtAcc(accuracyOf(w))}` : null,
      bars: [{ value: w.answers, cls: 's1', text: fmtN(w.answers) }] })), { max: maxW }));
}

// ---------------------------------------------------------------- what
function domainCard(st) {
  const max = Math.max(1, ...st.domains.flatMap((d) => [d.share, d.weight]));
  return chartCard('Practice by domain', 'Your share of answers next to the domain’s exam weight. Practise more where your bar is shorter.',
    legend([{ name: 'Your answers', cls: 's1' }, { name: 'Exam weight', cls: 'c-muted' }]),
    barRows(st.domains.map((d) => ({ label: d.name, sub: d.answers ? `${plural(d.answers, 'answer')} · accuracy ${fmtAcc(accuracyOf(d))}` : 'no answers',
      bars: [{ value: d.share, cls: 's1', text: `${d.share.toFixed(0)}%` }, { value: d.weight, cls: 'c-muted', text: `${d.weight.toFixed(1)}%` }] })), { max }));
}

function difficultyCard(st) {
  const rows = (list) => barRows(list.map((r) => ({ label: r.label, sub: plural(r.answers, 'answer'),
    bars: [{ value: accuracyOf(r) ?? 0, cls: 's1', text: fmtAcc(accuracyOf(r)) }] })), { max: 100 });
  return chartCard('Accuracy by difficulty and format', 'Average score per answer.',
    h('h3', { class: 'sub-head' }, 'Difficulty'), rows(st.difficulty),
    h('h3', { class: 'sub-head' }, 'Question format'), rows(st.types));
}

function learningCard(st) {
  const L = st.learning;
  const maxM = Math.max(1, ...st.modes.map((m) => m.seconds));
  return chartCard('How you learn', 'First answer to a question versus answers to questions you had seen before.',
    barRows([
      { label: 'First try', sub: plural(L.first.answers, 'answer'), bars: [{ value: accuracyOf(L.first) ?? 0, cls: 's1', text: fmtAcc(accuracyOf(L.first)) }] },
      { label: 'Repeated question', sub: plural(L.repeat.answers, 'answer'), bars: [{ value: accuracyOf(L.repeat) ?? 0, cls: 's1', text: fmtAcc(accuracyOf(L.repeat)) }] },
      { label: 'Mistake fixed next time', sub: `${fmtN(L.fixed)} of ${fmtN(L.retried)}`,
        bars: [{ value: L.retried ? (100 * L.fixed) / L.retried : 0, cls: 's1', text: L.retried ? fmtAcc((100 * L.fixed) / L.retried) : '–' }] },
    ], { max: 100 }),
    h('h3', { class: 'sub-head' }, 'Time by activity'),
    barRows(st.modes.map((m) => ({ label: m.label,
      sub: m.id === 'mock' ? `${plural(st.totals.mocks, 'mock exam')}${m.answers ? ` · accuracy ${fmtAcc(accuracyOf(m))}` : ''}`
        : m.answers ? `${plural(m.answers, 'answer')} · accuracy ${fmtAcc(accuracyOf(m))}` : 'none',
      bars: [{ value: m.seconds, cls: 's1', text: fmtStudy(m.seconds) }] })), { max: maxM }));
}

function masteryCard(st) {
  const b = st.mastery;
  const total = b.reduce((a, x) => a + x.skills, 0);
  return chartCard('Skills by mastery (now)', `How many of the ${total} skills sit in each mastery band. Mastery needs 5 answers per skill.`,
    columnChart({
      rows: b.map((x, i) => ({ values: i === 0 ? [x.skills, 0] : [0, x.skills] })),
      series: [{ name: 'Not started', cls: 'c-muted' }, { name: 'Skills', cls: 's1' }],
      label: (i) => b[i].label,
      height: 200,
      aria: 'Number of skills per mastery band',
      tipFor: (i) => [h('div', { class: 'tip-title' }, b[i].label), tipRow(null, plural(b[i].skills, 'skill'), '')],
    }),
    tableView(['Mastery', 'Skills'], b.map((x) => [x.label, fmtN(x.skills)]), { numeric: [1] }));
}

// ---------------------------------------------------------------- sessions
function sessionsCard(st) {
  const list = st.sessions.slice(0, SESSIONS_SHOWN);
  return card(`Sessions (${fmtN(st.sessions.length)})`,
    h('p', { class: 'muted small' }, `Newest first${st.sessions.length > SESSIONS_SHOWN ? `, latest ${SESSIONS_SHOWN} shown` : ''}. ` +
      'Mock score counts unanswered questions as wrong; the other scores are per answer.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Started', 'Type', 'Answers', 'Score', 'Time'].map((t, i) =>
        h('th', { scope: 'col', class: i >= 2 ? 'num' : null }, t)))),
      h('tbody', {}, list.map((x) => h('tr', {},
        h('td', {}, fmtDate(x.start)),
        h('td', {}, MODE_LABELS[x.mode] || x.mode || '–'),
        h('td', { class: 'num' }, x.mock ? `${fmtN(x.mock.answered ?? x.answers)} / ${fmtN(x.mock.questions ?? x.answers)}` : fmtN(x.answers)),
        h('td', { class: 'num' }, x.mock ? fmtPct1(Number(x.mock.score_pct) || 0) : fmtAcc(accuracyOf(x))),
        h('td', { class: 'num' }, fmtStudy(x.seconds))))))));
}

function methodCard() {
  return h('details', { class: 'card method' }, h('summary', {}, 'How these numbers are calculated'),
    h('ul', {},
      h('li', {}, 'Days and hours are your computer’s local time when you answered.'),
      h('li', {}, 'Accuracy is the average score per answer: 100% for a right answer, partial credit for partly right multiple-answer questions.'),
      h('li', {}, 'Study time: mock exams use their measured duration. Practice answers saved from now on record the time you spent on the question; ' +
        `older answers are estimated from the time since your previous answer in the same session (pauses over ${BREAK_S / 60} minutes count as a typical answer instead).`),
      h('li', {}, 'Readiness over time replays all your answers in order, with the same rules as the dashboard, and takes the value at the end of each day.'),
      h('li', {}, 'Streak: consecutive days with at least one answer; it stays alive until the end of the day after your last practice.'),
      h('li', {}, `Periods longer than ${WEEKLY_AFTER_DAYS} days are grouped by week in the per-day charts.`)));
}
