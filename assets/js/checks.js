// Automatic checkers for the hands-on tasks (1:1 port of pl300_prep/verify/checks.py).
// Each checker receives a parsed project and returns a CheckResult with one line per sub-check.
// Messages are identical to the Python version; tests/fixtures/pbip_manifest.json proves parity.
import { colRefPattern, escapeRe, iterFieldRefs, stripDaxComments, usesFunction } from './pbip.js';

export class CheckResult {
  constructor() { this.items = []; }
  add(ok, okMsg, failMsg = null) {
    this.items.push([!!ok, ok ? okMsg : (failMsg ?? 'NOT: ' + okMsg)]);
    return !!ok;
  }
  get passed() { return this.items.length > 0 && this.items.every(([ok]) => ok); }
  get reason() {
    const failed = this.items.filter(([ok]) => !ok).map(([, m]) => m);
    return failed.length ? failed.join('; ') : `all ${this.items.length} checks passed`;
  }
}

export const CHECKERS = new Map();
const checker = (id, fn) => CHECKERS.set(id, fn);

export function runChecker(taskId, project) {
  try {
    return CHECKERS.get(taskId)(project);
  } catch (e) {
    const r = new CheckResult();
    r.add(false, '', `checker error: ${e?.name ?? 'Error'}: ${e?.message ?? e}`);
    return r;
  }
}

// ----------------------------------------------------------------------------- helpers

const py = {
  repr: (v) => (v === undefined || v === null ? 'None' : typeof v === 'string' ? `'${v}'` : String(v)),
  truthy: (v) => {
    if (v === undefined || v === null || v === false || v === 0 || v === '') return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Object.keys(v).length > 0;
    return true;
  },
  json: (v) => JSON.stringify(v ?? null),
};

const dax = (node) => (node ? stripDaxComments(node.expression || '') : '');

function measure(p, r, name) {
  const found = p.model.findMeasure(name);
  r.add(found !== null, `measure [${name}] exists`, `measure [${name}] not found`);
  return found ? found[1] : null;
}

const refsMeasure = (expr, name) => new RegExp(`\\[\\s*${escapeRe(name)}\\s*\\]`, 'i').test(expr);
const refsCol = (expr, table, column) => new RegExp(colRefPattern(table, column), 'i').test(expr);

function page(p, r, displayName) {
  const pg = p.report.pageByDisplayName(displayName);
  r.add(pg !== null, `page '${displayName}' exists`, `page '${displayName}' not found`);
  return pg;
}

function generalAltText(visual) {
  for (const entry of visual.data?.visual?.visualContainerObjects?.general ?? []) {
    const alt = entry?.properties?.altText;
    if (py.truthy(alt)) return JSON.stringify(alt);
  }
  return '';
}

const DECORATIVE_VISUALS = new Set(['textbox', 'shape', 'image', 'basicShape', 'actionButton', 'pageNavigator',
  'bookmarkNavigator']);

const has = (obj, key) => obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
const visualsOf = (p) => [...p.report.allVisuals()];

// ============================================================================= PREPARE

checker('prep-parameter', (p) => {
  const r = new CheckResult();
  const expr = p.model.expressions.get('pl300_Schema');
  r.add(!!expr, 'parameter pl300_Schema exists', 'parameter pl300_Schema not found (Manage parameters)');
  if (expr) {
    const text = expr.expression || '';
    r.add(text.includes('IsParameterQuery') && text.toLowerCase().includes('true'), 'pl300_Schema is a parameter query',
      'pl300_Schema is a query but not a parameter (IsParameterQuery missing)');
    r.add(text.includes('"mart"'), 'current value is "mart"', 'current value should be "mart"');
  }
  const t = p.model.table('dim_region');
  const src = t ? t.partitionSource() : '';
  r.add(/Schema\s*=\s*pl300_Schema\b/.test(src), 'dim_region uses Schema = pl300_Schema',
    'dim_region source step does not use Schema = pl300_Schema');
  return r;
});

checker('prep-staging-reference', (p) => {
  const r = new CheckResult();
  const stg = p.model.expressions.get('stg_tss_raw');
  r.add(!!stg, 'query stg_tss_raw exists with load disabled',
    "no query stg_tss_raw with 'Enable load' turned off (loaded queries become tables, not expressions)");
  if (stg) r.add(!(stg.expression || '').includes('IsParameterQuery'), 'stg_tss_raw is a query, not a parameter');
  r.add(p.model.table('stg_tss_raw') === null, 'stg_tss_raw is not loaded as a table',
    "stg_tss_raw is loaded as a table: untick 'Enable load'");
  const t = p.model.table('fact_tss_anfrage');
  const src = t ? t.partitionSource() : '';
  r.add(/(\bstg_tss_raw\b|#"stg_tss_raw")/.test(src), 'fact_tss_anfrage references stg_tss_raw',
    'fact_tss_anfrage does not reference stg_tss_raw');
  return r;
});

checker('prep-appointment-key', (p) => {
  const r = new CheckResult();
  const t = p.model.table('fact_tss_anfrage');
  const col = t ? t.columns.termin_datum_key ?? null : null;
  r.add(col !== null, 'column fact_tss_anfrage[termin_datum_key] exists', 'column termin_datum_key not found');
  if (col) {
    r.add(col.props.dataType === 'int64', 'termin_datum_key is a whole number (int64)',
      `termin_datum_key has dataType ${py.repr(col.props.dataType)}, expected int64 (Whole Number)`);
    r.add(col.expression === null, 'termin_datum_key is created in Power Query (not a DAX column)',
      'termin_datum_key is a DAX calculated column; create it in Power Query instead');
  }
  const src = t ? t.partitionSource() : '';
  r.add(src.includes('Table.AddColumn') && src.includes('termin_datum_key'),
    'Power Query adds termin_datum_key with Table.AddColumn', 'no Table.AddColumn step creating termin_datum_key');
  return r;
});

checker('prep-merge-kreisart', (p) => {
  const r = new CheckResult();
  const t = p.model.table('dim_praxis');
  r.add(t !== null && 'kreisart' in t.columns, 'dim_praxis has column kreisart', 'dim_praxis has no column kreisart');
  const src = t ? t.partitionSource() : '';
  r.add(/Table\.(NestedJoin|Join|FuzzyNestedJoin)\b/.test(src), 'dim_praxis query contains a merge (Table.NestedJoin)',
    'no merge step in the dim_praxis query');
  r.add(src.includes('JoinKind.LeftOuter'), 'the merge is a left outer join',
    'the merge should be a left outer join (keep all practices)');
  r.add(src.includes('Table.ExpandTableColumn'), 'the merged column is expanded', 'the merged table column is not expanded');
  return r;
});

checker('prep-group-by', (p) => {
  const r = new CheckResult();
  const t = p.model.table('pl300_leistung_quartal');
  r.add(t !== null, 'table pl300_leistung_quartal exists', 'table pl300_leistung_quartal not found');
  if (t) {
    const cols = t.columns;
    for (const c of ['quartal_key', 'gop_key', 'betrag_eur', 'leistungen']) {
      r.add(c in cols, `column ${c} exists`, `pl300_leistung_quartal has no column ${c}`);
    }
    r.add(t.partitionSource().includes('Table.Group'), 'query uses Group By (Table.Group)', 'no Group By step (Table.Group)');
  }
  return r;
});

checker('prep-unpivot', (p) => {
  const r = new CheckResult();
  const t = p.model.table('pl300_honorar_long');
  r.add(t !== null, 'table pl300_honorar_long exists', 'table pl300_honorar_long not found');
  if (t) {
    const cols = t.columns;
    for (const c of ['quartal_key', 'praxis_key', 'komponente', 'betrag']) {
      r.add(c in cols, `column ${c} exists`, `pl300_honorar_long has no column ${c}`);
    }
    r.add(/Table\.Unpivot(OtherColumns)?\b/.test(t.partitionSource()), 'query unpivots columns',
      'no unpivot step (Table.UnpivotOtherColumns)');
  }
  return r;
});

checker('prep-storage-mode', (p) => {
  const r = new CheckResult();
  for (const [table, mode] of [['fact_leistung', 'directQuery'], ['dim_gop', 'dual']]) {
    const t = p.model.table(table);
    const modes = t ? t.partitionModes() : new Set();
    const ok = modes.size === 1 && modes.has(mode);
    const sorted = [...modes].sort().map((m) => `'${m}'`).join(', ');
    r.add(ok, `${table} storage mode is ${mode}`, `${table} storage mode is [${sorted}], expected ${mode}`);
  }
  return r;
});

// ============================================================================= MODEL

checker('model-date-table', (p) => {
  const r = new CheckResult();
  const t = p.model.table('dim_datum');
  r.add(t !== null && t.node.props.dataCategory === 'Time', 'dim_datum is marked as date table',
    'dim_datum is not marked as date table (Table tools > Mark as date table)');
  const col = t ? t.columns.datum ?? null : null;
  r.add(col !== null && col.flag('isKey'), 'dim_datum[datum] is the date column of the date table',
    'dim_datum[datum] is not set as the date column');
  return r;
});

checker('model-yoy', (p) => {
  const r = new CheckResult();
  const pyM = measure(p, r, 'PL300 Shifts PY');
  if (pyM) {
    const e = dax(pyM);
    r.add(usesFunction(e, 'SAMEPERIODLASTYEAR', 'DATEADD', 'PARALLELPERIOD'), 'PY uses a time-intelligence function',
      'PY should use SAMEPERIODLASTYEAR or DATEADD');
    r.add(refsCol(e, 'dim_datum', 'datum'), 'PY shifts dates on dim_datum[datum]', 'PY should use the date column dim_datum[datum]');
    r.add(refsMeasure(e, 'Shifts'), 'PY is based on [Shifts]', 'PY should be based on the [Shifts] measure');
  }
  const yoy = measure(p, r, 'PL300 Shifts YoY %');
  if (yoy) {
    const e = dax(yoy);
    r.add(usesFunction(e, 'DIVIDE'), 'YoY % uses DIVIDE', 'YoY % should use DIVIDE (safe division)');
    r.add(refsMeasure(e, 'PL300 Shifts PY'), 'YoY % references [PL300 Shifts PY]', 'YoY % should reference [PL300 Shifts PY]');
    r.add((yoy.props.formatString ?? '').includes('%'), 'YoY % is formatted as a percentage',
      'YoY % is not formatted as a percentage');
  }
  return r;
});

checker('model-relationship-single', (p) => {
  const r = new CheckResult();
  const rels = p.model.relationshipsBetween('fact_versorgungsgrad', 'stichtag_key', 'dim_datum', 'datum_key');
  r.add(rels.length > 0, 'relationship fact_versorgungsgrad[stichtag_key] - dim_datum[datum_key] exists',
    'no relationship between fact_versorgungsgrad[stichtag_key] and dim_datum[datum_key]');
  if (rels.length) {
    const rel = rels[0];
    const manySideOk = rel.fromTable === 'fact_versorgungsgrad' && rel.fromCardinality === 'many' && rel.toCardinality === 'one';
    r.add(manySideOk, 'cardinality is many-to-one (fact -> date)',
      `cardinality should be many (fact) to one (dim_datum); found ${rel.fromTable} ` +
      `${rel.fromCardinality} -> ${rel.toTable} ${rel.toCardinality}`);
    r.add(rel.crossFilter !== 'bothDirections', 'cross-filter direction is single', 'cross-filter direction is Both; set it to Single');
    r.add(rel.isActive, 'relationship is active', 'relationship is inactive');
  }
  const both = p.model.relationships.filter((x) => x.crossFilter === 'bothDirections').map((x) => `${x.fromTable}-${x.toTable}`);
  r.add(both.length === 0, 'model has no bidirectional relationships', `bidirectional relationships found: ${both.join(', ')}`);
  return r;
});

checker('model-role-playing', (p) => {
  const r = new CheckResult();
  const rels = p.model.relationshipsBetween('fact_tss_anfrage', 'termin_datum_key', 'dim_datum', 'datum_key');
  r.add(rels.length > 0, 'relationship fact_tss_anfrage[termin_datum_key] - dim_datum[datum_key] exists',
    'no relationship on termin_datum_key (do task prep-appointment-key first)');
  if (rels.length) {
    r.add(!rels[0].isActive, 'the appointment-date relationship is inactive',
      'the appointment-date relationship must be inactive (the received date stays active)');
  }
  const active = p.model.relationshipsBetween('fact_tss_anfrage', 'eingang_datum_key', 'dim_datum', 'datum_key').filter((x) => x.isActive);
  r.add(active.length > 0, 'the received-date relationship is still active', 'eingang_datum_key relationship is no longer active');
  const m = measure(p, r, 'PL300 Requests by Appointment Date');
  if (m) {
    const e = dax(m);
    r.add(usesFunction(e, 'USERELATIONSHIP'), 'measure uses USERELATIONSHIP', 'measure must use USERELATIONSHIP');
    r.add(refsCol(e, 'fact_tss_anfrage', 'termin_datum_key') && refsCol(e, 'dim_datum', 'datum_key'),
      'USERELATIONSHIP names both key columns', 'USERELATIONSHIP should name termin_datum_key and dim_datum[datum_key]');
  }
  return r;
});

checker('model-semi-additive', (p) => {
  const r = new CheckResult();
  const m = measure(p, r, 'PL300 Doctors at Last Snapshot');
  if (m) {
    const e = dax(m);
    r.add(e.includes('ist_aerzte') || refsMeasure(e, 'Ist Aerzte'), 'measure uses ist_aerzte',
      'measure should aggregate fact_versorgungsgrad[ist_aerzte]');
    const lastFn = usesFunction(e, 'LASTNONBLANK', 'LASTNONBLANKVALUE', 'LASTDATE', 'CLOSINGBALANCEMONTH',
      'CLOSINGBALANCEQUARTER', 'CLOSINGBALANCEYEAR');
    const maxPattern = usesFunction(e, 'CALCULATE') && /MAX\s*\([^)]*stichtag/i.test(e);
    r.add(lastFn || maxPattern, 'measure restricts to the last snapshot date',
      'measure must pick the last snapshot (LASTNONBLANK / LASTDATE / CLOSINGBALANCE* or CALCULATE + MAX(stichtag))');
  }
  return r;
});

checker('model-calc-group', (p) => {
  const r = new CheckResult();
  const t = p.model.table('PL300 Time Calc');
  r.add(t !== null, "table 'PL300 Time Calc' exists", "calculation group table 'PL300 Time Calc' not found");
  const cg = t ? t.calculationGroup : null;
  r.add(cg !== null, "'PL300 Time Calc' is a calculation group", "'PL300 Time Calc' is not a calculation group");
  const items = cg ? cg.find('calculationItem') : [];
  r.add(items.length >= 3, `${items.length} calculation items (need >= 3)`, `only ${items.length} calculation item(s), need 3`);
  if (items.length) {
    const exprs = items.map(dax);
    r.add(exprs.every((e) => usesFunction(e, 'SELECTEDMEASURE')), 'every item uses SELECTEDMEASURE()',
      'every calculation item must use SELECTEDMEASURE()');
    r.add(exprs.some((e) => usesFunction(e, 'SAMEPERIODLASTYEAR', 'DATEADD', 'PARALLELPERIOD')),
      'one item shifts to the previous year', 'no item uses SAMEPERIODLASTYEAR/DATEADD');
    r.add(exprs.some((e) => usesFunction(e, 'DIVIDE')), 'one item computes a ratio with DIVIDE', 'no YoY % item using DIVIDE');
  }
  return r;
});

checker('model-properties', (p) => {
  const r = new CheckResult();
  const t = p.model.table('dim_region');
  const kreis = t ? t.columns.kreis ?? null : null;
  r.add(kreis !== null && kreis.props.dataCategory === 'County', 'dim_region[kreis] has data category County',
    'dim_region[kreis] data category is not County');
  const h = p.model.table('fact_honorar_quartal');
  const ms = h ? h.measures : {};
  const names = Object.keys(ms);
  const wrong = names.filter((n) => (ms[n].props.displayFolder ?? '').replace(/^['"]+|['"]+$/g, '') !== 'Honorar');
  r.add(names.length > 0 && wrong.length === 0, "all fact_honorar_quartal measures are in display folder 'Honorar'",
    `not in display folder 'Honorar': ${wrong.join(', ') || 'no measures found'}`);
  const payout = ms.Payout ?? null;
  r.add(payout !== null && !!(payout.description || payout.props.description), '[Payout] has a description',
    '[Payout] has no description');
  return r;
});

checker('model-calc-table', (p) => {
  const r = new CheckResult();
  const t = p.model.table('PL300 Kreis Summary');
  r.add(t !== null, "table 'PL300 Kreis Summary' exists", "calculated table 'PL300 Kreis Summary' not found");
  if (t) {
    r.add(t.isCalculated(), 'it is a DAX calculated table', "'PL300 Kreis Summary' is not a calculated table");
    const src = stripDaxComments(t.partitionSource());
    r.add(usesFunction(src, 'SUMMARIZECOLUMNS', 'SUMMARIZE', 'ADDCOLUMNS', 'GROUPBY'),
      'table is built with SUMMARIZECOLUMNS/ADDCOLUMNS', 'use SUMMARIZECOLUMNS or ADDCOLUMNS(VALUES(...))');
    r.add(refsCol(src, 'dim_region', 'kreis'), 'table is grouped by dim_region[kreis]', 'group by dim_region[kreis]');
  }
  const a = p.model.table('dim_arzt');
  const col = a ? a.columns['PL300 Practice Kreis'] ?? null : null;
  r.add(col !== null && col.expression !== null, 'calculated column dim_arzt[PL300 Practice Kreis] exists',
    'calculated column dim_arzt[PL300 Practice Kreis] not found');
  if (col !== null && col.expression) {
    const e = stripDaxComments(col.expression);
    r.add(usesFunction(e, 'RELATED') && refsCol(e, 'dim_praxis', 'kreis'), 'it uses RELATED(dim_praxis[kreis])',
      'column should be RELATED(dim_praxis[kreis])');
  }
  return r;
});

checker('model-remove-columns', (p) => {
  const r = new CheckResult();
  for (const [table, col] of [['fact_abrechnungsfall', 'fall_id'], ['fact_leistung', 'leistung_id']]) {
    const t = p.model.table(table);
    r.add(t !== null && !(col in t.columns), `${table}[${col}] removed from the model`,
      `${table}[${col}] is still in the model (remove it in Power Query; hiding is not enough)`);
  }
  for (const [table, m] of [['fact_abrechnungsfall', 'Cases'], ['fact_leistung', 'Billed Amount']]) {
    const t = p.model.table(table);
    r.add(t !== null && m in t.measures, `[${m}] still exists`, `[${m}] was removed by mistake`);
  }
  return r;
});

checker('model-statistics', (p) => {
  const r = new CheckResult();
  const med = measure(p, r, 'PL300 Median Wait Days');
  if (med) r.add(usesFunction(dax(med), 'MEDIAN', 'MEDIANX'), 'uses MEDIAN', 'median measure should use MEDIAN');
  const sd = measure(p, r, 'PL300 Wait Days StdDev');
  if (sd) {
    r.add(usesFunction(dax(sd), 'STDEV.S', 'STDEV.P', 'STDEVX.S', 'STDEVX.P'), 'uses STDEV.S/STDEV.P',
      'standard deviation measure should use STDEV.S or STDEV.P');
  }
  const rt = measure(p, r, 'PL300 Cases running total');
  if (rt) {
    const e = dax(rt);
    r.add(usesFunction(e, 'CALCULATE') && usesFunction(e, 'FILTER', 'ALLSELECTED', 'WINDOW', 'DATESYTD'),
      'running total filters over all earlier values', 'running total should use CALCULATE with FILTER(ALLSELECTED(...))');
  }
  return r;
});

// ============================================================================= VISUALIZE

checker('viz-drillthrough', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'PL300 Practice Detail');
  if (pg) {
    r.add(pg.bindingType === 'Drillthrough', 'page is a drillthrough page',
      "page is not a drillthrough page (add a field to 'Drill through' in the Build pane)");
    const scope = {};
    for (const k of ['filterConfig', 'pageBinding']) if (has(pg.data, k)) scope[k] = pg.data[k];
    const refs = [...iterFieldRefs(scope)];
    r.add(refs.some(([t, c]) => t === 'dim_praxis' && (c === 'praxis_name' || c === 'bsnr')),
      'drillthrough field is dim_praxis[praxis_name] or [bsnr]', 'drillthrough field should be dim_praxis[praxis_name]');
    r.add(pg.visuals.some((v) => v.visualType === 'tableEx' || v.visualType === 'pivotTable'), 'page has a table or matrix',
      'add a table visual with practice details');
    r.add(pg.visuals.some((v) => v.visualType === 'actionButton'), 'page has a (back) button', 'page has no back button');
    r.add(pg.data.visibility === 'HiddenInViewMode', 'page is hidden from the page tabs',
      'hide the drillthrough page (right-click the page tab > Hide page)');
  }
  return r;
});

checker('viz-tooltip-page', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'PL300 Tooltip Kreis');
  if (pg) {
    r.add(pg.bindingType === 'Tooltip', 'page is allowed as tooltip', "turn on 'Allow use as tooltip' for the page");
    const users = visualsOf(p).filter((v) => v.page !== pg.name &&
      py.json(v.data?.visual?.visualContainerObjects?.visualTooltip ?? []).includes(pg.name));
    r.add(users.length > 0, `${users.length} visual(s) use it as report page tooltip`,
      'no visual uses the page as its tooltip (Format > Tooltips > Type: Report page, Page: PL300 Tooltip Kreis)');
  }
  return r;
});

checker('viz-bookmarks-buttons', (p) => {
  const r = new CheckResult();
  const wanted = ['PL300 Chart View', 'PL300 Table View'];
  const byName = new Map(p.report.bookmarks.map((b) => [b.displayName, b]));
  for (const w of wanted) {
    const b = byName.get(w);
    if (r.add(b !== undefined, `bookmark '${w}' exists`, `bookmark '${w}' not found`)) {
      r.add(b.options?.suppressData === true, `'${w}' does not capture data`,
        `'${w}' still captures data: untick 'Data' in the bookmark menu`);
    }
  }
  const buttons = visualsOf(p).filter((v) => v.visualType === 'actionButton');
  for (const w of wanted) {
    const b = byName.get(w);
    if (b) {
      const name = b.name ?? '\u0000';
      r.add(buttons.some((v) => v.text.includes(name)), `a button opens '${w}'`, `no button with Action: Bookmark -> '${w}'`);
    }
  }
  const groups = visualsOf(p).filter((v) => has(v.data, 'visualGroup'));
  r.add(groups.length > 0, 'visuals are grouped in the Selection pane',
    'no group in the Selection pane (select both buttons > Group)');
  return r;
});

checker('viz-sync-slicers', (p) => {
  const r = new CheckResult();
  const slicers = visualsOf(p).filter((v) => (v.visualType === 'slicer' || v.visualType === 'advancedSlicerVisual') &&
    [...iterFieldRefs(v.data?.visual?.query ?? {})].some(([t, c]) => t === 'dim_praxis' && c === 'kreis'));
  const groups = new Map();
  for (const v of slicers) {
    const g = v.data?.visual?.syncGroup?.groupName;
    if (g) {
      if (!groups.has(g)) groups.set(g, new Set());
      groups.get(g).add(v.page);
    }
  }
  let best = new Set();
  for (const s of groups.values()) if (s.size > best.size) best = s;
  const names = new Map(p.report.pages.map((pg) => [pg.name, pg.displayName]));
  r.add(best.size >= 3, `Kreis slicer synced on ${best.size} pages`,
    `Kreis slicer synced on ${best.size} page(s); need Doctors, Billing & Honorar and Fachgruppe Explorer`);
  const needed = ['Doctors', 'Billing & Honorar', 'Fachgruppe Explorer'];
  const covered = new Set([...best].map((x) => names.get(x)));
  r.add(needed.every((n) => covered.has(n)), 'sync group covers the three required pages',
    `sync group should include: ${[...needed].sort().join(', ')}`);
  return r;
});

checker('viz-interactions', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'Overview');
  if (pg) {
    const donuts = pg.visuals.filter((v) => v.visualType === 'donutChart').map((v) => v.name);
    const cards = pg.visuals.filter((v) => ['card', 'cardVisual', 'multiRowCard'].includes(v.visualType)).map((v) => v.name);
    const inter = new Map((pg.data.visualInteractions ?? []).map((i) => [`${i.source}\u0000${i.target}`, i.type]));
    if (r.add(donuts.length > 0 && cards.length > 0, 'Overview has a donut chart and cards', 'donut chart or cards missing on Overview')) {
      const missing = cards.filter((c) => inter.get(`${donuts[0]}\u0000${c}`) !== 'NoFilter');
      r.add(missing.length === 0, 'donut chart does not filter any card',
        `set interaction donut -> card to 'None' for: ${missing.join(', ')}`);
    }
  }
  return r;
});

checker('viz-conditional-format', (p) => {
  const r = new CheckResult();
  const m = measure(p, r, 'PL300 Color Placement Rate');
  if (m) {
    const e = dax(m);
    r.add(e.includes('#') && refsMeasure(e, 'Placement Rate'), 'colour measure returns hex colours based on [Placement Rate]',
      'measure should return hex colours ("#...") based on [Placement Rate]');
  }
  const users = visualsOf(p).filter((v) => py.json(v.data?.visual?.objects ?? {}).includes('PL300 Color Placement Rate'));
  r.add(users.length > 0, 'a visual uses the measure for conditional formatting (Format style: Field value)',
    'no visual uses [PL300 Color Placement Rate] in its formatting (fx > Format style: Field value)');
  return r;
});

checker('viz-accessibility', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'Appointments (TSS)');
  if (pg) {
    const content = pg.visuals.filter((v) => v.visualType && !DECORATIVE_VISUALS.has(v.visualType));
    const noAlt = content.filter((v) => !generalAltText(v)).map((v) => v.name);
    r.add(noAlt.length === 0, `all ${content.length} data visuals have alt text`, `missing alt text: ${noAlt.join(', ')}`);
    const orders = pg.visuals.map((v) => v.data?.position?.tabOrder);
    const ok = !orders.some((o) => o === undefined || o === null) && new Set(orders).size === orders.length;
    r.add(ok, 'every visual has a distinct tab order',
      'set the tab order in the Selection pane (Tab order view) so every visual has its own position');
  }
  return r;
});

checker('viz-visual-calc', (p) => {
  const r = new CheckResult();
  const hits = visualsOf(p).filter((v) => v.text.includes('NativeVisualCalculation'));
  r.add(hits.length > 0, 'a visual contains a visual calculation', 'no visual calculation found (New visual calculation)');
  const rs = hits.filter((v) => /RUNNINGSUM\s*\(/i.test(v.text) && v.text.includes('PL300 Running Cases'));
  r.add(rs.length > 0, "visual calculation 'PL300 Running Cases' uses RUNNINGSUM",
    "add a visual calculation named 'PL300 Running Cases' = RUNNINGSUM([Cases])");
  return r;
});

const ANALYTICS_KEY_RE = /referenceline|averageline|medianline|percentileline|minline|maxline|constantline|trend|forecast|error|anomal/i;

checker('viz-analytics', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'PL300 Analytics');
  if (pg) {
    const analyticKeys = (v) => Object.keys(v.data?.visual?.objects ?? {}).filter((k) => ANALYTICS_KEY_RE.test(k));
    const lineCharts = pg.visuals.filter((v) => v.visualType === 'lineChart' || v.visualType === 'areaChart');
    r.add(lineCharts.some((v) => analyticKeys(v).some((k) => /forecast|trend/i.test(k))),
      'a line chart has a forecast or trend line', 'add a forecast (or trend line) to a line chart on this page');
    r.add(pg.visuals.some((v) => analyticKeys(v).some((k) => !/forecast|trend/i.test(k))),
      'a visual has a reference line or error bars (Analytics pane)',
      'add an average/constant line or error bars from the Analytics pane');
  }
  return r;
});

checker('viz-ai-binning', (p) => {
  const r = new CheckResult();
  const ai = visualsOf(p).filter((v) => v.visualType === 'decompositionTreeVisual' || v.visualType === 'keyDriversVisual');
  r.add(ai.length > 0, 'report has a decomposition tree or key influencers visual',
    'add a Decomposition tree or Key influencers visual');
  const t = p.model.table('fact_tss_anfrage');
  const bins = [];
  for (const c of t ? t.node.find('column') : []) {
    const meta = c.find('extendedProperty').map((x) => x.expression || '').join(' ');
    if (meta.includes('binningMetadata') || c.name.toLowerCase().endsWith('(bins)')) bins.push(c.name);
  }
  r.add(bins.length > 0, `bins exist on fact_tss_anfrage (${bins.join(', ')})`,
    'no bins on fact_tss_anfrage (right-click wartezeit_tage > New group > Bin)');
  return r;
});

checker('viz-report-settings', (p) => {
  const r = new CheckResult();
  const mode = p.report.report.settings?.exportDataMode;
  r.add(mode === 'AllowSummarized', 'export is limited to summarized data',
    `export data setting is ${mode || 'default'}; set it to 'Allow end users to export summarized data'`);
  const pg = page(p, r, 'PL300 Print');
  if (pg) {
    const w = pg.data.width ?? 0;
    const h = pg.data.height ?? 0;
    r.add(h > w, `page is portrait (${w}x${h})`, `page should use a portrait size such as Letter (now ${w}x${h})`);
  }
  return r;
});

checker('viz-mobile', (p) => {
  const r = new CheckResult();
  const pg = page(p, r, 'Overview');
  if (pg) {
    const placed = pg.visuals.filter((v) => py.truthy(v.mobile) && py.truthy(v.mobile.position)).map((v) => v.name);
    r.add(placed.length >= 4, `${placed.length} visuals placed in the mobile layout`,
      `only ${placed.length} visual(s) in the Overview mobile layout; place at least 4`);
  }
  return r;
});

checker('viz-theme', (p) => {
  const r = new CheckResult();
  const custom = p.report.report.themeCollection?.customTheme ?? {};
  const themeName = p.report.theme?.name ?? '';
  r.add(themeName.includes('PL300') || (custom.name ?? '').includes('PL300'),
    `custom theme '${themeName || (custom.name ?? 'None')}' is applied`,
    "apply a customised theme whose name contains 'PL300' (View > Themes > Customize current theme)");
  const colors = p.report.theme?.dataColors ?? [];
  r.add(colors.length > 0 && String(colors[0]).toLowerCase() === '#0b7a75', 'first data colour is #0B7A75',
    `first data colour should be #0B7A75 (now ${colors.length ? colors[0] : 'none'})`);
  return r;
});

// ============================================================================= MANAGE

function roleFilters(p) {
  const out = [];
  for (const role of p.model.roles) {
    for (const tp of role.find('tablePermission')) out.push([role.name, tp.name, stripDaxComments(tp.expression || '')]);
  }
  return out;
}

checker('sec-rls-static', (p) => {
  const r = new CheckResult();
  const role = p.model.roles.find((x) => x.name === 'PL300 Kreis') ?? null;
  r.add(role !== null, "role 'PL300 Kreis' exists", "role 'PL300 Kreis' not found (Modeling > Manage roles)");
  if (role) {
    r.add((role.props.modelPermission ?? 'read') === 'read', 'role has read permission');
    const filters = roleFilters(p).filter(([n]) => n === 'PL300 Kreis');
    const ok = filters.filter(([, t, e]) => t === 'dim_region' && /\[\s*kreis\s*\]\s*=\s*"[^"]+"/.test(e));
    r.add(ok.length > 0, 'dim_region is filtered to one Kreis', 'add the filter [kreis] = "<a Kreis>" on dim_region');
  }
  return r;
});

checker('sec-rls-dynamic', (p) => {
  const r = new CheckResult();
  const t = p.model.table('pl300_user_kreis');
  r.add(t !== null && 'email' in t.columns && 'kreis' in t.columns, 'mapping table pl300_user_kreis(email, kreis) exists',
    'mapping table pl300_user_kreis with columns email and kreis not found');
  const role = p.model.roles.find((x) => x.name === 'PL300 Dynamic Kreis') ?? null;
  r.add(role !== null, "role 'PL300 Dynamic Kreis' exists", "role 'PL300 Dynamic Kreis' not found");
  const filters = roleFilters(p).filter(([n]) => n === 'PL300 Dynamic Kreis').map(([, , e]) => e);
  r.add(filters.some((e) => usesFunction(e, 'USERPRINCIPALNAME')), 'role filter uses USERPRINCIPALNAME()',
    'the role filter should compare an email column with USERPRINCIPALNAME()');
  return r;
});
