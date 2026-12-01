// Undo one commit made by an AI agent, at the level of tasks.
//
// Undoable: tasks added, edited, completed, moved (between sections or
// projects), deleted or binned; sections added, renamed, deleted or binned
// (they come back in their old place, with their description); project and
// section descriptions; task and section order; projects created, renamed, moved, deleted or moved
// to the Bin (whole folders, file by file); the Bin being emptied.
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
  for (const c of commits) { const m = (c.message || '').match(UNDO_RE); if (m) undone.add(m[1]); }
  const out = [];
  for (const c of commits) {
    const first = (c.message || '').split('\n')[0];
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
/** Find a section, or recreate it where it was in `before` (after the section that preceded it). */
function ensureSection(doc, name, before) {
  let s = sectionNamed(doc, name);
  if (s) return s;
  const order = before.sections.map((x) => x.name || null);
  const was = sectionNamed(before, name);
  s = { name, items: [], description: was?.description || '' };
  let at = doc.sections.length;
  for (let i = order.indexOf(name || null) - 1; i >= 0; i--) {
    const j = doc.sections.findIndex((x) => (x.name || null) === order[i]);
    if (j >= 0) { at = j + 1; break; }
  }
  doc.sections.splice(Math.max(at, 1), 0, s);
  return s;
}
const heading = (doc) => (doc.preamble[0] && /^#\s/.test(doc.preamble[0]) ? doc.preamble[0] : '');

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
    const sec = ensureSection(cur, b.section.name, before);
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

  // Settings (front matter, e.g. a binned project's deleted/from) and the "# Name" heading.
  if ((before.frontMatter || '') !== (after.frontMatter || '')) {
    if ((cur.frontMatter || '') !== (after.frontMatter || '')) conflicts.push('the project settings');
    else { cur.frontMatter = before.frontMatter; changed = true; }
  }
  const hb = heading(before), ha = heading(after);
  if (hb !== ha) {
    if (heading(cur) !== ha) conflicts.push('the project name');
    else {
      if (ha) cur.preamble.shift();
      if (hb) cur.preamble.unshift(hb);
      changed = true;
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
  // Task order within each section (an agent may only have reordered tasks).
  const C2 = index(cur);
  const keysIn = (map, name) => [...map].filter(([, v]) => (v.section.name || null) === (name || null)).map(([k]) => k);
  for (const sb of before.sections) {
    const sa = sectionNamed(after, sb.name);
    if (!sa) continue;
    const kb = keysIn(B, sb.name).filter((k) => keysIn(A, sb.name).includes(k));
    const ka = keysIn(A, sb.name).filter((k) => kb.includes(k));
    if (kb.join('\n') === ka.join('\n')) continue;
    const sc = sectionNamed(cur, sb.name);
    const kc = sc ? keysIn(C2, sb.name).filter((k) => ka.includes(k)) : [];
    if (kc.join('\n') !== ka.join('\n')) { conflicts.push(`the task order in ${sb.name || 'the project'}`); continue; }
    const slots = kc.map((k) => sc.items.indexOf(C2.get(k).task));
    const tasks = kb.map((k) => C2.get(k).task);
    slots.forEach((slot, i) => { sc.items[slot] = tasks[i]; });
    changed = true;
  }

  // Section order.
  const names = (doc) => doc.sections.map((x) => x.name).filter(Boolean);
  const inAll = (n) => sectionNamed(before, n) && sectionNamed(after, n);
  const ob = names(before).filter(inAll), oa = names(after).filter(inAll);
  if (ob.join('\n') !== oa.join('\n')) {
    const oc = names(cur).filter((n) => oa.includes(n));
    if (oc.join('\n') !== oa.join('\n')) conflicts.push('the section order');
    else {
      const slots = cur.sections.map((x, i) => (x.name && oa.includes(x.name) ? i : -1)).filter((i) => i >= 0);
      const secs = ob.map((n) => sectionNamed(cur, n));
      slots.forEach((slot, k) => { cur.sections[slot] = secs[k]; });
      changed = true;
    }
  }

  // Sections the agent removed come back, even when they were empty.
  for (const sb of before.sections) {
    if (!sb.name || sectionNamed(after, sb.name) || sectionNamed(cur, sb.name)) continue;
    ensureSection(cur, sb.name, before);
    changed = true;
  }
  return { text: serializeFile(cur), changed, conflicts };
}

const isTasksFile = (p) => p === 'tasks.md' || p.endsWith('/tasks.md');
const projectLabel = (p) => (p.replace(/\/?tasks\.md$/, '') || 'the top folder').split('/').join(' / ');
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

  const changes = [];
  const conflicts = [];
  for (const f of files) {
    const old = f.status === 'renamed' && f.previous ? f.previous : f.path;
    const [beforeText, afterText, curText, curOld] = await Promise.all([
      f.status === 'added' ? null : store.readAt(old, info.parent),
      f.status === 'removed' ? null : store.readAt(f.path, commit.sha),
      store.readAt(f.path, head),
      old !== f.path ? store.readAt(old, head) : null,
    ]);
    const where = projectLabel(f.path);
    if (f.status === 'added') {               // the agent created this project
      if (curText == null) continue;
      if (!sameDoc(curText, afterText)) { conflicts.push(`${where} (changed since)`); continue; }
      changes.push({ path: f.path, delete: true });
    } else if (f.status === 'removed') {      // the agent deleted this project
      if (curText != null) { if (!sameDoc(curText, beforeText)) conflicts.push(`${where} (exists again)`); continue; }
      changes.push({ path: f.path, text: beforeText });
    } else if (old !== f.path) {              // the agent renamed or moved it (or put it in the Bin)
      if (curText == null && curOld != null && sameDoc(curOld, beforeText)) continue; // already back
      if (curText == null) { conflicts.push(`${where} (moved or deleted since)`); continue; }
      if (curOld != null) { conflicts.push(`${projectLabel(old)} (exists again)`); continue; }
      const r = revertText(beforeText, afterText, curText);
      conflicts.push(...r.conflicts.map((t) => `"${t}" in ${where}`));
      changes.push({ path: old, text: r.text }, { path: f.path, delete: true });
    } else {
      if (curText == null) { conflicts.push(`${where} (deleted since)`); continue; }
      const r = revertText(beforeText, afterText, curText);
      conflicts.push(...r.conflicts.map((t) => `"${t}" in ${where}`));
      if (r.changed) changes.push({ path: f.path, text: r.text });
    }
  }
  const paths = changes.map((c) => c.path);
  if (new Set(paths).size !== paths.length) conflicts.push('two projects that now share a folder');
  if (conflicts.length) {
    throw new UndoRefused(`Can't undo this safely, because ${conflicts.length === 1 ? 'this was' : 'these were'} changed again after the agent: ${conflicts.join(', ')}. Nothing was changed.`);
  }
  if (!changes.length) throw new UndoRefused('Those changes are already gone, so there is nothing to undo.');
  await store.commit(changes, undoMessage(commit), { expectHead: head });
  return changes.length;
}
