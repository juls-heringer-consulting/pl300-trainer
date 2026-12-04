// Small DOM helpers. All text goes through textContent / createTextNode, never innerHTML.
import { pct } from './scoring.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function apply(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value' && 'value' in el) el.value = v;
    else if (k === 'checked' && 'checked' in el) el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  apply(el, attrs);
  append(el, children);
  return el;
}

export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

const ICONS = {
  check: 'M4 10.5l3.5 3.5L16 5.5',
  x: 'M5 5l10 10M15 5L5 15',
  flag: 'M5 17V3.5M5 4h9l-2 3.5 2 3.5H5',
  alert: 'M10 3l8 14H2L10 3zM10 8v4M10 14.5v.5',
  clock: 'M10 3a7 7 0 100 14 7 7 0 000-14zM10 6v4l3 2',
  arrow: 'M4 10h12M11 5l5 5-5 5',
  dash: 'M5 10h10',
};

/** Inline 20x20 stroke icon; decorative unless a label is given. */
export function icon(name, label = null) {
  return s('svg', { class: `icon icon-${name}`, viewBox: '0 0 20 20', width: 18, height: 18,
                    'aria-hidden': label ? null : 'true', role: label ? 'img' : null, 'aria-label': label },
    s('path', { d: ICONS[name], fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
                'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

/** Status pill: icon + label, never colour alone. kind = good | critical | warning | neutral */
export function badge(kind, text) {
  const ic = { good: 'check', critical: 'x', warning: 'alert', neutral: 'dash' }[kind] || 'dash';
  return h('span', { class: `badge badge-${kind}` }, icon(ic), h('span', {}, text));
}

/** Horizontal meter 0-100 with an optional threshold mark. */
export function meter(value, { threshold = null, label = '', size = 'md', tone = null } = {}) {
  const v = Math.max(0, Math.min(100, value));
  return h('div', { class: `meter meter-${size}${tone ? ` meter-${tone}` : ''}`, role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100,
                    'aria-valuenow': pct(v), 'aria-label': label || null },
    h('div', { class: 'meter-fill', style: { width: `${v}%` } }),
    threshold !== null ? h('div', { class: 'meter-mark', style: { left: `${threshold}%` },
                                    title: `threshold ${threshold}%` }) : null);
}

export const fmtPct = (x, digits = 1) => `${pct(x).toFixed(digits)}%`;

export function fmtDate(iso) {
  if (!iso) return '';
  return iso.slice(0, 16).replace('T', ' ');
}

export function fmtDuration(seconds) {
  const sec = Math.max(0, Math.round(seconds));
  const h_ = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h_ ? `${h_}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function difficultyDots(d) {
  return h('span', { class: 'difficulty', title: `difficulty ${d} of 3`, 'aria-label': `difficulty ${d} of 3` },
    [1, 2, 3].map((i) => h('span', { class: i <= d ? 'dot on' : 'dot' })));
}

export function card(title, ...children) {
  return h('section', { class: 'card' }, title ? h('h2', { class: 'card-title' }, title) : null, ...children);
}

export function button(text, onClick, { kind = 'secondary', disabled = false, title = null, type = 'button' } = {}) {
  return h('button', { type, class: `btn btn-${kind}`, onClick, disabled, title }, text);
}

export function linkButton(text, href, kind = 'secondary') {
  return h('a', { class: `btn btn-${kind}`, href }, text);
}

export function externalLink(text, href) {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function download(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
