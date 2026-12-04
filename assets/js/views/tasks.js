// Hands-on tasks on a copy of the KVSim report. Automatic checks read the saved PBIP files
// from a folder the user picks; files are read in the browser and never uploaded.
import { CHECKERS, runChecker } from '../checks.js';
import { loadProject, locateProject } from '../pbip.js';
import { badge, button, card, difficultyDots, externalLink, h, icon } from '../ui.js';

let project = null; // {name, files, folder, dirHandle, loadedAt}
let lastRun = new Map(); // task id -> CheckResult from the latest check in this page session
let filter = 'all';

const WANTED = /\.(tmdl|json|pbip|pbir|pbism)$/i;

async function readFromHandle(dir, prefix = '') {
  const files = new Map();
  for await (const [name, entry] of dir.entries()) {
    if (entry.kind === 'directory') {
      if (name === '.pbi' || name === 'node_modules' || name === '.git') continue;
      for (const [k, v] of await readFromHandle(entry, `${prefix}${name}/`)) files.set(k, v);
    } else if (WANTED.test(name)) {
      files.set(`${prefix}${name}`, await (await entry.getFile()).text());
    }
  }
  return files;
}

async function readFromInput(fileList) {
  const files = new Map();
  for (const f of fileList) {
    const path = f.webkitRelativePath || f.name;
    if (!WANTED.test(path) || path.includes('/.pbi/')) continue;
    files.set(path, await f.text());
  }
  return files;
}

function useFiles(files, folder, dirHandle = null) {
  const found = locateProject(files);
  if (!found) {
    throw new Error('No PBIP project found in this folder. Choose the folder that contains KVSim_Analysis.pbip ' +
      'with its .Report and .SemanticModel folders (for example pl300_prep/sandbox).');
  }
  project = { name: found.name, files: found.files, folder, dirHandle, loadedAt: new Date() };
  lastRun = new Map();
}

/** Ask for the sandbox folder (File System Access API where available, else a directory input). */
async function pickFolder(app) {
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({ id: 'pl300-sandbox', mode: 'read' });
      useFiles(await readFromHandle(dir), dir.name, dir);
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
      if (e.name !== 'SecurityError' && e.name !== 'TypeError') { app.toast(e.message, 'error'); return false; }
    }
  }
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', webkitdirectory: true, multiple: true, hidden: true });
    input.addEventListener('change', async () => {
      try {
        const first = input.files[0];
        useFiles(await readFromInput(input.files), first ? (first.webkitRelativePath || '').split('/')[0] : '');
        resolve(true);
      } catch (e) {
        app.toast(e.message, 'error');
        resolve(false);
      } finally {
        input.remove();
      }
    });
    document.body.append(input);
    input.click();
  });
}

/** Re-read the same folder (only possible with a directory handle). */
async function reloadFolder(app) {
  if (!project?.dirHandle) return pickFolder(app);
  try {
    useFiles(await readFromHandle(project.dirHandle), project.folder, project.dirHandle);
    return true;
  } catch (e) {
    app.toast(e.message, 'error');
    return false;
  }
}

function runChecks(app, ids, { record }) {
  const p = loadProject(project.files, project.name);
  const progress = app.store.progress;
  const latest = progress.latestTaskResults();
  for (const id of ids) {
    const r = runChecker(id, p);
    lastRun.set(id, r);
    const prev = latest.get(id);
    if (record || (prev && prev.passed !== r.passed) || (!prev && r.passed)) {
      progress.addTaskResult(id, r.passed, r.passed ? 1 : 0, false, r.reason);
    }
  }
  app.store.save();
}

function statusOf(rec) {
  if (!rec) return badge('neutral', 'not done');
  if (rec.passed) return badge('good', rec.self_scored ? 'passed (self)' : 'passed');
  return rec.self_scored ? badge('warning', `self ${Math.round(rec.score * 100)}%`) : badge('critical', 'failing');
}

function folderBar(app, onLoaded) {
  const pick = async () => { if (await pickFolder(app)) onLoaded(); };
  const again = async () => { if (await reloadFolder(app)) onLoaded(); };
  return h('div', { class: 'folder-bar' },
    project
      ? h('span', {}, icon('check'), ` Using ${project.folder || 'folder'} → ${project.name} ` +
          `(read ${project.loadedAt.toLocaleTimeString()})`)
      : h('span', { class: 'muted' }, 'No sandbox folder chosen yet.'),
    button(project ? 'Choose another folder' : 'Choose sandbox folder', pick, { kind: project ? 'ghost' : 'primary' }),
    project ? button(project.dirHandle ? 'Re-read & check again' : 'Pick again after saving', again, { kind: 'secondary' }) : null);
}

export function renderTasks(app, id = null) {
  return id ? detailView(app, id) : listView(app);
}

function listView(app) {
  const { tasks, skillsMap } = app.data;
  const latest = app.store.progress.latestTaskResults();
  const autoIds = tasks.filter((t) => t.check === 'auto' && CHECKERS.has(t.id)).map((t) => t.id);
  const checkAll = () => { runChecks(app, autoIds, { record: false }); app.render(); };
  const shown = tasks.filter((t) => filter === 'all' || (filter === 'open' && !latest.get(t.id)?.passed) ||
    (filter === 'auto' && t.check === 'auto') || (filter === 'self' && t.check === 'self'));
  const passed = tasks.filter((t) => latest.get(t.id)?.passed).length;
  return h('div', { class: 'view' },
    h('h1', {}, 'Hands-on tasks'),
    card('How it works',
      h('ol', { class: 'steps' },
        h('li', {}, 'Work on a COPY of your KVSim report, never the original. With the command-line trainer: ',
          h('code', {}, 'python trainer.py sandbox init'), ' (creates pl300_prep/sandbox). Or copy the .pbip file with its ',
          h('code', {}, '.Report'), ' and ', h('code', {}, '.SemanticModel'), ' folders to a new folder yourself.'),
        h('li', {}, 'Open the copy in Power BI Desktop, do a task, and save (Ctrl+S).'),
        h('li', {}, 'Choose the copy\'s folder below and check. Files are read in your browser only, nothing is uploaded.')),
      folderBar(app, () => { runChecks(app, autoIds, { record: false }); app.render(); }),
      project ? h('div', { class: 'actions' }, button(`Check all ${autoIds.length} automatic tasks`, checkAll, { kind: 'primary' })) : null),
    h('div', { class: 'filter-row' },
      h('span', { class: 'muted' }, `${passed} of ${tasks.length} passed`),
      h('div', { class: 'segmented' }, [['all', 'All'], ['open', 'Not passed'], ['auto', 'Automatic'], ['self', 'Self-scored']].map(([v, t]) =>
        h('label', { class: filter === v ? 'seg on' : 'seg' },
          h('input', { type: 'radio', name: 'tf', checked: filter === v, onChange: () => { filter = v; app.render(); } }), t)))),
    skillsMap.domains.map((d) => {
      const list = shown.filter((t) => t.domain === d.id);
      if (!list.length) return null;
      return card(d.name, h('ul', { class: 'task-list' }, list.map((t) => {
        const run = lastRun.get(t.id);
        return h('li', {},
          h('a', { href: `#/tasks/${t.id}`, class: 'task-title' }, t.title),
          h('span', { class: 'muted small' }, ` ${t.id}`),
          h('span', { class: 'task-meta' }, difficultyDots(t.difficulty),
            h('span', { class: 'tag' }, t.check === 'auto' ? 'automatic check' : 'self-scored'),
            statusOf(latest.get(t.id))),
          run && !run.passed ? h('div', { class: 'muted small' }, `Last check: ${run.reason}`) : null);
      })));
    }));
}

function detailView(app, id) {
  const { tasks, skillsMap } = app.data;
  const t = tasks.find((x) => x.id === id);
  if (!t) return h('div', { class: 'view' }, h('p', {}, `Unknown task ${id}.`), h('a', { href: '#/tasks' }, 'All tasks'));
  const progress = app.store.progress;
  const rec = progress.latestTaskResults().get(t.id);
  const byId = new Map(tasks.map((x) => [x.id, x]));

  let checkSection;
  if (t.check === 'auto') {
    const run = lastRun.get(t.id);
    const check = () => { runChecks(app, [t.id], { record: true }); app.render(); };
    checkSection = card('Automatic check',
      h('p', { class: 'muted' }, 'Save in Power BI Desktop first. The check reads the saved TMDL (model) and PBIR (report) files.'),
      folderBar(app, check),
      project ? h('div', { class: 'actions' }, button('Check this task', check, { kind: 'primary' })) : null,
      run ? h('div', { class: 'check-result' },
        run.passed ? badge('good', 'PASS') : badge('critical', 'FAIL'),
        h('ul', { class: 'check-items' }, run.items.map(([ok, msg]) =>
          h('li', { class: ok ? 'ok' : 'missing' }, icon(ok ? 'check' : 'x', ok ? 'ok' : 'failed'), h('span', {}, msg))))) : null);
  } else {
    const ticks = t.rubric.map(() => false);
    const items = t.rubric.map((item, i) => h('li', {}, h('label', { class: 'rubric-item' },
      h('input', { type: 'checkbox', onChange: (e) => { ticks[i] = e.target.checked; } }), h('span', {}, item))));
    const save = () => {
      const yes = ticks.filter(Boolean).length;
      progress.addTaskResult(t.id, yes === t.rubric.length, yes / t.rubric.length, true, `${yes}/${t.rubric.length} rubric items`);
      app.store.save();
      app.toast(`Saved: ${yes} of ${t.rubric.length} (${yes === t.rubric.length ? 'passed' : 'not yet'})`);
      app.render();
    };
    checkSection = card('Self-assessment',
      h('p', { class: 'muted' }, 'Tick only what you have really done. The task passes when every item is ticked.'),
      h('ul', { class: 'rubric' }, items),
      h('div', { class: 'actions' }, button('Save self-assessment', save, { kind: 'primary' })));
  }

  return h('div', { class: 'view' },
    h('p', {}, h('a', { href: '#/tasks' }, '← All tasks')),
    h('h1', {}, t.title),
    h('div', { class: 'task-meta' }, h('span', { class: 'tag' }, t.domain), difficultyDots(t.difficulty),
      h('span', { class: 'tag' }, t.check === 'auto' ? 'automatic check' : 'self-scored'), statusOf(rec),
      rec ? h('span', { class: 'muted small' }, `last: ${rec.ts.slice(0, 16).replace('T', ' ')}`) : null),
    card('Task',
      h('p', { class: 'muted small' }, 'Skills: ', t.skills.map((s) => skillsMap.skills.get(s)?.name ?? s).join(' · ')),
      t.requires.length ? h('p', { class: 'small' }, 'Do first: ', t.requires.map((r, i) =>
        [i ? ', ' : '', h('a', { href: `#/tasks/${r}` }, byId.get(r)?.title ?? r)])) : null,
      h('p', { class: 'pre' }, t.instructions),
      t.hint ? h('details', {}, h('summary', {}, 'Show hint'), h('pre', { class: 'q-code' }, h('code', {}, t.hint))) : null,
      h('p', {}, externalLink('Microsoft Learn', t.learn_url))),
    checkSection);
}
