import { Workspace, INBOX, BIN, isBin, isNetworkError } from './core/workspace.js';
import { GitHubStore } from './core/github.js';
import { LocalStore } from './core/local.js';
import { recentAgentChanges, undoAgentChange, UndoRefused } from './core/undo.js';
import { parseQuickAdd, isoDate } from './core/quickadd.js';
import { sortNames } from './core/order.js';
import { parseBrief, renderBrief } from './core/briefs.js';
import { compareTasks, URGENCY, projectDescription } from './core/format.js';

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  json(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } },
};
const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const I = {
  inbox: svg('<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6H3v-6z"/>'),
  today: svg('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><text x="12" y="18" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700">' + new Date().getDate() + '</text>'),
  upcoming: svg('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  chev: svg('<path d="m9 6 6 6-6 6"/>'),
  cal: svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'),
  tag: svg('<path d="M3 12V4h8l9 9-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>'),
  flag: svg('<path d="M5 21V4h11l-2 4 2 4H5"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  up: svg('<path d="m6 15 6-6 6 6"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  folder: svg('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  done: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  flagFill: svg('<path d="M5 21V4h11l-2 4 2 4H5" fill="currentColor"/>'),
  text: svg('<path d="M4 6h16M4 10h16M4 14h16M4 18h10"/>'),
  subtask: svg('<path d="M6 4v10a3 3 0 0 0 3 3h9M15 14l3 3-3 3"/>'),
  moveTo: svg('<path d="M4 6h10M4 12h7M4 18h7M15 13l4 4-4 4M19 17h-6"/>'),
  all: svg('<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>'),
  arrowUp: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  arrowDown: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V5.5a1.5 1.5 0 0 0-1.5-1.5H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3"/>'),
  sort: svg('<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M13 6h8M13 12h6M13 18h4"/>'),
  robot: svg('<rect x="4.5" y="8" width="15" height="11" rx="3"/><path d="M12 8V4.5"/><circle cx="12" cy="4" r="1"/><circle cx="9.2" cy="13" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="13" r="1.1" fill="currentColor" stroke="none"/><path d="M10 16.3h4M2.5 12.5v2.5M21.5 12.5v2.5"/>'),
  archive: svg('<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5V19h14V8.5M10 12.5h4"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  waiting: svg('<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4.5 8 4.5 8 8.5s-8 4-8 8.5M16 3.5c0 4.5-8 4.5-8 8.5s8 4 8 8.5"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  section: svg('<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M4 10h16"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  couch: svg('<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 13a2 2 0 0 1 4 0v1h10v-1a2 2 0 0 1 4 0v4H3zM5 17v2M19 17v2"/>'),
  nextWeek: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M8 12h8M13 9l3 3-3 3"/>'),
  noDate: svg('<circle cx="12" cy="12" r="8.5"/><path d="m6 18 12-12"/>'),
  left: svg('<path d="m15 6-6 6 6 6"/>'),
  urgency: svg('<circle cx="12" cy="13.5" r="7"/><path d="M12 13.5V9.5M9.5 3h5M12 3v3.5M18.2 6.8l1.6-1.6"/>'),
};
const today = () => isoDate(new Date());
const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return isoDate(new Date(y, m - 1, d + n)); };
function dueLabel(iso) {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === addDays(t, 1)) return 'Tomorrow';
  if (iso === addDays(t, -1)) return 'Yesterday';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (iso > t && iso <= addDays(t, 6)) return date.toLocaleDateString(undefined, { weekday: 'long' });
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(y !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
const projName = (p) => (p === INBOX ? 'Inbox' : p.split('/').pop());
// Filter views: p1..p4 by priority; asap, u2..u4 by urgency, u5 = no urgency.
const viewPriority = (type) => Number(/^p([1-4])$/.exec(type)?.[1]) || null;
const viewUrgency = (type) => (type === 'asap' ? 1 : Number(/^u([2-5])$/.exec(type)?.[1]) || null);
const NO_URGENCY = 5;
const urgencyIs = (task, u) => (u === NO_URGENCY ? !task.urgency : task.urgency === u);
const OTHER_FILTERS = ['p2', 'p3', 'p4', 'u2', 'u3', 'u5'];
const filterName = (type) => (viewPriority(type) ? `Priority ${viewPriority(type)}` : viewUrgency(type) === NO_URGENCY ? 'No urgency' : URGENCY[viewUrgency(type)]);
const filterIcon = (type) => (viewPriority(type) ? `<span class="uic" style="color:var(--p${viewPriority(type)})">${I.flagFill}</span>` : urgencyIcon(viewUrgency(type)));
const urgencyIcon = (u) => `<span class="uic u${u && u < 5 ? u : 0}">${u === 4 ? I.waiting : I.urgency}</span>`;

// ---------------------------------------------------------------- spaces
const DEMO = {
  'Inbox/tasks.md': '# Inbox\n\n- [ ] Tap + and try quick add: priority, labels and dates can be typed inline !p3\n- [ ] Tap a task to see its description\n  Descriptions are plain Markdown, stored under the task in its file.\n',
  'Personal/tasks.md': '# Personal\n\n- [ ] Renew passport !p1 @admin due:' + today() + '\n- [ ] Book a haircut @phone\n\n## Someday\n\n- [ ] Learn to make sourdough !p4\n',
  'Personal/Home/tasks.md': '# Home\n\n- [ ] Fix the bathroom tap !p2 @diy\n- [ ] Order new light bulbs @errands due:' + addDays(today(), 2) + '\n- [x] Clean the gutters\n',
  'Personal/Finance/tasks.md': '# Finance\n\n- [ ] Check the electricity bill @admin due:' + addDays(today(), -1) + '\n',
};

function loadSpaces() {
  let spaces = LS.json('todo.spaces', null);
  if (!spaces || !spaces.length) {
    spaces = [{ id: 'demo', name: 'Demo', type: 'local' }];
    LS.set('todo.spaces', JSON.stringify(spaces));
    LS.set('todo.local.demo', JSON.stringify(DEMO));
  }
  return spaces;
}
let spaces = loadSpaces();
const workspaces = new Map();

function storeFor(space) {
  return space.type === 'github' ? new GitHubStore({ ...space, commitPrefix: '[app] ' }) : new LocalStore(space);
}
function wsFor(space) {
  if (!workspaces.has(space.id)) {
    const cache = space.type === 'github'
      ? { get: (k) => LS.get(`todo.cache.${space.id}.${k}`), set: (k, v) => LS.set(`todo.cache.${space.id}.${k}`, v) }
      : null;
    workspaces.set(space.id, new Workspace(storeFor(space), cache));
  }
  return workspaces.get(space.id);
}

// ---------------------------------------------------------------- state
const state = {
  spaceId: LS.get('todo.space') || spaces[0].id,
  view: ((v) => (v.type === 'followup' ? { type: 'u4' } : v))(LS.json('todo.view', { type: 'project', path: INBOX })),
  otherFilters: LS.get('todo.otherFilters') === '1',
  labelsOpen: LS.get('todo.labelsOpen') === '1',
  showDone: false,
  collapsed: new Set(LS.json('todo.collapsed', [])),
  inlineAdd: null,   // key of the section showing an inline add form
  completing: new Set(),
};
if (!spaces.find((s) => s.id === state.spaceId)) state.spaceId = spaces[0].id;
const space = () => spaces.find((s) => s.id === state.spaceId);
let ws = wsFor(space());

function setView(view) {
  state.view = view;
  state.inlineAdd = null;
  LS.set('todo.view', JSON.stringify(view));
  document.body.classList.remove('drawer');
  render();
  $('#content').scrollTop = 0;
}

// ---------------------------------------------------------------- sync + writes
let pending = 0;
let syncing = false;
let lastError = null;
function setSyncState() {
  const el = $('#syncState');
  const n = ws.pending.length;
  const waiting = `${n} change${n === 1 ? '' : 's'} to sync`;
  el.classList.toggle('err', !!lastError);
  el.classList.toggle('warn', !lastError && ws.offline);
  el.textContent = lastError ? 'Sync problem' : ws.offline ? (n ? `Offline · ${waiting}` : 'Offline')
    : n || pending ? 'Saving…' : syncing ? 'Syncing…' : space().type === 'local' ? 'On this device' : 'Synced';
  el.title = lastError || (n ? `${waiting}. They are kept on this device and sent when you're back online.` : '');
  const btn = $('#syncBtn');
  btn.classList.toggle('spin', (syncing || pending > 0) && !ws.offline);
  btn.dataset.count = n ? String(n) : '';
  btn.title = n ? waiting : 'Sync now';
}

// The data repo's format check (a GitHub Action). If its latest run failed,
// a small warning in the sidebar links to it.
let formatState = null;
let formatCheckedAt = 0;
async function checkFormat(force = false) {
  const store = ws.store;
  if (!store.formatCheck || ws.offline || (!force && Date.now() - formatCheckedAt < 60000)) return;
  formatCheckedAt = Date.now();
  try {
    const r = await store.formatCheck();
    if (store !== ws.store) return;
    formatState = r && r.status === 'failure' ? r : null;
  } catch { /* try again next sync */ }
  renderFormatWarning();
}

function renderFormatWarning() {
  const el = $('#formatWarn');
  el.hidden = !formatState;
  if (formatState) el.href = formatState.url;
  document.body.classList.toggle('format-bad', !!formatState);
}

async function sync({ quiet = false } = {}) {
  if (syncing) return;
  syncing = true; setSyncState();
  const target = ws;
  try {
    await target.sync();
    lastError = null;
    checkFormat();
    if (target.offline && !quiet) toast("You're offline. Changes are kept on this device until you're back online.");
  } catch (e) {
    if (isNetworkError(e)) {
      target.offline = true;
      lastError = null;
      if (!quiet) toast("You're offline. Showing the last synced copy.");
    } else {
      lastError = e.message;
      if (!quiet) toast(e.message);
    }
  } finally {
    syncing = false;
    if (target === ws) render();
    setSyncState();
  }
}

/**
 * Run a change. The workspace applies it locally at once and queues it, so
 * it works offline; saving to GitHub happens in the background.
 */
function write(fn) {
  pending++;
  const p = (async () => fn())().then(() => { lastError = null; }).catch((e) => {
    console.error(e);
    lastError = e.conflict ? null : e.message;
    toast(e.conflict ? 'That list kept changing on another device. Pull to sync and try again.' : e.message);
  }).finally(() => { pending--; render(); setSyncState(); });
  render();
  setSyncState();
  return p;
}

// ---------------------------------------------------------------- toast, menus, dialogs
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); action.run(); };
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 3500);
}

function showMenu(anchor, items, { align = 'right', large = false } = {}) {
  const m = $('#menu');
  // Menus must live inside an open modal dialog to appear above it.
  const topDialog = [...document.querySelectorAll('dialog[open]')].pop();
  (topDialog || document.body).appendChild(m);
  m.classList.toggle('large', large);
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button type="button" data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon || ''}<span class="mi-label">${esc(it.label)}</span>${it.checked ? `<span class="mi-check">${I.check}</span>` : ''}</button>`).join('');
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  const x = align === 'left' ? r.left : r.right - mw;
  m.style.left = Math.max(8, Math.min(x, innerWidth - mw - 8)) + 'px';
  m.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + 'px';
  m.onclick = (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    hideMenu();
    items[Number(b.dataset.i)].action();
  };
  setTimeout(() => document.addEventListener('pointerdown', outside, { once: true }));
  function outside(e) { if (!m.contains(e.target)) hideMenu(); else document.addEventListener('pointerdown', outside, { once: true }); }
}
const hideMenu = () => { $('#menu').hidden = true; document.querySelectorAll('.nav-item.menu-open').forEach((b) => b.classList.remove('menu-open')); };

const dlg = $('#dialog');
function openDialog(html) {
  dlg.innerHTML = html;
  if (!dlg.open) dlg.showModal();
  return dlg;
}
const closeDialog = () => dlg.open && dlg.close();
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });

function ask({ title, label, value = '', ok = 'Save', extra = '' }) {
  return new Promise((resolve) => {
    openDialog(`<form class="dlg" method="dialog">
      <div class="dlg-head"><h2>${esc(title)}</h2></div>
      <div class="dlg-body"><label class="field"><span>${esc(label)}</span><input name="v" value="${esc(value)}" autocomplete="off" required></label>${extra}</div>
      <div class="dlg-foot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${esc(ok)}</button></div></form>`);
    const f = dlg.querySelector('form');
    const input = f.v;
    input.focus(); input.select();
    let done = false;
    f.onsubmit = (e) => { e.preventDefault(); done = true; const data = new FormData(f); closeDialog(); resolve({ value: input.value.trim(), data }); };
    f.querySelector('[data-x]').onclick = () => closeDialog();
    dlg.addEventListener('close', () => { if (!done) resolve(null); }, { once: true });
  });
}

function confirmAsk({ title, text, ok = 'Delete' }) {
  return new Promise((resolve) => {
    openDialog(`<div class="dlg"><div class="dlg-head"><h2>${esc(title)}</h2></div>
      <div class="dlg-body"><p>${text}</p></div>
      <div class="dlg-foot"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok style="background:var(--danger)">${esc(ok)}</button></div></div>`);
    let done = false;
    dlg.querySelector('[data-ok]').onclick = () => { done = true; closeDialog(); resolve(true); };
    dlg.querySelector('[data-x]').onclick = () => closeDialog();
    dlg.addEventListener('close', () => { if (!done) resolve(false); }, { once: true });
  });
}

// ---------------------------------------------------------------- rendering
function render() {
  renderSidebar();
  renderMain();
  setSyncState();
  refreshSheet();
}

function countOpen(project) {
  const p = ws.projects.get(project);
  if (!p) return 0;
  let n = 0;
  for (const s of p.doc.sections) for (const t of s.items) if (t.kind === 'task' && !t.done) n++;
  return n;
}

// ---------------------------------------------------------------- assistant briefs
const seenKey = () => `todo.briefSeen.${state.spaceId}`;
const liveBriefs = () => ws.briefs.filter((b) => !b.archived);
/** Briefs newer than the newest one opened on this device. */
function unreadBriefs() {
  const live = liveBriefs();
  const seen = LS.get(seenKey());
  if (seen == null) return live.length ? 1 : 0;
  return live.filter((b) => b.key > seen).length;
}
function briefItem() {
  if (!ws.briefs.length) return '';
  const n = unreadBriefs();
  const active = state.view.type === 'brief';
  return `<button class="nav-item ${active ? 'active' : ''} ${n ? 'unread' : ''}" data-view="brief"><span class="glyph">${I.robot}</span><span class="name">Assistant brief</span>${n ? `<span class="badge">${n}</span>` : '<span class="count"></span>'}</button>`;
}

/** How brief links find tasks, sections and projects in this space. */
function briefLinks() {
  const paths = allProjectPaths();
  // Forgiving match: case, spacing, curly quotes and dashes don't matter.
  const lower = (x) => x.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const findProject = (name) => {
    const n = lower(name);
    return paths.find((p) => lower(p) === n) || paths.filter((p) => lower(p.split('/').pop()) === n)[0] || null;
  };
  const projectLink = (p) => ({ attrs: `data-go-project="${esc(p)}"`, class: 'bl-project' });
  const tasks = ws.everyTask();
  return {
    project: (name) => { const p = findProject(name); return p ? projectLink(p) : null; },
    target(text) {
      const p = findProject(text);
      if (p) return projectLink(p);
      const cut = text.lastIndexOf('/');
      if (cut > 0) {
        const pp = findProject(text.slice(0, cut));
        const name = lower(text.slice(cut + 1));
        const i = pp ? ws.doc(pp).sections.findIndex((sec) => sec.name && lower(sec.name) === name) : -1;
        if (i > 0) return { attrs: `data-go-project="${esc(pp)}" data-go-section="${i}"`, class: 'bl-project' };
      }
      const t = tasks.find((x) => !x.task.done && lower(x.task.title) === lower(text)) || tasks.find((x) => lower(x.task.title) === lower(text));
      return t ? { attrs: `data-go-task="${esc(t.task.id)}"`, class: 'bl-task' } : null;
    },
    tasks: tasks.filter((x) => !x.task.done && x.task.title.length >= 12)
      .sort((a, b) => b.task.title.length - a.task.title.length)
      .map((x) => ({ title: x.task.title, attrs: `data-go-task="${esc(x.task.id)}"` })),
  };
}

const briefWhen = (b, parsed) => {
  const d = parsed?.time ? new Date(parsed.time) : new Date(b.stamp);
  return isNaN(d) ? new Date(b.stamp) : d;
};
const longTime = (d) => d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function briefRow(b) {
  const p = ws.briefTextNow(b.path) != null ? parseBrief(ws.briefTextNow(b.path)) : null;
  return `<li><button class="brief-row" data-brief-open="${esc(b.path)}"><span class="glyph">${I.robot}</span><span class="name">${esc(p?.assistant || b.assistant)}</span><span class="when">${esc(longTime(briefWhen(b, p)))}</span></button>
    <button class="icon" data-brief-archive="${esc(b.path)}" data-archived="${b.archived ? 1 : 0}" aria-label="${b.archived ? 'Unarchive' : 'Archive'}" title="${b.archived ? 'Unarchive' : 'Archive'}">${b.archived ? I.undo : I.archive}</button></li>`;
}

function archiveBrief(path, archive) {
  let to = null;
  write(async () => { to = await ws.archiveBrief(path, archive); }).then(() => {
    if (!to) return;
    if (state.view.type === 'brief' && state.view.path === path) state.view = { type: 'brief', path: archive ? null : to };
    toast(archive ? 'Brief archived' : 'Brief back in the list', { label: 'Undo', run: () => write(() => ws.archiveBrief(to, !archive)) });
    render();
  });
}

function drawBriefView(title) {
  const v = state.view;
  const live = liveBriefs();
  const cur = (v.path && ws.briefs.find((b) => b.path === v.path)) || live[0] || null;
  title.textContent = 'Assistant brief';
  document.title = 'Assistant brief · Tasks';
  let html = '';
  if (!cur) html += emptyState('No briefs yet', '');
  else {
    if (!cur.archived && cur === live[0]) {
      const seen = LS.get(seenKey());
      if (seen == null || cur.key > seen) { LS.set(seenKey(), cur.key); setTimeout(renderSidebar); }
    }
    const text = ws.briefTextNow(cur.path);
    if (text == null) {
      html += '<div class="brief-loading">Loading…</div>';
      ws.readBrief(cur).then(render, (e) => toast(isNetworkError(e) ? "You're offline. This brief hasn't been downloaded yet." : e.message));
    } else {
      const p = parseBrief(text);
      const when = briefWhen(cur, p);
      html += `<article class="brief">
        <div class="brief-meta"><span class="glyph">${I.robot}</span><b>${esc(p.assistant || cur.assistant)}</b>
          <span class="when" title="${esc(when.toLocaleString())}">${esc(longTime(when))} · ${esc(ago(when.toISOString()))}</span>
          ${cur.archived ? '<span class="chip">Archived</span>' : ''}</div>
        <div class="brief-body">${renderBrief(p.body, briefLinks())}</div></article>`;
    }
  }
  const others = live.filter((b) => b !== cur);
  if (others.length) html += `<section class="section"><div class="section-head"><span class="title">Earlier briefs</span><span class="count">${others.length}</span></div><ul class="brief-list">${others.map(briefRow).join('')}</ul></section>`;
  const arch = ws.briefs.filter((b) => b.archived && b !== cur);
  if (arch.length) {
    html += `<section class="section"><button class="section-head brief-arch-toggle ${state.showArchivedBriefs ? 'open' : ''}" data-brief-archived-toggle><span class="glyph">${I.down}</span><span class="title">Archived briefs</span><span class="count">${arch.length}</span></button>`;
    if (state.showArchivedBriefs) html += `<ul class="brief-list">${arch.map(briefRow).join('')}</ul>`;
    html += '</section>';
  }
  return html;
}

function renderSidebar() {
  $('#spaceSwitch').innerHTML = spaces.map((s) => `<button role="tab" data-space="${esc(s.id)}" aria-selected="${s.id === state.spaceId}">${esc(s.name)}</button>`).join('');
  const v = state.view;
  const all = ws.everyTask().filter((x) => !x.task.done);
  const t = today();
  const todayCount = all.filter((x) => x.task.due && x.task.due <= t).length;
  const item = (active, attrs, glyph, name, count) =>
    `<button class="nav-item ${active ? 'active' : ''}" ${attrs}><span class="glyph">${glyph}</span><span class="name">${esc(name)}</span><span class="count">${count || ''}</span></button>`;

  const tree = (nodes, depth) => nodes.map((n) => {
    const open = !state.collapsed.has(n.path);
    const active = v.type === 'project' && v.path === n.path;
    const f = projectFlags(n.path, !open);
    const pc = f.p === 1 ? ' p1' : '';
    const twisty = n.children.length
      ? `<span class="twisty${pc} ${open ? 'open' : ''}" data-toggle="${esc(n.path)}">${I.chev}</span>`
      : `<span class="hash${pc}">#</span>`;
    const asap = asapSlot(f);
    return `<button class="nav-item ${active ? 'active' : ''}" data-project="${esc(n.path)}" title="${esc(n.name)}" style="padding-left:${10 + depth * 16}px">${twisty}${asap}<span class="name">${esc(n.name)}</span><span class="count">${countOpen(n.path) || ''}</span><span class="nav-more" data-project-menu="${esc(n.path)}" role="button" aria-label="Project options">${I.more}</span></button>`
      + (open ? tree(n.children, depth + 1) : '');
  }).join('');

  const filterItem = (type) => {
    const p = viewPriority(type), u = viewUrgency(type);
    return item(v.type === type, `data-view="${type}"`, filterIcon(type), filterName(type), all.filter((x) => (p ? x.task.priority === p : urgencyIs(x.task, u))).length);
  };
  const othersOpen = state.otherFilters;
  const labels = ws.labels();
  $('#nav').innerHTML =
    item(v.type === 'search', 'data-view="search"', I.search, 'Search', '')
    + item(v.type === 'project' && v.path === INBOX, `data-project="${INBOX}"`, I.inbox, 'Inbox', countOpen(INBOX))
    + briefItem()
    + item(v.type === 'today', 'data-view="today"', I.today, 'Today', todayCount)
    + item(v.type === 'upcoming', 'data-view="upcoming"', I.upcoming, 'Upcoming', '')
    + item(v.type === 'all', 'data-view="all"', I.all, 'All tasks', all.length)
    + filterItem('asap')
    + filterItem('p1')
    + filterItem('u4')
    + staleItem()
    + `<button class="nav-item nav-filters ${othersOpen ? 'open' : ''}" data-filters-toggle><span class="glyph">${I.down}</span><span class="name">Other filters</span></button>`
    + (othersOpen ? `<div class="nav-sub">${OTHER_FILTERS.map(filterItem).join('')}</div>` : '')
    + (labels.length ? `<button class="nav-item nav-filters ${state.labelsOpen ? 'open' : ''}" data-labels-toggle><span class="glyph">${I.down}</span><span class="name">Labels</span></button>`
      + (state.labelsOpen ? `<div class="nav-sub">${labels.map((l) =>
        item(v.type === 'label' && v.name === l, `data-label="${esc(l)}"`, I.tag, l, all.filter((x) => x.task.labels.includes(l)).length)).join('')}</div>` : '') : '')
    + `<div class="nav-head">Projects<span class="nav-head-actions">${ws.tree().length > 1 ? `<button class="nav-head-more" data-action="projects-menu" aria-label="Projects options" title="Projects options">${I.more}</button>` : ''}<button data-action="new-project" aria-label="Add project" title="Add project">${I.plus}</button></span></div>`
    + (tree(ws.tree(), 0) || '<div class="nav-item" style="color:var(--faint)">No projects yet</div>')
    + `<div class="nav-gap"></div>` + item(v.type === 'bin', 'data-view="bin"', I.trash, 'Bin', ws.binItems().length);
}

function taskRow(task, project, { showProject = false, sectionName = null, depth = 0, parentId = null, parentTitle = null } = {}) {
  const t = today();
  const meta = [];
  if (task.urgency) meta.push(`<span class="urg u${task.urgency}">${task.urgency === 4 ? I.waiting : I.urgency}${URGENCY[task.urgency]}</span>`);
  if (task.due) {
    const cls = task.due < t && !task.done ? 'overdue' : task.due === t ? 'today' : '';
    meta.push(`<span class="due ${cls}">${I.cal}${esc(dueLabel(task.due))}</span>`);
  }
  for (const l of task.labels) meta.push(`<span class="label">${esc(l)}</span>`);
  if (depth === 0 && task.subtasks?.length && state.view.type !== 'project') {
    meta.push(`<span class="subcount">${I.subtask}${task.subtasks.filter((t) => t.done).length}/${task.subtasks.length}</span>`);
  }
  if (showProject) meta.push(`<span class="proj">${esc(projName(project))}${sectionName ? ' / ' + esc(sectionName) : ''}${parentTitle ? ' › ' + esc(parentTitle) : ''}</span>`);
  const firstLine = task.description ? task.description.split('\n').find((l) => l.trim()) || '' : '';
  const cls = ['task', 'p' + task.priority, task.done ? 'done' : '', state.completing.has(task.id) ? 'completing' : ''].join(' ');
  return `<li class="${cls}" data-id="${task.id}" data-project="${esc(project)}" data-depth="${depth}"${parentId ? ` data-parent="${parentId}"` : ''} style="--depth:${depth}">
    <button class="check" data-action="toggle" aria-label="${task.done ? 'Reopen' : 'Complete'} task">${I.check}</button>
    <div class="body" data-action="open">
      <div class="title">${esc(task.title)}</div>
      ${firstLine ? `<div class="desc">${esc(firstLine)}</div>` : ''}
      <div class="meta">${meta.join('')}</div>
    </div>
    <div class="row-actions"><button class="icon" data-action="task-menu" aria-label="Task options">${I.more}</button></div>
  </li>`;
}

const visible = (task) => state.showDone || !task.done || state.completing.has(task.id);

function inlineAddForm(key) {
  return `<form class="inline-add" data-key="${esc(key)}">
    <input name="q" placeholder="Task name" autocomplete="off" enterkeyhint="done">
    <div class="chips"></div>
    <div class="hint">Type p1–p4 for priority, u1–u5 for urgency, @label, and today, tomorrow or a weekday for a date.</div>
    <div class="actions"><button type="button" class="btn" data-action="cancel-add">Cancel</button><button class="btn primary" disabled>Add task</button></div>
  </form>`;
}

function chipsFor(parsed) {
  const c = [];
  if (parsed.priority < 4) c.push(`<span class="chip p${parsed.priority}">P${parsed.priority}</span>`);
  if (parsed.urgency) c.push(`<span class="chip u${parsed.urgency}">${URGENCY[parsed.urgency]}</span>`);
  if (parsed.due) c.push(`<span class="chip">${esc(dueLabel(parsed.due))}</span>`);
  for (const l of parsed.labels) c.push(`<span class="chip">@${esc(l)}</span>`);
  if (parsed.project) c.push(`<span class="chip">#${esc(parsed.project)}</span>`);
  return c.join('');
}

/** Highest open priority and any open Do ASAP in a project (deep: with its sub-projects). */
function projectFlags(path, deep) {
  const f = { p: 4, asap: false };
  for (const x of ws.everyTask()) {
    if (x.task.done || (x.project !== path && !(deep && x.project.startsWith(path + '/')))) continue;
    f.p = Math.min(f.p, x.task.priority || 4);
    f.asap ||= x.task.urgency === 1;
  }
  return f;
}
const asapSlot = (f) => `<span class="nav-asap"${f.asap ? ` title="${esc(URGENCY[1])}">${I.urgency}` : '>'}</span>`;

/** Direct sub-projects of a project, as tree nodes. */
function subProjects(path) {
  let nodes = ws.tree();
  for (const name of path.split('/')) {
    const n = nodes.find((x) => x.name === name);
    if (!n) return [];
    nodes = n.children;
  }
  return nodes;
}

// ---------------------------------------------------------------- staleness
const staleLabel = (n) => (n === 0 ? 'Stale since today' : `Stale for ${n} day${n === 1 ? '' : 's'}`);
function staleItem() {
  const n = ws.staleProjects(today()).length;
  if (!n && state.view.type !== 'stale') return '';
  return `<button class="nav-item ${state.view.type === 'stale' ? 'active' : ''}" data-view="stale"><span class="glyph stale-glyph">${I.clock}</span><span class="name">Stale projects</span><span class="count">${n || ''}</span></button>`;
}

function drawStaleView(title) {
  title.textContent = 'Stale projects';
  document.title = 'Stale projects · Tasks';
  const list = ws.staleProjects(today());
  if (!list.length) return emptyState('No stale projects', '');
  return `<ul class="sub-links stale-links">${list.map((st) => {
    const f = projectFlags(st.path, false);
    const parent = st.path.includes('/') ? st.path.slice(0, st.path.lastIndexOf('/')).split('/').join(' / ') + ' / ' : '';
    return `<li><button class="nav-item" data-open-project="${esc(st.path)}" title="${esc(staleLabel(st.overdue))}"><span class="hash${f.p === 1 ? ' p1' : ''}">#</span>${asapSlot(f)}<span class="name"><span class="crumb">${esc(parent)}</span>${esc(projName(st.path))}</span><span class="stale-days">${I.clock}${st.overdue > 0 ? st.overdue : ''}</span><span class="go">${I.chev}</span></button></li>`;
  }).join('')}</ul>`;
}

/** Staleness thresholds live in Settings, under Staleness. */
function staleSettings() { settings('staleness'); }

/** The clock next to Show completed: grey off, green tracking, red with days when stale. */
function drawStaleBtn() {
  const b = $('#staleBtn');
  const v = state.view;
  const show = v.type === 'project' && !isBin(v.path);
  b.hidden = !show;
  if (!show) return;
  const st = ws.staleness(v.path, today());
  b.className = `icon stale-btn ${!st ? '' : st.stale ? 'stale' : 'tracking'}`;
  b.innerHTML = I.clock + (st?.stale && st.overdue > 0 ? `<span class="stale-n">${st.overdue}</span>` : '');
  const label = !st ? 'Track project staleness' : st.stale ? staleLabel(st.overdue) : 'Tracking staleness';
  b.title = label;
  b.setAttribute('aria-label', label);
}

function staleBtnClick() {
  const p = state.view.path;
  if (!ws.staleness(p, today())) return write(() => ws.trackStaleness(p, true, today())).then(() => toast('Tracking staleness'));
  showMenu($('#staleBtn'), staleItems(p));
}

/** Track on/off, and Mark as reviewed when on (project menu and the clock). */
function staleItems(p) {
  const on = !!ws.staleness(p, today());
  const items = [{ label: 'Track project staleness', icon: I.clock, checked: on, action: () => write(() => ws.trackStaleness(p, !on, today())) }];
  if (on) items.push({ label: 'Mark project as reviewed', icon: `<span class="uic stale-ok">${I.clock}</span>`, action: () => write(() => ws.markReviewed(p, today())).then(() => toast('Marked as reviewed today')) });
  return items;
}

function emptyState(big, small) {
  return `<div class="empty">${I.done}<div class="big">${esc(big)}</div><div>${esc(small)}</div></div>`;
}

function renderMain() {
  if (drag) { drag.rerender = true; return; }
  const v = state.view;
  const title = $('#viewTitle');
  const content = $('#content');
  $('#doneBtn').classList.toggle('on', state.showDone);
  drawStaleBtn();
  let html = '';

  if (v.type === 'project') {
    const path = v.path;
    if (path !== INBOX && !ws.projects.has(path) && !ws.folders.has(path)) { state.view = { type: 'project', path: INBOX }; return renderMain(); }
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')).split('/').join(' / ') : '';
    title.innerHTML = (parent ? `<span class="crumb">${esc(parent)}</span>` : '') + esc(projName(path));
    document.title = projName(path) + ' · Tasks';
    const doc = ws.doc(path);
    const notes = projectDescription(doc);
    if (notes) html += `<div class="desc-block preamble" data-action="edit-project-desc">${esc(notes)}</div>`;
    doc.sections.forEach((s, i) => {
      const key = `${path}::${i}`;
      const rows = [];
      const walk = (list, depth, parentId) => { for (const t of list) { if (t.kind !== 'task' || !visible(t)) continue; rows.push({ t, depth, parentId }); walk(t.subtasks || [], depth + 1, t.id); } };
      walk(s.items, 0, null);
      const open = s.items.filter((t) => t.kind === 'task' && !t.done).length;
      html += `<section class="section" data-section="${i}">`;
      if (i > 0) html += `<div class="section-head"><span class="title">${esc(s.name)}</span><span class="count">${open || ''}</span><button class="icon" data-action="section-menu" aria-label="Section options">${I.more}</button></div>`;
      if (i > 0 && s.description) html += `<div class="desc-block section-desc" data-action="edit-section-desc">${esc(s.description)}</div>`;
      html += `<ul class="tasks">${rows.map((r) => taskRow(r.t, path, { depth: r.depth, parentId: r.parentId })).join('')}</ul>`;
      html += state.inlineAdd === key ? inlineAddForm(key) : `<button class="add-task" data-action="add-inline" data-key="${esc(key)}">${I.plus}Add task</button>`;
      html += '</section>';
    });
    html += `<button class="add-section" data-action="add-section">Add section</button>`;
    const subs = path === INBOX ? [] : subProjects(path);
    if (subs.length) {
      html += `<section class="section subprojects"><div class="section-head"><span class="title">Sub-projects</span></div><ul class="sub-links">${subs.map((n) => {
        const f = projectFlags(n.path, true);
        return `<li><button class="nav-item" data-open-project="${esc(n.path)}"><span class="hash${f.p === 1 ? ' p1' : ''}">#</span>${asapSlot(f)}<span class="name">${esc(n.name)}</span><span class="count">${countOpen(n.path) || ''}</span><span class="go">${I.chev}</span></button></li>`;
      }).join('')}</ul></section>`;
    }
    const total = doc.sections.reduce((n, s) => n + s.items.filter((t) => t.kind === 'task').length, 0);
    if (!total && !subs.length && state.inlineAdd == null) html += emptyState(path === INBOX ? 'Your inbox is empty' : 'Nothing here yet', 'Tap + to add a task.');
  } else if (v.type === 'today' || v.type === 'upcoming') {
    const t = today();
    title.textContent = v.type === 'today' ? 'Today' : 'Upcoming';
    document.title = title.textContent + ' · Tasks';
    const items = ws.everyTask().filter((x) => x.task.due && visible(x.task));
    const groups = new Map();
    const overdue = items.filter((x) => x.task.due < t && !x.task.done);
    if (overdue.length) groups.set('Overdue', overdue);
    if (v.type === 'today') {
      groups.set(`Today · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}`, items.filter((x) => x.task.due === t));
    } else {
      const future = items.filter((x) => x.task.due >= t).sort((a, b) => (a.task.due < b.task.due ? -1 : 1));
      for (const x of future) {
        const k = dueLabel(x.task.due) + (x.task.due <= addDays(t, 6) && x.task.due > addDays(t, 1) ? '' : '');
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(x);
      }
    }
    for (const [name, list] of groups) {
      if (!list.length && !name.startsWith('Today')) continue;
      list.sort((a, b) => compareTasks(a.task, b.task));
      html += `<section class="section"><div class="section-head ${name === 'Overdue' ? 'overdue' : ''}"><span class="title">${esc(name)}</span><span class="count">${list.length}</span></div>
        <ul class="tasks">${list.map((x) => taskRow(x.task, x.project, { showProject: true, sectionName: x.section.name })).join('')}</ul></section>`;
    }
    if (!items.length || (v.type === 'today' && !groups.get([...groups.keys()].find((k) => k.startsWith('Today')))?.length && !overdue.length)) {
      html += emptyState(v.type === 'today' ? 'Nothing due today' : 'Nothing scheduled', 'Tasks with a date show up here.');
    }
  } else if (v.type === 'search') {
    title.textContent = 'Search';
    document.title = 'Search · Tasks';
    // Keep the field (and the phone keyboard) while typing: only the results redraw.
    if (content.querySelector('#searchInput')) { drawSearchResults(); return; }
    html += `<form class="search-box" role="search"><span class="glyph">${I.search}</span>
      <input id="searchInput" type="search" placeholder="Search tasks" value="${esc(state.search || '')}" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false">
    </form><div id="searchResults"></div>`;
  } else if (v.type === 'brief') {
    html += drawBriefView(title);
  } else if (v.type === 'stale') {
    html += drawStaleView(title);
  } else if (v.type === 'bin') {
    title.textContent = 'Bin';
    document.title = 'Bin · Tasks';
    const items = ws.binItems();
    const when = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
    html += `<ul class="tasks bin-list">${items.map((it) => it.kind === 'task'
      ? `<li class="task bin-item p${it.task.priority} ${it.task.done ? 'done' : ''}">
          <span class="check" aria-hidden="true">${I.check}</span>
          <div class="body"><div class="title">${esc(it.task.title)}</div>
            <div class="meta"><span class="proj">${esc(projName(it.from))}${it.section ? ' / ' + esc(it.section) : ''}</span><span>${esc(when(it.deleted))}</span></div></div>
          <button class="btn" data-action="restore" data-bin-task="${esc(it.id)}">Restore</button></li>`
      : `<li class="task bin-item">
          <span class="bin-folder">${I.folder}</span>
          <div class="body"><div class="title">${esc(it.from.split('/').join(' / '))}</div>
            <div class="meta"><span>Project · ${it.count} task${it.count === 1 ? '' : 's'}</span><span>${esc(when(it.deleted))}</span></div></div>
          <button class="btn" data-action="restore" data-bin-project="${esc(it.path)}">Restore</button></li>`).join('')}</ul>`;
    if (!items.length) html += emptyState('The Bin is empty', 'Deleted tasks, sections and projects land here.');
  } else if (v.type === 'label' || v.type === 'all' || viewPriority(v.type) || viewUrgency(v.type)) {
    const p = viewPriority(v.type), u = viewUrgency(v.type);
    const spec = p
      ? { title: filterName(v.type), match: (t) => t.priority === p, empty: `Nothing at priority ${p}`, hint: '' }
      : u
      ? { title: filterName(v.type), match: (t) => urgencyIs(t, u), empty: u === NO_URGENCY ? 'Every task has an urgency' : u === 4 ? 'Not waiting on anything' : `Nothing marked ${URGENCY[u]}`, hint: '' }
      : v.type === 'all'
      ? { title: 'All tasks', match: () => true, empty: 'No tasks yet', hint: '' }
        : { title: '@' + v.name, match: (t) => t.labels.includes(v.name), empty: 'No tasks with this label', hint: '' };
    title.textContent = spec.title;
    document.title = spec.title.replace(/^@/, '') + ' · Tasks';
    const items = ws.everyTask().filter((x) => spec.match(x.task) && visible(x.task));
    const byProject = new Map();
    for (const x of items) { if (!byProject.has(x.project)) byProject.set(x.project, []); byProject.get(x.project).push(x); }
    for (const [p, list] of byProject) {
      list.sort((a, b) => compareTasks(a.task, b.task));
      html += `<section class="section"><div class="section-head"><span class="title">${esc(projName(p))}</span><span class="count">${list.length}</span></div>
        <ul class="tasks">${list.map((x) => taskRow(x.task, x.project, { sectionName: x.section.name })).join('')}</ul></section>`;
    }
    if (!items.length) html += emptyState(spec.empty, spec.hint);
  }

  // Keep focus and text in an open inline form across re-renders.
  const active = document.activeElement;
  const keep = active && active.form && active.form.classList.contains('inline-add') ? { key: active.form.dataset.key, value: active.value } : null;
  content.innerHTML = html;
  if (v.type === 'search') {
    drawSearchResults();
    const input = content.querySelector('#searchInput');
    content.querySelector('.search-box').onsubmit = (e) => { e.preventDefault(); input.blur(); };
    if (!input.value) input.focus();
  }
  const form = content.querySelector('.inline-add');
  if (form) {
    if (keep && keep.key === form.dataset.key) form.q.value = keep.value;
    form.q.focus();
    updateInlineChips(form);
  }
}

/** Tasks (subtasks included) whose title, description or labels contain every word typed. */
function drawSearchResults() {
  const box = $('#searchResults');
  if (!box) return;
  const words = (state.search || '').toLowerCase().split(/\s+/).map((w) => w.replace(/^[@#]/, '')).filter(Boolean);
  if (!words.length) { box.innerHTML = ''; return; }
  const hits = ws.everyTask().filter(({ task }) => {
    const hay = `${task.title}\n${task.description || ''}\n${task.labels.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  hits.sort((a, b) => (a.task.done - b.task.done) || compareTasks(a.task, b.task));
  const shown = hits.slice(0, 200);
  box.innerHTML = hits.length
    ? `<div class="search-count">${hits.length} task${hits.length === 1 ? '' : 's'}</div><ul class="tasks">${shown.map((x) => taskRow(x.task, x.project, { showProject: true, sectionName: x.section.name, parentTitle: x.parent?.title })).join('')}</ul>`
    : `<div class="search-count">No tasks found</div>`;
}

// ---------------------------------------------------------------- task actions
function findRow(el) {
  const li = el.closest('.task');
  return li ? { id: li.dataset.id, project: li.dataset.project, li } : null;
}

function toggleTask(id, project) {
  const hit = ws.locate(id);
  if (!hit) return;
  const done = !hit.task.done;
  if (done && !state.showDone) {
    state.completing.add(id);
    setTimeout(() => { state.completing.delete(id); render(); }, 700);
  }
  write(() => ws.updateTask(project, id, { done }));
  if (done) toast(`Completed "${hit.task.title}"`, { label: 'Undo', run: () => write(() => ws.updateTask(project, id, { done: false })) });
}

function taskMenu(anchor, id, project) {
  const hit = ws.locate(id);
  if (!hit) return;
  const prio = (p) => ({ label: `Priority ${p}`, icon: `<span style="color:var(--p${p})">${I.flag}</span>`, action: () => write(() => ws.updateTask(project, id, { priority: p })) });
  showMenu(anchor, [
    { label: 'Edit', icon: I.edit, action: () => openTask(id) },
    ...(state.view.type === 'project' ? [
      { label: 'Move up', icon: I.up, action: () => write(() => ws.reorderTask(project, id, -1)) },
      { label: 'Move down', icon: I.down, action: () => write(() => ws.reorderTask(project, id, 1)) },
    ] : []),
    '-', prio(1), prio(2), prio(3), prio(4), '-',
    { label: 'Delete', icon: I.trash, danger: true, action: () => deleteTask(id, project) },
  ]);
}

/** Deleting moves the task to the Bin, with Undo in the toast. */
function deleteTask(id, project) {
  const hit = ws.locate(id);
  if (!hit) return;
  closeDialog();
  if (sheet.id === id) closeSheet();
  write(() => ws.deleteTask(project, id));
  toast(`Moved "${hit.task.title}" to the Bin`, { label: 'Undo', run: () => write(() => ws.restoreTask(id)) });
}

function restoreFromBin(el) {
  if (el.dataset.binTask) {
    const it = ws.binItems().find((x) => x.id === el.dataset.binTask);
    write(() => ws.restoreTask(el.dataset.binTask));
    if (it) toast(`Restored to ${projName(it.from)}${it.section ? ' / ' + it.section : ''}`);
  } else if (el.dataset.binProject) {
    write(async () => { const to = await ws.restoreProject(el.dataset.binProject); toast(`Restored ${projName(to)}`); });
  }
}

async function emptyBin() {
  const ok = await confirmAsk({ title: 'Empty the Bin?', text: 'Everything in the Bin will be deleted for good. GitHub history still keeps a copy.', ok: 'Empty Bin' });
  if (ok) write(() => ws.emptyBin());
}

function allProjectPaths() {
  const out = [INBOX];
  const walk = (nodes) => nodes.forEach((n) => { out.push(n.path); walk(n.children); });
  walk(ws.tree());
  return out;
}
const projectOptions = (selected) => allProjectPaths().map((p) =>
  `<option value="${esc(p)}" ${p === selected ? 'selected' : ''}>${esc(' '.repeat(p === INBOX ? 0 : p.split('/').length - 1) + projName(p))}</option>`).join('');
const sectionOptions = (project, selected) => ['', ...ws.doc(project).sections.slice(1).map((s) => s.name)].map((n) =>
  `<option value="${esc(n)}" ${n === (selected || '') ? 'selected' : ''}>${n ? esc(n) : '(No section)'}</option>`).join('');

// ---------------------------------------------------------------- task sheet
// A bottom sheet (centred card on wide screens) for one task. Every change is
// saved as soon as it's made; pickers open as smaller sheets on top.
const host = $('#sheetHost');
const sheet = { id: null, layers: [] };

// On wide screens a picker opened from a field drops down beside it.
const wide = () => matchMedia('(min-width: 761px)').matches;
function pushLayer(html, { cls = '', anchor = null } = {}) {
  const layer = document.createElement('div');
  const pop = !!anchor && wide();
  layer.className = 'sheet-layer' + (pop ? ' pop-layer' : '');
  layer.innerHTML = `<div class="sheet ${cls} ${pop ? 'pop' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  layer.addEventListener('click', (e) => { if (e.target === layer) popLayer(); });
  host.appendChild(layer);
  sheet.layers.push(layer);
  if (!host.open) host.showModal();
  if (pop) placePop(layer.firstElementChild, anchor);
  return layer.firstElementChild;
}
function placePop(el, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  const place = () => {
    const h = el.offsetHeight;
    el.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - h - 8)) + 'px';
  };
  place();
  new ResizeObserver(place).observe(el);
}
function popLayer() {
  const layer = sheet.layers.pop();
  if (layer) { layer.remove(); layer.onDismiss?.(); }
  if (!sheet.layers.length) closeSheet();
}
function closeSheet() {
  hideMenu();
  sheet.layers.forEach((l) => l.remove());
  sheet.layers = [];
  sheet.id = null;
  sheet.draft = null;
  sheet.target = null;
  if (host.open) host.close();
}
// If the browser closes the dialog itself (repeated Escape), tidy up.
host.addEventListener('close', () => { if (sheet.layers.length) closeSheet(); });
function sheetEscape() {
  if (!$('#menu').hidden) return hideMenu();
  const top = sheet.layers.at(-1)?.firstElementChild;
  if (top?.dataset.mode === 'edit' && top.cancelEdit) return top.cancelEdit();
  popLayer();
}
// Handle Escape ourselves: browsers may close a dialog outright after a few
// cancelled close requests in a row.
host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); sheetEscape(); } });
host.addEventListener('cancel', (e) => { e.preventDefault(); sheetEscape(); });

const head = (title, { left = 'close', right = null } = {}) => `<div class="sheet-head">
  <button type="button" class="round" data-s="${left}" aria-label="${left === 'close' ? 'Close' : 'Cancel'}">${I.close}</button>
  <div class="sheet-title">${esc(title)}</div>
  ${right === 'ok' ? `<button type="button" class="round ok" data-s="ok" aria-label="Done">${I.check}</button>`
    : right === 'more' ? `<button type="button" class="round" data-s="more" aria-label="More options">${I.more}</button>` : '<span></span>'}
</div>`;

function linkify(text) {
  return esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

function locationLabel(project, sectionName) {
  return projName(project) + (sectionName ? ` / ${sectionName}` : '');
}

/** Close the task and show it in its project, scrolled to and flashed. */
function goToTask(id, project) {
  closeSheet();
  setView({ type: 'project', path: project });
  const row = $('#content').querySelector(`.task[data-id="${CSS.escape(id)}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center' });
  row.classList.add('flash');
  setTimeout(() => row.classList.remove('flash'), 1600);
}

function openTask(id) {
  if (sheet.id !== id) sheet.addingSub = null;
  sheet.id = id;
  sheet.draft = null;
  sheet.target = {
    current: () => ws.locate(sheet.id),
    update: (changes) => { const h = ws.locate(sheet.id); if (h) write(() => ws.updateTask(h.project, h.task.id, changes)); },
    move: (project, section, path) => {
      const h = ws.locate(sheet.id);
      if (!h) return;
      write(() => ws.moveTask(h.project, h.task.id, project, section));
      toast(`Moved to ${path}`);
    },
  };
  sheet.layers.forEach((l) => l.remove());
  sheet.layers = [];
  const el = pushLayer('', { cls: 'task-sheet' });
  drawTask(el);
}

addEventListener('resize', () => {
  const el = sheet.id && sheet.layers.length === 1 ? sheet.layers[0].firstElementChild : null;
  if (el && el.dataset.mode === 'view' && el.dataset.layout !== (wide() ? 'wide' : 'phone')) drawTask(el);
});

/** Redraw the open task sheet after a save or sync. */
function refreshSheet() {
  if (!sheet.id || !sheet.layers.length) return;
  const el = sheet.layers[0].firstElementChild;
  if (el.dataset.mode === 'edit') return; // don't clobber typing
  if (!ws.locate(sheet.id)) { closeSheet(); return; }
  drawTask(el);
}

/** One sub-task row: checkbox, title, then date, sub-task count and labels. */
function subRow(s) {
  const t = today();
  const dueCls = s.due ? (s.due < t && !s.done ? 'overdue' : s.due === t ? 'today' : '') : '';
  const meta = [
    s.due ? `<span class="sub-due ${dueCls}">${I.cal}${esc(dueLabel(s.due))}</span>` : '',
    s.subtasks?.length ? `<span>${I.subtask}${s.subtasks.filter((x) => x.done).length}/${s.subtasks.length}</span>` : '',
    ...s.labels.map((l) => `<span class="sub-label">@${esc(l)}</span>`),
  ].join('');
  return `<div class="sub-row task p${s.priority} ${s.done ? 'done' : ''}" data-sub="${s.id}">
    <button type="button" class="check" data-s="sub-toggle" aria-label="${s.done ? 'Reopen' : 'Complete'} sub-task">${I.check}</button>
    <div class="sub-main" data-s="sub-open"><div class="title">${esc(s.title)}</div>${meta ? `<div class="sub-meta">${meta}</div>` : ''}</div>
  </div>`;
}

/** Sub-tasks: open ones, the add field, then completed ones (can be hidden). */
function subtaskBlock(task) {
  const subs = task.subtasks || [];
  if (!subs.length && sheet.addingSub !== task.id) {
    return `<button type="button" class="td-add-sub" data-s="add-sub">${I.plus}<span>Add sub-task</span></button>`;
  }
  const done = subs.filter((t) => t.done);
  const open = subs.filter((t) => !t.done);
  const collapsed = LS.get('todo.subsCollapsed') === '1';
  const hideDone = LS.get('todo.subsHideDone') === '1';
  const row = subRow;
  return `<div class="td-subs ${collapsed ? 'collapsed' : ''}">
    <div class="sub-head">
      <button type="button" class="sub-toggle-all" data-s="subs-collapse" aria-expanded="${!collapsed}"><span class="glyph">${I.down}</span><span>Sub-tasks</span>${subs.length ? `<span class="count">${done.length}/${subs.length}</span>` : ''}</button>
      ${done.length && !collapsed ? `<button type="button" class="mini-btn" data-s="subs-done">${hideDone ? 'Show completed' : 'Hide completed'}</button>` : ''}
    </div>
    ${collapsed ? '' : `${open.map(row).join('')}
    <form class="sub-add"><span class="plus">${I.plus}</span><input placeholder="Add sub-task" autocomplete="off" enterkeyhint="done"></form>
    ${hideDone ? '' : done.map(row).join('')}`}
  </div>`;
}

/** "# Personal › # Home › ▭ Errands", each part opens that place. */
function crumbsHtml(project, section, parent) {
  const sep = '<span class="crumb-sep">/</span>';
  const paths = project === INBOX ? [INBOX] : project.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'));
  // On phones only the task's own project shows; its parents are a tap away.
  let html = paths.map((p, i) => `${i < paths.length - 1 ? '<span class="crumb-anc">' : ''}<button type="button" class="crumb" data-crumb="${esc(p)}">${p === INBOX ? `<span class="crumb-icon">${I.inbox}</span>` : '<span class="hash">#</span>'}<span class="crumb-text">${esc(projName(p))}</span></button>${i < paths.length - 1 ? `${sep}</span>` : ''}`).join('');
  if (section.name) {
    const idx = ws.doc(project).sections.indexOf(section);
    // A sub-task's crumbs end with its parent; on phones the section makes way for it.
    html += (parent ? `<span class="crumb-anc">${sep}` : sep) + `<button type="button" class="crumb" data-crumb="${esc(project)}" data-crumb-section="${idx}"><span class="crumb-icon">${I.section}</span><span class="crumb-text">${esc(section.name)}</span></button>${parent ? '</span>' : ''}`;
  }
  if (parent) html += sep + `<button type="button" class="crumb" data-s="parent"><span class="crumb-icon">${I.subtask}</span><span class="crumb-text">${esc(parent.title)}</span></button>`;
  return html;
}

const fmtStamp = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** One field of the side panel: a label, then a value you can click. */
function sideField(label, s, value, { empty = false, clear = '' } = {}) {
  if (empty) return `<div class="td-field"><button type="button" class="td-value td-empty" data-s="${s}"><span class="td-label">${label}</span><span class="td-plus">${I.plus}</span></button></div>`;
  return `<div class="td-field"><div class="td-label">${label}</div>
    <div class="td-value" role="button" tabindex="0" data-s="${s}"><span class="td-val">${value}</span>${clear ? `<button type="button" class="td-clear" data-s="${clear}" aria-label="Remove">${I.close}</button>` : `<span class="td-chev">${I.down}</span>`}</div></div>`;
}

/** Sub-tasks on phones: a heading with collapse and +, then a card. */
function phoneSubs(task) {
  const subs = task.subtasks || [];
  const done = subs.filter((t) => t.done);
  const open = subs.filter((t) => !t.done);
  const collapsed = subs.length && LS.get('todo.subsCollapsed') === '1' && sheet.addingSub !== task.id;
  const hideDone = LS.get('todo.subsHideDone') === '1';
  return `<div class="ph-subs ${collapsed ? 'collapsed' : ''}">
    <div class="ph-subs-head">
      <span class="ph-subs-title">Sub-tasks</span>${subs.length ? `<span class="count">${done.length}/${subs.length}</span>` : ''}
      ${done.length && !collapsed ? `<button type="button" class="mini-btn" data-s="subs-done">${hideDone ? 'Show completed' : 'Hide completed'}</button>` : '<span class="ph-spacer"></span>'}
      ${subs.length ? `<button type="button" class="icon-btn ph-collapse" data-s="subs-collapse" aria-label="${collapsed ? 'Show' : 'Hide'} sub-tasks" aria-expanded="${!collapsed}">${I.down}</button>` : ''}
      <button type="button" class="icon-btn" data-s="add-sub" aria-label="Add sub-task">${I.plus}</button>
    </div>
    ${collapsed ? '' : `<div class="card ph-subs-list">
      ${open.map(subRow).join('')}
      <form class="sub-add"><span class="plus">${I.plus}</span><input placeholder="Add sub-task" autocomplete="off" enterkeyhint="done"></form>
      ${hideDone ? '' : done.map(subRow).join('')}
    </div>`}
  </div>`;
}

/** The task on phones: one card with the main fields as rows, the rest as chips. */
function phoneTaskHtml({ task, project, section, parent }) {
  const t = today();
  const dueCls = task.due ? (task.due < t ? 'overdue' : task.due === t ? 'today' : 'set') : '';
  const where = esc(project === INBOX ? 'Inbox' : projName(project)) + (section.name ? `<span class="prop-sub">&nbsp;/ ${esc(section.name)}</span>` : '');
  return head('', { right: 'more' }) + `<div class="sheet-body">
    <div class="card">
      ${parent ? `<button type="button" class="t-parent" data-s="parent">${I.subtask}<span>${esc(parent.title)}</span></button>` : ''}
      <div class="t-head task p${task.priority} ${task.done ? 'done' : ''}">
        <button type="button" class="check" data-s="toggle" aria-label="${task.done ? 'Reopen' : 'Complete'} task">${I.check}</button>
        <div class="t-main">
          <div class="t-title" data-s="edit-title">${esc(task.title)}</div>
          ${task.description ? `<div class="t-desc" data-s="edit-desc">${linkify(task.description)}</div>` : ''}
        </div>
      </div>
      <button type="button" class="prop" data-s="move"><span class="prop-icon">${project === INBOX ? I.inbox : '<span class="prop-hash">#</span>'}</span><span class="prop-text">${where}</span></button>
      <button type="button" class="prop" data-s="date"><span class="prop-icon due ${dueCls}">${I.cal}</span><span class="prop-text ${task.due ? `due ${dueCls}` : 'muted'}">${task.due ? esc(dueLabel(task.due)) : 'Date'}</span></button>
      <button type="button" class="prop" data-s="priority"><span class="prop-icon" style="color:var(--p${task.priority})">${task.priority < 4 ? I.flagFill : I.flag}</span><span class="prop-text">Priority ${task.priority}</span></button>
      ${task.urgency ? `<button type="button" class="prop" data-s="urgency"><span class="prop-icon">${urgencyIcon(task.urgency)}</span><span class="prop-text">${URGENCY[task.urgency]}</span></button>` : ''}
      ${task.labels.length ? `<button type="button" class="prop" data-s="labels"><span class="prop-icon">${I.tag}</span><span class="prop-text label-list">${task.labels.map((l) => `<span class="chip">@${esc(l)}</span>`).join('')}</span></button>` : ''}
      <div class="pills">
        ${task.description ? '' : `<button type="button" class="pill" data-s="edit-desc">${I.text}Description</button>`}
        ${task.urgency ? '' : `<button type="button" class="pill" data-s="urgency">${urgencyIcon(0)}Urgency</button>`}
        ${task.labels.length ? '' : `<button type="button" class="pill" data-s="labels">${I.tag}Labels</button>`}
        <button type="button" class="pill" data-s="goto">${I.folder}Go to project</button>
      </div>
    </div>
    ${phoneSubs(task)}
    ${task.created || task.modified ? `<div class="t-stamps">${[task.created && `Created ${fmtStamp(task.created)}`, task.modified && `Modified ${fmtStamp(task.modified)}`].filter(Boolean).join(' · ')}</div>` : ''}
  </div>`;
}

function drawTask(el) {
  const hit = ws.locate(sheet.id);
  if (!hit) return closeSheet();
  const { task, project, section, parent } = hit;
  el.dataset.mode = 'view';
  const isWide = wide();
  el.classList.toggle('detail', isWide);
  const typing = el.querySelector('.sub-add input')?.value || '';
  const scroll = el.querySelector('.sheet-body')?.scrollTop || 0;
  const t = today();
  const dueCls = task.due ? (task.due < t ? 'overdue' : task.due === t ? 'today' : 'set') : '';
  const where = (project === INBOX ? `<span class="td-ic">${I.inbox}</span>` : '<span class="hash">#</span>')
    + `<span class="td-txt wrap">${esc(project === INBOX ? 'Inbox' : project.split('/').join(' / '))}${section.name ? ` / ${esc(section.name)}` : ''}</span>`;
  el.innerHTML = !isWide ? phoneTaskHtml(hit) : `<div class="td-head">
      <nav class="crumbs" aria-label="Location">${crumbsHtml(project, section, parent)}</nav>
      <button type="button" class="round sm" data-s="more" aria-label="More options">${I.more}</button>
      <button type="button" class="round sm" data-s="close" aria-label="Close">${I.close}</button>
    </div>
    <div class="sheet-body td">
      <div class="td-main">
        <div class="t-head task p${task.priority} ${task.done ? 'done' : ''}">
          <button type="button" class="check" data-s="toggle" aria-label="${task.done ? 'Reopen' : 'Complete'} task">${I.check}</button>
          <div class="t-main">
            <div class="t-title" data-s="edit-title">${esc(task.title)}</div>
            ${task.description
              ? `<div class="t-desc" data-s="edit-desc">${linkify(task.description)}</div>`
              : `<div class="t-desc-empty" data-s="edit-desc">${I.text}<span>Description</span></div>`}
          </div>
        </div>
        ${subtaskBlock(task)}
      </div>
      <aside class="td-side">
        ${sideField('Project', 'move', where)}
        ${task.due
          ? sideField('Date', 'date', `<span class="td-ic due ${dueCls}">${I.cal}</span><span class="td-txt due ${dueCls}">${esc(dueLabel(task.due))}</span>`, { clear: 'clear-date' })
          : sideField('Date', 'date', '', { empty: true })}
        ${sideField('Priority', 'priority', `<span class="td-ic" style="color:var(--p${task.priority})">${task.priority < 4 ? I.flagFill : I.flag}</span><span class="td-txt">P${task.priority}</span>`)}
        ${sideField('Urgency', 'urgency', `<span class="td-ic">${urgencyIcon(task.urgency)}</span><span class="td-txt ${task.urgency ? '' : 'muted'}">${task.urgency ? URGENCY[task.urgency] : 'None'}</span>`)}
        ${task.labels.length
          ? sideField('Labels', 'labels', `<span class="label-list">${task.labels.map((l) => `<span class="chip">@${esc(l)}</span>`).join('')}</span>`)
          : sideField('Labels', 'labels', '', { empty: true })}
        ${task.created || task.modified ? `<div class="td-stamps">
          ${task.created ? `<div><span>Created</span>${fmtStamp(task.created)}</div>` : ''}
          ${task.modified ? `<div><span>Modified</span>${fmtStamp(task.modified)}</div>` : ''}
        </div>` : ''}
      </aside>
    </div>`;
  el.querySelector('.sheet-body').scrollTop = scroll;
  el.dataset.layout = isWide ? 'wide' : 'phone';
  const subInput = el.querySelector('.sub-add input');
  if (subInput) {
    subInput.value = typing;
    if (sheet.addingSub === task.id) subInput.focus({ preventScroll: true });
    el.querySelector('.sub-add').onsubmit = (e) => {
      e.preventDefault();
      const q = parseQuickAdd(subInput.value);
      if (!q.title) return;
      subInput.value = '';
      sheet.addingSub = task.id;
      write(() => ws.addTask(project, { title: q.title, priority: q.priority, urgency: q.urgency, labels: q.labels, due: q.due }, null, task.id));
    };
    subInput.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); sheet.addingSub = null; subInput.value = ''; subInput.blur(); drawTask(el); } };
  }
  el.onkeydown = (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); }
  };
  el.onclick = (e) => {
    if (e.target.closest('a')) return;
    const crumb = e.target.closest('[data-crumb]');
    if (crumb) {
      const p = crumb.dataset.crumb;
      if (p === project && crumb.dataset.crumbSection == null) return goToTask(task.id, project);
      closeSheet();
      setView({ type: 'project', path: p });
      if (crumb.dataset.crumbSection != null) $('#content').querySelector(`[data-section="${crumb.dataset.crumbSection}"]`)?.scrollIntoView({ block: 'start' });
      return;
    }
    const a = e.target.closest('[data-s]');
    if (!a) return;
    const s = a.dataset.s;
    const subId = a.closest('[data-sub]')?.dataset.sub;
    if (s === 'sub-toggle' && subId) { const h = ws.locate(subId); if (h) write(() => ws.updateTask(project, subId, { done: !h.task.done })); return; }
    if (s === 'sub-open' && subId) { openTask(subId); return; }
    if (s === 'parent' && parent) { openTask(parent.id); return; }
    if (s === 'add-sub') {
      sheet.addingSub = task.id;
      LS.set('todo.subsCollapsed', '0');
      drawTask(el);
      el.querySelector('.sub-add input')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (s === 'subs-collapse') { LS.set('todo.subsCollapsed', LS.get('todo.subsCollapsed') === '1' ? '0' : '1'); drawTask(el); return; }
    if (s === 'subs-done') { LS.set('todo.subsHideDone', LS.get('todo.subsHideDone') === '1' ? '0' : '1'); drawTask(el); return; }
    if (s === 'close') closeSheet();
    else if (s === 'toggle') { write(() => ws.updateTask(project, task.id, { done: !task.done })); }
    else if (s === 'edit-title') editText(el, 'title');
    else if (s === 'edit-desc') editText(el, 'desc');
    else if (s === 'goto') goToTask(task.id, project);
    else if (s === 'clear-date') sheet.target.update({ due: null });
    else if (s === 'date') datePicker(a);
    else if (s === 'priority') priorityMenu(a);
    else if (s === 'urgency') urgencyMenu(a);
    else if (s === 'labels') labelPicker(a);
    else if (s === 'move') movePicker(a);
    else if (s === 'more') {
      showMenu(a, [
        { label: task.done ? 'Mark as not done' : 'Mark as done', icon: I.done, action: () => write(() => ws.updateTask(project, task.id, { done: !task.done })) },
        { label: 'Go to task in project', icon: I.folder, action: () => goToTask(task.id, project) },
        { label: 'Move up', icon: I.up, action: () => write(() => ws.reorderTask(project, task.id, -1)) },
        { label: 'Move down', icon: I.down, action: () => write(() => ws.reorderTask(project, task.id, 1)) },
        '-',
        { label: 'Delete task', icon: I.trash, danger: true, action: () => deleteTask(task.id, project) },
      ]);
    }
  };
}

function autosize(ta) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', fit);
  requestAnimationFrame(fit);
}

/** Edit the name and description in place, with Save and Cancel. */
function editText(el, focus) {
  const hit = ws.locate(sheet.id);
  if (!hit) return;
  const { task, project } = hit;
  el.dataset.mode = 'edit';
  if (!wide()) return editTextSheet(el, focus, task, project);
  const main = el.querySelector('.t-main');
  main.innerHTML = `<div class="td-edit">
      <textarea class="t-title-input" rows="1" placeholder="Task name" enterkeyhint="done">${esc(task.title)}</textarea>
      <div class="t-desc-edit"><span class="prop-icon">${I.text}</span><textarea class="t-desc-input" rows="1" placeholder="Description">${esc(task.description)}</textarea></div>
    </div>
    <div class="td-edit-actions"><button type="button" class="btn" data-e="cancel">Cancel</button><button type="button" class="btn primary" data-e="save">Save</button></div>`;
  const title = main.querySelector('.t-title-input');
  const desc = main.querySelector('.t-desc-input');
  const saveBtn = main.querySelector('[data-e="save"]');
  autosize(title); autosize(desc);
  const target = focus === 'desc' ? desc : title;
  target.focus();
  target.setSelectionRange(target.value.length, target.value.length);
  title.addEventListener('input', () => { saveBtn.disabled = !title.value.trim(); });
  const cancel = () => drawTask(el);
  const save = () => {
    const changes = {
      title: title.value.replace(/\s+/g, ' ').trim() || task.title,
      description: desc.value.replace(/\s+$/, ''),
    };
    drawTask(el);
    if (changes.title !== task.title || changes.description !== task.description) write(() => ws.updateTask(project, task.id, changes));
  };
  el.cancelEdit = cancel;
  main.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === 'Enter' && (e.target === title || e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
  };
  main.onclick = (e) => {
    e.stopPropagation();
    const b = e.target.closest('[data-e]');
    if (b?.dataset.e === 'cancel') cancel();
    if (b?.dataset.e === 'save') save();
  };
}

/** Phones: name and description get the whole sheet, with ✕ and ✓. */
function editTextSheet(el, focus, task, project) {
  el.innerHTML = head('Edit task', { left: 'cancel', right: 'ok' }) + `<div class="sheet-body">
    <div class="card">
      <div class="t-head task p${task.priority}">
        <span class="check" aria-hidden="true"></span>
        <textarea class="t-title-input" rows="1" placeholder="Task name" enterkeyhint="next">${esc(task.title)}</textarea>
      </div>
      <div class="t-desc-edit"><span class="prop-icon">${I.text}</span>
        <textarea class="t-desc-input" rows="2" placeholder="Description">${esc(task.description)}</textarea>
      </div>
    </div>
  </div>`;
  const title = el.querySelector('.t-title-input');
  const desc = el.querySelector('.t-desc-input');
  const ok = el.querySelector('[data-s="ok"]');
  autosize(title); autosize(desc);
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); desc.focus(); } });
  title.addEventListener('input', () => { ok.disabled = !title.value.trim(); });
  const target = focus === 'desc' ? desc : title;
  target.focus();
  target.setSelectionRange(target.value.length, target.value.length);
  el.cancelEdit = () => drawTask(el);
  el.onclick = (e) => {
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'cancel') drawTask(el);
    if (s === 'ok') {
      const changes = {
        title: title.value.replace(/\s+/g, ' ').trim() || task.title,
        description: desc.value.replace(/\s+$/, ''),
      };
      drawTask(el);
      if (changes.title !== task.title || changes.description !== task.description) write(() => ws.updateTask(project, task.id, changes));
    }
  };
}

function urgencyMenu(anchor) {
  const hit = sheet.target?.current();
  if (!hit) return;
  const { task } = hit;
  const set = (u) => { if ((task.urgency || null) !== u) sheet.target.update({ urgency: u }); };
  showMenu(anchor, [
    ...[1, 2, 3, 4].map((u) => ({ label: URGENCY[u], icon: urgencyIcon(u), checked: task.urgency === u, action: () => set(u) })),
    '-',
    { label: 'No urgency', icon: urgencyIcon(0), checked: !task.urgency, action: () => set(null) },
  ], { align: 'left', large: true });
}

function priorityMenu(anchor) {
  const hit = sheet.target?.current();
  if (!hit) return;
  const { task, project } = hit;
  showMenu(anchor, [1, 2, 3, 4].map((p) => ({
    label: `Priority ${p}`,
    icon: `<span style="color:var(--p${p})">${p < 4 ? I.flagFill : I.flag}</span>`,
    checked: task.priority === p,
    action: () => { if (task.priority !== p) sheet.target.update({ priority: p }); },
  })), { align: 'left', large: true });
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Understands what quick add does, plus "24 dec", "dec 24", "24/12". */
function parseDateText(text, now = new Date()) {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const q = parseQuickAdd(s, now);
  if (q.due && !q.title) return q.due;
  const pick = (d, m) => {
    if (d < 1 || d > 31 || m < 0 || m > 11) return null;
    let y = now.getFullYear();
    const iso = isoDate(new Date(y, m, d));
    return iso < isoDate(now) ? isoDate(new Date(y + 1, m, d)) : iso;
  };
  let m = s.match(/^(\d{1,2})\s*([a-z]{3})[a-z]*\.?$/);
  if (m && MONTHS.includes(m[2])) return pick(Number(m[1]), MONTHS.indexOf(m[2]));
  m = s.match(/^([a-z]{3})[a-z]*\.?\s*(\d{1,2})$/);
  if (m && MONTHS.includes(m[1])) return pick(Number(m[2]), MONTHS.indexOf(m[1]));
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (m) return pick(Number(m[1]), Number(m[2]) - 1);
  return null;
}

function datePicker(anchor = null) {
  const hit = sheet.target?.current();
  if (!hit) return;
  const { task, project } = hit;
  let chosen = task.due;
  const t = today();
  const now = new Date();
  const dow = now.getDay();
  const weekend = addDays(t, dow === 6 ? 7 : 6 - dow);
  const nextWeek = addDays(t, ((8 - dow) % 7) || 7);
  const wd = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short' }); };
  const quick = [
    ['today', 'Today', t, I.today],
    ['tomorrow', 'Tomorrow', addDays(t, 1), I.sun],
    ['weekend', 'This weekend', weekend, I.couch],
    ['nextweek', 'Next week', nextWeek, I.nextWeek],
  ];
  let month = (chosen || t).slice(0, 7);
  const el = pushLayer(head('Date', { right: 'ok' }) + `<div class="sheet-body">
      <input class="date-text" placeholder="Type a date, e.g. friday or 24 dec" autocomplete="off" enterkeyhint="done">
      <div class="date-preview"></div>
      <div class="list">
        ${quick.map(([k, label, iso, icon]) => `<button type="button" class="list-item" data-q="${iso}"><span class="li-icon q-${k}">${icon}</span><span class="li-text">${label}</span><span class="li-aside">${wd(iso)}</span></button>`).join('')}
        <button type="button" class="list-item" data-q=""><span class="li-icon">${I.noDate}</span><span class="li-text">No date</span></button>
      </div>
      <div class="cal"></div>
    </div>`, { cls: 'picker', anchor });
  const input = el.querySelector('.date-text');
  const preview = el.querySelector('.date-preview');
  const cal = el.querySelector('.cal');
  const drawCal = () => {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const offset = (first.getDay() + 6) % 7; // Monday first
    const days = new Date(y, m, 0).getDate();
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push('<span></span>');
    for (let d = 1; d <= days; d++) {
      const iso = isoDate(new Date(y, m - 1, d));
      cells.push(`<button type="button" data-day="${iso}" class="${iso === chosen ? 'sel' : ''} ${iso === t ? 'now' : ''} ${iso < t ? 'past' : ''}">${d}</button>`);
    }
    cal.innerHTML = `<div class="cal-head"><button type="button" class="round sm" data-m="-1" aria-label="Previous month">${I.left}</button>
      <span>${first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
      <button type="button" class="round sm" data-m="1" aria-label="Next month">${I.chev}</button></div>
      <div class="cal-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="dow">${d}</span>`).join('')}${cells.join('')}</div>`;
    preview.textContent = chosen ? `${dueLabel(chosen)} · ${new Date(...chosen.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}` : 'No date';
  };
  const save = (iso) => {
    popLayer();
    if ((iso || null) !== (task.due || null)) sheet.target.update({ due: iso || null });
  };
  drawCal();
  input.addEventListener('input', () => {
    const iso = parseDateText(input.value);
    if (iso) { chosen = iso; month = iso.slice(0, 7); }
    drawCal();
    if (input.value.trim() && !iso) preview.textContent = 'Try "tomorrow", "friday", "next week" or "24 dec"';
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(chosen); } });
  el.onclick = (e) => {
    const q = e.target.closest('[data-q]');
    if (q) return save(q.dataset.q);
    const d = e.target.closest('[data-day]');
    if (d) return save(d.dataset.day);
    const mBtn = e.target.closest('[data-m]');
    if (mBtn) {
      const [y, m] = month.split('-').map(Number);
      month = isoDate(new Date(y, m - 1 + Number(mBtn.dataset.m), 1)).slice(0, 7);
      return drawCal();
    }
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'close') popLayer();
    if (s === 'ok') save(chosen);
  };
}

function labelPicker(anchor = null) {
  const hit = sheet.target?.current();
  if (!hit) return;
  const { task, project } = hit;
  const selected = new Set(task.labels);
  const known = [...new Set([...ws.labels(), ...task.labels])].sort((a, b) => a.localeCompare(b));
  const el = pushLayer(head('Labels', { right: 'ok' }) + `<div class="sheet-body">
      <div class="search">${I.search}<input placeholder="Search or create a label" autocomplete="off" autocapitalize="off" enterkeyhint="done"></div>
      <div class="list labels"></div>
    </div>`, { cls: 'picker tall', anchor });
  const input = el.querySelector('input');
  const list = el.querySelector('.labels');
  const clean = (s) => s.trim().replace(/^@+/, '').replace(/[\s@]+/g, '-');
  const draw = () => {
    const q = clean(input.value).toLowerCase();
    const shown = known.filter((l) => !q || l.toLowerCase().includes(q));
    const create = q && !known.some((l) => l.toLowerCase() === q) ? clean(input.value) : null;
    list.innerHTML = (create ? `<button type="button" class="list-item" data-new="${esc(create)}"><span class="li-icon">${I.plus}</span><span class="li-text">Create “@${esc(create)}”</span></button>` : '')
      + shown.map((l) => `<button type="button" class="list-item" data-l="${esc(l)}"><span class="li-icon">${I.tag}</span><span class="li-text">${esc(l)}</span><span class="box ${selected.has(l) ? 'on' : ''}">${I.check}</span></button>`).join('')
      + (!shown.length && !create ? '<div class="list-empty">No labels yet. Type one above to create it.</div>' : '');
  };
  draw();
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const n = clean(input.value);
    if (n) { if (!known.includes(n)) known.push(n); selected.add(n); input.value = ''; draw(); }
  });
  el.onclick = (e) => {
    const nb = e.target.closest('[data-new]');
    if (nb) { known.push(nb.dataset.new); known.sort((a, b) => a.localeCompare(b)); selected.add(nb.dataset.new); input.value = ''; return draw(); }
    const lb = e.target.closest('[data-l]');
    if (lb) { const l = lb.dataset.l; selected.has(l) ? selected.delete(l) : selected.add(l); return draw(); }
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'close') popLayer();
    if (s === 'ok') { popLayer(); commit(); }
  };
  let committed = false;
  function commit() {
    if (committed) return;
    committed = true;
    const labels = known.filter((l) => selected.has(l));
    if (labels.join('\n') !== task.labels.join('\n')) sheet.target.update({ labels });
  }
  if (el.classList.contains('pop')) el.parentElement.onDismiss = commit;
}

function movePicker(anchor = null) {
  const hit = sheet.target?.current();
  if (!hit) return;
  const { task, project, section } = hit;
  const targets = [];
  for (const p of allProjectPaths()) {
    const depth = p === INBOX ? 0 : p.split('/').length - 1;
    targets.push({ project: p, section: null, depth, label: projName(p), path: p === INBOX ? 'Inbox' : p.split('/').join(' / ') });
    for (const s of ws.doc(p).sections.slice(1)) targets.push({ project: p, section: s.name, depth: depth + 1, label: s.name, path: (p === INBOX ? 'Inbox' : p.split('/').join(' / ')) + ' / ' + s.name });
  }
  const el = pushLayer(head('Move to…') + `<div class="sheet-body">
      <div class="search">${I.search}<input placeholder="Search projects and sections" autocomplete="off" enterkeyhint="search"></div>
      <div class="list moves"></div>
    </div>`, { cls: 'picker tall', anchor });
  const input = el.querySelector('input');
  const list = el.querySelector('.moves');
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const shown = targets.map((x, i) => ({ ...x, i })).filter((x) => !q || x.path.toLowerCase().includes(q));
    list.innerHTML = shown.map((x) => {
      const current = x.project === project && (x.section || null) === (section.name || null);
      return `<button type="button" class="list-item ${x.section ? 'is-section' : ''}" data-i="${x.i}" style="padding-left:${14 + (q ? 0 : x.depth) * 18}px">
        <span class="li-icon">${x.section ? I.section : x.project === INBOX ? I.inbox : I.folder}</span>
        <span class="li-text">${esc(q ? x.path : x.label)}</span>
        ${current ? `<span class="li-check">${I.check}</span>` : ''}</button>`;
    }).join('') || '<div class="list-empty">No matching project</div>';
  };
  draw();
  input.addEventListener('input', draw);
  el.onclick = (e) => {
    const b = e.target.closest('[data-i]');
    if (b) {
      const x = targets[Number(b.dataset.i)];
      popLayer();
      if (x.project === project && (x.section || null) === (section.name || null)) return;
      sheet.target.move(x.project, x.section, x.path);
      return;
    }
    if (e.target.closest('[data-s="close"]')) popLayer();
  };
}

function resolveProject(name) {
  if (!name) return null;
  const n = name.toLowerCase();
  const paths = allProjectPaths();
  return paths.find((p) => p.toLowerCase() === n) || paths.find((p) => projName(p).toLowerCase() === n) || null;
}

function updateInlineChips(form) {
  const parsed = parseQuickAdd(form.q.value);
  form.querySelector('.chips').innerHTML = chipsFor(parsed);
  form.querySelector('.btn.primary').disabled = !parsed.title;
}

function submitInline(form) {
  const [project, idx] = form.dataset.key.split('::');
  const parsed = parseQuickAdd(form.q.value);
  if (!parsed.title) return;
  const target = resolveProject(parsed.project) || project;
  const section = target === project ? ws.doc(project).sections[Number(idx)]?.name || null : null;
  form.q.value = '';
  updateInlineChips(form);
  write(() => ws.addTask(target, { title: parsed.title, priority: parsed.priority, urgency: parsed.urgency, labels: parsed.labels, due: parsed.due }, section));
}

// ---------------------------------------------------------------- add task sheet
// Same look as the task sheet. Nothing is saved until you press ✓ or Enter.
// Typed shortcuts (p1, @label, #Project, dates) apply live; a choice made in a
// picker wins over a typed shortcut for that field.
function quickAdd() {
  const v = state.view;
  const t = today();
  const base = {
    project: v.type === 'project' ? v.path : INBOX,
    section: null,
    priority: viewPriority(v.type) || 4,
    urgency: viewUrgency(v.type) === NO_URGENCY ? null : viewUrgency(v.type),
    due: v.type === 'today' ? t : null,
    labels: v.type === 'label' ? [v.name] : [],
  };
  sheet.layers.forEach((l) => l.remove());
  sheet.layers = [];
  sheet.id = null;
  sheet.draft = { ...base, titleText: '', description: '', over: {}, base };
  sheet.target = {
    current: () => {
      const e = draftEffective();
      return { task: { id: 'draft', done: false, title: e.title, priority: e.priority, urgency: e.urgency, due: e.due, labels: e.labels, description: sheet.draft.description }, project: e.project, section: { name: e.section } };
    },
    update: (changes) => {
      Object.assign(sheet.draft, changes);
      for (const k of Object.keys(changes)) sheet.draft.over[k] = true;
      drawDraftRows();
    },
    move: (project, section) => {
      Object.assign(sheet.draft, { project, section });
      sheet.draft.over.project = true;
      drawDraftRows();
    },
  };
  const el = pushLayer('', { cls: 'task-sheet add-sheet' });
  el.dataset.mode = 'draft';
  el.innerHTML = head('Add task', { right: 'ok' }) + `<div class="sheet-body">
    <div class="card">
      <div class="t-head task p4">
        <span class="check" aria-hidden="true"></span>
        <textarea class="t-title-input" rows="1" placeholder="e.g. Call mum tomorrow p1 @phone" enterkeyhint="done"></textarea>
      </div>
      <div class="t-desc-edit"><span class="prop-icon">${I.text}</span>
        <textarea class="t-desc-input" rows="1" placeholder="Description"></textarea>
      </div>
      <div class="draft-rows"></div>
    </div>
  </div>`;
  const title = el.querySelector('.t-title-input');
  const desc = el.querySelector('.t-desc-input');
  autosize(title); autosize(desc);
  title.addEventListener('input', () => { sheet.draft.titleText = title.value; drawDraftRows(); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitDraft(); } });
  desc.addEventListener('input', () => { sheet.draft.description = desc.value; });
  el.onclick = (e) => {
    const a = e.target.closest('[data-s]');
    if (!a) return;
    const s = a.dataset.s;
    const subId = a.closest('[data-sub]')?.dataset.sub;
    if (s === 'sub-toggle' && subId) { const h = ws.locate(subId); if (h) write(() => ws.updateTask(project, subId, { done: !h.task.done })); return; }
    if (s === 'sub-open' && subId) { openTask(subId); return; }
    if (s === 'parent' && parent) { openTask(parent.id); return; }
    if (s === 'add-sub') { sheet.addingSub = task.id; drawTask(el); return; }
    if (s === 'close') closeSheet();
    else if (s === 'ok') submitDraft();
    else if (s === 'date') datePicker();
    else if (s === 'priority') priorityMenu(a);
    else if (s === 'urgency') urgencyMenu(a);
    else if (s === 'labels') labelPicker();
    else if (s === 'move') movePicker();
  };
  drawDraftRows();
  title.focus();
}

function draftEffective() {
  const d = sheet.draft;
  const q = parseQuickAdd(d.titleText);
  const typedProject = !d.over.project && q.project ? resolveProject(q.project) : null;
  return {
    title: q.title,
    priority: d.over.priority || q.priority === 4 ? d.priority : q.priority,
    urgency: d.over.urgency || q.urgency == null ? d.urgency : q.urgency,
    due: d.over.due || !q.due ? d.due : q.due,
    labels: d.over.labels ? d.labels : [...new Set([...d.labels, ...q.labels])],
    project: typedProject || d.project,
    section: typedProject ? null : d.section,
    unknownProject: q.project && !typedProject && !d.over.project ? q.project : null,
  };
}

function drawDraftRows() {
  const el = sheet.layers[0]?.firstElementChild;
  if (!el || el.dataset.mode !== 'draft') return;
  const e = draftEffective();
  const t = today();
  const dueCls = e.due ? (e.due < t ? 'overdue' : e.due === t ? 'today' : 'set') : '';
  el.querySelector('.t-head').className = `t-head task p${e.priority}`;
  el.querySelector('.draft-rows').innerHTML = `
    <button type="button" class="prop" data-s="move"><span class="prop-icon">${e.project === INBOX ? I.inbox : I.folder}</span><span class="prop-text">${esc(locationLabel(e.project, e.section))}${e.unknownProject ? `<span class="prop-note">No project “${esc(e.unknownProject)}”</span>` : ''}</span></button>
    <button type="button" class="prop" data-s="date"><span class="prop-icon due ${dueCls}">${I.cal}</span><span class="prop-text ${e.due ? '' : 'muted'}">${e.due ? esc(dueLabel(e.due)) : 'Date'}</span></button>
    <button type="button" class="prop" data-s="priority"><span class="prop-icon" style="color:var(--p${e.priority})">${e.priority < 4 ? I.flagFill : I.flag}</span><span class="prop-text">Priority ${e.priority}</span></button>
    <button type="button" class="prop" data-s="urgency"><span class="prop-icon">${urgencyIcon(e.urgency)}</span><span class="prop-text ${e.urgency ? '' : 'muted'}">${e.urgency ? URGENCY[e.urgency] : 'Urgency'}</span></button>
    <button type="button" class="prop" data-s="labels"><span class="prop-icon">${I.tag}</span><span class="prop-text ${e.labels.length ? 'label-list' : 'muted'}">${e.labels.length ? e.labels.map((l) => `<span class="chip">@${esc(l)}</span>`).join('') : 'Labels'}</span></button>`;
  el.querySelector('[data-s="ok"]').disabled = !e.title;
}

function submitDraft() {
  const d = sheet.draft;
  if (!d) return;
  const e = draftEffective();
  if (!e.title) return;
  const fields = { title: e.title, priority: e.priority, urgency: e.urgency, labels: e.labels, due: e.due, description: d.description.replace(/\s+$/, '') };
  write(() => ws.addTask(e.project, fields, e.section));
  toast(`Added to ${locationLabel(e.project, e.section)}`);
  // Stay open for the next task, in the same place.
  Object.assign(d, { ...d.base, project: e.project, section: e.section, titleText: '', description: '', over: {} });
  const el = sheet.layers[0]?.firstElementChild;
  if (!el) return;
  const title = el.querySelector('.t-title-input');
  const desc = el.querySelector('.t-desc-input');
  title.value = ''; desc.value = '';
  title.style.height = 'auto'; desc.style.height = 'auto';
  drawDraftRows();
  title.focus();
}

// ---------------------------------------------------------------- project actions
async function newProject(parent = null) {
  const parents = ['', ...allProjectPaths().filter((p) => p !== INBOX)];
  const res = await ask({
    title: 'Add project', label: 'Name', ok: 'Add',
    extra: `<label class="field"><span>Inside</span><select name="parent">${parents.map((p) => `<option value="${esc(p)}" ${p === (parent || '') ? 'selected' : ''}>${p ? esc(p.split('/').join(' / ')) : '(Top level)'}</option>`).join('')}</select></label>`,
  });
  if (!res || !res.value) return;
  const par = res.data.get('parent') || null;
  if (par) state.collapsed.delete(par), LS.set('todo.collapsed', JSON.stringify([...state.collapsed]));
  let path;
  await write(async () => { path = await ws.addProject(res.value, par); });
  if (path) setView({ type: 'project', path });
}

/** Actions on one project, for its view menu and its sidebar menu. */
function projectMenuItems(path) {
  const items = [
    { label: projectDescription(ws.doc(path)) ? 'Edit description' : 'Add description', icon: I.text, action: () => editProjectDesc(path) },
    { label: 'Add section', icon: I.plus, action: () => addSection(path) },
  ];
  if (path !== INBOX) {
    items.push(
      { label: 'Add sub-project', icon: I.folder, action: () => newProject(path) },
      { label: 'Rename project', icon: I.edit, action: () => renameProject(path) },
      { label: 'Move project', icon: I.folder, action: () => moveProject(path) },
    );
    if (subProjects(path).length > 1) items.push({ label: 'Sort sub-projects…', icon: I.sort, action: () => sortSubProjects(path) });
  }
  items.push('-', ...staleItems(path));
  if (ws.everyTask().some((x) => x.project === path && x.task.done)) {
    items.push({ label: 'Bin completed tasks', icon: I.trash, action: () => write(async () => {
      const n = await ws.binCompleted(path);
      toast(`Moved ${n} completed task${n === 1 ? '' : 's'} to the Bin`);
    }) });
  }
  if (path !== INBOX) items.push('-', { label: 'Delete project', icon: I.trash, danger: true, action: () => deleteProject(path) });
  return items;
}

/** Sidebar ⋯ / right-click menu: actions on the project as an item in the list of projects. */
function sidebarProjectMenuItems(path) {
  const items = [
    { label: 'Add project above', icon: I.arrowUp, action: () => newProjectNextTo(path, 'above') },
    { label: 'Add project below', icon: I.arrowDown, action: () => newProjectNextTo(path, 'below') },
    { label: 'Add sub-project', icon: I.folder, action: () => newProject(path) },
    '-',
    { label: 'Rename project', icon: I.edit, action: () => renameProject(path) },
    { label: 'Move project', icon: I.folder, action: () => moveProject(path) },
    { label: 'Duplicate project', icon: I.copy, action: () => duplicateProject(path) },
  ];
  if (subProjects(path).length > 1) items.push({ label: 'Sort sub-projects…', icon: I.sort, action: () => sortSubProjects(path) });
  items.push('-', { label: 'Delete project', icon: I.trash, danger: true, action: () => deleteProject(path) });
  return items;
}

async function newProjectNextTo(path, where) {
  const parent = parentPath(path);
  const sibs = ws.childOrder(parent);
  const name = path.split('/').pop();
  const before = where === 'above' ? name : sibs[sibs.indexOf(name) + 1] || null;
  const res = await ask({ title: 'Add project', label: 'Name', ok: 'Add' });
  if (!res || !res.value) return;
  let np;
  await write(async () => { np = await ws.addProjectAt(res.value, parent, before); });
  if (np) setView({ type: 'project', path: np });
}

async function duplicateProject(path) {
  let np;
  await write(async () => { np = await ws.duplicateProject(path); });
  if (np) { toast(`Duplicated as ${projName(np)}`); setView({ type: 'project', path: np }); }
}

function viewMenu(anchor) {
  const v = state.view;
  const items = [];
  if (v.type === 'project') items.push(...projectMenuItems(v.path));
  if (v.type === 'stale') return showMenu(anchor, [{ label: 'Staleness settings…', icon: I.clock, action: staleSettings }]);
  if (v.type === 'brief') {
    const live = liveBriefs();
    const cur = (v.path && ws.briefs.find((b) => b.path === v.path)) || live[0];
    if (!cur) return;
    return showMenu(anchor, [{ label: cur.archived ? 'Unarchive brief' : 'Archive brief', icon: I.archive, action: () => archiveBrief(cur.path, !cur.archived) }]);
  }
  if (v.type === 'bin') { items.push({ label: 'Empty Bin', icon: I.trash, danger: true, action: emptyBin }); return showMenu(anchor, items); }
  items.push({ label: state.showDone ? 'Hide completed' : 'Show completed', icon: I.done, action: toggleShowDone });
  if (ws.store.recentCommits) items.push({ label: 'Recent agent changes', icon: I.undo, action: agentChanges });
  showMenu(anchor, items);
}

/** Multi-line text editor in a dialog. Resolves to the text, or null on cancel. */
function askText({ title, value = '' }) {
  return new Promise((resolve) => {
    openDialog(`<form class="dlg"><div class="dlg-head"><h2>${esc(title)}</h2></div>
      <div class="dlg-body"><textarea name="v" class="desc-input" rows="5" placeholder="Description">${esc(value)}</textarea></div>
      <div class="dlg-foot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Save</button></div></form>`);
    const f = dlg.querySelector('form');
    const ta = f.v;
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    let done = false;
    f.onsubmit = (e) => { e.preventDefault(); done = true; closeDialog(); resolve(ta.value.replace(/\s+$/, '')); };
    f.querySelector('[data-x]').onclick = () => closeDialog();
    dlg.addEventListener('close', () => { if (!done) resolve(null); }, { once: true });
  });
}

async function editProjectDesc(path = state.view.path) {
  const cur = projectDescription(ws.doc(path));
  const text = await askText({ title: `${projName(path)} description`, value: cur });
  if (text != null && text.trim() !== cur) write(() => ws.setProjectDescription(path, text));
}

async function editSectionDesc(idx) {
  const path = state.view.path;
  const sec = ws.doc(path).sections[idx];
  if (!sec?.name) return;
  const name = sec.name;
  const text = await askText({ title: `${name} description`, value: sec.description || '' });
  if (text != null && text.trim() !== (sec.description || '')) write(() => ws.setSectionDescription(path, name, text));
}

// ---------------------------------------------------------------- agent changes
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Commits labelled [agent:name], each with an Undo button. */
async function agentChanges() {
  openDialog(`<div class="dlg agent-dlg"><div class="dlg-head"><h2>Recent agent changes</h2></div>
    <div class="dlg-body"><div class="agent-msg" hidden></div><ul class="agent-list"><li class="agent-empty">Loading…</li></ul></div>
    <div class="dlg-foot"><button class="btn" data-x>Close</button></div></div>`);
  const box = dlg.querySelector('.agent-dlg');
  box.querySelector('[data-x]').onclick = closeDialog;
  const msg = (text, ok = false) => { const m = box.querySelector('.agent-msg'); m.hidden = !text; m.textContent = text || ''; m.classList.toggle('ok', ok); };
  let list = [];
  const draw = () => {
    box.querySelector('.agent-list').innerHTML = list.length ? list.map((c, i) => `<li>
      <div class="agent-main"><div class="agent-subject">${esc(c.subject || '(no description)')}</div>
        <div class="agent-meta"><span class="chip">${esc(c.agent)}</span>${esc(ago(c.date))}</div></div>
      ${c.undone ? '<span class="agent-undone">Undone</span>' : `<button class="btn" data-undo="${i}">Undo</button>`}
    </li>`).join('') : '<li class="agent-empty">No changes by agents yet.</li>';
  };
  const load = async () => {
    try { list = await recentAgentChanges(ws.store, 30); draw(); }
    catch (e) { box.querySelector('.agent-list').innerHTML = `<li class="agent-empty">${esc(isNetworkError(e) ? "You're offline. Try again when you're back online." : e.message)}</li>`; }
  };
  box.onclick = async (e) => {
    const b = e.target.closest('[data-undo]');
    if (!b) return;
    const c = list[Number(b.dataset.undo)];
    box.querySelectorAll('[data-undo]').forEach((x) => { x.disabled = true; });
    b.textContent = 'Undoing…';
    msg('');
    try {
      await ws.flush();
      if (ws.pending.length) throw new UndoRefused('Your own recent changes have not synced yet. Try again once they have.');
      await sync({ quiet: true });
      await undoAgentChange(ws.store, c);
      await sync({ quiet: true });
      msg(`Undone: ${c.subject}`, true);
    } catch (err) {
      msg(err instanceof UndoRefused ? err.message
        : err.conflict ? 'The lists changed while undoing. Nothing was changed, so you can try again.'
          : isNetworkError(err) ? "You're offline. Try again when you're back online." : err.message);
    }
    await load();
  };
  load();
}

async function addSection(path = state.view.path) {
  const res = await ask({ title: 'Add section', label: 'Section name', ok: 'Add' });
  if (res?.value) write(() => ws.addSection(path, res.value));
}

/** Is the open view this project or one inside it? */
function isUnder(path) {
  const p = state.view.type === 'project' ? state.view.path : '';
  return p === path || p.startsWith(path + '/');
}

/** Move or rename a project, and keep showing it if it was open. */
async function relocateProject(from, to) {
  const open = isUnder(from) ? state.view.path : null;
  let np;
  await write(async () => { np = await ws.moveProject(from, to); });
  if (np && open != null) setView({ type: 'project', path: np + open.slice(from.length) });
}

async function renameProject(path = state.view.path) {
  const res = await ask({ title: 'Rename project', label: 'Name', value: projName(path) });
  if (!res?.value) return;
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) + '/' : '';
  await relocateProject(path, parent + res.value);
}

async function moveProject(path = state.view.path) {
  const options = ['', ...allProjectPaths().filter((p) => p !== INBOX && p !== path && !p.startsWith(path + '/'))];
  const cur = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  openDialog(`<form class="dlg"><div class="dlg-head"><h2>Move "${esc(projName(path))}"</h2></div>
    <div class="dlg-body"><label class="field"><span>Put it inside</span><select name="parent">${options.map((p) => `<option value="${esc(p)}" ${p === cur ? 'selected' : ''}>${p ? esc(p.split('/').join(' / ')) : '(Top level)'}</option>`).join('')}</select></label></div>
    <div class="dlg-foot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Move</button></div></form>`);
  const f = dlg.querySelector('form');
  f.querySelector('[data-x]').onclick = closeDialog;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const par = f.parent.value;
    closeDialog();
    await relocateProject(path, (par ? par + '/' : '') + projName(path));
  };
}

// Importance: most open P1, then P2, P3, Do ASAP. Urgency: most open Do ASAP,
// then Do soon, Do sometimes, P1. Ties go by name (see sortNames).
const SORT_MODES = [['alpha', 'Alphabetically'], ['importance', 'By importance'], ['urgency', 'By urgency']];

/** Sort a project's sub-projects once, by name, importance or urgency. */
function sortSubProjects(path) {
  openDialog(`<div class="dlg"><div class="dlg-head"><h2>Sort ${path ? 'sub-projects' : 'projects'}</h2></div>
    <div class="dlg-body sort-choices">${SORT_MODES.map(([k, label]) => `<button class="sort-choice" data-sort="${k}">${esc(label)}</button>`).join('')}</div>
    <div class="dlg-foot"><button class="btn" data-x>Cancel</button></div></div>`);
  dlg.querySelector('[data-x]').onclick = closeDialog;
  dlg.querySelectorAll('[data-sort]').forEach((b) => { b.onclick = () => {
    const mode = b.dataset.sort;
    const label = SORT_MODES.find((m) => m[0] === mode)[1].toLowerCase();
    closeDialog();
    const before = ws.childOrder(path);
    const after = sortNames(before, mode, ws.subProjectCounts(path));
    if (after.join('/') === before.join('/')) return toast('Already in that order');
    let ok = false;
    write(async () => { await ws.setChildOrder(path, after, label); ok = true; }).then(() => {
      if (ok) toast(`${path ? 'Sub-projects' : 'Projects'} sorted ${label}`, { label: 'Undo', run: () => write(() => ws.setChildOrder(path, before, 'undo')) });
    });
  }; });
}

async function deleteProject(path = state.view.path) {
  const subs = allProjectPaths().filter((p) => p.startsWith(path + '/')).length;
  const ok = await confirmAsk({
    title: 'Delete project?',
    text: `<b>${esc(projName(path))}</b>${subs ? ` and its ${subs} sub-project${subs > 1 ? 's' : ''}` : ''} will move to the Bin with all tasks. You can restore it from there.`,
  });
  if (!ok) return;
  const viewing = isUnder(path);
  await write(() => ws.deleteProject(path));
  if (viewing) setView({ type: 'project', path: INBOX });
}

function sectionMenu(anchor, idx) {
  const path = state.view.path;
  const name = ws.doc(path).sections[idx].name;
  showMenu(anchor, [
    { label: ws.doc(path).sections[idx].description ? 'Edit description' : 'Add description', icon: I.text, action: () => editSectionDesc(idx) },
    { label: 'Rename section', icon: I.edit, action: async () => {
      const res = await ask({ title: 'Rename section', label: 'Name', value: name });
      if (res?.value) write(() => ws.renameSection(path, name, res.value));
    } },
    { label: 'Delete section', icon: I.trash, danger: true, action: async () => {
      const ok = await confirmAsk({ title: 'Delete section?', text: `The section <b>${esc(name)}</b> and its tasks will move to the Bin.`, ok: 'Delete section' });
      if (ok) write(() => ws.deleteSection(path, name));
    } },
  ]);
}

function toggleShowDone() {
  state.showDone = !state.showDone;
  render();
}

// ---------------------------------------------------------------- settings
const STALE_KEYS = ['stale_after_days', 'stale_after_days_p1', 'stale_after_days_u1'];

/** Settings: a menu of Spaces and Staleness; tapping one expands its settings. */
function settings(openSec = null) {
  const draft = spaces.map((s) => ({ ...s }));
  const staleStart = ws.settingsValues();
  const staleDraft = Object.fromEntries(STALE_KEYS.map((k) => [k, String(staleStart[k] ?? '')]));
  let open = openSec;
  const card = (s, i) => s.type === 'local'
    ? `<div class="space-card"><h3>${esc(s.name)} <button type="button" class="btn danger" data-remove="${i}">Remove</button></h3><small style="color:var(--faint)">Sample data saved in this browser only.</small></div>`
    : `<div class="space-card" data-i="${i}">
      <h3><span>${esc(s.name || 'New space')}</span><button type="button" class="btn danger" data-remove="${i}">Remove</button></h3>
      <div class="row">
        <label class="field"><span>Name</span><input data-k="label" value="${esc(s.name)}" placeholder="Home"></label>
        <label class="field"><span>Folder in repo</span><input data-k="root" value="${esc(s.root)}" placeholder="(repo root)"></label>
      </div>
      <div class="row">
        <label class="field"><span>GitHub owner</span><input data-k="owner" value="${esc(s.owner)}" placeholder="your-username" autocapitalize="off" autocorrect="off"></label>
        <label class="field"><span>Repository</span><input data-k="repo" value="${esc(s.repo)}" placeholder="tasks" autocapitalize="off" autocorrect="off"></label>
        <label class="field" style="max-width:120px"><span>Branch</span><input data-k="branch" value="${esc(s.branch || 'main')}" autocapitalize="off"></label>
      </div>
      <label class="field"><span>Access token</span><input data-k="token" class="secret" type="text" value="${esc(s.token)}" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <button type="button" class="btn" data-test="${i}">Test connection</button> <span class="test-result" style="font-size:13px"></span>
    </div>`;
  const staleField = (k, label) => `<label class="field"><span>${label}</span><input type="number" min="1" max="999" inputmode="numeric" data-stale="${k}" value="${esc(staleDraft[k])}"></label>`;
  const sec = (id, icon, title, meta, body) => `<section class="set-sec${open === id ? ' open' : ''}">
      <button type="button" class="set-row" data-sec="${id}" aria-expanded="${open === id}">${icon}<span class="set-title">${title}</span><span class="set-meta">${meta}</span><span class="set-chev">${I.chev}</span></button>
      ${open === id ? `<div class="set-body">${body}</div>` : ''}
    </section>`;
  const pendingBlock = () => ws.pending.length ? `<div class="note pending-note"><b>${ws.pending.length} change${ws.pending.length === 1 ? '' : 's'} in ${esc(space().name)} not synced yet.</b>${lastError ? ` Last error: ${esc(lastError)}` : ''}
        <div style="margin-top:8px"><button type="button" class="btn danger" data-act="discard">Discard unsynced changes</button></div></div>` : '';
  const draw = () => openDialog(`<form class="dlg">
    <div class="dlg-head"><h2>Settings</h2><button type="button" class="icon" data-act="close" aria-label="Close">${I.close}</button></div>
    <div class="dlg-body set-menu">
      ${sec('spaces', I.folder, 'Spaces', esc(draft.map((s) => s.name).filter(Boolean).join(', ')) + (ws.pending.length ? ` <span class="set-dot" title="Unsynced changes"></span>` : ''),
        `${pendingBlock()}${draft.map(card).join('')}<button type="button" class="btn" data-act="add">+ Add GitHub space</button>`)}
      ${sec('staleness', I.clock, 'Staleness', esc(space().name),
        `<div class="stale-fields">
          ${staleField('stale_after_days', 'Days before a project is stale')}
          ${staleField('stale_after_days_p1', 'With a P1 task')}
          ${staleField('stale_after_days_u1', 'With a Do ASAP task')}
        </div>`)}
    </div>
    <div class="dlg-foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
  </form>`);
  const readInputs = () => {
    dlg.querySelectorAll('.space-card[data-i]').forEach((c) => {
      const s = draft[Number(c.dataset.i)];
      c.querySelectorAll('[data-k]').forEach((inp) => { s[inp.dataset.k === 'label' ? 'name' : inp.dataset.k] = inp.value.trim(); });
    });
    dlg.querySelectorAll('[data-stale]').forEach((inp) => { staleDraft[inp.dataset.stale] = inp.value.trim(); });
  };
  const redraw = () => { readInputs(); draw(); wire(); };
  const wire = () => {
    const f = dlg.querySelector('form');
    f.onclick = async (e) => {
      const secBtn = e.target.closest('[data-sec]');
      if (secBtn) {
        open = open === secBtn.dataset.sec ? null : secBtn.dataset.sec;
        return redraw();
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') return closeDialog();
      if (act === 'discard') {
        const n = ws.pending.length;
        if (!(await confirmAsk({ title: 'Discard unsynced changes?', text: `The ${n} change${n === 1 ? '' : 's'} not yet sent to GitHub will be lost.`, ok: 'Discard' }))) return settings('spaces');
        ws.discardPending();
        lastError = null;
        render();
        return settings('spaces');
      }
      if (act === 'add') {
        readInputs();
        const prev = draft.find((s) => s.type === 'github');
        const isFirst = !prev;
        draft.push({ id: 's' + Date.now().toString(36), type: 'github', name: isFirst ? 'Home' : 'Work', owner: prev?.owner || '', repo: isFirst ? 'tasks-home' : 'tasks-work', branch: 'main', root: '', token: prev?.token || '' });
        draw(); wire();
        return;
      }
      const rm = e.target.closest('[data-remove]');
      if (rm) {
        readInputs();
        draft.splice(Number(rm.dataset.remove), 1);
        draw(); wire();
        return;
      }
      const tb = e.target.closest('[data-test]');
      if (tb) {
        readInputs();
        const out = tb.parentElement.querySelector('.test-result');
        out.style.color = 'var(--muted)';
        out.textContent = 'Checking…';
        try {
          out.textContent = '✓ ' + await storeFor(draft[Number(tb.dataset.test)]).test();
          out.style.color = 'var(--accent)';
        } catch (err) {
          out.textContent = err.status === 404 ? 'Repository not found, or the token has no access to it.' : err.status === 401 ? 'The token is not valid.' : err.message;
          out.style.color = 'var(--danger)';
        }
      }
    };
    f.onsubmit = (e) => {
      e.preventDefault();
      readInputs();
      const bad = draft.find((s) => s.type === 'github' && (!s.name || !s.owner || !s.repo || !s.token));
      if (bad) { open = 'spaces'; draw(); wire(); return toast('Each GitHub space needs a name, owner, repository and token'); }
      if (!draft.length) return toast('Keep at least one space');
      const staleVals = {};
      let staleChanged = false;
      for (const k of STALE_KEYS) {
        const n = parseInt(staleDraft[k], 10);
        if (!(n > 0)) { open = 'staleness'; draw(); wire(); return toast('Use a whole number of days'); }
        staleVals[k] = n;
        if (n !== Number(staleStart[k])) staleChanged = true;
      }
      const spacesChanged = JSON.stringify(spaces) !== JSON.stringify(draft);
      closeDialog();
      if (staleChanged) write(() => ws.saveSettings(staleVals));
      if (!spacesChanged) return;
      for (const s of draft) {
        const old = spaces.find((o) => o.id === s.id);
        if (old && JSON.stringify(old) !== JSON.stringify(s)) workspaces.delete(s.id);
      }
      spaces = draft;
      LS.set('todo.spaces', JSON.stringify(spaces));
      if (!spaces.find((s) => s.id === state.spaceId)) state.spaceId = spaces[0].id;
      switchSpace(state.spaceId);
    };
  };
  draw(); wire();
}

function switchSpace(id) {
  state.spaceId = id;
  LS.set('todo.space', id);
  ws = wsFor(space());
  lastError = null;
  formatState = null; formatCheckedAt = 0; renderFormatWarning();
  setView({ type: 'project', path: INBOX });
  sync();
}

// ---------------------------------------------------------------- events
$('#spaceSwitch').onclick = (e) => {
  const b = e.target.closest('[data-space]');
  if (b && b.dataset.space !== state.spaceId) switchSpace(b.dataset.space);
};

$('#nav').onclick = (e) => {
  const tog = e.target.closest('[data-toggle]');
  if (tog) {
    const p = tog.dataset.toggle;
    state.collapsed.has(p) ? state.collapsed.delete(p) : state.collapsed.add(p);
    LS.set('todo.collapsed', JSON.stringify([...state.collapsed]));
    renderSidebar();
    return;
  }
  if (e.target.closest('[data-labels-toggle]')) {
    state.labelsOpen = !state.labelsOpen;
    LS.set('todo.labelsOpen', state.labelsOpen ? '1' : '0');
    renderSidebar();
    return;
  }
  if (e.target.closest('[data-filters-toggle]')) {
    state.otherFilters = !state.otherFilters;
    LS.set('todo.otherFilters', state.otherFilters ? '1' : '0');
    renderSidebar();
    return;
  }
  const more = e.target.closest('[data-project-menu]');
  if (more) {
    showMenu(more, sidebarProjectMenuItems(more.dataset.projectMenu));
    more.closest('.nav-item').classList.add('menu-open');
    return;
  }
  if (e.target.closest('[data-action="new-project"]')) return newProject();
  const pm = e.target.closest('[data-action="projects-menu"]');
  if (pm) return showMenu(pm, [{ label: 'Sort projects…', icon: I.sort, action: () => sortSubProjects('') }]);
  const b = e.target.closest('.nav-item');
  if (!b) return;
  if (b.dataset.project) setView({ type: 'project', path: b.dataset.project });
  else if (b.dataset.view) setView({ type: b.dataset.view });
  else if (b.dataset.label) setView({ type: 'label', name: b.dataset.label });
};

$('#content').addEventListener('click', (e) => {
  const sub = e.target.closest('[data-open-project]');
  if (sub) return setView({ type: 'project', path: sub.dataset.openProject });
  // Links in an assistant brief.
  const go = e.target.closest('[data-go-view],[data-go-project],[data-go-task]');
  if (go) {
    e.preventDefault();
    if (go.dataset.goView) return setView({ type: go.dataset.goView });
    if (go.dataset.goTask) return ws.locate(go.dataset.goTask) ? openTask(go.dataset.goTask) : toast('That task is gone');
    setView({ type: 'project', path: go.dataset.goProject });
    if (go.dataset.goSection) $('#content').querySelector(`[data-section="${go.dataset.goSection}"]`)?.scrollIntoView({ block: 'start' });
    return;
  }
  const bo = e.target.closest('[data-brief-open]');
  if (bo) return setView({ type: 'brief', path: bo.dataset.briefOpen });
  const ba = e.target.closest('[data-brief-archive]');
  if (ba) return archiveBrief(ba.dataset.briefArchive, ba.dataset.archived !== '1');
  if (e.target.closest('[data-brief-archived-toggle]')) { state.showArchivedBriefs = !state.showArchivedBriefs; return render(); }
  const actEl = e.target.closest('[data-action]');
  if (!actEl) return;
  const act = actEl.dataset.action;
  const row = findRow(actEl);
  if (act === 'toggle' && row) toggleTask(row.id, row.project);
  else if (act === 'open' && row) openTask(row.id);
  else if (act === 'task-menu' && row) taskMenu(actEl, row.id, row.project);
  else if (act === 'add-inline') { state.inlineAdd = actEl.dataset.key; renderMain(); }
  else if (act === 'cancel-add') { state.inlineAdd = null; renderMain(); }
  else if (act === 'add-section') addSection();
  else if (act === 'restore') restoreFromBin(actEl);
  else if (act === 'edit-project-desc') editProjectDesc();
  else if (act === 'edit-section-desc') editSectionDesc(Number(actEl.closest('[data-section]').dataset.section));
  else if (act === 'section-menu') sectionMenu(actEl, Number(actEl.closest('[data-section]').dataset.section));
});
$('#content').addEventListener('input', (e) => {
  if (e.target.id === 'searchInput') { state.search = e.target.value; drawSearchResults(); return; }
  if (e.target.form?.classList.contains('inline-add')) updateInlineChips(e.target.form);
});
$('#content').addEventListener('submit', (e) => { if (e.target.classList.contains('inline-add')) { e.preventDefault(); submitInline(e.target); } });
$('#content').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.form?.classList.contains('inline-add')) { state.inlineAdd = null; renderMain(); } });

// ---------------------------------------------------------------- drag to reorder
// In a project, hold a task (long press on touch, or press and move with a
// mouse) and drag it up or down, also into another section. Dragging right
// or left while moving makes it a subtask of the task above, or takes it out.
const INDENT = 28; // px per subtask level, as in the CSS
let drag = null;
const HOLD_MS = 350;

function dragTargets() {
  return [...$('#content').querySelectorAll('.section[data-section]')];
}

function startDrag() {
  const d = drag;
  d.active = true;
  const r = d.li.getBoundingClientRect();
  d.offset = d.y - r.top;
  d.ghostLeft = r.left + 'px';
  const ghost = d.li.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.style.width = r.width + 'px';
  ghost.style.left = r.left + 'px';
  ghost.style.top = r.top + 'px';
  document.body.appendChild(ghost);
  d.ghost = ghost;
  d.li.classList.add('drag-src');
  // Its subtasks travel with it: hide their rows while dragging.
  d.depth0 = Number(d.li.dataset.depth || 0);
  d.depth = d.depth0;
  d.kids = [];
  for (let n = d.li.nextElementSibling; n && Number(n.dataset.depth || 0) > d.depth0; n = n.nextElementSibling) d.kids.push(n);
  d.kids.forEach((k) => k.classList.add('drag-hidden'));
  d.parent0 = d.li.dataset.parent || null;
  document.body.classList.add('dragging');
  if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
  d.timer = setInterval(autoScroll, 16);
}

function autoScroll() {
  const c = $('#content');
  const r = c.getBoundingClientRect();
  const edge = 60;
  let v = 0;
  if (drag.y < r.top + edge) v = -Math.ceil((r.top + edge - drag.y) / 6);
  else if (drag.y > r.bottom - edge) v = Math.ceil((drag.y - (r.bottom - edge)) / 6);
  if (v && drag.listDrag && !drag.nav) { c.scrollTop += v; placeDragged(); }
}

function placeDragged() {
  const d = drag;
  d.ghost.style.top = (d.y - d.offset) + 'px';
  // Find the section under the finger, then the row to drop before.
  const sections = dragTargets();
  let sec = sections[0];
  for (const s of sections) if (s.getBoundingClientRect().top <= d.y) sec = s;
  const ul = sec.querySelector('ul.tasks');
  const rows = [...ul.children].filter((x) => x !== d.li && !x.classList.contains('drag-hidden'));
  const before = rows.find((x) => { const b = x.getBoundingClientRect(); return d.y < b.top + b.height / 2; });
  if (before) { if (d.li.nextSibling !== before || d.li.parentNode !== ul) ul.insertBefore(d.li, before); }
  else if (ul.lastElementChild !== d.li) ul.appendChild(d.li);
  // Depth: from the sideways movement, within what the neighbours allow.
  const prev = visibleSibling(d.li, -1), next = visibleSibling(d.li, 1);
  const max = prev ? Number(prev.dataset.depth || 0) + 1 : 0;
  const min = next ? Math.min(Number(next.dataset.depth || 0), max) : 0;
  const want = d.depth0 + Math.round((d.x - d.x0) / INDENT);
  d.depth = Math.max(min, Math.min(max, want));
  d.li.style.setProperty('--depth', d.depth);
  d.ghost.style.setProperty('--depth', d.depth);
}

function visibleSibling(li, dir) {
  let n = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
  while (n && n.classList.contains('drag-hidden')) n = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
  return n;
}

function endDrag(commit) {
  const d = drag;
  drag = null;
  clearTimeout(d.hold);
  document.removeEventListener('pointermove', onDragMove);
  document.removeEventListener('pointerup', onDragUp);
  document.removeEventListener('pointercancel', onDragCancel);
  if (!d.active) return;
  clearInterval(d.timer);
  d.ghost.remove();
  d.li.classList.remove('drag-src');
  d.kids.forEach((k) => k.classList.remove('drag-hidden'));
  document.body.classList.remove('dragging');
  // Swallow the click that follows the drop.
  window.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true });
  setTimeout(() => window.dispatchEvent(new Event('click')), 0);
  clearTimeout(d.openTimer);
  $('#nav').querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target'));
  if (d.nav || !d.listDrag) {
    if (commit && d.nav) dropOnNav(d);
    renderMain();
    return;
  }
  // The new parent: the nearest row above that is one level up.
  let parentId = null;
  if (d.depth > 0) {
    for (let n = visibleSibling(d.li, -1); n; n = visibleSibling(n, -1)) {
      if (Number(n.dataset.depth || 0) === d.depth - 1) { parentId = n.dataset.id; break; }
    }
  }
  const next = visibleSibling(d.li, 1);
  const beforeId = next && Number(next.dataset.depth || 0) === d.depth ? next.dataset.id : null;
  const moved = d.li.parentNode !== d.fromUl || beforeId !== d.before0 || parentId !== d.parent0;
  if (commit && moved) {
    const i = Number(d.li.closest('[data-section]').dataset.section);
    const section = ws.doc(d.project).sections[i]?.name || null;
    write(() => ws.placeTask(d.project, d.id, section, beforeId, parentId));
  }
  renderMain();
}

function onDragMove(e) {
  const d = drag;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.active) {
    const far = Math.abs(e.clientY - d.y) > 8 || Math.abs(e.clientX - d.x) > 8;
    if (!far) return;
    if (e.pointerType === 'mouse') { d.y = e.clientY; d.x = e.clientX; startDrag(); }
    else return endDrag(false); // a scroll, not a drag
  }
  d.y = e.clientY;
  d.x = e.clientX;
  if (e.pointerType === 'mouse' && overNav(d)) return;
  if (d.listDrag) placeDragged();
  else d.ghost.style.top = (d.y - d.offset) + 'px';
}

// Desktop: drop a task on a project in the sidebar to move it there (to the
// top), or on Do ASAP / Priority 1 / Follow up to set that on it.
const NAV_DROPS = {};
const isNavDrop = (view) => !!(view && (NAV_DROPS[view] || viewPriority(view) || viewUrgency(view)));
function overNav(d) {
  const el = document.elementFromPoint(d.x, d.y);
  const item = el?.closest('#nav .nav-item');
  const key = item && (item.dataset.project != null ? 'p:' + item.dataset.project : isNavDrop(item.dataset.view) ? 'v:' + item.dataset.view : null);
  if (key !== d.nav) {
    $('#nav').querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target'));
    clearTimeout(d.openTimer);
    d.nav = key;
  }
  if (key) item.classList.add('drop-target');
  // Hovering a collapsed project's arrow opens its sub-projects.
  const tw = el?.closest('.twisty:not(.open)');
  if (tw && !d.openTimer) {
    d.openTimer = setTimeout(() => {
      d.openTimer = null;
      if (drag !== d) return;
      state.collapsed.delete(tw.dataset.toggle);
      LS.set('todo.collapsed', JSON.stringify([...state.collapsed]));
      renderSidebar();
      overNav(d);
    }, 350);
  } else if (!tw) { clearTimeout(d.openTimer); d.openTimer = null; }
  d.ghost.classList.toggle('over-nav', !!key);
  if (key) {
    // Beside the pointer, so the highlighted target stays readable.
    d.ghost.style.top = (d.y + 14) + 'px';
    d.ghost.style.left = (d.x + 18) + 'px';
  } else d.ghost.style.left = d.ghostLeft;
  return !!key;
}

function dropOnNav(d) {
  const hit = ws.locate(d.id);
  if (!hit) return;
  const { task, project, section } = hit;
  const [kind, value] = [d.nav.slice(0, 1), d.nav.slice(2)];
  if (kind === 'p') {
    const fromSection = section.name || null;
    write(() => ws.moveTask(project, task.id, value, null, { top: true }));
    toast(`Moved to ${projName(value)}`, { label: 'Undo', run: () => write(() => ws.moveTask(value, task.id, project, fromSection)) });
    return;
  }
  const undo = (changes) => ({ label: 'Undo', run: () => write(() => ws.updateTask(project, task.id, changes)) });
  const p = viewPriority(value), u = viewUrgency(value);
  if (u && !urgencyIs(task, u)) {
    const was = task.urgency || null;
    const to = u === NO_URGENCY ? null : u;
    write(() => ws.updateTask(project, task.id, { urgency: to }));
    toast(to ? `Set to ${URGENCY[to]}` : 'Urgency removed', undo({ urgency: was }));
  } else if (p && task.priority !== p) {
    const was = task.priority;
    write(() => ws.updateTask(project, task.id, { priority: p }));
    toast(`Set to Priority ${p}`, undo({ priority: was }));
  }
}
const onDragUp = () => drag && endDrag(true);
const onDragCancel = () => drag && endDrag(false);

$('#content').addEventListener('pointerdown', (e) => {
  if (drag || e.button > 0) return;
  // Reordering is for project lists; elsewhere (desktop) a task can still be dropped on the sidebar.
  const listDrag = state.view.type === 'project';
  if (!listDrag && (e.pointerType !== 'mouse' || state.view.type === 'bin')) return;
  const li = e.target.closest('.task');
  if (!li || !li.dataset.id || e.target.closest('.check, .row-actions')) return;
  if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
  let fromNext = li.nextElementSibling;
  while (fromNext && Number(fromNext.dataset.depth || 0) > Number(li.dataset.depth || 0)) fromNext = fromNext.nextElementSibling;
  drag = { li, id: li.dataset.id, project: li.dataset.project, pointer: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX,
    listDrag, fromUl: li.parentNode, before0: fromNext && fromNext.dataset.depth === li.dataset.depth ? fromNext.dataset.id : null, active: false };
  if (e.pointerType !== 'mouse') drag.hold = setTimeout(() => drag && !drag.active && startDrag(), HOLD_MS);
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragUp);
  document.addEventListener('pointercancel', onDragCancel);
});
// While dragging, the finger moves the task instead of scrolling the list.
document.addEventListener('touchmove', (e) => { if (drag?.active || pdrag?.active) e.preventDefault(); }, { passive: false });
$('#content').addEventListener('contextmenu', (e) => { if (state.view.type === 'project' && e.target.closest('.task')) e.preventDefault(); });

// ---------------------------------------------------------------- drag projects
// Drag a project in the sidebar (press and move with a mouse, long press on
// touch): drop on the top or bottom edge of another project to put it before
// or after, or on its middle to nest it inside. Inbox and Bin stay put.
let pdrag = null;
const parentPath = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

$('#nav').addEventListener('pointerdown', (e) => {
  if (pdrag || drag || e.button > 0 || (e.pointerType === 'mouse' && e.ctrlKey)) return;
  const item = e.target.closest('.nav-item[data-project]');
  if (!item || item.dataset.project === INBOX || e.target.closest('.twisty, .nav-more')) return;
  if (e.pointerType === 'mouse') e.preventDefault();
  pdrag = { item, path: item.dataset.project, pointer: e.pointerId, x: e.clientX, y: e.clientY, active: false };
  if (e.pointerType !== 'mouse') pdrag.hold = setTimeout(() => pdrag && !pdrag.active && startProjectDrag(), HOLD_MS);
  document.addEventListener('pointermove', onProjectMove);
  document.addEventListener('pointerup', onProjectUp);
  document.addEventListener('pointercancel', onProjectCancel);
});
$('#nav').addEventListener('contextmenu', (e) => {
  const item = e.target.closest('.nav-item[data-project]');
  if (!item) return;
  e.preventDefault();
  // Right-click with a mouse opens the project's menu (touch long-press stays drag).
  if (pdrag?.active || drag || item.dataset.project === INBOX || e.pointerType === 'touch' || e.pointerType === 'pen') return;
  showMenu({ getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) }, sidebarProjectMenuItems(item.dataset.project), { align: 'left' });
  item.classList.add('menu-open');
});

function startProjectDrag() {
  const d = pdrag;
  d.active = true;
  d.y0 = d.y;
  const r = d.item.getBoundingClientRect();
  d.ghost = d.item.cloneNode(true);
  d.ghost.classList.add('nav-ghost');
  d.ghost.style.width = r.width + 'px';
  document.body.appendChild(d.ghost);
  d.item.classList.add('drag-src');
  document.body.classList.add('dragging');
  if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
  d.timer = setInterval(() => {
    // Scroll near the edges, once the project has actually been moved.
    if (Math.abs(d.y - d.y0) < 24) return;
    const nav = $('#nav'), nr = nav.getBoundingClientRect();
    if (d.y < nr.top + 32 && d.y < d.y0) nav.scrollTop -= 8; else if (d.y > nr.bottom - 32 && d.y > d.y0) nav.scrollTop += 8; else return;
    projectTarget();
  }, 16);
  projectTarget();
}

function onProjectMove(e) {
  const d = pdrag;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.active) {
    if (Math.abs(e.clientY - d.y) < 6 && Math.abs(e.clientX - d.x) < 6) return;
    if (e.pointerType === 'mouse') { d.x = e.clientX; d.y = e.clientY; return startProjectDrag(); }
    return endProjectDrag(false); // a scroll
  }
  d.x = e.clientX; d.y = e.clientY;
  projectTarget();
}
const onProjectUp = () => pdrag && endProjectDrag(true);
const onProjectCancel = () => pdrag && endProjectDrag(false);

/** Work out where the project would land, and show it. */
function projectTarget() {
  const d = pdrag;
  d.ghost.style.left = (d.x + 14) + 'px';
  d.ghost.style.top = (d.y + 10) + 'px';
  $('#nav').querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
  const el = document.elementFromPoint(d.x, d.y);
  const item = el?.closest('#nav .nav-item[data-project]');
  d.target = null;
  // Hovering a collapsed project's arrow opens it.
  const tw = el?.closest('.twisty:not(.open)');
  if (tw && d.openFor !== tw.dataset.toggle) {
    clearTimeout(d.openTimer);
    d.openFor = tw.dataset.toggle;
    d.openTimer = setTimeout(() => {
      if (pdrag !== d) return;
      state.collapsed.delete(d.openFor);
      LS.set('todo.collapsed', JSON.stringify([...state.collapsed]));
      renderSidebar();
      d.item = $('#nav').querySelector(`.nav-item[data-project="${CSS.escape(d.path)}"]`) || d.item;
      d.item.classList.add('drag-src');
      projectTarget();
    }, 350);
  } else if (!tw) { clearTimeout(d.openTimer); d.openFor = null; }
  if (!item || item.dataset.project === INBOX) return;
  const to = item.dataset.project;
  if (to === d.path || to.startsWith(d.path + '/')) return;
  const r = item.getBoundingClientRect();
  const f = (d.y - r.top) / r.height;
  const zone = f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'into';
  d.target = { to, zone };
  item.classList.add('drop-' + zone);
}

function endProjectDrag(commit) {
  const d = pdrag;
  pdrag = null;
  clearTimeout(d.hold); clearTimeout(d.openTimer);
  document.removeEventListener('pointermove', onProjectMove);
  document.removeEventListener('pointerup', onProjectUp);
  document.removeEventListener('pointercancel', onProjectCancel);
  if (!d.active) return;
  clearInterval(d.timer);
  d.ghost.remove();
  document.body.classList.remove('dragging');
  window.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true });
  setTimeout(() => window.dispatchEvent(new Event('click')), 0);
  renderSidebar();
  if (!commit || !d.target) return;
  const { to, zone } = d.target;
  const siblings = (parent) => ws.projectPaths().filter((p) => parentPath(p) === parent).map((p) => p.split('/').pop());
  let parent, before;
  if (zone === 'into') { parent = to; before = null; }
  else {
    parent = parentPath(to);
    const sibs = siblings(parent).filter((n) => (parent ? `${parent}/${n}` : n) !== d.path);
    const i = sibs.indexOf(to.split('/').pop());
    before = zone === 'before' ? sibs[i] : sibs[i + 1] || null;
  }
  const oldParent = parentPath(d.path);
  const oldSibs = siblings(oldParent);
  const oldBefore = oldSibs[oldSibs.indexOf(d.path.split('/').pop()) + 1] || null;
  if (parent === oldParent && before === oldBefore) return;
  const name = d.path.split('/').pop();
  write(async () => {
    const np = await ws.placeProject(d.path, parent, before);
    const v = state.view;
    if (v.type === 'project' && (v.path === d.path || v.path.startsWith(d.path + '/'))) setView({ type: 'project', path: np + v.path.slice(d.path.length) });
    if (parent) { state.collapsed.delete(parent); LS.set('todo.collapsed', JSON.stringify([...state.collapsed])); }
    toast(parent !== oldParent ? `Moved ${name} ${parent ? 'into ' + projName(parent) : 'to the top level'}` : `Moved ${name}`, {
      label: 'Undo', run: () => write(() => ws.placeProject(np, oldParent, oldBefore)),
    });
  });
}

// ---------------------------------------------------------------- sidebar width
// Desktop: drag the sidebar's edge to make it wider (remembered on this device).
(() => {
  const handle = $('#sidebarResizer');
  const root = document.documentElement;
  const MIN = 200, MAX = 600;
  const apply = (w) => root.style.setProperty('--sidebar-w', `${w}px`);
  const saved = Number(LS.get('todo.sidebarWidth'));
  if (saved) apply(Math.max(MIN, Math.min(MAX, saved)));
  handle.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    const left = $('#sidebar').getBoundingClientRect().left;
    const move = (ev) => apply(Math.round(Math.max(MIN, Math.min(MAX, Math.min(window.innerWidth - 360, ev.clientX - left)))));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing');
      LS.set('todo.sidebarWidth', String(parseInt(getComputedStyle($('#sidebar')).width, 10)));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('lostpointercapture', up, { once: true });
  });
  handle.addEventListener('dblclick', () => { root.style.removeProperty('--sidebar-w'); LS.set('todo.sidebarWidth', ''); });
})();

$('#fab').onclick = quickAdd;
$('#menuBtn').onclick = () => document.body.classList.add('drawer');
$('#scrim').onclick = () => document.body.classList.remove('drawer');
$('#settingsBtn').onclick = () => { document.body.classList.remove('drawer'); settings(); };
$('#syncBtn').onclick = () => sync();
$('#doneBtn').onclick = toggleShowDone;
$('#staleBtn').onclick = staleBtnClick;
$('#viewMenuBtn').onclick = (e) => viewMenu(e.currentTarget);

document.addEventListener('keydown', (e) => {
  if (dlg.open || host.open || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.key === 'q' || e.key === 'a') { e.preventDefault(); quickAdd(); }
  if (e.key === '/') { e.preventDefault(); if (state.view.type === 'search') $('#searchInput')?.focus(); else setView({ type: 'search' }); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync({ quiet: true }); });
setInterval(() => { if (document.visibilityState === 'visible') sync({ quiet: true }); }, 120000);
// Send queued changes as soon as the connection is back, and keep trying while some wait.
window.addEventListener('online', () => sync({ quiet: true }));
window.addEventListener('offline', () => { ws.offline = true; setSyncState(); });
setInterval(() => { if (ws.pending.length && navigator.onLine && document.visibilityState === 'visible') sync({ quiet: true }); }, 30000);

// Safari (especially the Mac web app) treats text fields as autofill targets and
// may ask for the keychain. Mark every field in the app as "not a form to fill".
function noAutofill(root) {
  root.querySelectorAll?.('form, input, textarea').forEach((el) => {
    if (el.dataset.noAutofill) return;
    el.dataset.noAutofill = '1';
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('data-form-type', 'other');
    el.setAttribute('data-lpignore', 'true');
    el.setAttribute('data-1p-ignore', '');
  });
}
new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) noAutofill(n.parentNode || n); })
  .observe(document.body, { childList: true, subtree: true });
noAutofill(document);

// Keep installed copies up to date: check for a new version whenever the app
// comes back to the foreground, and reload once the new version takes over.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}

render();
sync({ quiet: true }).then(() => {
  if (spaces.length === 1 && spaces[0].type === 'local' && !LS.get('todo.welcomed')) {
    LS.set('todo.welcomed', '1');
    toast('This is sample data. Open Settings to connect your GitHub repository.', { label: 'Settings', run: settings });
  }
});
