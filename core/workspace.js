// A "space" (Home, Work, ...) = a folder tree of projects. Each project is a
// folder holding a tasks.md file; nested folders are nested projects.
// This module holds all task logic so other tools can reuse it.
//
// Every change is recorded as a small operation ("add task", "update task
// with this title", ...), applied to the local copy straight away and kept in
// a queue (saved in the cache, so it survives closing the app). flush() sends
// the queue to the store. Each operation is replayed onto the latest version
// of the file, so edits made offline, or on another device in the meantime,
// are merged instead of one side overwriting the other.

import { parseFile, serializeFile, newProjectFile, findTask, makeTask, allTasks, sectionTasks, setProjectDescription, frontMatterFields, setFrontMatterFields } from './format.js';

import { BRIEFS, ARCHIVE, isBriefs, briefFromPath, byNewest } from './briefs.js';
import { SETTINGS_FILE, parseSettings, serializeSettings, projectStaleness } from './staleness.js';
import { ORDER_FILE, parseOrder, orderChildren, serializeOrder, moveInOrder, setChildren } from './order.js';

export const TASKS_FILE = 'tasks.md';
export const INBOX = 'Inbox';

// The Bin: deleted things are moved here instead of being removed.
//   Bin/tasks.md            deleted tasks. Each "## Project/Path > Section"
//                           heading says where its tasks came from; each task
//                           carries deleted:YYYY-MM-DD.
//   Bin/<Project/Path>/     a deleted project folder, as it was. Its tasks.md
//                           front matter has "deleted:" and "from:" (the path
//                           to restore it to).
export const BIN = 'Bin';
export const isBin = (p) => p === BIN || p.startsWith(BIN + '/');
const BIN_TEXT = '# Bin\n\nDeleted items. Each heading says where its tasks came from.\n';
const binSection = (project, section) => (section ? `${project} > ${section}` : project);
export const binOrigin = (heading) => {
  const [project, ...rest] = String(heading || INBOX).split(' > ');
  return { project: project || INBOX, section: rest.join(' > ') || null };
};

const fileOf = (project) => `${project}/${TASKS_FILE}`;
const cleanName = (name) => String(name).replace(/[\/\\:*?"<>|#]+/g, '-').replace(/\s+/g, ' ').trim();
const defaultText = (project) => (project === INBOX ? '# Inbox\n' : project === BIN ? BIN_TEXT : newProjectFile(project.split('/').pop()));
const TASK_FIELDS = ['title', 'done', 'priority', 'urgency', 'labels', 'due', 'description', 'created', 'modified', 'deleted', 'subtasks'];
/** Today's date (local time) for the created:/modified: stamps. */
const stamp = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const pickFields = (t) => Object.fromEntries(TASK_FIELDS.filter((k) => t[k] !== undefined).map((k) => [k, k === 'subtasks' ? clone(t[k]) : Array.isArray(t[k]) ? [...t[k]] : t[k]]));

/** A network problem (worth retrying later) rather than a real error. */
export const isNetworkError = (e) => !e.conflict && (!e.status || e.status >= 500 || e.status === 408 || e.status === 429);

// ---------- operations (pure: they only touch the doc they're given) ----------

function sectionOf(doc, name, create = true) {
  if (!name) return doc.sections[0];
  let s = doc.sections.find((x) => x.name === name);
  if (!s && create) { s = { name, items: [] }; doc.sections.push(s); }
  return s;
}

/** How to find a task again in a fresh copy of its file. */
// Tasks (subtasks included) are matched by section, title and which of the
// same-titled tasks of that section it is, in document order.
function matchOf(doc, task, section) {
  const same = sectionTasks(section).filter((x) => x.task.title === task.title).map((x) => x.task);
  return { title: task.title, section: section.name || null, nth: Math.max(0, same.indexOf(task)) };
}

function findByMatch(doc, m) {
  const s = doc.sections.find((x) => (x.name || null) === m.section);
  let task = null;
  if (s) { const same = sectionTasks(s).filter((x) => x.task.title === m.title); task = (same[m.nth] || same[0])?.task; }
  if (!task) task = allTasks(doc).find((x) => x.task.title === m.title)?.task;
  return task ? findTask(doc, task.id) : null;
}

const isInside = (task, maybeChild) => (task.subtasks || []).some((t) => t === maybeChild || isInside(t, maybeChild));

/**
 * Apply one operation to a doc. With liveId the task is found by its id
 * (the local copy); otherwise by its title and position (a fresh copy).
 * Returns the affected task, or null if the task no longer exists.
 */
export function applyOp(doc, op, liveId = null) {
  const find = () => (liveId ? findTask(doc, liveId) : null) || (op.match ? findByMatch(doc, op.match) : null);
  switch (op.kind) {
    case 'add': {
      const task = makeTask({ ...clone(op.fields), ...(liveId ? { id: liveId } : {}) });
      const parent = op.parent ? findByMatch(doc, op.parent) : null;
      const list = parent ? parent.task.subtasks : sectionOf(doc, op.section).items;
      if (op.top) list.unshift(task); else list.push(task);
      return task;
    }
    case 'update': {
      const hit = find();
      if (!hit) return null;
      Object.assign(hit.task, op.changes);
      return hit.task;
    }
    case 'delete': {
      const hit = find();
      if (hit) hit.list.splice(hit.index, 1);
      return null;
    }
    case 'moveWithin': {
      const hit = find();
      if (!hit) return null;
      hit.list.splice(hit.index, 1);
      if (op.modified) hit.task.modified = op.modified;
      const items = sectionOf(doc, op.section).items;
      if (op.top) items.unshift(hit.task); else items.push(hit.task);
      return hit.task;
    }
    case 'reorder': {
      const hit = find();
      if (!hit) return null;
      const items = hit.list;
      let j = hit.index;
      do { j += op.delta; } while (j >= 0 && j < items.length && items[j].kind !== 'task');
      if (j < 0 || j >= items.length) return hit.task;
      items.splice(hit.index, 1);
      items.splice(j, 0, hit.task);
      return hit.task;
    }
    case 'place': {
      // Put a task just before another one, or at the end of a section or of
      // a parent task's subtasks.
      const hit = find();
      if (!hit) return null;
      const parent = op.parent ? findByMatch(doc, op.parent) : null;
      if (op.parent && (!parent || parent.task === hit.task || isInside(hit.task, parent.task))) return hit.task;
      hit.list.splice(hit.index, 1);
      const target = parent ? parent.task.subtasks : sectionOf(doc, op.section).items;
      const anchor = op.before ? findByMatch(doc, op.before) : null;
      if (anchor && anchor.list === target) target.splice(anchor.index, 0, hit.task);
      else target.push(hit.task);
      return hit.task;
    }
    case 'addSection': sectionOf(doc, op.name); return null;
    case 'renameSection': {
      const s = sectionOf(doc, op.from, false);
      if (s && !doc.sections.some((x) => x.name === op.to)) s.name = op.to;
      return null;
    }
    case 'deleteSection': {
      const i = doc.sections.findIndex((s) => s.name === op.name);
      if (i <= 0) return null;
      const [s] = doc.sections.splice(i, 1);
      if (!op.deleteTasks) doc.sections[0].items.push(...s.items);
      return null;
    }
    case 'projectDescription': setProjectDescription(doc, op.text); return null;
    case 'projectMeta': setFrontMatterFields(doc, op.fields); return null;
    case 'sectionDescription': {
      const s = sectionOf(doc, op.name, false);
      if (s && s.name) s.description = String(op.text || '').trim();
      return null;
    }
    case 'createProject': return null; // the file is created by the write itself
    default: return null;
  }
}

function describe(ops) {
  if (ops.length > 1) {
    // Name deletions, so checks on the repo can tell them from lost tasks.
    const dels = ops.filter((o) => o.kind === 'delete' || o.kind === 'deleteSection').map((o) => describe([o]));
    return `Update ${ops[0].project} (${ops.length} changes)` + (dels.length ? `: ${dels.join('; ')}` : '');
  }
  const op = ops[0];
  const t = op.fields?.title || op.changes?.title || op.match?.title || '';
  switch (op.kind) {
    case 'add': return op.project === BIN ? `Move to Bin: ${t}` : op.fields?.restored ? `Restore task: ${t}` : `Add task: ${t}`;
    case 'update': return `${op.changes.done === true ? 'Complete' : op.changes.done === false && Object.keys(op.changes).length === 1 ? 'Reopen' : 'Edit'} task: ${t}`;
    case 'delete': return op.project === BIN ? `Restore from Bin: ${t}` : `Delete task: ${t}`;
    case 'moveWithin': return `Move task: ${t}`;
    case 'reorder': case 'place': return `Reorder tasks: ${t}`;
    case 'addSection': return `Add section: ${op.name}`;
    case 'renameSection': return `Rename section: ${op.to}`;
    case 'deleteSection': return `Delete section: ${op.name}`;
    case 'createProject': return `Add project: ${op.project}`;
    case 'projectDescription': return `Edit description: ${op.project}`;
    case 'projectMeta': return op.fields.track_staleness === null ? `Stop tracking staleness: ${op.project}`
      : op.fields.track_staleness ? `Track staleness: ${op.project}` : `Mark project reviewed: ${op.project}`;
    case 'sectionDescription': return `Edit description: ${op.name}`;
    default: return `Update ${op.project}`;
  }
}

export class Workspace {
  /**
   * store: GitHubStore | LocalStore
   * cache: optional { get(key) -> string|null, set(key, string) } for offline use
   */
  constructor(store, cache = null) {
    this.store = store;
    this.cache = cache;
    this.projects = new Map(); // path -> { sha, base (text on the server, or null), doc (local view) }
    this.folders = new Set();  // every folder path seen (projects may lack a file)
    this.briefs = [];          // assistant briefs, newest first (see briefs.js)
    this.settings = { sha: null, text: null }; // settings.md (see staleness.js)
    this.briefTexts = new Map(); // path -> { sha, text } of briefs read so far
    this.order = { sha: null, text: null }; // project-order.md (see order.js)
    this.pending = [];         // operations not yet saved to the store
    this.offline = false;      // the last attempt to save failed for lack of a connection
    this._flushing = null;
    this.loadFromCache();
  }

  // ---------- local cache ----------

  loadFromCache() {
    if (!this.cache) return;
    try {
      this.pending = JSON.parse(this.cache.get('pending') || '[]');
      const snap = JSON.parse(this.cache.get('snapshot') || 'null');
      if (snap) {
        // Older caches stored the file as "text".
        for (const [path, f] of Object.entries(snap.files)) this.projects.set(path, { sha: f.sha, base: f.base ?? f.text ?? null, doc: null });
        for (const f of snap.folders || []) this.folders.add(f);
        if (snap.order) this.order = snap.order;
        if (snap.settings) this.settings = snap.settings;
        if (snap.briefs) this.briefs = snap.briefs;
        for (const [p, t] of Object.entries(snap.briefTexts || {})) this.briefTexts.set(p, t);
      }
      for (const op of this.pending) if (!this.projects.has(op.project)) this.projects.set(op.project, { sha: null, base: null, doc: null });
      for (const p of this.projects.keys()) this.rebuild(p);
    } catch { this.pending = []; }
  }

  saveToCache() {
    if (!this.cache) return;
    const files = {};
    for (const [path, p] of this.projects) files[path] = { sha: p.sha, base: p.base };
    try {
      // Keep the text of the newest briefs, so they can be read offline.
      const keep = new Set(this.briefs.slice(0, 10).map((b) => b.path));
      const briefTexts = Object.fromEntries([...this.briefTexts].filter(([p]) => keep.has(p)));
      this.cache.set('snapshot', JSON.stringify({ files, folders: [...this.folders], order: this.order, settings: this.settings, briefs: this.briefs, briefTexts }));
      this.cache.set('pending', JSON.stringify(this.pending));
    } catch { /* storage full or blocked */ }
  }

  /** Recompute a project's local view: server copy + queued operations. */
  rebuild(project) {
    const e = this.projects.get(project);
    if (!e) return;
    const doc = parseFile(e.base ?? defaultText(project));
    for (const op of this.pending) if (op.project === project) applyOp(doc, op);
    e.doc = doc;
  }

  // ---------- syncing ----------

  /** Save queued changes, then pull the latest state (only changed files are downloaded). */
  async sync() {
    await this.flush();
    if (this.pending.length) return; // offline: keep showing the local copy
    const list = await this.store.listFiles();
    const next = new Map();
    const folders = new Set();
    const of = list.find((f) => f.path === ORDER_FILE);
    if (!of) this.order = { sha: null, text: null };
    else if (of.sha !== this.order.sha) this.order = { sha: of.sha, text: await this.store.readFile(of.path, of.sha) };
    const sf = list.find((f) => f.path === SETTINGS_FILE);
    if (!sf) this.settings = { sha: null, text: null };
    else if (sf.sha !== this.settings.sha) this.settings = { sha: sf.sha, text: await this.store.readFile(sf.path, sf.sha) };
    const briefs = list.map((f) => briefFromPath(f.path, f.sha)).filter(Boolean).sort(byNewest);
    const latest = briefs.find((b) => !b.archived);
    if (latest) await this.readBrief(latest);
    this.briefs = briefs;
    await Promise.all(list.map(async (f) => {
      const parts = f.path.split('/');
      if (isBriefs(f.path)) return;
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      if (parts[parts.length - 1] !== TASKS_FILE || parts.length < 2) return;
      const project = parts.slice(0, -1).join('/');
      const cur = this.projects.get(project);
      if (cur && cur.sha === f.sha && cur.doc) { next.set(project, cur); return; }
      const base = await this.store.readFile(f.path, f.sha);
      next.set(project, { sha: f.sha, base, doc: parseFile(base) });
    }));
    // Something queued while we were downloading: keep it on top.
    for (const op of this.pending) {
      if (!next.has(op.project)) next.set(op.project, this.projects.get(op.project) || { sha: null, base: null, doc: null });
    }
    this.projects = next;
    this.folders = folders;
    for (const op of this.pending) { this.addFolders(op.project); this.rebuild(op.project); }
    this.offline = false;
    this.saveToCache();
  }

  /**
   * Send queued operations to the store. Resolves when the queue is empty or
   * the connection is gone (this.offline is then true). Rejects on other errors.
   */
  flush() {
    if (!this._flushing) this._flushing = this._flush().finally(() => { this._flushing = null; });
    return this._flushing;
  }

  async _flush() {
    while (this.pending.length) {
      const project = this.pending[0].project;
      const batch = [];
      for (const op of this.pending) { if (op.project !== project) break; batch.push(op); }
      let changedUnderUs = false;
      for (let attempt = 0; ; attempt++) {
        const e = this.projects.get(project) || { sha: null, base: null, doc: null };
        const doc = parseFile(e.base ?? defaultText(project));
        for (const op of batch) applyOp(doc, op);
        const text = serializeFile(doc);
        try {
          const sha = e.sha && text === e.base ? e.sha : await this.store.writeFile(fileOf(project), text, e.sha || null, describe(batch));
          this.pending.splice(0, batch.length);
          const cur = this.projects.get(project) || e;
          cur.sha = sha;
          cur.base = text;
          this.projects.set(project, cur);
          if (changedUnderUs || !cur.doc) this.rebuild(project);
          this.offline = false;
          this.saveToCache();
          break;
        } catch (err) {
          if (err.conflict && attempt < 4) {
            // The file changed elsewhere: fetch it and replay our changes on top.
            try { await this.refetch(project); } catch (e2) {
              if (isNetworkError(e2)) { this.offline = true; this.saveToCache(); return; }
              throw e2;
            }
            changedUnderUs = true;
            continue;
          }
          if (isNetworkError(err)) { this.offline = true; this.saveToCache(); return; }
          throw err;
        }
      }
    }
  }

  async refetch(project) {
    const list = await this.store.listFiles();
    const f = list.find((x) => x.path === fileOf(project));
    const e = this.projects.get(project) || { doc: null };
    e.sha = f ? f.sha : null;
    e.base = f ? await this.store.readFile(f.path, f.sha) : null;
    this.projects.set(project, e);
  }

  /** Drop every queued change (for a change the store keeps refusing). */
  discardPending() {
    const touched = new Set(this.pending.map((op) => op.project));
    this.pending = [];
    for (const p of touched) {
      const e = this.projects.get(p);
      if (e && e.base == null && !e.sha) this.projects.delete(p);
      else this.rebuild(p);
    }
    this.saveToCache();
  }

  // ---------- reading ----------

  /** Project tree: [{ path, name, children }], Inbox excluded, sorted by name. */
  tree() {
    const paths = new Set([...this.folders, ...this.projects.keys()]);
    paths.delete(INBOX);
    for (const p of [...paths]) if (isBin(p) || isBriefs(p)) paths.delete(p);
    const nodes = new Map();
    const roots = [];
    for (const p of [...paths].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))) {
      if (p === INBOX || p.startsWith(INBOX + '/') || p.split('/').some((s) => s.startsWith('.'))) continue;
      const node = { path: p, name: p.split('/').pop(), children: [] };
      nodes.set(p, node);
      const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : null;
      (parent && nodes.get(parent) ? nodes.get(parent).children : roots).push(node);
    }
    // Custom order from project-order.md, then by name.
    const map = parseOrder(this.order.text);
    const sort = (list, parent) => {
      const names = orderChildren(map, parent, list.map((n) => n.name));
      list.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
      for (const n of list) sort(n.children, n.path);
    };
    sort(roots, '');
    return roots;
  }

  /** Every project path in the sidebar tree. */
  projectPaths() {
    const out = [];
    const walk = (nodes) => nodes.forEach((n) => { out.push(n.path); walk(n.children); });
    walk(this.tree());
    return out;
  }

  doc(project) {
    return this.projects.get(project)?.doc || parseFile(defaultText(project));
  }

  /** Every task in the space: [{ task, section, project }] */
  everyTask() {
    const res = [];
    for (const [project, p] of this.projects) if (p.doc && !isBin(project)) for (const t of allTasks(p.doc)) res.push({ ...t, project });
    return res;
  }

  labels() {
    const s = new Set();
    for (const { task } of this.everyTask()) task.labels.forEach((l) => s.add(l));
    return [...s].sort((a, b) => a.localeCompare(b));
  }

  locate(taskId) {
    for (const [project, p] of this.projects) {
      const hit = p.doc && findTask(p.doc, taskId);
      if (hit) return { project, ...hit };
    }
    return null;
  }

  // ---------- writing ----------

  addFolders(project) {
    const parts = project.split('/');
    for (let i = 1; i <= parts.length; i++) this.folders.add(parts.slice(0, i).join('/'));
  }

  /** Apply an operation locally, queue it, and try to save. */
  async run(op, liveId = null) {
    if (!this.projects.has(op.project)) this.projects.set(op.project, { sha: null, base: null, doc: parseFile(defaultText(op.project)) });
    const e = this.projects.get(op.project);
    if (!e.doc) this.rebuild(op.project);
    const result = applyOp(e.doc, op, liveId);
    this.pending.push(op);
    this.addFolders(op.project);
    this.saveToCache();
    await this.flush();
    return result;
  }

  liveHit(project, id) {
    const hit = findTask(this.doc(project), id);
    if (!hit) throw new Error('Task not found, the list may have changed. Try again.');
    return hit;
  }

  /** Add a task, or with parentId a subtask of that task. */
  addTask(project, fields, sectionName = null, parentId = null) {
    const id = fields.id || makeTask().id;
    const today = stamp();
    const parent = parentId ? this.liveHit(project, parentId) : null;
    return this.run({ kind: 'add', project, section: parent ? parent.section.name || null : sectionName || null,
      ...(parent ? { parent: matchOf(this.doc(project), parent.task, parent.section) } : {}),
      fields: pickFields(makeTask({ created: today, modified: today, ...fields })) }, id);
  }

  updateTask(project, id, changes) {
    const hit = this.liveHit(project, id);
    const c = pickFields(changes);
    delete c.created; // set once, when the task is added
    delete c.subtasks; // subtasks change through their own operations
    c.modified = stamp();
    return this.run({ kind: 'update', project, match: matchOf(this.doc(project), hit.task, hit.section), changes: c }, id);
  }

  /** Apply several operations locally, then save them (consecutive ones per file go in one commit). */
  async runMany(list) {
    let result = null;
    for (const [op, liveId] of list) {
      if (!this.projects.has(op.project)) this.projects.set(op.project, { sha: null, base: null, doc: parseFile(defaultText(op.project)) });
      const e = this.projects.get(op.project);
      if (!e.doc) this.rebuild(op.project);
      result = applyOp(e.doc, op, liveId) || result;
      this.pending.push(op);
      this.addFolders(op.project);
    }
    this.saveToCache();
    await this.flush();
    return result;
  }

  /** "Delete" = move to the Bin. */
  deleteTask(project, id) {
    return this.binTasks(project, [id]);
  }

  /** Move tasks of one project to the Bin. */
  binTasks(project, ids) {
    const doc = this.doc(project);
    const today = stamp();
    const dels = [], adds = [];
    for (const id of ids) {
      const hit = this.liveHit(project, id);
      dels.push([{ kind: 'delete', project, match: matchOf(doc, hit.task, hit.section) }, id]);
      adds.push([{ kind: 'add', project: BIN, section: binSection(project, hit.section.name), fields: { ...pickFields(hit.task), deleted: today } }, id]);
    }
    // Take them all out first (one commit), then add them to the Bin (one commit).
    return this.runMany([...dels, ...adds]);
  }

  /** Move every completed task of a project to the Bin. Returns how many. */
  async binCompleted(project) {
    // Completed tasks, with their subtasks; and completed subtasks of open tasks.
    const ids = [];
    const walk = (list) => { for (const t of list) { if (t.kind !== 'task') continue; if (t.done) ids.push(t.id); else walk(t.subtasks || []); } };
    for (const sec of this.doc(project).sections) walk(sec.items);
    if (ids.length) await this.binTasks(project, ids);
    return ids.length;
  }

  /** Put a task from the Bin back where it came from. */
  restoreTask(id) {
    const hit = this.liveHit(BIN, id);
    const { project, section } = binOrigin(hit.section.name);
    const fields = pickFields(hit.task);
    delete fields.deleted;
    return this.runMany([
      [{ kind: 'delete', project: BIN, match: matchOf(this.doc(BIN), hit.task, hit.section) }, id],
      [{ kind: 'add', project, section, fields }, id],
    ]);
  }

  /** What is in the Bin: tasks, and whole projects. Newest first. */
  binItems() {
    const items = [];
    for (const { task, section } of allTasks(this.doc(BIN))) {
      const o = binOrigin(section.name);
      items.push({ kind: 'task', id: task.id, task, from: o.project, section: o.section, deleted: task.deleted || '' });
    }
    for (const [path, p] of this.projects) {
      if (!path.startsWith(BIN + '/') || !p.doc) continue;
      const f = frontMatterFields(p.doc);
      if (!f.deleted && !f.from) continue;
      const count = [...this.projects].filter(([q, e]) => (q === path || q.startsWith(path + '/')) && e.doc)
        .reduce((n, [, e]) => n + allTasks(e.doc).length, 0);
      items.push({ kind: 'project', path, from: f.from || path.slice(BIN.length + 1), deleted: f.deleted || '', count });
    }
    return items.sort((a, b) => (a.deleted < b.deleted ? 1 : a.deleted > b.deleted ? -1 : 0));
  }

  /** Move a task to another project and/or section. */
  async moveTask(fromProject, id, toProject, toSection = null, { top = false } = {}) {
    const hit = this.liveHit(fromProject, id);
    const match = matchOf(this.doc(fromProject), hit.task, hit.section);
    if (fromProject === toProject) return this.run({ kind: 'moveWithin', project: fromProject, match, section: toSection || null, modified: stamp(), ...(top ? { top } : {}) }, id);
    const fields = { ...pickFields(hit.task), modified: stamp() };
    // Remove locally first so the id is free for the copy in the new project.
    const del = this.run({ kind: 'delete', project: fromProject, match }, id);
    const add = this.run({ kind: 'add', project: toProject, section: toSection || null, fields, ...(top ? { top } : {}) }, id);
    await Promise.all([del, add]);
    return this.locate(id)?.task || null;
  }

  reorderTask(project, id, delta) {
    const hit = this.liveHit(project, id);
    return this.run({ kind: 'reorder', project, match: matchOf(this.doc(project), hit.task, hit.section), delta }, id);
  }

  /**
   * Drag and drop: put a task in a section of its project (null = no
   * section), just before the task beforeId, or at the end if beforeId is null.
   */
  placeTask(project, id, section, beforeId = null, parentId = null) {
    const doc = this.doc(project);
    const hit = this.liveHit(project, id);
    const anchor = beforeId ? findTask(doc, beforeId) : null;
    const parent = parentId ? findTask(doc, parentId) : null;
    // Anchor and parent are looked up after the task is taken out, so the
    // moved task (and its subtasks) no longer count.
    const after = (t, sec) => {
      const same = sectionTasks(sec).filter((x) => x.task.title === t.title && x.task !== hit.task && !isInside(hit.task, x.task)).map((x) => x.task);
      return { title: t.title, section: sec.name || null, nth: Math.max(0, same.indexOf(t)) };
    };
    const op = { kind: 'place', project, match: matchOf(doc, hit.task, hit.section),
      section: parent ? parent.section.name || null : section || null,
      before: anchor ? after(anchor.task, anchor.section) : null,
      parent: parent ? after(parent.task, parent.section) : null };
    return this.run(op, id);
  }

  setProjectDescription(project, text) {
    return this.run({ kind: 'projectDescription', project, text });
  }

  setSectionDescription(project, name, text) {
    return this.run({ kind: 'sectionDescription', project, name, text });
  }

  addSection(project, name) {
    return this.run({ kind: 'addSection', project, name: cleanName(name) });
  }

  renameSection(project, oldName, newName) {
    return this.run({ kind: 'renameSection', project, from: oldName, to: cleanName(newName) });
  }

  /** Delete a section; its tasks go to the Bin (or, with keepTasks, to the top of the project). */
  deleteSection(project, name, keepTasks = false) {
    const sec = this.doc(project).sections.find((x) => x.name === name);
    if (!sec) return null;
    const tasks = sec.items.filter((t) => t.kind === 'task');
    if (keepTasks || !tasks.length) return this.run({ kind: 'deleteSection', project, name, deleteTasks: false });
    const today = stamp();
    return this.runMany([
      [{ kind: 'deleteSection', project, name, deleteTasks: true }],
      ...tasks.map((t) => [{ kind: 'add', project: BIN, section: binSection(project, name), fields: { ...pickFields(t), deleted: today } }, t.id]),
    ]);
  }

  /** Create a project (optionally inside parent). Works offline. Returns its path. */
  async addProject(name, parent = null) {
    name = cleanName(name);
    if (!name) throw new Error('Project name is empty');
    const path = parent ? `${parent}/${name}` : name;
    if (isBin(path)) throw new Error(`"${BIN}" is where deleted things go. Please pick another name.`);
    if (isBriefs(path)) throw new Error(`"${BRIEFS}" is where assistant briefs go. Please pick another name.`);
    if (this.projects.has(path)) return path;
    await this.run({ kind: 'createProject', project: path });
    return path;
  }

  /**
   * Create a project under parent ('' = top level) right before the sibling
   * named beforeName (null = last). Returns its path.
   */
  async addProjectAt(name, parent, beforeName = null) {
    name = cleanName(name);
    const path = parent ? `${parent}/${name}` : name;
    if (this.projects.has(path) || this.folders.has(path)) throw new Error(`There is already a project called ${name} there.`);
    await this.addProject(name, parent || null);
    await this.placeProject(path, parent || '', beforeName);
    return path;
  }

  /**
   * Copy a project with its sections, tasks and sub-projects. The copy is
   * called "<name> copy" (or "copy 2", ...) and goes right after the original.
   * One commit. Returns the copy's path.
   */
  async duplicateProject(path) {
    await this.needOnline();
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const name = path.split('/').pop();
    const taken = (n) => { const p = parent ? `${parent}/${n}` : n; return this.projects.has(p) || this.folders.has(p); };
    let copy = `${name} copy`;
    for (let n = 2; taken(copy); n++) copy = `${name} copy ${n}`;
    const newPath = parent ? `${parent}/${copy}` : copy;
    const files = await this.store.listFiles();
    const changes = [];
    for (const f of files.filter((x) => x.path.startsWith(path + '/'))) {
      let text = await this.store.readFile(f.path, f.sha);
      if (f.path === fileOf(path)) {
        const doc = parseFile(text);
        if (doc.preamble[0] === `# ${name}`) { doc.preamble[0] = `# ${copy}`; text = serializeFile(doc); }
      }
      changes.push({ path: newPath + f.path.slice(path.length), text });
    }
    if (!changes.length) changes.push({ path: fileOf(newPath), text: defaultText(newPath) });
    const paths = this.projectPaths();
    const inside = paths.filter((p) => p === path || p.startsWith(path + '/'));
    const allPaths = [...paths, ...inside.map((p) => newPath + p.slice(path.length))];
    // Copy the order of everything inside, then put the copy after the original.
    const map = setChildren(parseOrder(this.order.text), paths, parent, this.childOrder(parent));
    for (const [k, v] of [...map]) if (k === path || k.startsWith(path + '/')) map.set(newPath + k.slice(path.length), [...v]);
    const sibs = map.get(parent);
    sibs.splice(sibs.indexOf(name) + 1, 0, copy);
    changes.push({ path: ORDER_FILE, text: serializeOrder(map, allPaths) });
    await this.store.commit(changes, `Duplicate project: ${path} -> ${newPath}`);
    await this.sync();
    return newPath;
  }

  /** Moving, renaming and deleting projects need a connection (they touch many files). */
  async needOnline() {
    await this.flush();
    if (this.pending.length || this.offline) throw new Error('This needs a connection. Try again when you are back online.');
  }

  /** Rename or move a project folder (with everything inside it). Returns new path. */
  async moveProject(path, newPath) {
    newPath = newPath.split('/').map(cleanName).filter(Boolean).join('/');
    if (!newPath || newPath === path) return path;
    const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    // A rename keeps its place among its siblings; a move goes last.
    let before = null;
    if (parentOf(newPath) === parentOf(path)) {
      const sibs = orderChildren(parseOrder(this.order.text), parentOf(path), this.projectPaths().filter((p) => parentOf(p) === parentOf(path)).map((p) => p.split('/').pop()));
      before = sibs[sibs.indexOf(path.split('/').pop()) + 1] || null;
    }
    return this.placeProject(path, parentOf(newPath), before, newPath.split('/').pop());
  }

  /**
   * Drag and drop in the sidebar: put a project (with everything inside it)
   * under newParent ('' = top level), before the sibling named beforeName
   * (null = last), optionally renamed. One commit. Returns the new path.
   */
  async placeProject(path, newParent, beforeName = null, newName = null) {
    const name = cleanName(newName || path.split('/').pop());
    const newPath = newParent ? `${newParent}/${name}` : name;
    if (newParent === path || newParent.startsWith(path + '/')) throw new Error("A project can't go inside itself");
    if (isBin(newPath) || isBriefs(newPath) || newPath === INBOX) throw new Error(`"${newPath}" is reserved. Please pick another name.`);
    if (newPath !== path && (this.projects.has(newPath) || this.folders.has(newPath))) throw new Error(`There is already a project called ${name} there.`);
    await this.needOnline();
    const paths = this.projectPaths();
    const order = serializeOrder(moveInOrder(parseOrder(this.order.text), paths, path, newParent, beforeName, name),
      paths.map((p) => (p === path || p.startsWith(path + '/') ? newPath + p.slice(path.length) : p)));
    if (newPath === path) {
      if (order !== this.order.text) await this.store.commit([{ path: ORDER_FILE, text: order }], `Reorder projects: ${newParent || 'top level'}`);
      await this.sync();
      return path;
    }
    const files = await this.store.listFiles();
    const changes = files
      .filter((f) => f.path.startsWith(path + '/'))
      .map((f) => ({ path: newPath + f.path.slice(path.length), from: f.path }));
    changes.push({ path: ORDER_FILE, text: order });
    // Keep the "# Name" heading in the project's own file in step with its new name.
    const own = changes.find((c) => c.from === fileOf(path));
    const cur = this.projects.get(path);
    const oldName = path.split('/').pop();
    if (own && cur?.base && oldName !== name && cur.doc.preamble[0] === `# ${oldName}`) {
      const doc = parseFile(cur.base);
      doc.preamble[0] = `# ${name}`;
      changes.push({ path: fileOf(path), delete: true });
      delete own.from;
      own.text = serializeFile(doc);
    }
    await this.store.commit(changes, `Move project: ${path} -> ${newPath}`);
    await this.sync();
    return newPath;
  }

  /** Open-task counts per direct sub-project of `parent` (with their own sub-projects). */
  subProjectCounts(parent) {
    const counts = {};
    const pre = parent ? parent + '/' : '';
    for (const x of this.everyTask()) {
      if (x.task.done || !x.project.startsWith(pre) || x.project === INBOX) continue;
      const name = x.project.slice(pre.length).split('/')[0];
      const c = counts[name] ||= { p1: 0, p2: 0, p3: 0, u1: 0, u2: 0, u3: 0 };
      if (x.task.priority < 4) c['p' + x.task.priority]++;
      if (x.task.urgency && x.task.urgency < 4) c['u' + x.task.urgency]++;
    }
    return counts;
  }

  /** Current order of the direct sub-projects of `parent`. */
  childOrder(parent) {
    const pre = parent ? parent + '/' : '';
    const names = this.projectPaths().filter((p) => p.startsWith(pre) && !p.slice(pre.length).includes('/')).map((p) => p.slice(pre.length));
    return orderChildren(parseOrder(this.order.text), parent, names);
  }

  /** Put the direct sub-projects of `parent` in the order given by `names` (one commit). */
  async setChildOrder(parent, names, label = '') {
    await this.needOnline();
    const paths = this.projectPaths();
    const text = serializeOrder(setChildren(parseOrder(this.order.text), paths, parent, names), paths);
    if (text !== this.order.text) await this.store.commit([{ path: ORDER_FILE, text }], `Reorder projects: ${parent || 'top level'}${label ? ` (${label})` : ''}`);
    await this.sync();
  }

  // ---------- project staleness ----------

  /** Space settings (settings.md), with defaults. */
  settingsValues() { return parseSettings(this.settings.text); }

  async saveSettings(values) {
    await this.needOnline();
    const text = serializeSettings({ ...this.settingsValues(), ...values });
    if (text !== this.settings.text) await this.store.commit([{ path: SETTINGS_FILE, text }], 'Update settings');
    await this.sync();
  }

  /** Staleness of a project, or null when it doesn't track it. */
  staleness(project, today) {
    const doc = this.doc(project);
    const open = allTasks(doc).map((x) => x.task).filter((t) => !t.done);
    return projectStaleness(frontMatterFields(doc), open, this.settingsValues(), today);
  }

  /** Projects past their staleness date, most overdue first: [{ path, ...staleness }]. */
  staleProjects(today) {
    const out = [];
    for (const p of [INBOX, ...this.projectPaths()]) {
      if (!this.projects.has(p)) continue;
      const s = this.staleness(p, today);
      if (s?.stale) out.push({ path: p, ...s });
    }
    return out.sort((a, b) => b.overdue - a.overdue);
  }

  /**
   * Start (or stop) tracking staleness. On first start, reviewed is set to
   * the date of the project's first commit (today if unknown).
   */
  async trackStaleness(project, on, today) {
    if (!on) return this.run({ kind: 'projectMeta', project, fields: { track_staleness: null } });
    const f = frontMatterFields(this.doc(project));
    const fields = { track_staleness: 'yes' };
    if (!f.reviewed) {
      let first = null;
      try { first = this.store.firstCommitDate ? await this.store.firstCommitDate(fileOf(project)) : null; } catch { /* offline */ }
      fields.reviewed = (first || today).slice(0, 10);
    }
    return this.run({ kind: 'projectMeta', project, fields });
  }

  markReviewed(project, today) {
    return this.run({ kind: 'projectMeta', project, fields: { reviewed: today } });
  }

  // ---------- assistant briefs ----------

  /** Text of a brief (read once, then kept). */
  async readBrief(b) {
    const have = this.briefTexts.get(b.path);
    if (have && (!b.sha || have.sha === b.sha)) return have.text;
    const text = await this.store.readFile(b.path, b.sha);
    this.briefTexts.set(b.path, { sha: b.sha, text });
    return text;
  }

  /** The kept text of a brief, or null if it has not been read yet. */
  briefTextNow(path) { return this.briefTexts.get(path)?.text ?? null; }

  /** Move a brief to Briefs/Archived (or back, with archived = false). */
  async archiveBrief(path, archived = true) {
    await this.needOnline();
    const name = path.split('/').pop();
    const to = `${archived ? ARCHIVE : BRIEFS}/${name}`;
    if (to !== path) await this.store.commit([{ path: to, from: path }], `${archived ? 'Archive' : 'Unarchive'} brief: ${name}`);
    const t = this.briefTexts.get(path);
    if (t) this.briefTexts.set(to, t);
    await this.sync();
    return to;
  }

  /** Delete a project and its sub-projects: the folder moves to the Bin. */
  async deleteProject(path) {
    await this.needOnline();
    const files = await this.store.listFiles();
    const inside = files.filter((f) => f.path.startsWith(path + '/'));
    if (!inside.length) { await this.sync(); return; }
    let dest = `${BIN}/${path}`;
    for (let n = 2; files.some((f) => f.path.startsWith(dest + '/')); n++) dest = `${BIN}/${path} (${n})`;
    const changes = inside.filter((f) => f.path !== fileOf(path)).map((f) => ({ path: dest + f.path.slice(path.length), from: f.path }));
    const own = inside.find((f) => f.path === fileOf(path));
    const doc = parseFile(own ? await this.store.readFile(own.path, own.sha) : defaultText(path));
    setFrontMatterFields(doc, { deleted: stamp(), from: path });
    changes.push({ path: fileOf(dest), text: serializeFile(doc) });
    if (own) changes.push({ path: own.path, delete: true });
    await this.store.commit(changes, `Delete project: ${path} (moved to ${BIN})`);
    await this.sync();
  }

  /** Put a project from the Bin back at its old path. Returns that path. */
  async restoreProject(binPath) {
    await this.needOnline();
    const doc = this.doc(binPath);
    const to = frontMatterFields(doc).from || binPath.slice(BIN.length + 1);
    if (this.projects.has(to) || this.folders.has(to)) throw new Error(`There is already a project at ${to.split('/').join(' / ')}. Rename or move it first.`);
    const files = await this.store.listFiles();
    const changes = files.filter((f) => f.path.startsWith(binPath + '/') && f.path !== fileOf(binPath))
      .map((f) => ({ path: to + f.path.slice(binPath.length), from: f.path }));
    setFrontMatterFields(doc, { deleted: null, from: null });
    changes.push({ path: fileOf(binPath), delete: true }, { path: fileOf(to), text: serializeFile(doc) });
    await this.store.commit(changes, `Restore project: ${to}`);
    await this.sync();
    return to;
  }

  /** Delete everything in the Bin for good (Git history still has it). */
  async emptyBin() {
    await this.needOnline();
    const files = await this.store.listFiles();
    const changes = files.filter((f) => isBin(f.path.split('/').slice(0, -1).join('/'))).map((f) => ({ path: f.path, delete: true }));
    if (changes.length) await this.store.commit(changes, 'Empty bin');
    await this.sync();
  }
}
