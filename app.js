import { Workspace, INBOX } from './core/workspace.js';
import { GitHubStore } from './core/github.js';
import { LocalStore } from './core/local.js';
import { parseQuickAdd, isoDate } from './core/quickadd.js';
import { compareTasks } from './core/format.js';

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
  up: svg('<path d="m6 15 6-6 6 6"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  folder: svg('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  done: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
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
  return space.type === 'github' ? new GitHubStore(space) : new LocalStore(space);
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
  view: LS.json('todo.view', { type: 'project', path: INBOX }),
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
  el.classList.toggle('err', !!lastError);
  el.textContent = lastError ? 'Not synced' : pending ? 'Saving…' : syncing ? 'Syncing…' : space().type === 'local' ? 'On this device' : 'Synced';
  el.title = lastError || '';
  $('#syncBtn').classList.toggle('spin', syncing || pending > 0);
}

async function sync({ quiet = false } = {}) {
  if (syncing || pending) return;
  syncing = true; setSyncState();
  const target = ws;
  try {
    await target.sync();
    lastError = null;
  } catch (e) {
    lastError = e.message;
    if (!quiet) toast(navigator.onLine ? e.message : "You're offline, showing the last synced copy");
  } finally {
    syncing = false;
    if (target === ws) render();
    setSyncState();
  }
}

let queue = Promise.resolve();
/** Run a write; writes are serialized so file versions never race. */
function write(fn) {
  pending++; setSyncState();
  const p = queue.then(fn).then(() => { lastError = null; }).catch((e) => {
    console.error(e);
    if (e.conflict) toast('That list changed on another device. I reloaded it, please try again.');
    else toast(navigator.onLine ? e.message : "You're offline, the change wasn't saved");
  }).finally(() => { pending--; render(); setSyncState(); });
  queue = p;
  render();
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

function showMenu(anchor, items) {
  const m = $('#menu');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon || ''}${esc(it.label)}</button>`).join('');
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(r.right - mw, innerWidth - mw - 8)) + 'px';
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
const hideMenu = () => { $('#menu').hidden = true; };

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
}

function countOpen(project) {
  const p = ws.projects.get(project);
  if (!p) return 0;
  let n = 0;
  for (const s of p.doc.sections) for (const t of s.items) if (t.kind === 'task' && !t.done) n++;
  return n;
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
    const twisty = n.children.length
      ? `<span class="twisty ${open ? 'open' : ''}" data-toggle="${esc(n.path)}">${I.chev}</span>`
      : '<span class="hash">#</span>';
    return `<button class="nav-item ${active ? 'active' : ''}" data-project="${esc(n.path)}" style="padding-left:${10 + depth * 16}px">${twisty}<span class="name">${esc(n.name)}</span><span class="count">${countOpen(n.path) || ''}</span></button>`
      + (open ? tree(n.children, depth + 1) : '');
  }).join('');

  const labels = ws.labels();
  $('#nav').innerHTML =
    item(v.type === 'project' && v.path === INBOX, `data-project="${INBOX}"`, I.inbox, 'Inbox', countOpen(INBOX))
    + item(v.type === 'today', 'data-view="today"', I.today, 'Today', todayCount)
    + item(v.type === 'upcoming', 'data-view="upcoming"', I.upcoming, 'Upcoming', '')
    + `<div class="nav-head">Projects<button data-action="new-project" aria-label="Add project" title="Add project">${I.plus}</button></div>`
    + (tree(ws.tree(), 0) || '<div class="nav-item" style="color:var(--faint)">No projects yet</div>')
    + (labels.length ? `<div class="nav-head">Labels</div>` + labels.map((l) =>
      item(v.type === 'label' && v.name === l, `data-label="${esc(l)}"`, I.tag, l, all.filter((x) => x.task.labels.includes(l)).length)).join('') : '');
}

function taskRow(task, project, { showProject = false, sectionName = null } = {}) {
  const t = today();
  const meta = [];
  if (task.due) {
    const cls = task.due < t && !task.done ? 'overdue' : task.due === t ? 'today' : '';
    meta.push(`<span class="due ${cls}">${I.cal}${esc(dueLabel(task.due))}</span>`);
  }
  for (const l of task.labels) meta.push(`<span class="label">${esc(l)}</span>`);
  if (showProject) meta.push(`<span class="proj">${esc(projName(project))}${sectionName ? ' / ' + esc(sectionName) : ''}</span>`);
  const firstLine = task.description ? task.description.split('\n').find((l) => l.trim()) || '' : '';
  const cls = ['task', 'p' + task.priority, task.done ? 'done' : '', state.completing.has(task.id) ? 'completing' : ''].join(' ');
  return `<li class="${cls}" data-id="${task.id}" data-project="${esc(project)}">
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
    <div class="hint">Type p1–p4 for priority, @label, and today, tomorrow or a weekday for a date.</div>
    <div class="actions"><button type="button" class="btn" data-action="cancel-add">Cancel</button><button class="btn primary" disabled>Add task</button></div>
  </form>`;
}

function chipsFor(parsed) {
  const c = [];
  if (parsed.priority < 4) c.push(`<span class="chip p${parsed.priority}">P${parsed.priority}</span>`);
  if (parsed.due) c.push(`<span class="chip">${esc(dueLabel(parsed.due))}</span>`);
  for (const l of parsed.labels) c.push(`<span class="chip">@${esc(l)}</span>`);
  if (parsed.project) c.push(`<span class="chip">#${esc(parsed.project)}</span>`);
  return c.join('');
}

function emptyState(big, small) {
  return `<div class="empty">${I.done}<div class="big">${esc(big)}</div><div>${esc(small)}</div></div>`;
}

function renderMain() {
  const v = state.view;
  const title = $('#viewTitle');
  const content = $('#content');
  $('#doneBtn').classList.toggle('on', state.showDone);
  let html = '';

  if (v.type === 'project') {
    const path = v.path;
    if (path !== INBOX && !ws.projects.has(path) && !ws.folders.has(path)) { state.view = { type: 'project', path: INBOX }; return renderMain(); }
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')).split('/').join(' / ') : '';
    title.innerHTML = (parent ? `<span class="crumb">${esc(parent)}</span>` : '') + esc(projName(path));
    document.title = projName(path) + ' · Tasks';
    const doc = ws.doc(path);
    const notes = doc.preamble.filter((l, i) => !(i === 0 && /^#\s/.test(l))).join('\n').trim();
    if (notes) html += `<p class="preamble">${esc(notes)}</p>`;
    doc.sections.forEach((s, i) => {
      const key = `${path}::${i}`;
      const tasks = s.items.filter((t) => t.kind === 'task' && visible(t));
      const open = s.items.filter((t) => t.kind === 'task' && !t.done).length;
      html += `<section class="section" data-section="${i}">`;
      if (i > 0) html += `<div class="section-head"><span class="title">${esc(s.name)}</span><span class="count">${open || ''}</span><button class="icon" data-action="section-menu" aria-label="Section options">${I.more}</button></div>`;
      html += `<ul class="tasks">${tasks.map((t) => taskRow(t, path)).join('')}</ul>`;
      html += state.inlineAdd === key ? inlineAddForm(key) : `<button class="add-task" data-action="add-inline" data-key="${esc(key)}">${I.plus}Add task</button>`;
      html += '</section>';
    });
    html += `<button class="add-section" data-action="add-section">Add section</button>`;
    const total = doc.sections.reduce((n, s) => n + s.items.filter((t) => t.kind === 'task').length, 0);
    if (!total && state.inlineAdd == null) html += emptyState(path === INBOX ? 'Your inbox is empty' : 'Nothing here yet', 'Tap + to add a task.');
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
  } else if (v.type === 'label') {
    title.textContent = '@' + v.name;
    document.title = v.name + ' · Tasks';
    const items = ws.everyTask().filter((x) => x.task.labels.includes(v.name) && visible(x.task));
    const byProject = new Map();
    for (const x of items) { if (!byProject.has(x.project)) byProject.set(x.project, []); byProject.get(x.project).push(x); }
    for (const [p, list] of byProject) {
      list.sort((a, b) => compareTasks(a.task, b.task));
      html += `<section class="section"><div class="section-head"><span class="title">${esc(projName(p))}</span><span class="count">${list.length}</span></div>
        <ul class="tasks">${list.map((x) => taskRow(x.task, x.project, { sectionName: x.section.name })).join('')}</ul></section>`;
    }
    if (!items.length) html += emptyState('No tasks with this label', '');
  }

  // Keep focus and text in an open inline form across re-renders.
  const active = document.activeElement;
  const keep = active && active.form && active.form.classList.contains('inline-add') ? { key: active.form.dataset.key, value: active.value } : null;
  content.innerHTML = html;
  const form = content.querySelector('.inline-add');
  if (form) {
    if (keep && keep.key === form.dataset.key) form.q.value = keep.value;
    form.q.focus();
    updateInlineChips(form);
  }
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

async function deleteTask(id, project) {
  const hit = ws.locate(id);
  if (!hit) return;
  if (!(await confirmAsk({ title: 'Delete task?', text: `<b>${esc(hit.task.title)}</b> will be removed from its file.` }))) return;
  closeDialog();
  write(() => ws.deleteTask(project, id));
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

function openTask(id) {
  const hit = ws.locate(id);
  if (!hit) return;
  const { task, project, section } = hit;
  let priority = task.priority;
  openDialog(`<form class="dlg">
    <div class="dlg-head">
      <button type="button" class="icon" data-act="up" title="Move up" aria-label="Move up">${I.up}</button>
      <button type="button" class="icon" data-act="down" title="Move down" aria-label="Move down">${I.down}</button>
      <h2></h2>
      <button type="button" class="icon" data-act="close" aria-label="Close">${I.close}</button>
    </div>
    <div class="dlg-body">
      <input class="title-input" name="title" value="${esc(task.title)}" aria-label="Task name" required>
      <label class="field"><span>Description</span><textarea name="description" placeholder="Notes, links, checklists… (Markdown)">${esc(task.description)}</textarea></label>
      <div class="field"><span>Priority</span><div class="prio-pick">${[1, 2, 3, 4].map((p) => `<button type="button" data-p="${p}" class="${p === priority ? 'sel' : ''}">${I.flag}P${p}</button>`).join('')}</div></div>
      <div class="row">
        <label class="field"><span>Date</span><input type="date" name="due" value="${esc(task.due || '')}"></label>
        <label class="field"><span>Labels</span><input name="labels" value="${esc(task.labels.join(', '))}" placeholder="e.g. errands, phone" list="labelList" autocomplete="off"></label>
      </div>
      <datalist id="labelList">${ws.labels().map((l) => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="row">
        <label class="field"><span>Project</span><select name="project">${projectOptions(project)}</select></label>
        <label class="field"><span>Section</span><select name="section">${sectionOptions(project, section.name)}</select></label>
      </div>
      <label class="field" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="done" ${task.done ? 'checked' : ''} style="width:auto">Completed</label>
    </div>
    <div class="dlg-foot"><button type="button" class="btn danger" data-act="delete">Delete</button><span class="spacer"></span><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
  </form>`);
  const f = dlg.querySelector('form');
  f.project.onchange = () => { f.section.innerHTML = sectionOptions(f.project.value, ''); };
  f.onclick = (e) => {
    const p = e.target.closest('[data-p]');
    if (p) { priority = Number(p.dataset.p); f.querySelectorAll('[data-p]').forEach((b) => b.classList.toggle('sel', b === p)); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeDialog();
    if (act === 'delete') deleteTask(id, project);
    if (act === 'up' || act === 'down') write(() => ws.reorderTask(project, id, act === 'up' ? -1 : 1));
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const changes = {
      title: f.title.value.trim() || task.title,
      description: f.description.value.replace(/\s+$/, ''),
      priority,
      due: f.due.value || null,
      labels: f.labels.value.split(/[,\s]+/).map((l) => l.replace(/^@/, '').trim()).filter(Boolean),
      done: f.done.checked,
    };
    const toProject = f.project.value;
    const toSection = f.section.value || null;
    closeDialog();
    write(async () => {
      await ws.updateTask(project, id, changes);
      if (toProject !== project || toSection !== (section.name || null)) await ws.moveTask(project, id, toProject, toSection);
    });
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
  write(() => ws.addTask(target, { title: parsed.title, priority: parsed.priority, labels: parsed.labels, due: parsed.due }, section));
}

function quickAdd() {
  const v = state.view;
  const defProject = v.type === 'project' ? v.path : INBOX;
  openDialog(`<form class="dlg">
    <div class="dlg-head"><h2>Add task</h2><button type="button" class="icon" data-act="close" aria-label="Close">${I.close}</button></div>
    <div class="dlg-body">
      <input class="title-input" name="q" placeholder="e.g. Call mum tomorrow p1 @phone" autocomplete="off" enterkeyhint="done">
      <div class="chips"></div>
      <label class="field"><span>Description</span><textarea name="description" style="min-height:60px" placeholder="Optional"></textarea></label>
      <div class="row">
        <label class="field"><span>Project</span><select name="project">${projectOptions(defProject)}</select></label>
        <label class="field"><span>Section</span><select name="section">${sectionOptions(defProject, '')}</select></label>
      </div>
      <div class="note">Shortcuts: <code>p1</code>–<code>p4</code> priority, <code>@label</code>, <code>#Project</code>, and <code>today</code>, <code>tomorrow</code>, <code>friday</code>, <code>next week</code> or <code>2026-12-24</code> for a date.</div>
    </div>
    <div class="dlg-foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" disabled>Add task</button></div>
  </form>`);
  const f = dlg.querySelector('form');
  f.q.focus();
  f.project.onchange = () => { f.section.innerHTML = sectionOptions(f.project.value, ''); };
  f.q.oninput = () => {
    const p = parseQuickAdd(f.q.value);
    if (v.type === 'today' && !p.due) p.due = today();
    f.querySelector('.chips').innerHTML = chipsFor(p);
    f.querySelector('.btn.primary').disabled = !p.title;
    const rp = resolveProject(p.project);
    if (rp && f.project.value !== rp) { f.project.value = rp; f.section.innerHTML = sectionOptions(rp, ''); }
  };
  f.onclick = (e) => { if (e.target.closest('[data-act="close"]')) closeDialog(); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const p = parseQuickAdd(f.q.value);
    if (!p.title) return;
    if (v.type === 'today' && !p.due) p.due = today();
    const project = f.project.value;
    const section = f.section.value || null;
    const description = f.description.value.replace(/\s+$/, '');
    closeDialog();
    write(() => ws.addTask(project, { title: p.title, priority: p.priority, labels: p.labels, due: p.due, description }, section));
    toast(`Added to ${projName(project)}`);
  };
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

function viewMenu(anchor) {
  const v = state.view;
  const items = [];
  if (v.type === 'project') {
    items.push({ label: 'Add section', icon: I.plus, action: addSection });
    if (v.path !== INBOX) {
      items.push(
        { label: 'Add sub-project', icon: I.folder, action: () => newProject(v.path) },
        { label: 'Rename project', icon: I.edit, action: renameProject },
        { label: 'Move project', icon: I.folder, action: moveProject },
        '-',
        { label: 'Delete project', icon: I.trash, danger: true, action: deleteProject },
      );
    }
  }
  items.push({ label: state.showDone ? 'Hide completed' : 'Show completed', icon: I.done, action: toggleShowDone });
  showMenu(anchor, items);
}

async function addSection() {
  const res = await ask({ title: 'Add section', label: 'Section name', ok: 'Add' });
  if (res?.value) write(() => ws.addSection(state.view.path, res.value));
}

async function renameProject() {
  const path = state.view.path;
  const res = await ask({ title: 'Rename project', label: 'Name', value: projName(path) });
  if (!res?.value) return;
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) + '/' : '';
  let np;
  await write(async () => { np = await ws.moveProject(path, parent + res.value); });
  if (np) setView({ type: 'project', path: np });
}

async function moveProject() {
  const path = state.view.path;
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
    let np;
    await write(async () => { np = await ws.moveProject(path, (par ? par + '/' : '') + projName(path)); });
    if (np) setView({ type: 'project', path: np });
  };
}

async function deleteProject() {
  const path = state.view.path;
  const subs = allProjectPaths().filter((p) => p.startsWith(path + '/')).length;
  const ok = await confirmAsk({
    title: 'Delete project?',
    text: `<b>${esc(projName(path))}</b>${subs ? ` and its ${subs} sub-project${subs > 1 ? 's' : ''}` : ''} will be deleted with all tasks. On GitHub you can still recover it from the history.`,
  });
  if (!ok) return;
  await write(() => ws.deleteProject(path));
  setView({ type: 'project', path: INBOX });
}

function sectionMenu(anchor, idx) {
  const path = state.view.path;
  const name = ws.doc(path).sections[idx].name;
  showMenu(anchor, [
    { label: 'Rename section', icon: I.edit, action: async () => {
      const res = await ask({ title: 'Rename section', label: 'Name', value: name });
      if (res?.value) write(() => ws.renameSection(path, name, res.value));
    } },
    { label: 'Delete section', icon: I.trash, danger: true, action: async () => {
      const ok = await confirmAsk({ title: 'Delete section?', text: `The section <b>${esc(name)}</b> will be removed. Its tasks move to the top of the project.`, ok: 'Delete section' });
      if (ok) write(() => ws.deleteSection(path, name));
    } },
  ]);
}

function toggleShowDone() {
  state.showDone = !state.showDone;
  render();
}

// ---------------------------------------------------------------- settings
function settings() {
  const draft = spaces.map((s) => ({ ...s }));
  const card = (s, i) => s.type === 'local'
    ? `<div class="space-card"><h3>${esc(s.name)} <button type="button" class="btn danger" data-remove="${i}">Remove</button></h3><small style="color:var(--faint)">Sample data saved in this browser only. Remove it once your own spaces are set up.</small></div>`
    : `<div class="space-card" data-i="${i}">
      <h3><span>${esc(s.name || 'New space')}</span><button type="button" class="btn danger" data-remove="${i}">Remove</button></h3>
      <div class="row">
        <label class="field"><span>Name</span><input data-k="name" value="${esc(s.name)}" placeholder="Home"></label>
        <label class="field"><span>Folder in repo</span><input data-k="root" value="${esc(s.root)}" placeholder="home"></label>
      </div>
      <div class="row">
        <label class="field"><span>GitHub owner</span><input data-k="owner" value="${esc(s.owner)}" placeholder="your-username" autocapitalize="off" autocorrect="off"></label>
        <label class="field"><span>Repository</span><input data-k="repo" value="${esc(s.repo)}" placeholder="tasks" autocapitalize="off" autocorrect="off"></label>
        <label class="field" style="max-width:120px"><span>Branch</span><input data-k="branch" value="${esc(s.branch || 'main')}" autocapitalize="off"></label>
      </div>
      <label class="field"><span>Access token</span><input data-k="token" type="password" value="${esc(s.token)}" placeholder="github_pat_…" autocomplete="off"><small>Fine-grained token with <b>Contents: read and write</b> on this repository only. It stays on this device.</small></label>
      <button type="button" class="btn" data-test="${i}">Test connection</button> <span class="test-result" style="font-size:13px"></span>
    </div>`;
  const draw = () => openDialog(`<form class="dlg">
    <div class="dlg-head"><h2>Settings</h2><button type="button" class="icon" data-act="close" aria-label="Close">${I.close}</button></div>
    <div class="dlg-body">
      <div class="note">Each <b>space</b> (for example Home and Work) is a folder of Markdown files in a private GitHub repository. Projects are folders, each with a <code>tasks.md</code> file you can also edit by hand. Use separate repositories if you want work and home fully apart.</div>
      ${draft.map(card).join('')}
      <button type="button" class="btn" data-act="add">+ Add GitHub space</button>
    </div>
    <div class="dlg-foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
  </form>`);
  const readInputs = () => dlg.querySelectorAll('.space-card[data-i]').forEach((c) => {
    const s = draft[Number(c.dataset.i)];
    c.querySelectorAll('[data-k]').forEach((inp) => { s[inp.dataset.k] = inp.value.trim(); });
  });
  const wire = () => {
    const f = dlg.querySelector('form');
    f.onclick = async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') return closeDialog();
      if (act === 'add') {
        readInputs();
        const prev = draft.find((s) => s.type === 'github');
        const isFirst = !prev;
        draft.push({ id: 's' + Date.now().toString(36), type: 'github', name: isFirst ? 'Home' : 'Work', owner: prev?.owner || '', repo: prev?.repo || 'tasks', branch: 'main', root: isFirst ? 'home' : 'work', token: prev?.token || '' });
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
      if (bad) return toast('Each GitHub space needs a name, owner, repository and token');
      if (!draft.length) return toast('Keep at least one space');
      for (const s of draft) {
        const old = spaces.find((o) => o.id === s.id);
        if (old && JSON.stringify(old) !== JSON.stringify(s)) workspaces.delete(s.id);
      }
      spaces = draft;
      LS.set('todo.spaces', JSON.stringify(spaces));
      if (!spaces.find((s) => s.id === state.spaceId)) state.spaceId = spaces[0].id;
      closeDialog();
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
  if (e.target.closest('[data-action="new-project"]')) return newProject();
  const b = e.target.closest('.nav-item');
  if (!b) return;
  if (b.dataset.project) setView({ type: 'project', path: b.dataset.project });
  else if (b.dataset.view) setView({ type: b.dataset.view });
  else if (b.dataset.label) setView({ type: 'label', name: b.dataset.label });
};

$('#content').addEventListener('click', (e) => {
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
  else if (act === 'section-menu') sectionMenu(actEl, Number(actEl.closest('[data-section]').dataset.section));
});
$('#content').addEventListener('input', (e) => { if (e.target.form?.classList.contains('inline-add')) updateInlineChips(e.target.form); });
$('#content').addEventListener('submit', (e) => { if (e.target.classList.contains('inline-add')) { e.preventDefault(); submitInline(e.target); } });
$('#content').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.form?.classList.contains('inline-add')) { state.inlineAdd = null; renderMain(); } });

$('#fab').onclick = quickAdd;
$('#menuBtn').onclick = () => document.body.classList.add('drawer');
$('#scrim').onclick = () => document.body.classList.remove('drawer');
$('#settingsBtn').onclick = () => { document.body.classList.remove('drawer'); settings(); };
$('#syncBtn').onclick = () => sync();
$('#doneBtn').onclick = toggleShowDone;
$('#viewMenuBtn').onclick = (e) => viewMenu(e.currentTarget);

document.addEventListener('keydown', (e) => {
  if (dlg.open || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.key === 'q' || e.key === 'a') { e.preventDefault(); quickAdd(); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync({ quiet: true }); });
setInterval(() => { if (document.visibilityState === 'visible') sync({ quiet: true }); }, 120000);

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

render();
sync({ quiet: true }).then(() => {
  if (spaces.length === 1 && spaces[0].type === 'local' && !LS.get('todo.welcomed')) {
    LS.set('todo.welcomed', '1');
    toast('This is sample data. Open Settings to connect your GitHub repository.', { label: 'Settings', run: settings });
  }
});
