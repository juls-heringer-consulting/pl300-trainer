// All 78 skills with mastery, attempts and a one-click practice button.
import { compute, pct, READY_MIN_DOMAIN } from '../scoring.js';
import { button, h, icon, meter } from '../ui.js';
import { startQuiz } from './practice.js';

export function renderSkills(app, focusDomain = null) {
  const { skillsMap, bank } = app.data;
  const r = compute(skillsMap, app.store.progress);
  const byId = new Map(r.skills.map((s) => [s.id, s]));
  const view = h('div', { class: 'view' },
    h('h1', {}, 'Skills'),
    h('p', { class: 'muted' }, `The ${r.skills.length} skills of the official study guide (skills measured as of ` +
      `${skillsMap.source.skills_measured_as_of}). Mastery = recency-weighted average of your last 5 answers on the skill; ` +
      'fewer than 5 answers count as 0, so you need 5 answers per skill to reach 100%.'),
    h('nav', { class: 'chip-row', 'aria-label': 'Jump to domain' }, skillsMap.domains.map((d) =>
      h('a', { class: 'chip', href: `#/skills/${d.id}` }, d.name))),
    r.domains.map((d) => h('section', { class: 'card', id: `domain-${d.id}` },
      h('div', { class: 'card-title-row' },
        h('h2', { class: 'card-title' }, d.name),
        h('span', { class: 'muted' }, `${pct(d.score).toFixed(1)}% · exam weight ${d.weight.toFixed(1)}%`),
        pct(d.score) >= READY_MIN_DOMAIN ? h('span', { class: 'domain-status ok' }, icon('check'), 'passes')
          : h('span', { class: 'domain-status missing' }, icon('x'), `below ${READY_MIN_DOMAIN}%`)),
      skillsMap.domains.find((x) => x.id === d.id).groups.map((g) => h('div', { class: 'skill-group' },
        h('h3', {}, g.name),
        h('table', { class: 'table skills-table' },
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col' }, 'Skill'), h('th', { scope: 'col', class: 'col-bar' }, 'Mastery'),
            h('th', { scope: 'col', class: 'num' }, 'Answers'), h('th', { scope: 'col', class: 'num' }, 'Seen / bank'),
            h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Practice')))),
          h('tbody', {}, g.skillIds.map((sid) => {
            const sk = byId.get(sid);
            return h('tr', {},
              h('td', {}, sk.name),
              h('td', { class: 'col-bar' }, h('div', { class: 'cell-bar' }, meter(sk.mastery, { size: 'sm', label: `${sk.name} mastery` }),
                h('span', { class: 'num' }, `${pct(sk.mastery).toFixed(0)}%`))),
              h('td', { class: 'num' }, String(sk.attempts)),
              h('td', { class: 'num' }, `${sk.uniqueAnswered} / ${(bank.bySkill.get(sid) || []).length}`),
              h('td', {}, button('Practice', () => startQuiz(app, { n: 5, skill: sid }), { kind: 'ghost' })));
          }))))))));
  if (focusDomain) app.scrollTo = `#domain-${focusDomain}`;
  return view;
}
