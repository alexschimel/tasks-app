// A "space" (Home, Work, ...) = a folder tree of projects. Each project is a
// folder holding a tasks.md file; nested folders are nested projects.
// This module holds all task logic so other tools can reuse it.

import { parseFile, serializeFile, newProjectFile, findTask, makeTask, allTasks } from './format.js';

export const TASKS_FILE = 'tasks.md';
export const INBOX = 'Inbox';

const fileOf = (project) => `${project}/${TASKS_FILE}`;
const cleanName = (name) => String(name).replace(/[\/\\:*?"<>|#]+/g, '-').replace(/\s+/g, ' ').trim();

export class Workspace {
  /**
   * store: GitHubStore | LocalStore
   * cache: optional { get(key) -> string|null, set(key, string) } for offline use
   */
  constructor(store, cache = null) {
    this.store = store;
    this.cache = cache;
    this.projects = new Map(); // path -> { sha, doc }
    this.folders = new Set();  // every folder path seen (projects may lack a file)
    this.loadFromCache();
  }

  loadFromCache() {
    if (!this.cache) return;
    try {
      const snap = JSON.parse(this.cache.get('snapshot') || 'null');
      if (!snap) return;
      for (const [path, { sha, text }] of Object.entries(snap.files)) this.projects.set(path, { sha, text, doc: parseFile(text) });
      for (const f of snap.folders || []) this.folders.add(f);
    } catch { /* ignore bad cache */ }
  }

  saveToCache() {
    if (!this.cache) return;
    const files = {};
    for (const [path, p] of this.projects) files[path] = { sha: p.sha, text: p.text };
    try { this.cache.set('snapshot', JSON.stringify({ files, folders: [...this.folders] })); } catch { /* quota */ }
  }

  /** Pull the latest state. Only files whose content changed are downloaded. */
  async sync() {
    const list = await this.store.listFiles();
    const next = new Map();
    const folders = new Set();
    await Promise.all(list.map(async (f) => {
      const parts = f.path.split('/');
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      if (parts[parts.length - 1] !== TASKS_FILE || parts.length < 2) return;
      const project = parts.slice(0, -1).join('/');
      const cur = this.projects.get(project);
      if (cur && cur.sha === f.sha) { next.set(project, cur); return; }
      const text = await this.store.readFile(f.path, f.sha);
      next.set(project, { sha: f.sha, text, doc: parseFile(text) });
    }));
    this.projects = next;
    this.folders = folders;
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
    return this.projects.get(project)?.doc || parseFile(project === INBOX ? '# Inbox\n' : newProjectFile(project.split('/').pop()));
  }

  /** Every task in the space: [{ task, section, project }] */
  everyTask() {
    const res = [];
    for (const [project, p] of this.projects) for (const t of allTasks(p.doc)) res.push({ ...t, project });
    return res;
  }

  labels() {
    const s = new Set();
    for (const { task } of this.everyTask()) task.labels.forEach((l) => s.add(l));
    return [...s].sort((a, b) => a.localeCompare(b));
  }

  locate(taskId) {
    for (const [project, p] of this.projects) {
      const hit = findTask(p.doc, taskId);
      if (hit) return { project, ...hit };
    }
    return null;
  }

  // ---------- writing ----------

  /** Apply fn(doc) to a project's file and save it. */
  async edit(project, fn, message) {
    const cur = this.projects.get(project);
    const doc = cur ? cur.doc : this.doc(project);
    const result = fn(doc);
    const text = serializeFile(doc);
    try {
      const sha = await this.store.writeFile(fileOf(project), text, cur?.sha || null, message);
      this.projects.set(project, { sha, text, doc });
      this.addFolders(project);
      this.saveToCache();
    } catch (e) {
      if (e.conflict) await this.sync().catch(() => {});
      else if (cur) cur.doc = parseFile(cur.text); // roll back local change
      throw e;
    }
    return result;
  }

  addFolders(project) {
    const parts = project.split('/');
    for (let i = 1; i <= parts.length; i++) this.folders.add(parts.slice(0, i).join('/'));
  }

  sectionOf(doc, name) {
    if (!name) return doc.sections[0];
    let s = doc.sections.find((x) => x.name === name);
    if (!s) { s = { name, items: [] }; doc.sections.push(s); }
    return s;
  }

  addTask(project, fields, sectionName = null) {
    const task = makeTask(fields);
    return this.edit(project, (doc) => { this.sectionOf(doc, sectionName).items.push(task); return task; }, `Add task: ${task.title}`);
  }

  updateTask(project, id, changes) {
    return this.edit(project, (doc) => {
      const hit = findTask(doc, id);
      if (!hit) throw new Error('Task not found, the list may have changed. Try again.');
      Object.assign(hit.task, changes);
      return hit.task;
    }, `${changes.done === true ? 'Complete' : changes.done === false ? 'Reopen' : 'Edit'} task: ${changes.title || findTask(this.doc(project), id)?.task.title || ''}`);
  }

  deleteTask(project, id) {
    return this.edit(project, (doc) => {
      const hit = findTask(doc, id);
      if (hit) hit.section.items.splice(hit.index, 1);
    }, 'Delete task');
  }

  /** Move a task to another project and/or section. */
  async moveTask(fromProject, id, toProject, toSection = null) {
    if (fromProject === toProject) {
      return this.edit(fromProject, (doc) => {
        const hit = findTask(doc, id);
        hit.section.items.splice(hit.index, 1);
        this.sectionOf(doc, toSection).items.push(hit.task);
      }, `Move task: ${findTask(this.doc(fromProject), id)?.task.title}`);
    }
    const src = this.doc(fromProject);
    const hit = findTask(src, id);
    if (!hit) throw new Error('Task not found');
    await this.addTask(toProject, { ...hit.task }, toSection);
    await this.deleteTask(fromProject, id);
  }

  /** Reorder: move task to position `index` within its section. */
  reorderTask(project, id, delta) {
    return this.edit(project, (doc) => {
      const hit = findTask(doc, id);
      const items = hit.section.items;
      let j = hit.index;
      do { j += delta; } while (j >= 0 && j < items.length && items[j].kind !== 'task');
      if (j < 0 || j >= items.length) return;
      items.splice(hit.index, 1);
      items.splice(j, 0, hit.task);
    }, 'Reorder tasks');
  }

  addSection(project, name) {
    name = cleanName(name);
    return this.edit(project, (doc) => { this.sectionOf(doc, name); }, `Add section: ${name}`);
  }

  renameSection(project, oldName, newName) {
    return this.edit(project, (doc) => { doc.sections.find((s) => s.name === oldName).name = cleanName(newName); }, `Rename section: ${newName}`);
  }

  /** Delete a section; its tasks move to the top of the project. */
  deleteSection(project, name, deleteTasks = false) {
    return this.edit(project, (doc) => {
      const i = doc.sections.findIndex((s) => s.name === name);
      if (i <= 0) return;
      const [s] = doc.sections.splice(i, 1);
      if (!deleteTasks) doc.sections[0].items.push(...s.items);
    }, `Delete section: ${name}`);
  }

  /** Create a project (optionally inside parent). Returns its path. */
  async addProject(name, parent = null) {
    name = cleanName(name);
    if (!name) throw new Error('Project name is empty');
    const path = parent ? `${parent}/${name}` : name;
    if (this.projects.has(path)) return path;
    const text = newProjectFile(name);
    const sha = await this.store.writeFile(fileOf(path), text, null, `Add project: ${path}`);
    this.projects.set(path, { sha, text, doc: parseFile(text) });
    this.addFolders(path);
    this.saveToCache();
    return path;
  }

  /** Rename or move a project folder (with everything inside it). Returns new path. */
  async moveProject(path, newPath) {
    newPath = newPath.split('/').map(cleanName).filter(Boolean).join('/');
    if (!newPath || newPath === path) return path;
    if (newPath.startsWith(path + '/')) throw new Error("A project can't go inside itself");
    const files = await this.store.listFiles();
    const changes = files
      .filter((f) => f.path.startsWith(path + '/'))
      .map((f) => ({ path: newPath + f.path.slice(path.length), from: f.path }));
    if (!changes.length) return newPath;
    // Keep the "# Name" heading in the project's own file in step with its new name.
    const own = changes.find((c) => c.from === fileOf(path));
    const cur = this.projects.get(path);
    const oldName = path.split('/').pop(), newName = newPath.split('/').pop();
    if (own && cur && oldName !== newName && cur.doc.preamble[0] === `# ${oldName}`) {
      const doc = parseFile(cur.text);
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
    const files = await this.store.listFiles();
    const changes = files.filter((f) => f.path.startsWith(path + '/')).map((f) => ({ path: f.path, delete: true }));
    if (changes.length) await this.store.commit(changes, `Delete project: ${path}`);
    await this.sync();
  }
}
