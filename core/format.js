// Markdown task-file format: parse and serialize.
// Pure functions, no browser APIs, so the same module can be reused later
// by a Node tool (for example an MCP server for the work space).
//
// A project file (tasks.md) looks like this:
//
//   # Groceries
//
//   Optional notes about the project.
//
//   - [ ] Buy milk !p1 @errands due:2026-12-01
//     Description lines are indented by two spaces.
//   - [x] A finished task
//
//   ## Weekend
//
//   Optional notes about the section.
//
//   - [ ] Another task @shop
//
// Rules:
//   - Top-level "- [ ]" / "- [x]" lines are tasks ("*" bullets work too).
//   - Indented lines right under a task are its description (kept verbatim),
//     except indented "- [ ]" lines: those are subtasks (and can have their
//     own description and subtasks, indented two more spaces). A description
//     line that would look like a subtask is saved with a leading "\".
//     Description text comes before the subtasks.
//   - "## Heading" starts a section. Anything else is kept as-is.
//   - Text between "# Title" and the first task or section is the project's
//     description; text between "## Section" and its first task is that
//     section's description.
//   - Tokens in the task line: !p1..!p4 priority, !u1..!u5 urgency,
//     @label, due:YYYY-MM-DD.
//   - created:YYYY-MM-DD and modified:YYYY-MM-DD are set automatically when
//     a task is added or changed (older tasks may have neither).
//   - Deleted items go to the Bin folder (see workspace.js); a binned task
//     carries deleted:YYYY-MM-DD.
//   - Urgency levels: 1 Do ASAP, 2 Do soon, 3 Do sometimes, 4 Waiting (on
//     someone or something; nothing to do yet). No tag (or !u5) = no urgency.
//     No !u token means no urgency. Older labels @do_ASAP,
//     @do_soon, @do_sometimes and @waiting are read as urgency too.

const TASK_RE = /^[-*+] \[( |x|X)\]\s?(.*)$/;
const SECTION_RE = /^##\s+(.+?)\s*#*\s*$/;
const PRIORITY_RE = /(^|\s)!p([1-4])(?=\s|$)/i;
const URGENCY_RE = /(^|\s)!u([1-5])(?=\s|$)/i;

export const URGENCY = { 1: 'Do ASAP', 2: 'Do soon', 3: 'Do sometimes', 4: 'Waiting' };
const URGENCY_LABELS = { doasap: 1, dosoon: 2, dosometimes: 3, waiting: 4 };
const labelKey = (l) => l.toLowerCase().replace(/[-_\s]/g, '');
const LABEL_RE = /(^|\s)@([^\s@]+)/g;
const DUE_RE = /(^|\s)due:(\d{4}-\d{2}-\d{2})(?=\s|$)/i;
const CREATED_RE = /(^|\s)created:(\d{4}-\d{2}-\d{2})(?=\s|$)/i;
const MODIFIED_RE = /(^|\s)modified:(\d{4}-\d{2}-\d{2})(?=\s|$)/i;
const DELETED_RE = /(^|\s)deleted:(\d{4}-\d{2}-\d{2})(?=\s|$)/i;

let nextId = 1;
export const newId = () => 't' + (nextId++).toString(36) + Math.random().toString(36).slice(2, 6);

/** Parse the text of one task line (after the checkbox). */
export function parseTaskLine(text) {
  let rest = ' ' + text + ' ';
  let priority = 4;
  let urgency = null;
  let due = null;
  let labels = [];
  // A line should hold each token once. If one repeats, keep the highest
  // priority and urgency and the first date; the extras are dropped, so the
  // line is written back cleanly on the next save.
  const all = (re) => {
    const g = new RegExp(re.source, 'gi');
    const found = [...rest.matchAll(g)].map((x) => x[2]);
    rest = rest.replace(g, '$1').replace(g, '$1'); // twice: adjacent tokens share a space
    return found;
  };
  const ps = all(PRIORITY_RE).map(Number);
  if (ps.length) priority = Math.min(...ps);
  const us = all(URGENCY_RE).map(Number).filter((n) => n < 5); // !u5 = no urgency
  if (us.length) urgency = Math.min(...us);
  due = all(DUE_RE)[0] || null;
  const created = all(CREATED_RE)[0] || null;
  const modified = all(MODIFIED_RE)[0] || null;
  const deleted = all(DELETED_RE)[0] || null;
  const seen = new Set();
  rest = rest.replace(LABEL_RE, (_, pre, name) => {
    if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); labels.push(name); }
    return pre;
  });
  const levels = [];
  labels = labels.filter((l) => {
    const level = URGENCY_LABELS[labelKey(l)];
    if (!level) return true;
    levels.push(level);
    return false;
  });
  if (urgency == null && levels.length) urgency = Math.min(...levels);
  const title = rest.replace(/\s+/g, ' ').trim();
  return { title, priority, urgency, labels, due, created, modified, ...(deleted ? { deleted } : {}) };
}

export function makeTask(fields = {}) {
  return {
    kind: 'task',
    id: newId(),
    done: false,
    title: '',
    priority: 4,
    urgency: null,
    labels: [],
    due: null,
    description: '',
    subtasks: [],
    created: null,
    modified: null,
    ...fields,
  };
}

/** Parse a whole tasks.md file into a model. Never throws. */
export function parseFile(text = '') {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const doc = { frontMatter: null, preamble: [], sections: [{ name: null, items: [] }] };
  let i = 0;

  // Optional YAML front matter, kept verbatim.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) { doc.frontMatter = lines.slice(1, end).join('\n'); i = end + 1; }
  }

  let section = doc.sections[0];
  let inPreamble = true;
  let task = null;     // task currently collecting description lines
  let pendingBlank = 0; // blank lines seen inside a description

  const finishTask = () => {
    if (task) {
      splitBody(task, dedent(task._desc));
      delete task._desc;
    }
    task = null; pendingBlank = 0;
  };

  for (; i < lines.length; i++) {
    const line = lines[i];
    const indented = /^(\t| {2,})\S/.test(line);
    const blank = line.trim() === '';

    if (task && indented) {
      for (; pendingBlank > 0; pendingBlank--) task._desc.push('');
      task._desc.push(line.replace(/\t/g, '  '));
      continue;
    }
    if (task && blank) { pendingBlank++; continue; }
    finishTask();

    const t = line.match(TASK_RE);
    if (t) {
      inPreamble = false;
      task = makeTask({ done: t[1] !== ' ', ...parseTaskLine(t[2]) });
      task._desc = [];
      section.items.push(task);
      continue;
    }
    const s = line.match(SECTION_RE);
    if (s) {
      inPreamble = false;
      section = { name: s[1], items: [], description: '', _desc: [] };
      doc.sections.push(section);
      continue;
    }
    if (inPreamble) { doc.preamble.push(line); continue; }
    if (section._desc && !section.items.length) { section._desc.push(line); continue; }
    if (!blank) section.items.push({ kind: 'raw', id: newId(), text: line });
  }
  finishTask();
  for (const sec of doc.sections) {
    if (sec._desc) sec.description = unescapeLines(sec._desc.join('\n').trim());
    delete sec._desc;
  }
  while (doc.preamble.length && doc.preamble[doc.preamble.length - 1].trim() === '') doc.preamble.pop();
  while (doc.preamble.length && doc.preamble[0].trim() === '') doc.preamble.shift();
  return doc;
}

export function formatTaskLine(task) {
  // Tokens left in the title (typed there, or written by an agent) merge with
  // the task's fields, so each one is written exactly once.
  const t = parseTaskLine(String(task.title || '').replace(/\s*\n\s*/g, ' '));
  const priority = task.priority && task.priority < 4 ? task.priority : t.priority;
  let urgency = task.urgency || t.urgency;
  const labels = [];
  for (const l of [...(task.labels || []), ...t.labels]) {
    const name = l.replace(/[\s@]+/g, '-');
    // Older urgency labels (@do_ASAP...) become the urgency token, never both.
    const level = URGENCY_LABELS[labelKey(name)];
    if (level) { urgency ||= level; continue; }
    if (name && !labels.some((x) => x.toLowerCase() === name.toLowerCase())) labels.push(name);
  }
  const parts = [t.title || 'Untitled'];
  if (priority && priority < 4) parts.push('!p' + priority);
  if (urgency) parts.push('!u' + urgency);
  for (const l of labels) parts.push('@' + l);
  const due = task.due || t.due, created = task.created || t.created, modified = task.modified || t.modified, deleted = task.deleted || t.deleted;
  if (due) parts.push('due:' + due);
  if (created) parts.push('created:' + created);
  if (modified) parts.push('modified:' + modified);
  if (deleted) parts.push('deleted:' + deleted);
  return `- [${task.done ? 'x' : ' '}] ${parts.join(' ')}`;
}

/** Serialize a model back to Markdown. */
function dedent(lines) {
  const ind = lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length);
  const cut = ind.length ? Math.min(...ind) : 0;
  return lines.map((l) => l.slice(cut));
}

/**
 * The indented lines under a task: description text first, then subtasks
 * ("- [ ]" lines at the first indent level, each with its own indented
 * description and subtasks).
 */
function splitBody(task, lines) {
  task.subtasks = [];
  const first = lines.findIndex((l) => TASK_RE.test(l));
  const desc = first < 0 ? lines.slice() : lines.slice(0, first);
  if (first >= 0) {
    let sub = null, buf = [];
    const flush = () => { if (sub) { splitBody(sub, dedent(buf)); task.subtasks.push(sub); } buf = []; };
    for (const l of lines.slice(first)) {
      const m = l.match(TASK_RE);
      if (m) { flush(); sub = makeTask({ done: m[1] !== ' ', ...parseTaskLine(m[2]) }); continue; }
      if (!l.trim() || /^\s/.test(l)) buf.push(l);
      else { desc.push(l); } // stray unindented text after subtasks stays in the description
    }
    flush();
  }
  task.description = unescapeTaskLines(desc.join('\n').replace(/\s+$/, ''));
}
const unescapeTaskLines = (text) => text.replace(/^\\(?=[-*+] \[)/gm, '');
const escapeTaskLines = (text) => text.split('\n').map((l) => (TASK_RE.test(l) ? '\\' + l : l));

export function serializeFile(doc) {
  const out = [];
  if (doc.frontMatter != null) out.push('---', doc.frontMatter, '---', '');
  if (doc.preamble.length) out.push(...doc.preamble, '');
  const writeTask = (t, pad) => {
    out.push(pad + formatTaskLine(t));
    if (t.description && t.description.trim()) {
      for (const l of escapeTaskLines(t.description.replace(/\s+$/, ''))) out.push(l.trim() === '' ? '' : pad + '  ' + l);
    }
    for (const st of t.subtasks || []) writeTask(st, pad + '  ');
  };
  const writeItems = (items) => {
    for (const it of items) {
      if (it.kind === 'raw') { out.push(it.text); continue; }
      writeTask(it, '');
    }
  };
  doc.sections.forEach((s, idx) => {
    if (idx === 0) {
      if (s.items.length) { writeItems(s.items); out.push(''); }
      return;
    }
    out.push('## ' + s.name, '');
    if (s.description && s.description.trim()) out.push(...safeLines(s.description), '');
    if (s.items.length) { writeItems(s.items); out.push(''); }
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

const unescapeLines = (text) => text.replace(/^\\(?=[-*+] \[|#)/gm, '');
// Description text must not be read back as a task or a section.
const safeLines = (text) => text.replace(/\s+$/, '').split('\n').map((l) => (TASK_RE.test(l) || /^#{1,6}\s/.test(l) ? '\\' + l : l));

/** The project's description: the text under its "# Title". */
export function projectDescription(doc) {
  return unescapeLines(doc.preamble.filter((l, i) => !(i === 0 && /^#\s/.test(l))).join('\n').trim());
}

export function setProjectDescription(doc, text) {
  const head = doc.preamble.length && /^#\s/.test(doc.preamble[0]) ? [doc.preamble[0]] : [];
  const body = String(text || '').trim();
  doc.preamble = body ? [...head, ...(head.length ? [''] : []), ...safeLines(body)] : head;
}

/** Front matter "key: value" lines as an object. */
export function frontMatterFields(doc) {
  const out = {};
  for (const l of (doc.frontMatter || '').split('\n')) { const m = l.match(/^([\w-]+):\s*(.*)$/); if (m) out[m[1]] = m[2].trim(); }
  return out;
}

/** Set (value) or remove (null) front matter keys. */
export function setFrontMatterFields(doc, fields) {
  let lines = (doc.frontMatter || '').split('\n').filter((l) => l.trim());
  for (const [k, v] of Object.entries(fields)) {
    lines = lines.filter((l) => !l.startsWith(k + ':'));
    if (v != null) lines.push(`${k}: ${v}`);
  }
  doc.frontMatter = lines.length ? lines.join('\n') : null;
}

/** A fresh file for a new project. */
export function newProjectFile(name) {
  return `# ${name}\n`;
}

/** Tasks of a section in document order, subtasks right after their parent: [{ task, parent, depth }]. */
export function sectionTasks(section) {
  const res = [];
  const walk = (list, parent, depth) => { for (const t of list) if (t.kind === 'task') { res.push({ task: t, parent, depth }); walk(t.subtasks || [], t, depth + 1); } };
  walk(section.items, null, 0);
  return res;
}

/** All tasks in a doc (subtasks included), with their section and parent task. */
export function allTasks(doc) {
  const res = [];
  for (const s of doc.sections) for (const x of sectionTasks(s)) res.push({ task: x.task, section: s, parent: x.parent, depth: x.depth });
  return res;
}

/** { section, list (the array holding it), index, task, parent } or null. */
export function findTask(doc, id) {
  for (const s of doc.sections) {
    const hit = findIn(s.items, id, null);
    if (hit) return { section: s, ...hit };
  }
  return null;
}
function findIn(list, id, parent) {
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t.id === id) return { list, index: i, task: t, parent };
    if (t.subtasks?.length) { const h = findIn(t.subtasks, id, t); if (h) return h; }
  }
  return null;
}

/** Sort key used by views: priority, then urgency, then due date. */
export function compareTasks(a, b) {
  if (a.priority !== b.priority) return a.priority - b.priority;
  if ((a.urgency || 5) !== (b.urgency || 5)) return (a.urgency || 5) - (b.urgency || 5);
  if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
  return a.due ? -1 : b.due ? 1 : 0;
}
