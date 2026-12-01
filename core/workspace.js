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

import { parseFile, serializeFile, newProjectFile, findTask, makeTask, allTasks, setProjectDescription } from './format.js';

export const TASKS_FILE = 'tasks.md';
export const INBOX = 'Inbox';

const fileOf = (project) => `${project}/${TASKS_FILE}`;
const cleanName = (name) => String(name).replace(/[\/\\:*?"<>|#]+/g, '-').replace(/\s+/g, ' ').trim();
const defaultText = (project) => (project === INBOX ? '# Inbox\n' : newProjectFile(project.split('/').pop()));
const TASK_FIELDS = ['title', 'done', 'priority', 'urgency', 'labels', 'due', 'description', 'created', 'modified'];
/** Today's date (local time) for the created:/modified: stamps. */
const stamp = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const pickFields = (t) => Object.fromEntries(TASK_FIELDS.filter((k) => t[k] !== undefined).map((k) => [k, Array.isArray(t[k]) ? [...t[k]] : t[k]]));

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
function matchOf(doc, task, section) {
  const same = section.items.filter((t) => t.kind === 'task' && t.title === task.title);
  return { title: task.title, section: section.name || null, nth: Math.max(0, same.indexOf(task)) };
}

function findByMatch(doc, m) {
  const s = doc.sections.find((x) => (x.name || null) === m.section);
  if (s) {
    const same = s.items.filter((t) => t.kind === 'task' && t.title === m.title);
    const task = same[m.nth] || same[0];
    if (task) return { section: s, index: s.items.indexOf(task), task };
  }
  for (const sec of doc.sections) {
    const i = sec.items.findIndex((t) => t.kind === 'task' && t.title === m.title);
    if (i >= 0) return { section: sec, index: i, task: sec.items[i] };
  }
  return null;
}

/**
 * Apply one operation to a doc. With liveId the task is found by its id
 * (the local copy); otherwise by its title and position (a fresh copy).
 * Returns the affected task, or null if the task no longer exists.
 */
export function applyOp(doc, op, liveId = null) {
  const find = () => (liveId ? findTask(doc, liveId) : null) || (op.match ? findByMatch(doc, op.match) : null);
  switch (op.kind) {
    case 'add': {
      const task = makeTask({ ...op.fields, ...(liveId ? { id: liveId } : {}) });
      sectionOf(doc, op.section).items.push(task);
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
      if (hit) hit.section.items.splice(hit.index, 1);
      return null;
    }
    case 'moveWithin': {
      const hit = find();
      if (!hit) return null;
      hit.section.items.splice(hit.index, 1);
      if (op.modified) hit.task.modified = op.modified;
      sectionOf(doc, op.section).items.push(hit.task);
      return hit.task;
    }
    case 'reorder': {
      const hit = find();
      if (!hit) return null;
      const items = hit.section.items;
      let j = hit.index;
      do { j += op.delta; } while (j >= 0 && j < items.length && items[j].kind !== 'task');
      if (j < 0 || j >= items.length) return hit.task;
      items.splice(hit.index, 1);
      items.splice(j, 0, hit.task);
      return hit.task;
    }
    case 'place': {
      // Put a task just before another one (or at the end of a section).
      const hit = find();
      if (!hit) return null;
      hit.section.items.splice(hit.index, 1);
      const target = sectionOf(doc, op.section);
      const anchor = op.before ? findByMatch(doc, op.before) : null;
      if (anchor && anchor.section === target) target.items.splice(anchor.index, 0, hit.task);
      else target.items.push(hit.task);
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
    case 'add': return `Add task: ${t}`;
    case 'update': return `${op.changes.done === true ? 'Complete' : op.changes.done === false && Object.keys(op.changes).length === 1 ? 'Reopen' : 'Edit'} task: ${t}`;
    case 'delete': return `Delete task: ${t}`;
    case 'moveWithin': return `Move task: ${t}`;
    case 'reorder': case 'place': return `Reorder tasks: ${t}`;
    case 'addSection': return `Add section: ${op.name}`;
    case 'renameSection': return `Rename section: ${op.to}`;
    case 'deleteSection': return `Delete section: ${op.name}`;
    case 'createProject': return `Add project: ${op.project}`;
    case 'projectDescription': return `Edit description: ${op.project}`;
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
      this.cache.set('snapshot', JSON.stringify({ files, folders: [...this.folders] }));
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
    await Promise.all(list.map(async (f) => {
      const parts = f.path.split('/');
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
    const nodes = new Map();
    const roots = [];
    for (const p of [...paths].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))) {
      if (p === INBOX || p.startsWith(INBOX + '/') || p.split('/').some((s) => s.startsWith('.'))) continue;
      const node = { path: p, name: p.split('/').pop(), children: [] };
      nodes.set(p, node);
      const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : null;
      (parent && nodes.get(parent) ? nodes.get(parent).children : roots).push(node);
    }
    return roots;
  }

  doc(project) {
    return this.projects.get(project)?.doc || parseFile(defaultText(project));
  }

  /** Every task in the space: [{ task, section, project }] */
  everyTask() {
    const res = [];
    for (const [project, p] of this.projects) if (p.doc) for (const t of allTasks(p.doc)) res.push({ ...t, project });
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

  addTask(project, fields, sectionName = null) {
    const id = fields.id || makeTask().id;
    const today = stamp();
    return this.run({ kind: 'add', project, section: sectionName || null, fields: pickFields(makeTask({ created: today, modified: today, ...fields })) }, id);
  }

  updateTask(project, id, changes) {
    const hit = this.liveHit(project, id);
    const c = pickFields(changes);
    delete c.created; // set once, when the task is added
    c.modified = stamp();
    return this.run({ kind: 'update', project, match: matchOf(this.doc(project), hit.task, hit.section), changes: c }, id);
  }

  deleteTask(project, id) {
    const hit = this.liveHit(project, id);
    return this.run({ kind: 'delete', project, match: matchOf(this.doc(project), hit.task, hit.section) }, id);
  }

  /** Move a task to another project and/or section. */
  async moveTask(fromProject, id, toProject, toSection = null) {
    const hit = this.liveHit(fromProject, id);
    const match = matchOf(this.doc(fromProject), hit.task, hit.section);
    if (fromProject === toProject) return this.run({ kind: 'moveWithin', project: fromProject, match, section: toSection || null, modified: stamp() }, id);
    const fields = { ...pickFields(hit.task), modified: stamp() };
    // Remove locally first so the id is free for the copy in the new project.
    const del = this.run({ kind: 'delete', project: fromProject, match }, id);
    const add = this.run({ kind: 'add', project: toProject, section: toSection || null, fields }, id);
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
  placeTask(project, id, section, beforeId = null) {
    const doc = this.doc(project);
    const hit = this.liveHit(project, id);
    const anchor = beforeId ? findTask(doc, beforeId) : null;
    const op = { kind: 'place', project, match: matchOf(doc, hit.task, hit.section), section: section || null,
      before: anchor ? matchOf(doc, anchor.task, anchor.section) : null };
    // The anchor is looked up after the task is taken out, so a same-named
    // task above it no longer counts.
    if (anchor && anchor.task.title === hit.task.title && anchor.section === hit.section && hit.index < anchor.index) op.before.nth -= 1;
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

  /** Delete a section; its tasks move to the top of the project. */
  deleteSection(project, name, deleteTasks = false) {
    return this.run({ kind: 'deleteSection', project, name, deleteTasks });
  }

  /** Create a project (optionally inside parent). Works offline. Returns its path. */
  async addProject(name, parent = null) {
    name = cleanName(name);
    if (!name) throw new Error('Project name is empty');
    const path = parent ? `${parent}/${name}` : name;
    if (this.projects.has(path)) return path;
    await this.run({ kind: 'createProject', project: path });
    return path;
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
    if (newPath.startsWith(path + '/')) throw new Error("A project can't go inside itself");
    await this.needOnline();
    const files = await this.store.listFiles();
    const changes = files
      .filter((f) => f.path.startsWith(path + '/'))
      .map((f) => ({ path: newPath + f.path.slice(path.length), from: f.path }));
    if (!changes.length) return newPath;
    // Keep the "# Name" heading in the project's own file in step with its new name.
    const own = changes.find((c) => c.from === fileOf(path));
    const cur = this.projects.get(path);
    const oldName = path.split('/').pop(), newName = newPath.split('/').pop();
    if (own && cur?.base && oldName !== newName && cur.doc.preamble[0] === `# ${oldName}`) {
      const doc = parseFile(cur.base);
      doc.preamble[0] = `# ${newName}`;
      changes.push({ path: fileOf(path), delete: true });
      delete own.from;
      own.text = serializeFile(doc);
    }
    await this.store.commit(changes, `Move project: ${path} -> ${newPath}`);
    await this.sync();
    return newPath;
  }

  /** Delete a project and its sub-projects. */
  async deleteProject(path) {
    await this.needOnline();
    const files = await this.store.listFiles();
    const changes = files.filter((f) => f.path.startsWith(path + '/')).map((f) => ({ path: f.path, delete: true }));
    if (changes.length) await this.store.commit(changes, `Delete project: ${path}`);
    await this.sync();
  }
}
