// Undo one commit made by an AI agent, at the level of tasks.
//
// Agents label their commits "[agent:<name>] ...". Undoing one compares each
// tasks.md before and after that commit, and reverses only those task
// changes on top of the files as they are now. If a task the agent touched
// was changed again since, nothing is written and the undo is refused, so
// later edits are never overwritten and no Git merge is ever needed.

import { parseFile, serializeFile, formatTaskLine, projectDescription, setProjectDescription } from './format.js';

export const AGENT_RE = /^\[agent:([^\]]+)\]\s*/i;
const UNDO_RE = /^(?:\[app\]\s*)?Undo agent change ([0-9a-f]{7,40})\b/i;

export class UndoRefused extends Error {}

/** The commit message an undo of `commit` gets (the store adds "[app] "). */
export const undoMessage = (commit) => `Undo agent change ${commit.sha.slice(0, 7)}: ${commit.subject}`;

/**
 * Recent agent commits, newest first:
 * [{ sha, agent, subject, date, undone }]. `undone` is true when a later
 * commit is the app's undo of it.
 */
export async function recentAgentChanges(store, limit = 30) {
  const commits = await store.recentCommits(100);
  const undone = new Set();
  for (const c of commits) { const m = c.message.match(UNDO_RE); if (m) undone.add(m[1]); }
  const out = [];
  for (const c of commits) {
    const first = c.message.split('\n')[0];
    const m = first.match(AGENT_RE);
    if (!m) continue;
    out.push({ sha: c.sha, agent: m[1], subject: first.replace(AGENT_RE, ''), date: c.date,
      undone: [...undone].some((s) => c.sha.startsWith(s)) });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- task-level reverse of one file ----------

const block = (t) => formatTaskLine(t) + (t.description ? '\n' + t.description : '');

/** Tasks keyed by title and occurrence: "Buy milk#0", "Buy milk#1"... */
function index(doc) {
  const seen = new Map();
  const map = new Map();
  doc.sections.forEach((s) => s.items.forEach((t) => {
    if (t.kind !== 'task') return;
    const n = seen.get(t.title) || 0;
    seen.set(t.title, n + 1);
    map.set(`${t.title}#${n}`, { task: t, section: s, block: block(t) });
  }));
  return map;
}

const sectionNamed = (doc, name) => doc.sections.find((s) => (s.name || null) === (name || null));
function ensureSection(doc, name, description = '') {
  let s = sectionNamed(doc, name);
  if (!s) { s = { name, items: [], description }; doc.sections.push(s); }
  return s;
}

/**
 * Reverse the change from beforeText to afterText on currentText.
 * Returns { text, changed, conflicts: [task titles or notes] }.
 */
export function revertText(beforeText, afterText, currentText) {
  const before = parseFile(beforeText);
  const after = parseFile(afterText);
  const cur = parseFile(currentText);
  const B = index(before), A = index(after), C = index(cur);
  const conflicts = [];
  let changed = false;
  const remove = (hit) => { hit.section.items.splice(hit.section.items.indexOf(hit.task), 1); changed = true; };
  const insertLikeBefore = (b) => {
    // Put the task back after the task that preceded it before, if still there.
    const sec = ensureSection(cur, b.section.name, sectionNamed(before, b.section.name)?.description || '');
    const tasks = b.section.items.filter((t) => t.kind === 'task');
    let at = 0;
    for (let i = tasks.indexOf(b.task) - 1; i >= 0; i--) {
      const j = sec.items.findIndex((t) => t.kind === 'task' && t.title === tasks[i].title);
      if (j >= 0) { at = j + 1; break; }
    }
    sec.items.splice(at, 0, b.task);
    changed = true;
  };

  for (const key of new Set([...B.keys(), ...A.keys()])) {
    const b = B.get(key), a = A.get(key), c = C.get(key);
    if (b && a && b.block === a.block && (b.section.name || null) === (a.section.name || null)) continue;
    const title = (a || b).task.title;
    if (a && !b) {                                   // the agent added it: remove it
      if (!c) continue;
      if (c.block !== a.block) { conflicts.push(title); continue; }
      remove(c);
    } else if (b && !a) {                            // the agent deleted it: put it back
      if (c) { if (c.block !== b.block) conflicts.push(title); continue; }
      insertLikeBefore(b);
    } else {                                         // the agent edited or moved it
      if (!c || c.block !== a.block || (c.section.name || null) !== (a.section.name || null)) { conflicts.push(title); continue; }
      const sameSection = (b.section.name || null) === (c.section.name || null);
      if (sameSection) { c.section.items[c.section.items.indexOf(c.task)] = b.task; changed = true; }
      else { remove(c); insertLikeBefore(b); }
    }
  }

  // Project and section descriptions.
  const pb = projectDescription(before), pa = projectDescription(after);
  if (pb !== pa) {
    if (projectDescription(cur) !== pa) conflicts.push('the project description');
    else { setProjectDescription(cur, pb); changed = true; }
  }
  for (const sa of after.sections) {
    if (!sa.name) continue;
    const sb = sectionNamed(before, sa.name), sc = sectionNamed(cur, sa.name);
    if (!sc) continue;
    if (sb && (sb.description || '') !== (sa.description || '')) {
      if ((sc.description || '') !== (sa.description || '')) conflicts.push(`the ${sa.name} section description`);
      else { sc.description = sb.description || ''; changed = true; }
    }
    // A section the agent added goes away again once it is empty.
    if (!sb && !sc.items.length && (sc.description || '') === (sa.description || '')) {
      cur.sections.splice(cur.sections.indexOf(sc), 1);
      changed = true;
    }
  }
  return { text: serializeFile(cur), changed, conflicts };
}

const isTasksFile = (p) => p === 'tasks.md' || p.endsWith('/tasks.md');
const sameDoc = (x, y) => serializeFile(parseFile(x)) === serializeFile(parseFile(y));

/**
 * Undo one agent commit. Writes one "Undo agent change ..." commit, or
 * throws UndoRefused with a message for the person.
 */
export async function undoAgentChange(store, commit) {
  const info = await store.commitDetails(commit.sha);
  const head = await store.headSha();
  const files = info.files.filter((f) => isTasksFile(f.path));
  if (!files.length) throw new UndoRefused('That change did not touch any task lists, so there is nothing to undo here.');
  if (files.some((f) => f.status === 'renamed')) throw new UndoRefused('That change moved or renamed a project. Undo can only reverse task changes, so please move it back by hand.');

  const changes = [];
  const conflicts = [];
  for (const f of files) {
    const [beforeText, afterText, curText] = await Promise.all([
      f.status === 'added' ? null : store.readAt(f.path, info.parent),
      f.status === 'removed' ? null : store.readAt(f.path, commit.sha),
      store.readAt(f.path, head),
    ]);
    const where = f.path.replace(/\/?tasks\.md$/, '') || 'the top folder';
    if (f.status === 'added') {               // the agent created this project
      if (curText == null) continue;
      if (!sameDoc(curText, afterText)) { conflicts.push(`${where} (changed since)`); continue; }
      changes.push({ path: f.path, delete: true });
    } else if (f.status === 'removed') {      // the agent deleted this project
      if (curText != null) { conflicts.push(`${where} (exists again)`); continue; }
      changes.push({ path: f.path, text: beforeText });
    } else {
      if (curText == null) { conflicts.push(`${where} (deleted since)`); continue; }
      const r = revertText(beforeText, afterText, curText);
      conflicts.push(...r.conflicts.map((t) => `"${t}" in ${where}`));
      if (r.changed) changes.push({ path: f.path, text: r.text });
    }
  }
  if (conflicts.length) {
    throw new UndoRefused(`Can't undo this safely, because ${conflicts.length === 1 ? 'this was' : 'these were'} changed again after the agent: ${conflicts.join(', ')}. Nothing was changed.`);
  }
  if (!changes.length) throw new UndoRefused('Those changes are already gone, so there is nothing to undo.');
  await store.commit(changes, undoMessage(commit), { expectHead: head });
  return changes.length;
}
