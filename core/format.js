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
//   - Indented lines right under a task are its description (kept verbatim).
//   - "## Heading" starts a section. Anything else is kept as-is.
//   - Text between "# Title" and the first task or section is the project's
//     description; text between "## Section" and its first task is that
//     section's description.
//   - Tokens in the task line: !p1..!p4 priority, !u1..!u4 urgency,
//     @label, due:YYYY-MM-DD.
//   - created:YYYY-MM-DD and modified:YYYY-MM-DD are set automatically when
//     a task is added or changed (older tasks may have neither).
//   - Deleted items go to the Bin folder (see workspace.js); a binned task
//     carries deleted:YYYY-MM-DD.
//   - Urgency levels: 1 Do ASAP, 2 Do soon, 3 Do sometimes, 4 Do one day.
//     No !u token means no urgency. Old Todoist-style labels @do_ASAP,
//     @do_soon, @do_sometimes and @do_one_day are read as urgency too.

const TASK_RE = /^[-*+] \[( |x|X)\]\s?(.*)$/;
const SECTION_RE = /^##\s+(.+?)\s*#*\s*$/;
const PRIORITY_RE = /(^|\s)!p([1-4])(?=\s|$)/i;
const URGENCY_RE = /(^|\s)!u([1-4])(?=\s|$)/i;

export const URGENCY = { 1: 'Do ASAP', 2: 'Do soon', 3: 'Do sometimes', 4: 'Do one day' };
const URGENCY_LABELS = { doasap: 1, dosoon: 2, dosometimes: 3, dooneday: 4 };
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
  const p = rest.match(PRIORITY_RE);
  if (p) { priority = Number(p[2]); rest = rest.replace(PRIORITY_RE, '$1'); }
  const u = rest.match(URGENCY_RE);
  if (u) { urgency = Number(u[2]); rest = rest.replace(URGENCY_RE, '$1'); }
  const d = rest.match(DUE_RE);
  if (d) { due = d[2]; rest = rest.replace(DUE_RE, '$1'); }
  let created = null, modified = null;
  const c = rest.match(CREATED_RE);
  if (c) { created = c[2]; rest = rest.replace(CREATED_RE, '$1'); }
  const m = rest.match(MODIFIED_RE);
  if (m) { modified = m[2]; rest = rest.replace(MODIFIED_RE, '$1'); }
  let deleted = null;
  const x = rest.match(DELETED_RE);
  if (x) { deleted = x[2]; rest = rest.replace(DELETED_RE, '$1'); }
  rest = rest.replace(LABEL_RE, (_, pre, name) => { if (!labels.includes(name)) labels.push(name); return pre; });
  labels = labels.filter((l) => {
    const level = URGENCY_LABELS[labelKey(l)];
    if (!level) return true;
    if (urgency == null) urgency = level;
    return false;
  });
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
      const ind = task._desc.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length);
      const cut = ind.length ? Math.min(...ind) : 0;
      task.description = task._desc.map((l) => l.slice(cut)).join('\n').replace(/\s+$/, '');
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
  const parts = [task.title.replace(/\s*\n\s*/g, ' ').trim() || 'Untitled'];
  if (task.priority && task.priority < 4) parts.push('!p' + task.priority);
  if (task.urgency) parts.push('!u' + task.urgency);
  for (const l of task.labels || []) parts.push('@' + l.replace(/[\s@]+/g, '-'));
  if (task.due) parts.push('due:' + task.due);
  if (task.created) parts.push('created:' + task.created);
  if (task.modified) parts.push('modified:' + task.modified);
  if (task.deleted) parts.push('deleted:' + task.deleted);
  return `- [${task.done ? 'x' : ' '}] ${parts.join(' ')}`;
}

/** Serialize a model back to Markdown. */
export function serializeFile(doc) {
  const out = [];
  if (doc.frontMatter != null) out.push('---', doc.frontMatter, '---', '');
  if (doc.preamble.length) out.push(...doc.preamble, '');
  const writeItems = (items) => {
    for (const it of items) {
      if (it.kind === 'raw') { out.push(it.text); continue; }
      out.push(formatTaskLine(it));
      if (it.description && it.description.trim()) {
        for (const l of it.description.replace(/\s+$/, '').split('\n')) out.push(l.trim() === '' ? '' : '  ' + l);
      }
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

/** All tasks in a doc, with their section name. */
export function allTasks(doc) {
  const res = [];
  for (const s of doc.sections) for (const it of s.items) if (it.kind === 'task') res.push({ task: it, section: s });
  return res;
}

export function findTask(doc, id) {
  for (const s of doc.sections) {
    const idx = s.items.findIndex((it) => it.id === id);
    if (idx >= 0) return { section: s, index: idx, task: s.items[idx] };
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
