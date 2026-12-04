// The practice calendar (answers per day over the last 12 months, like GitHub's contribution graph).
// Shared by the Statistics page and the Notion embed (embed.html), so both look exactly the same.
import { heatGrid, heatLegend, tableView } from '../charts.js';
import { accuracyOf, addDays, calendarStats, parseDay, WEEKDAYS, weekStart } from '../stats.js';
import { h } from '../ui.js';

export const CALENDAR_WEEKS = 53;

export const fmtN = (n) => Math.round(n).toLocaleString('en-US');
export const fmtAcc = (x) => (x === null || x === undefined ? '–' : `${x.toFixed(0)}%`);
export function fmtStudy(sec) {
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}
export const dayLong = (key) => parseDay(key).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const monthShort = (key) => parseDay(key).toLocaleDateString('en-US', { month: 'short' });
export const plural = (n, one, many = `${one}s`) => `${fmtN(n)} ${n === 1 ? one : many}`;

/**
 * The calendar's parts: { sub, summary, legend, chart, table, activeDays, answers }.
 * @param progress Progress
 * @param today 'YYYY-MM-DD' (tests pass a fixed day)
 */
export function practiceCalendar(progress, { today } = {}) {
  const cal = calendarStats(progress, { days: CALENDAR_WEEKS * 7 + 7, today });
  const start = addDays(weekStart(cal.today), -(CALENDAR_WEEKS - 1) * 7);
  const byDay = new Map(cal.daily.map((d) => [d.day, d]));
  const weeks = Array.from({ length: CALENDAR_WEEKS }, (_, c) => addDays(start, c * 7));
  const colLabels = weeks.map((w, c) => {
    const end = addDays(w, 6);
    if (c === 0) return monthShort(w);
    return end.slice(5, 7) !== addDays(w, -1).slice(5, 7) ? monthShort(end) : '';
  });
  if (colLabels.slice(1, 4).some(Boolean)) colLabels[0] = ''; // no month label squeezed in before the next one
  const active = cal.daily.filter((d) => d.answers > 0 || d.seconds > 0);
  const answers = active.reduce((a, d) => a + d.answers, 0);
  const chart = heatGrid({
    rowLabels: WEEKDAYS.map((d, i) => (i % 2 === 0 ? d : '')),
    colLabels,
    aria: 'Answers per day over the last 12 months',
    trimNote: (n) => `Last ${n} weeks shown; the table view has every day.`,
    cell: (r, c) => {
      const day = addDays(weeks[c], r);
      if (day > cal.today) return null;
      const d = byDay.get(day);
      const n = d ? d.answers : 0;
      return { v: n, tip: [h('strong', {}, plural(n, 'answer')), h('div', {}, dayLong(day)),
        d && d.seconds ? h('div', { class: 'muted' }, `${fmtStudy(d.seconds)} · accuracy ${fmtAcc(accuracyOf(d))}`) : null] };
    },
  });
  const summary = `${plural(active.length, 'active day')}, ${fmtN(answers)} answers`;
  return {
    sub: `Answers per day over the last 12 months. ${summary}.`,
    summary,
    legend: heatLegend(),
    chart,
    table: tableView(['Day', 'Answers', 'Accuracy', 'Study time'],
      [...active].reverse().map((d) => [dayLong(d.day), fmtN(d.answers), fmtAcc(accuracyOf(d)), fmtStudy(d.seconds)]),
      { numeric: [1, 2, 3], summary: `Table view (${plural(active.length, 'active day')})` }),
    activeDays: active.length,
    answers,
  };
}
