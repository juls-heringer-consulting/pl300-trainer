// Progress export / import / reset, sync between computers, and information about the question bank.
import { embedUrl } from '../embed.js';
import { syncLabel, TOKEN_URL } from '../gistsync.js';
import { forgetKey, hasRememberedKey } from '../lock.js';
import { Progress } from '../store.js';
import { button, card, download, externalLink, h } from '../ui.js';

/** "Use your progress on several computers": connect this browser to a secret gist in your GitHub account. */
function syncCard(app) {
  const sync = app.sync;
  if (!sync) return null; // demo mode
  if (!sync.connected) {
    let token = '';
    const errorEl = h('p', { class: 'error', role: 'alert' });
    const connect = async (e) => {
      e.preventDefault();
      const btn = e.currentTarget.querySelector('button');
      btn.disabled = true;
      btn.textContent = 'Connecting…';
      errorEl.textContent = '';
      try {
        const st = await sync.connect(token);
        if (st.state === 'synced') app.toast('Connected. Your progress now syncs with your GitHub gist.');
        else app.toast(st.message, 'error');
        app.render();
      } catch (err) {
        errorEl.textContent = err.message;
        btn.disabled = false;
        btn.textContent = 'Connect';
      }
    };
    return card('Use your progress on several computers',
      h('p', {}, 'Keep one progress for all your computers, for example your work laptop and your PC at home. It is saved ' +
        'in a secret gist in your own GitHub account. Set it up once on each computer:'),
      h('ol', { class: 'steps' },
        h('li', {}, externalLink('Open GitHub: new token', TOKEN_URL), ' (sign in to GitHub). Only "gist" is ticked; leave it like ' +
          'that. Choose an expiration, click Generate token and copy the token.'),
        h('li', {}, 'Paste it here and click Connect.'),
        h('li', {}, 'Do the same on your other computer (a separate token per computer is best). Progress from both is combined.')),
      h('form', { class: 'form inline', onSubmit: connect },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'GitHub token'),
          h('input', { class: 'text-input', type: 'password', name: 'token', autocomplete: 'off', spellcheck: 'false',
                       placeholder: 'ghp_…', onInput: (e) => { token = e.target.value; } })),
        button('Connect', null, { kind: 'primary', type: 'submit' })),
      errorEl,
      h('p', { class: 'muted small' }, 'The token is stored only in this browser and can do nothing but read and write your gists. ' +
        'A secret gist is not listed anywhere, but anyone with its link can open it; it only contains your practice results. ' +
        'You can delete the token on GitHub at any time.'));
  }
  const syncNow = async () => {
    const st = await sync.syncNow();
    if (st.state !== 'synced') app.toast(st.message, 'error');
  };
  const disconnect = () => {
    if (!window.confirm('Stop syncing in this browser? Your progress stays here and in the gist; you can connect again any time.')) return;
    sync.disconnect();
    app.toast('Disconnected. This browser no longer syncs.');
    app.render();
  };
  return card('Sync between your computers',
    h('p', {}, `Connected to GitHub as ${sync.login}. Your progress is saved to `, externalLink('your secret gist', sync.gistUrl),
      ' and synced automatically: shortly after each answer, when you come back to this tab, and when you are back online.'),
    h('p', { class: 'status-line', 'data-sync-status': '', role: 'status' }, syncLabel(sync)?.long ?? ''),
    h('div', { class: 'actions' },
      button('Sync now', syncNow),
      button('Disconnect this browser', disconnect)),
    sync.gistId ? notionEmbed(app, embedUrl(sync.gistId)) : null);
}

/** The practice calendar for Notion: a link to embed.html that reads the sync gist. */
function notionEmbed(app, url) {
  const input = h('input', { class: 'text-input', type: 'text', readonly: true, value: url, 'aria-label': 'Link to the practice calendar',
                             onFocus: (e) => e.target.select() });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      input.select();
      document.execCommand?.('copy');
    }
    app.toast('Link copied. In Notion, type /embed and paste it.');
  };
  return h('div', { class: 'sync-embed', 'data-notion-embed': '' },
    h('h3', { class: 'card-title' }, 'Show your practice calendar in Notion'),
    h('p', {}, 'The practice calendar from Statistics, on its own page that reads your gist and stays up to date. ' +
      'In Notion, type /embed, paste this link and drag the frame to about 260 px high.'),
    h('div', { class: 'copy-row' }, input, button('Copy link', copy)),
    h('p', { class: 'muted small' }, 'Anyone who can see your Notion page could open the link and see your practice results ' +
      '(nothing else; your token is not in it). Add &theme=dark or &theme=light to the link to fix the colours.'));
}

/** On the public site: this browser remembers the question bank password (lock.js). */
function forgetPassword(app) {
  const forget = () => {
    forgetKey(safeLocalStorage());
    app.toast('This browser no longer remembers the password. It is asked again next time you open the trainer.');
    app.render();
  };
  return h('div', { class: 'actions', 'data-forget-password': '' },
    button('Forget the password on this browser', forget),
    h('span', { class: 'muted small' }, 'For a shared computer. Your progress is not affected.'));
}

function safeLocalStorage() {
  try { return window.localStorage; } catch { return null; }
}

export function renderData(app) {
  const { meta, skillsMap } = app.data;
  const store = app.store;
  const p = store.progress;
  const exportIt = () => download(`pl300-progress-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(p.toJSON(), null, 1));
  const importIt = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    file.text().then((text) => {
      try {
        const added = store.progress.merge(Progress.fromJSON(JSON.parse(text)));
        store.save();
        app.toast(`Imported: ${added.attempts} answers, ${added.mocks} mock exams, ${added.tasks} task results, ` +
          `${added.sessions} sessions (duplicates skipped).`);
      } catch (err) {
        app.toast(`Could not import: ${err.message}`, 'error');
      }
      app.render();
    });
  };
  const reset = async () => {
    if (app.sync?.connected) {
      if (!window.confirm('Delete ALL progress in this browser AND in your gist, so on all your computers? ' +
        'Export it first if you want to keep it.')) return;
      const st = await app.sync.resetAll();
      if (st.state !== 'synced') { app.toast(`Nothing was deleted: ${st.message}`, 'error'); return; }
      app.toast('All progress deleted on all your computers.');
      app.render();
      return;
    }
    if (!window.confirm('Delete ALL progress stored in this browser? Export it first if you want to keep it.')) return;
    store.reset();
    app.toast('Progress deleted.');
    app.render();
  };
  return h('div', { class: 'view' },
    h('h1', {}, 'Your data'),
    store.error ? card('Problem', h('p', { class: 'error' }, store.error),
      store.corruptRaw ? button('Download the unreadable data', () => download('pl300-progress-unreadable.json', store.corruptRaw)) : null) : null,
    card('Progress in this browser',
      h('p', {}, `${p.attempts.length} answers · ${p.sessions.length} practice sessions · ${p.mocks.length} mock exams · ` +
        `${p.tasks.length} task results.`),
      app.sync?.connected
        ? h('p', { class: 'muted' }, 'Your progress is stored in this browser and synced with your GitHub gist (see below).')
        : h('p', { class: 'muted' }, 'Your progress is stored only in this browser on this device (localStorage). Nothing is sent ' +
          'anywhere. Clearing site data deletes it, so export it now and then, or sync it between your computers (below).'),
      h('div', { class: 'actions' },
        button('Export progress (.json)', exportIt, { kind: 'primary', disabled: store.demo }),
        h('label', { class: `btn btn-secondary${store.demo ? ' disabled' : ''}` }, 'Import progress…',
          h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', onChange: importIt, disabled: store.demo })),
        button('Delete all progress', reset, { kind: 'danger', disabled: store.demo })),
      h('p', { class: 'muted small' }, 'The file format is the same as progress.json of the command-line trainer, so you can ' +
        'move progress between the two. Import merges and skips duplicates.')),
    syncCard(app),
    card('Question bank',
      h('ul', {},
        h('li', {}, `${meta.questions} original questions for ${meta.skills} skills, ${meta.tasks} hands-on tasks.`),
        h('li', {}, `Skills and weights from the official study guide, skills measured as of ${meta.skills_measured_as_of} (`,
          externalLink('source', meta.source_url), ').'),
        h('li', {}, `${meta.needs_review} questions are flagged needs_review (a detail could not be confirmed when written). ` +
          'They show a warning and are never used in mock exams.'),
        h('li', {}, `Exam weights: ${skillsMap.domains.map((d) => `${d.name} ${d.weight}%`).join(', ')}.`),
        h('li', { class: 'muted' }, `Data generated ${meta.generated}.`)),
      hasRememberedKey(safeLocalStorage()) ? forgetPassword(app) : null),
    card('Before you book',
      h('p', {}, 'This trainer is a self-assessment, not an official predictor, and the questions are not real exam questions. ' +
        'Check yourself with Microsoft\'s free resources:'),
      h('ul', {},
        h('li', {}, externalLink('Practice Assessment for PL-300', 'https://aka.ms/PL300-PA'), ' (AI Skills Navigator, sign-in required)'),
        h('li', {}, externalLink('Exam Sandbox', 'https://go.microsoft.com/fwlink/?linkid=2226877'), ' to get used to the exam interface'),
        h('li', {}, externalLink('Official study guide', 'https://learn.microsoft.com/en-us/credentials/certifications/resources/study-guides/pl-300'))),
      h('p', { class: 'muted small' }, 'The real exam lasts 100 minutes and needs a scaled score of 700 out of 1000.')));
}
