// Minimal, read-only readers for a PBIP project (1:1 port of pl300_prep/verify/pbip.py).
// Input is a Map of POSIX-style relative paths -> file text, so the same code runs on a folder
// chosen in the browser (files are read locally, never uploaded) and on test fixtures.

const OBJECT_KEYWORDS = new Set([
  'database', 'model', 'table', 'column', 'measure', 'partition', 'relationship', 'role',
  'tablePermission', 'columnPermission', 'member', 'calculationGroup', 'calculationItem',
  'calculationExpression', 'formatStringDefinition', 'hierarchy', 'level', 'annotation',
  'extendedProperty', 'expression', 'ref', 'cultureInfo', 'linguisticMetadata', 'perspective',
  'perspectiveTable', 'perspectiveColumn', 'perspectiveMeasure', 'perspectiveHierarchy',
  'variation', 'dataAccessOptions', 'queryGroup', 'detailRowsDefinition', 'alternateOf',
  'refreshPolicy', 'dataSource', 'function', 'calendar', 'calendarColumnGroup',
]);
const PROP_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;
const PROP_EXPR_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const FLAG_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class TmdlNode {
  constructor(kind, name = '', description = '') {
    this.kind = kind;
    this.name = name;
    this.expression = null;
    this.props = Object.create(null);
    this.children = [];
    this.description = description;
  }
  find(kind) { return this.children.filter((c) => c.kind === kind); }
  get(kind, name) { return this.children.find((c) => c.kind === kind && c.name === name) ?? null; }
  flag(key) { return String(this.props[key] ?? '').toLowerCase() === 'true'; }
}

export function unquote(name) {
  const n = name.trim();
  if (n.length >= 2 && n[0] === "'" && n[n.length - 1] === "'") return n.slice(1, -1).replaceAll("''", "'");
  return n;
}

function splitName(restIn) {
  const rest = restIn.trim();
  if (rest.startsWith('=')) return ['', rest.slice(1).trim()];
  let name;
  let tail;
  if (rest.startsWith("'")) {
    let i = 1;
    while (i < rest.length) {
      if (rest[i] === "'") {
        if (i + 1 < rest.length && rest[i + 1] === "'") { i += 2; continue; }
        break;
      }
      i++;
    }
    name = rest.slice(0, i + 1);
    tail = rest.slice(i + 1).trim();
  } else {
    const m = rest.match(/^(.*?)(\s+=(\s|$).*)?$/);
    name = m ? m[1] : rest;
    tail = m ? (m[2] || '').trim() : '';
  }
  if (tail.startsWith('=')) return [unquote(name), tail.slice(1).trim()];
  return [unquote(name), null];
}

function toLines(text) {
  return text.replace(/^﻿/, '').split(/\r\n|\r|\n/).map((raw) => {
    const stripped = raw.replace(/^[\t ]+/, '');
    const lead = raw.slice(0, raw.length - stripped.length);
    const tabs = (lead.match(/\t/g) || []).length;
    const spaces = (lead.match(/ /g) || []).length;
    return [tabs + Math.floor(spaces / 4), stripped.trimEnd()];
  });
}

class Parser {
  constructor(text) {
    this.lines = toLines(text);
    // Python's splitlines() drops a trailing empty line; harmless either way (blank lines are skipped).
    this.pos = 0;
  }

  skipBlank() {
    while (this.pos < this.lines.length && !this.lines[this.pos][1]) this.pos++;
  }

  collectExpression(first, headerIndent) {
    if (first.startsWith('```')) {
      const body = first.slice(3).trim() ? [first.slice(3)] : [];
      while (this.pos < this.lines.length) {
        const content = this.lines[this.pos][1];
        this.pos++;
        if (content.endsWith('```')) {
          if (content.slice(0, -3).trim()) body.push(content.slice(0, -3));
          break;
        }
        body.push(content);
      }
      return body.join('\n').trim();
    }
    if (first) return first;
    const body = [];
    while (this.pos < this.lines.length) {
      const [indent, content] = this.lines[this.pos];
      if (content && indent < headerIndent + 2) break;
      body.push(content);
      this.pos++;
    }
    return body.join('\n').trim();
  }

  parseLevel(level) {
    const nodes = [];
    let description = [];
    for (;;) {
      this.skipBlank();
      if (this.pos >= this.lines.length) break;
      const [indent, content] = this.lines[this.pos];
      if (indent < level) break;
      if (indent > level) { this.pos++; continue; }
      if (content.startsWith('///')) {
        description.push(content.slice(3).trim());
        this.pos++;
        continue;
      }
      const sp = content.indexOf(' ');
      const keyword = sp < 0 ? content : content.slice(0, sp);
      const rest = sp < 0 ? '' : content.slice(sp + 1);
      if (!OBJECT_KEYWORDS.has(keyword)) { this.pos++; continue; }
      this.pos++;
      const [name, expr] = rest ? splitName(rest) : ['', null];
      const node = new TmdlNode(keyword, name, description.join(' '));
      description = [];
      if (expr !== null) node.expression = this.collectExpression(expr, indent);
      this.parseBody(node, level + 1);
      nodes.push(node);
    }
    return nodes;
  }

  parseBody(node, level) {
    for (;;) {
      this.skipBlank();
      if (this.pos >= this.lines.length) return;
      const [indent, content] = this.lines[this.pos];
      if (indent < level) return;
      if (indent > level) { this.pos++; continue; }
      const sp = content.indexOf(' ');
      const keyword = sp < 0 ? content : content.slice(0, sp);
      if (OBJECT_KEYWORDS.has(keyword) || content.startsWith('///')) {
        node.children.push(...this.parseLevel(level));
        continue;
      }
      this.pos++;
      let m = content.match(PROP_RE);
      if (m) { node.props[m[1]] = m[2].trim(); continue; }
      m = content.match(PROP_EXPR_RE);
      if (m) { node.props[m[1]] = this.collectExpression(m[2].trim(), indent); continue; }
      if (FLAG_RE.test(content)) node.props[content] = 'true';
    }
  }
}

export function parseTmdl(text) {
  return new Parser(text).parseLevel(0);
}

const COLREF_RE = /^('(?:[^']|'')+'|[^.']+)\.('(?:[^']|'')+'|.+)$/;

export function splitColumnRef(ref) {
  const m = ref.trim().match(COLREF_RE);
  if (!m) return [ref.trim(), ''];
  return [unquote(m[1]), unquote(m[2])];
}

/** Object without prototype, so a column called e.g. 'constructor' cannot collide. */
const dict = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));

export class Table {
  constructor(node) { this.node = node; }
  get name() { return this.node.name; }
  get columns() { return dict(this.node.find('column').map((c) => [c.name, c])); }
  get measures() { return dict(this.node.find('measure').map((m) => [m.name, m])); }
  get partitions() { return this.node.find('partition'); }
  get calculationGroup() { return this.node.find('calculationGroup')[0] ?? null; }
  partitionSource() { return this.partitions.map((p) => p.props.source || p.expression || '').join('\n'); }
  partitionModes() { return new Set(this.partitions.map((p) => p.props.mode ?? 'import')); }
  isCalculated() { return this.partitions.some((p) => p.expression && p.expression.trim().toLowerCase() === 'calculated'); }
}

export class SemanticModel {
  constructor(tables, relationships, roles, expressions, model) {
    Object.assign(this, { tables, relationships, roles, expressions, model });
  }
  table(name) { return this.tables.get(name) ?? null; }
  *allMeasures() {
    for (const t of this.tables.values()) for (const m of t.node.find('measure')) yield [t.name, m];
  }
  findMeasure(name) {
    for (const [tname, m] of this.allMeasures()) if (m.name.toLowerCase() === name.toLowerCase()) return [tname, m];
    return null;
  }
  relationshipsBetween(ta, ca, tb, cb) {
    return this.relationships.filter((r) => {
      const ends = new Set([`${r.fromTable}\u0000${r.fromColumn}`, `${r.toTable}\u0000${r.toColumn}`]);
      const want = new Set([`${ta}\u0000${ca}`, `${tb}\u0000${cb}`]);
      return ends.size === want.size && [...ends].every((e) => want.has(e));
    });
  }
}

// Python's pathlib sorts case-insensitively on Windows; mirror that so lists come out in the same order.
const ciSort = (a, b) => {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

function listDir(files, dir, ext) {
  // direct children of `dir` with extension `ext` (no recursion), sorted
  const out = [];
  for (const p of files.keys()) {
    if (!p.startsWith(dir + '/')) continue;
    const rest = p.slice(dir.length + 1);
    if (!rest.includes('/') && rest.endsWith(ext)) out.push(p);
  }
  return out.sort(ciSort);
}

export function loadSemanticModel(files, modelDir) {
  const d = `${modelDir}/definition`;
  const read = (p) => files.get(p) ?? '';
  const tables = new Map();
  for (const f of listDir(files, `${d}/tables`, '.tmdl')) {
    for (const node of parseTmdl(read(f))) if (node.kind === 'table') tables.set(node.name, new Table(node));
  }
  const relationships = [];
  for (const node of parseTmdl(read(`${d}/relationships.tmdl`))) {
    if (node.kind !== 'relationship') continue;
    const p = node.props;
    const [ft, fc] = splitColumnRef(p.fromColumn ?? '');
    const [tt, tc] = splitColumnRef(p.toColumn ?? '');
    relationships.push({
      name: node.name, fromTable: ft, fromColumn: fc, toTable: tt, toColumn: tc,
      isActive: (p.isActive ?? 'true').toLowerCase() !== 'false',
      crossFilter: p.crossFilteringBehavior ?? 'oneDirection',
      fromCardinality: p.fromCardinality ?? 'many',
      toCardinality: p.toCardinality ?? 'one',
      securityFiltering: p.securityFilteringBehavior ?? 'oneDirection',
    });
  }
  const roles = [];
  for (const f of listDir(files, `${d}/roles`, '.tmdl')) roles.push(...parseTmdl(read(f)).filter((n) => n.kind === 'role'));
  const modelNodes = parseTmdl(read(`${d}/model.tmdl`)).filter((n) => n.kind === 'model');
  if (modelNodes.length) roles.push(...modelNodes[0].find('role'));
  const expressions = new Map(parseTmdl(read(`${d}/expressions.tmdl`))
    .filter((n) => n.kind === 'expression').map((n) => [n.name, n]));
  return new SemanticModel(tables, relationships, roles, expressions, modelNodes[0] ?? null);
}

function loadJson(files, path) {
  const text = files.get(path);
  if (text === undefined) return {};
  try {
    return JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return {};
  }
}

export class Visual {
  constructor(name, page, data, mobile) { Object.assign(this, { name, page, data, mobile }); }
  get visualType() { return this.data?.visual?.visualType ?? ''; }
  get text() { return JSON.stringify(this.data); }
}

export class Page {
  constructor(name, data, visuals) { Object.assign(this, { name, data, visuals }); }
  get displayName() { return this.data.displayName ?? this.name; }
  get bindingType() { return this.data.pageBinding?.type || this.data.type || ''; }
}

export class Report {
  constructor(report, pages, bookmarks, theme) { Object.assign(this, { report, pages, bookmarks, theme }); }
  pageByDisplayName(name) {
    return this.pages.find((p) => p.displayName.trim().toLowerCase() === name.trim().toLowerCase()) ?? null;
  }
  *allVisuals() { for (const p of this.pages) yield* p.visuals; }
}

function subdirs(files, dir) {
  const names = new Set();
  for (const p of files.keys()) {
    if (!p.startsWith(dir + '/')) continue;
    const rest = p.slice(dir.length + 1);
    const i = rest.indexOf('/');
    if (i > 0) names.add(rest.slice(0, i));
  }
  return [...names].sort(ciSort);
}

export function loadReport(files, reportDir) {
  const d = `${reportDir}/definition`;
  const report = loadJson(files, `${d}/report.json`);
  const order = loadJson(files, `${d}/pages/pages.json`).pageOrder ?? [];
  const idx = (n) => (order.includes(n) ? order.indexOf(n) : 999);
  const pageNames = subdirs(files, `${d}/pages`).sort((a, b) => idx(a) - idx(b));
  const pages = [];
  for (const pn of pageNames) {
    const pd = `${d}/pages/${pn}`;
    if (!files.has(`${pd}/page.json`)) continue;
    const visuals = [];
    for (const vn of subdirs(files, `${pd}/visuals`)) {
      const vd = `${pd}/visuals/${vn}`;
      if (!files.has(`${vd}/visual.json`)) continue;
      const mobile = files.has(`${vd}/mobile.json`) ? loadJson(files, `${vd}/mobile.json`) : null;
      visuals.push(new Visual(vn, pn, loadJson(files, `${vd}/visual.json`), mobile));
    }
    pages.push(new Page(pn, loadJson(files, `${pd}/page.json`), visuals));
  }
  const bookmarks = listDir(files, `${d}/bookmarks`, '.bookmark.json').map((f) => loadJson(files, f));
  let theme = null;
  const custom = report.themeCollection?.customTheme;
  if (custom) {
    for (const f of listDir(files, `${reportDir}/StaticResources/RegisteredResources`, '.json')) {
      const fname = f.split('/').pop();
      const stem = fname.replace(/\.[^.]*$/, '');
      if (fname === custom.name || stem === custom.name) theme = loadJson(files, f);
    }
  }
  return new Report(report, pages, bookmarks, theme);
}

/** Yield [table, column/measure] for every {"Expression": {"SourceRef": {"Entity": t}}, "Property": c}. */
export function* iterFieldRefs(obj) {
  if (Array.isArray(obj)) {
    for (const v of obj) yield* iterFieldRefs(v);
  } else if (obj && typeof obj === 'object') {
    const expr = obj.Expression;
    const entity = expr && typeof expr === 'object' && !Array.isArray(expr) ? expr.SourceRef?.Entity : undefined;
    if (entity && 'Property' in obj) yield [entity, obj.Property];
    for (const v of Object.values(obj)) yield* iterFieldRefs(v);
  }
}

/**
 * Find the project inside a set of picked files. Accepts the sandbox folder itself or any
 * folder above it: looks for "<name>.SemanticModel/definition/" and strips the prefix.
 * @returns {{name:string, files:Map}|null}
 */
export function locateProject(files) {
  for (const p of files.keys()) {
    const m = p.match(/^(.*?)([^/]+)\.SemanticModel\/definition\//);
    if (!m) continue;
    const [prefix, name] = [m[1], m[2]];
    if (![...files.keys()].some((q) => q.startsWith(`${prefix}${name}.Report/definition/`))) continue;
    const local = new Map();
    for (const [q, text] of files) if (q.startsWith(prefix)) local.set(q.slice(prefix.length), text);
    return { name, files: local };
  }
  return null;
}

export function loadProject(files, name) {
  return { name, model: loadSemanticModel(files, `${name}.SemanticModel`), report: loadReport(files, `${name}.Report`) };
}

// ----------------------------------------------------------------------------- DAX helpers

export function stripDaxComments(expr) {
  return expr.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(\/\/|--)[^\n]*/g, ' ');
}

export function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Regex source for a DAX column reference like dim_datum[datum] or 'dim datum'[datum]. */
export function colRefPattern(table, column) {
  const t = escapeRe(table);
  return `(?:'${t}'|\\b${t})\\s*\\[\\s*${escapeRe(column)}\\s*\\]`;
}

export function usesFunction(expr, ...names) {
  const body = stripDaxComments(expr || '');
  return names.some((n) => new RegExp(`\\b${escapeRe(n)}\\s*\\(`, 'i').test(body));
}
