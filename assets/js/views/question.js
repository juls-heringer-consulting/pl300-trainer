// Renders one question (shared by practice and mock exam).
import { badge, difficultyDots, externalLink, h, icon } from '../ui.js';

const TYPE_LABEL = { single: 'Single answer', multiple: 'Multiple answers', scenario: 'Scenario',
                     code: 'Code reading', feature: 'Which feature?' };

/**
 * @param {object} opts
 *   shown: [{disp, orig, text}]   option order on screen
 *   selected: Set of original letters
 *   onToggle(orig)                called when the user picks/unpicks an option
 *   reveal: null | {score}        after submitting: mark right/wrong and show the explanation
 *   header: optional extra node for the top line
 */
export function questionView(app, q, { shown, selected, onToggle, reveal = null, header = null, number = null, total = null }) {
  const skill = app.data.skillsMap.skills.get(q.skill);
  const domain = app.data.skillsMap.domain(skill.domainId);
  const need = q.answer.length;
  const multi = need > 1;
  const correct = new Set(q.answer);
  const locked = !!reveal;

  const opts = shown.map(({ disp, orig, text }) => {
    const isSel = selected.has(orig);
    const capReached = multi && selected.size >= need && !isSel;
    const cls = ['opt'];
    if (isSel) cls.push('selected');
    let mark = null;
    if (reveal) {
      if (correct.has(orig)) { cls.push('opt-correct'); mark = h('span', { class: 'opt-mark' }, icon('check'), 'Correct answer'); }
      else if (isSel) { cls.push('opt-wrong'); mark = h('span', { class: 'opt-mark' }, icon('x'), 'Your answer'); }
    }
    const input = h('input', {
      type: multi ? 'checkbox' : 'radio', name: `q-${q.id}`, value: orig, checked: isSel,
      disabled: locked || capReached, 'data-orig': orig,
      onChange: () => onToggle && onToggle(orig),
    });
    return h('label', { class: cls.join(' ') }, input,
      h('span', { class: 'opt-letter', 'aria-hidden': 'true' }, disp),
      h('span', { class: 'opt-text' }, text), mark);
  });

  const meta = h('div', { class: 'q-meta' },
    number !== null ? h('span', { class: 'q-number' }, `Question ${number} of ${total}`) : null,
    h('span', { class: 'q-crumb' }, `${domain.name} › ${skill.name}`),
    h('span', { class: 'q-type' }, q.type === 'code' && q.code_lang ? `${q.code_lang.toUpperCase()} reading` : TYPE_LABEL[q.type]),
    difficultyDots(q.difficulty),
    q.ref ? h('span', { class: 'q-ref', title: `${q.ref}: community question, answer key re-checked on import` },
      q.ref.replace(/^ExamTopics PL-300 /, 'ExamTopics ')) : null,
    header);

  return h('article', { class: 'question', 'aria-label': number !== null ? `Question ${number}` : 'Question' },
    meta,
    q.needs_review ? h('p', { class: 'q-flag' }, badge('warning', 'Answer key not fully verified'),
      ' This question is flagged needs_review and is never used in mock exams.') : null,
    h('p', { class: 'q-text' }, q.question),
    q.code ? h('pre', { class: 'q-code', 'aria-label': `${q.code_lang || 'code'} snippet` }, h('code', {}, q.code)) : null,
    h('p', { class: 'q-instruction' }, multi ? `Choose ${need} answers.` : 'Choose one answer.'),
    h('div', { class: 'opts', role: 'group', 'aria-label': 'Answer options' }, opts),
    reveal ? feedbackView(q, shown, selected, reveal.score) : null);
}

export function feedbackView(q, shown, selected, score) {
  const toDisp = new Map(shown.map((o) => [o.orig, o.disp]));
  const verdict = score === 1 ? badge('good', 'Correct')
    : score === 0 ? badge('critical', 'Wrong') : badge('warning', `Partly correct (${Math.round(score * 100)}%)`);
  const right = shown.filter((o) => q.answer.includes(o.orig)).map((o) => `${o.disp}) ${o.text}`);
  return h('div', { class: 'feedback', role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    h('div', { class: 'feedback-head' }, verdict,
      score < 1 && selected.size ? h('span', { class: 'muted' },
        `You chose ${[...selected].map((o) => toDisp.get(o)).sort().join(', ')}`) : null),
    h('p', { class: 'feedback-answer' }, h('strong', {}, right.length > 1 ? 'Correct answers: ' : 'Correct answer: '),
      right.join(' | ')),
    h('p', { class: 'feedback-expl' }, q.explanation),
    h('p', { class: 'feedback-link' }, externalLink('Read more on Microsoft Learn', q.learn_url)),
    q.needs_review && q.review_note ? h('p', { class: 'feedback-note' }, h('strong', {}, 'Review note: '), q.review_note) : null);
}
