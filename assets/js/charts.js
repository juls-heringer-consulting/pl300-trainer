// SVG chart building blocks for the Statistics page.
// Every chart redraws at its real width (so text stays 12px on a phone), has a hover and keyboard
// tooltip, and its numbers are also in a table view. Colours come from CSS classes (light + dark).
import { h, s } from './ui.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A .chart box whose content is drawn by draw(width, box) and redrawn when the width changes. */
export function responsive(draw, fallback = 640) {
  const box = h('div', { class: 'chart' });
  let drawn = 0;
  const paint = (w) => {
    const W = Math.max(260, Math.floor(w));
    if (Math.abs(W - drawn) < 4) return;
    drawn = W;
    box.replaceChildren(...[draw(W, box)].flat().filter(Boolean));
  };
  paint(fallback);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) paint(w);
    }).observe(box);
  }
  return box;
}

function tipBox() {
  return h('div', { class: 'chart-tip', role: 'status', hidden: true });
}

function showTip(box, tip, x, y, nodes) {
  tip.replaceChildren(...nodes.filter(Boolean));
  tip.hidden = false;
  const w = box.clientWidth || 640;
  const half = Math.min(110, (tip.offsetWidth || 160) / 2);
  tip.style.left = `${clamp(x, half, w - half)}px`;
  tip.style.top = `${Math.max(y, 0)}px`;
}

/** Tooltip row: value first (strong), then the series name with a short line key. */
export function tipRow(cls, value, name) {
  return h('div', { class: 'tip-row' },
    cls ? h('span', { class: `tip-key ${cls}` }) : null,
    h('strong', {}, value), h('span', { class: 'muted' }, name));
}

/** Clean axis: step 1/2/5 x 10^k, top >= max. */
export function niceScale(max, { integer = false, divisions = 4 } = {}) {
  const raw = Math.max(max, integer ? divisions : 1e-9) / divisions;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  if (integer) step = Math.max(1, Math.round(step));
  const top = Math.max(step, Math.ceil(max / step - 1e-9) * step);
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { top, ticks };
}

function roundedTop(x, y, w, hgt, r) {
  const rr = Math.max(0, Math.min(r, w / 2, hgt));
  return `M${x},${y + hgt} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + hgt} Z`;
}

function yAxis(m, pw, y, ticks, fmt) {
  return ticks.map((v) => s('g', {},
    s('line', { x1: m.l, x2: m.l + pw, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'gridline' }),
    s('text', { x: m.l - 6, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, fmt(v))));
}

function xLabels(n, xOf, labelOf, H, minGap = 54, avail = 600) {
  const every = Math.max(1, Math.ceil((minGap * n) / Math.max(avail, 1)));
  const out = [];
  for (let i = 0; i < n; i++) {
    if ((n - 1 - i) % every) continue; // anchor on the newest point
    const t = labelOf(i);
    if (t) out.push(s('text', { x: xOf(i), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, t));
  }
  return out;
}

/**
 * Pointer + keyboard index navigation over a plot (columns or line points).
 * onIndex(i | null) updates the highlight; tipFor(i) returns the tooltip content.
 */
function indexNav({ box, svg, tip, n, m, pw, ph, indexAt, xOf, topOf, onIndex, tipFor }) {
  let cur = null;
  const set = (i) => {
    cur = i;
    onIndex(i);
    if (i === null) { tip.hidden = true; return; }
    showTip(box, tip, xOf(i), topOf(i) - 10, tipFor(i));
  };
  const overlay = s('rect', { x: m.l, y: m.t, width: pw, height: ph, class: 'hit',
    onPointermove: (e) => {
      const r = svg.getBoundingClientRect();
      const scale = r.width ? (Number(svg.getAttribute('width')) || r.width) / r.width : 1;
      const i = clamp(indexAt((e.clientX - r.left) * scale), 0, n - 1);
      if (i !== cur) set(i);
    },
    onPointerleave: () => set(null) });
  svg.setAttribute('tabindex', '0');
  svg.addEventListener('focus', () => set(cur ?? n - 1));
  svg.addEventListener('blur', () => set(null));
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    set(clamp((cur ?? n - 1) + step, 0, n - 1));
  });
  return overlay;
}

/**
 * Stacked column chart.
 * rows: [{ values: number[] }], series: [{ name, cls }], label(i) -> x tick text or '',
 * tipFor(i) -> nodes, yFmt(v) -> tick text, integer: whole-number axis.
 */
export function columnChart({ rows, series, label, tipFor, yFmt = String, integer = true, height = 220, aria }) {
  return responsive((W, box) => {
    const H = height;
    const m = { l: 42, r: 10, t: 12, b: 26 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const n = Math.max(rows.length, 1);
    const totals = rows.map((r) => r.values.reduce((a, b) => a + b, 0));
    const { top, ticks } = niceScale(Math.max(0, ...totals), { integer });
    const y = (v) => m.t + ph - (v / top) * ph;
    const band = pw / n;
    const bw = clamp(band * 0.68, 1, 24);
    const gap = bw >= 4 ? 2 : 0;
    const xOf = (i) => m.l + band * i + band / 2;
    const hl = s('rect', { class: 'col-hl', x: 0, y: m.t, width: band, height: ph, visibility: 'hidden' });
    const cols = rows.map((r, i) => {
      const x0 = xOf(i) - bw / 2;
      let base = y(0);
      const lastNz = r.values.reduce((acc, v, k) => (v > 0 ? k : acc), -1);
      return s('g', {}, r.values.map((v, k) => {
        if (v <= 0) return null;
        const hgt = (v / top) * ph;
        const segTop = base - hgt;
        const drawH = k === lastNz ? hgt : Math.max(0.5, hgt - gap);
        const el = k === lastNz
          ? s('path', { d: roundedTop(x0, segTop, bw, drawH, 4), class: `mark ${series[k].cls}` })
          : s('rect', { x: x0, y: segTop + (hgt - drawH), width: bw, height: drawH, class: `mark ${series[k].cls}` });
        base = segTop;
        return el;
      }));
    });
    const tip = tipBox();
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': aria });
    svg.append(hl, ...yAxis(m, pw, y, ticks, yFmt), ...cols,
      ...xLabels(rows.length, xOf, label, H, 54, pw));
    svg.append(indexNav({
      box, svg, tip, n: rows.length, m, pw, ph,
      indexAt: (px) => Math.floor((px - m.l) / band), xOf,
      topOf: (i) => y(totals[i]),
      onIndex: (i) => {
        if (i === null) hl.setAttribute('visibility', 'hidden');
        else { hl.setAttribute('x', m.l + band * i); hl.setAttribute('visibility', 'visible'); }
      },
      tipFor,
    }));
    return [svg, tip];
  });
}

/**
 * Line chart on a 0..yMax scale (percentages by default).
 * rows: [{ values: (number|null)[] }], series: [{ name, cls, kind: 'line'|'dots', area }]
 * refs: [{ value, label }] horizontal reference lines.
 */
export function lineChart({ rows, series, label, tipFor, yMax = 100, yFmt = (v) => `${v}%`, refs = [], height = 240, aria }) {
  return responsive((W, box) => {
    const H = height;
    const m = { l: 42, r: 14, t: 14, b: 26 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const n = rows.length;
    const { top, ticks } = niceScale(yMax, { divisions: 4 });
    const y = (v) => m.t + ph - (clamp(v, 0, top) / top) * ph;
    const xOf = (i) => (n <= 1 ? m.l + pw / 2 : m.l + (i * pw) / (n - 1));
    const marks = [];
    series.forEach((se, k) => {
      const pts = rows.map((r, i) => (r.values[k] === null || r.values[k] === undefined ? null : [xOf(i), y(r.values[k])]));
      if (se.kind === 'dots') {
        const r = n > 90 ? 2.5 : 3.5;
        pts.forEach((p) => { if (p) marks.push(s('circle', { cx: p[0], cy: p[1], r, class: `dot ${se.cls}` })); });
        return;
      }
      let d = '';
      let runs = [];
      let run = [];
      pts.forEach((p) => {
        if (p) run.push(p);
        else if (run.length) { runs.push(run); run = []; }
      });
      if (run.length) runs.push(run);
      for (const r of runs) {
        d += r.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
        if (r.length === 1) marks.push(s('circle', { cx: r[0][0], cy: r[0][1], r: 3, class: `dot ${se.cls}` }));
      }
      if (se.area) {
        for (const r of runs) {
          if (r.length < 2) continue;
          const a = `M${r[0][0]},${y(0)}` + r.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('') + `L${r[r.length - 1][0]},${y(0)}Z`;
          marks.unshift(s('path', { d: a, class: `area ${se.cls}` }));
        }
      }
      if (d) marks.push(s('path', { d, class: `line ${se.cls}` }));
      const last = runs.length ? runs[runs.length - 1].slice(-1)[0] : null;
      if (last) marks.push(s('circle', { cx: last[0], cy: last[1], r: 4, class: `end-dot ${se.cls}` }));
    });
    const refEls = refs.map((r) => s('g', {},
      s('line', { x1: m.l, x2: m.l + pw, y1: y(r.value), y2: y(r.value), class: 'refline' }),
      s('text', { x: m.l + 6, y: y(r.value) - 5, class: 'refline-label' }, r.label)));
    const cross = s('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
    const focusDots = s('g', {});
    const tip = tipBox();
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': aria });
    svg.append(...yAxis(m, pw, y, ticks, yFmt), ...refEls, ...marks, cross, focusDots,
      ...xLabels(n, xOf, label, H, 58, pw));
    svg.append(indexNav({
      box, svg, tip, n, m, pw, ph,
      indexAt: (px) => (n <= 1 ? 0 : Math.round(((px - m.l) / pw) * (n - 1))), xOf,
      topOf: (i) => Math.min(...rows[i].values.filter((v) => v !== null && v !== undefined).map(y), m.t + ph / 2),
      onIndex: (i) => {
        focusDots.replaceChildren();
        if (i === null) { cross.setAttribute('visibility', 'hidden'); return; }
        cross.setAttribute('x1', xOf(i));
        cross.setAttribute('x2', xOf(i));
        cross.setAttribute('visibility', 'visible');
        rows[i].values.forEach((v, k) => {
          if (v !== null && v !== undefined) focusDots.append(s('circle', { cx: xOf(i), cy: y(v), r: 4.5, class: `end-dot ${series[k].cls}` }));
        });
      },
      tipFor,
    }));
    return [svg, tip];
  });
}

/**
 * Grid of cells coloured by magnitude (calendar, weekday x hour).
 * cell(r, c) -> { v, tip: nodes } or null (no cell). Levels 0-4 relative to the largest value.
 * When the columns do not fit, the oldest (leftmost) ones are dropped and a note says so.
 */
export function heatGrid({ rowLabels, colLabels, cell, cellMax = 18, cellMin = 9, gap = 2, aria, trimNote = null }) {
  return responsive((W, box) => {
    const labelW = 34;
    const topH = 16;
    const fitCols = Math.max(1, Math.floor((W - labelW) / (cellMin + gap)));
    const skip = Math.max(0, colLabels.length - fitCols);
    const cols = colLabels.length - skip;
    const size = clamp(Math.floor((W - labelW) / cols) - gap, cellMin, cellMax);
    const H = topH + rowLabels.length * (size + gap) + (skip && trimNote ? 18 : 0);
    let max = 0;
    const cells = [];
    for (let r = 0; r < rowLabels.length; r++) {
      for (let c = skip; c < colLabels.length; c++) {
        const x = cell(r, c);
        if (x) { cells.push({ r, c, ...x }); max = Math.max(max, x.v); }
      }
    }
    const level = (v) => (v <= 0 || !max ? 0 : clamp(Math.ceil((4 * v) / max), 1, 4));
    const tip = tipBox();
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg heat', role: 'img', 'aria-label': aria });
    const xOf = (c) => labelW + (c - skip) * (size + gap);
    const yOf = (r) => topH + r * (size + gap);
    const everyRow = size + gap < 14 ? 2 : 1; // small cells: label every other row so labels never overlap
    rowLabels.forEach((t, r) => { if (t && r % everyRow === 0) svg.append(s('text', { x: labelW - 6, y: yOf(r) + size - 1, class: 'tick', 'text-anchor': 'end' }, t)); });
    let lastLabelX = -100;
    colLabels.forEach((t, c) => {
      if (!t || c < skip || xOf(c) - lastLabelX < 30) return;
      lastLabelX = xOf(c);
      svg.append(s('text', { x: xOf(c), y: 11, class: 'tick' }, t));
    });
    const ring = s('rect', { width: size + 2, height: size + 2, rx: 3, class: 'heat-ring', visibility: 'hidden' });
    const byPos = new Map(cells.map((x) => [`${x.r}|${x.c}`, x]));
    let cur = null;
    const set = (x) => {
      cur = x;
      if (!x) { ring.setAttribute('visibility', 'hidden'); tip.hidden = true; return; }
      ring.setAttribute('x', xOf(x.c) - 1);
      ring.setAttribute('y', yOf(x.r) - 1);
      ring.setAttribute('visibility', 'visible');
      showTip(box, tip, xOf(x.c) + size / 2, yOf(x.r) - 4, x.tip);
    };
    for (const x of cells) {
      svg.append(s('rect', { x: xOf(x.c), y: yOf(x.r), width: size, height: size, rx: 2, class: `heat-cell heat-l${level(x.v)}`,
        onPointerenter: () => set(x), onPointerleave: () => set(null) }));
    }
    svg.append(ring);
    if (skip && trimNote) svg.append(s('text', { x: labelW, y: H - 3, class: 'tick' }, trimNote(cols)));
    svg.setAttribute('tabindex', '0');
    svg.addEventListener('focus', () => set(cur ?? cells[cells.length - 1] ?? null));
    svg.addEventListener('blur', () => set(null));
    svg.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
      if (!d || !cur) return;
      e.preventDefault();
      for (let k = 1; k < 30; k++) {
        const nx = byPos.get(`${cur.r + d[0] * k}|${cur.c + d[1] * k}`);
        if (nx) { set(nx); break; }
      }
    });
    return [svg, tip];
  });
}

export function heatLegend(note = '') {
  return h('div', { class: 'legend heat-legend' }, h('span', {}, 'Less'),
    [0, 1, 2, 3, 4].map((l) => h('span', { class: `heat-swatch heat-l${l}` })), h('span', {}, 'More'),
    note ? h('span', { class: 'muted' }, note) : null);
}

/** Legend: rect keys for bars/areas, line keys for lines, dots for dot series. */
export function legend(items) {
  return h('div', { class: 'legend' }, items.map((it) => h('span', { class: 'legend-item' },
    h('span', { class: `key key-${it.kind || 'rect'} ${it.cls}` }), it.name)));
}

/**
 * Horizontal bars in HTML (wrap well on narrow screens).
 * rows: [{ label, sub, bars: [{ value, cls, text }] }], max: the full bar length.
 */
export function barRows(rows, { max = 100 } = {}) {
  return h('div', { class: 'hbars' }, rows.map((r) => h('div', { class: 'hbar-row' },
    h('div', { class: 'hbar-label' }, h('span', {}, r.label), r.sub ? h('span', { class: 'muted small' }, r.sub) : null),
    h('div', { class: 'hbar-bars' }, r.bars.map((b) => h('div', { class: 'hbar' },
      h('div', { class: 'hbar-track' },
        h('div', { class: `hbar-fill ${b.cls}`, style: { width: `${clamp(max ? (100 * b.value) / max : 0, 0, 100)}%` },
                   title: b.title || null })),
      h('span', { class: 'hbar-value' }, b.text)))))));
}

/** Collapsible table with the chart's numbers. numeric: indexes of right-aligned columns. */
export function tableView(headers, rows, { numeric = [], summary = 'Table view' } = {}) {
  const num = new Set(numeric);
  return h('details', { class: 'table-view' }, h('summary', {}, summary),
    h('div', { class: 'table-scroll' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, headers.map((t, i) => h('th', { scope: 'col', class: num.has(i) ? 'num' : null }, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: num.has(i) ? 'num' : null }, v))))))));
}
