// MCP tools over one Workspace (the work space). Reuses core/ for all task logic.

import { allTasks, compareTasks } from '../core/format.js';
import { INBOX } from '../core/workspace.js';

// ---------- task references ----------
// core/ gives tasks random in-memory ids, which don't survive between
// requests. Tools use a stable reference instead: "<project>#<n>-<hash>",
// the task's position in its file plus a short hash of its title. If the
// file changed, the hash finds the task again; if it can't, the caller is
// told to list tasks again.

function titleHash(title) {
  let h = 2166136261;
  for (const c of title.trim().toLowerCase()) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 5);
}
const refOf = (project, n, task) => `${project}#${n}-${titleHash(task.title)}`;

function resolve(ws, ref) {
  const m = String(ref || '').match(/^(.*)#(\d+)-([0-9a-f]{5})$/);
  if (!m) throw new UserError(`"${ref}" is not a task id. Use the id field from list_tasks.`);
  const [, project, n, hash] = m;
  if (!ws.projects.has(project)) throw new UserError(`Project "${project}" no longer exists. List tasks again.`);
  const tasks = allTasks(ws.doc(project)).map((x) => x.task);
  let task = tasks[Number(n)];
  if (!task || titleHash(task.title) !== hash) {
    const same = tasks.filter((t) => titleHash(t.title) === hash);
    if (same.length !== 1) throw new UserError('That task changed or moved since it was listed. List tasks again and retry.');
    task = same[0];
  }
  return { project, task };
}

export class UserError extends Error {}

// ---------- shapes ----------

function view(project, n, task, section) {
  const out = { id: refOf(project, n, task), title: task.title, project };
  if (section?.name) out.section = section.name;
  out.priority = 'p' + task.priority;
  if (task.labels.length) out.labels = task.labels;
  if (task.due) out.due = task.due;
  if (task.description) out.description = task.description;
  if (task.done) out.done = true;
  return out;
}

function viewTask(ws, project, task) {
  const list = allTasks(ws.doc(project));
  const n = list.findIndex((x) => x.task === task || x.task.id === task.id);
  return view(project, n, list[n].task, list[n].section);
}

const projectNames = (ws) => [...new Set([INBOX, ...ws.projects.keys(), ...ws.folders])]
  .filter((p) => !p.split('/').some((s) => s.startsWith('.')))
  .sort((a, b) => (a === INBOX ? -1 : b === INBOX ? 1 : a.localeCompare(b)));

function requireProject(ws, project) {
  if (project === INBOX || ws.projects.has(project) || ws.folders.has(project)) return project;
  const lower = projectNames(ws).find((p) => p.toLowerCase() === String(project).toLowerCase());
  if (lower) return lower;
  throw new UserError(`No project called "${project}". Existing projects: ${projectNames(ws).join(', ')}. Use add_project first if you meant a new one.`);
}

const PRIORITY = { type: 'string', enum: ['p1', 'p2', 'p3', 'p4'], description: 'p1 = urgent (red), p2 = high (orange), p3 = medium (blue), p4 = normal (default).' };
const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Date as YYYY-MM-DD.' };
const prio = (p) => (p == null ? undefined : Number(String(p).replace(/^p/i, '')));
const checkDate = (d) => { if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new UserError(`Dates must be YYYY-MM-DD, got "${d}".`); return d || null; };
const cleanLabels = (ls) => (ls || []).map((l) => String(l).replace(/^@/, '').trim().replace(/[\s@]+/g, '-')).filter(Boolean);

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

// ---------- tools ----------

export const TOOLS = [
  {
    name: 'list_projects',
    title: 'List projects',
    description: 'List all work projects (nested with "/") with their sections and how many open tasks each has. Call this before adding tasks to pick the right project.',
    annotations: READ,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ws) {
      return {
        projects: projectNames(ws).map((p) => {
          const doc = ws.doc(p);
          return {
            project: p,
            sections: doc.sections.slice(1).map((s) => s.name),
            open_tasks: allTasks(doc).filter((x) => !x.task.done).length,
          };
        }),
      };
    },
  },
  {
    name: 'list_tasks',
    title: 'List tasks',
    description: 'List work tasks, sorted by priority then due date. All filters are optional and combine with AND. With no filters, returns every open task. Each task has an id to pass to the other tools.',
    annotations: READ,
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Only this project (and its sub-projects), e.g. "Clients/Acme". Use "Inbox" for the inbox.' },
        label: { type: 'string', description: 'Only tasks with this label (without @).' },
        priority: { ...PRIORITY, description: 'Only tasks with this priority.' },
        due_on_or_before: { ...DATE, description: 'Only tasks due on or before this date (use today\'s date for "today and overdue").' },
        due_on_or_after: { ...DATE, description: 'Only tasks due on or after this date.' },
        no_due_date: { type: 'boolean', description: 'true: only tasks without a due date.' },
        search: { type: 'string', description: 'Case-insensitive text to find in the title or description.' },
        include_done: { type: 'boolean', description: 'Also include completed tasks. Default false.' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum tasks to return. Default 200.' },
      },
      additionalProperties: false,
    },
    async run(ws, a) {
      const proj = a.project ? requireProject(ws, a.project) : null;
      const q = a.search?.toLowerCase();
      const res = [];
      for (const p of projectNames(ws)) {
        if (proj && p !== proj && !p.startsWith(proj + '/')) continue;
        allTasks(ws.doc(p)).forEach(({ task, section }, n) => {
          if (task.done && !a.include_done) return;
          if (a.label && !task.labels.some((l) => l.toLowerCase() === a.label.replace(/^@/, '').toLowerCase())) return;
          if (a.priority && task.priority !== prio(a.priority)) return;
          if (a.due_on_or_before && !(task.due && task.due <= a.due_on_or_before)) return;
          if (a.due_on_or_after && !(task.due && task.due >= a.due_on_or_after)) return;
          if (a.no_due_date && task.due) return;
          if (q && !(task.title + '\n' + task.description).toLowerCase().includes(q)) return;
          res.push({ task, v: view(p, n, task, section) });
        });
      }
      res.sort((x, y) => (x.task.done - y.task.done) || compareTasks(x.task, y.task));
      const limit = a.limit || 200;
      return { count: res.length, tasks: res.slice(0, limit).map((x) => x.v), ...(res.length > limit ? { truncated: true } : {}) };
    },
  },
  {
    name: 'add_task',
    title: 'Add task',
    description: 'Add a task to the work list. Goes to the Inbox unless a project is given. The project must already exist (see list_projects); a missing section is created.',
    annotations: WRITE,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short task name. Put details in description.' },
        project: { type: 'string', description: 'Project path, e.g. "Clients/Acme". Default "Inbox".' },
        section: { type: 'string', description: 'Section name inside the project.' },
        priority: PRIORITY,
        labels: { type: 'array', items: { type: 'string' }, description: 'Labels without @, e.g. ["email", "waiting"].' },
        due: DATE,
        description: { type: 'string', description: 'Longer notes, Markdown allowed.' },
      },
      required: ['title'],
      additionalProperties: false,
    },
    async run(ws, a) {
      if (!a.title?.trim()) throw new UserError('title is required.');
      const project = requireProject(ws, a.project || INBOX);
      const task = await ws.addTask(project, {
        title: a.title.trim(), priority: prio(a.priority) || 4, labels: cleanLabels(a.labels),
        due: checkDate(a.due), description: a.description || '',
      }, a.section || null);
      return { added: viewTask(ws, project, task) };
    },
  },
  {
    name: 'update_task',
    title: 'Edit task',
    description: 'Change a task: any of title, priority, labels (replaces the list), due date, description, done state, or move it to another project/section. Only the fields you pass are changed.',
    annotations: WRITE,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task id from list_tasks.' },
        title: { type: 'string' },
        priority: PRIORITY,
        labels: { type: 'array', items: { type: 'string' }, description: 'New full list of labels (without @). [] removes all.' },
        due: { type: 'string', description: 'New due date YYYY-MM-DD, or "" to remove it.' },
        description: { type: 'string', description: 'New description (replaces the old one). "" removes it.' },
        done: { type: 'boolean', description: 'true completes the task, false reopens it.' },
        move_to_project: { type: 'string', description: 'Move the task to this existing project.' },
        move_to_section: { type: 'string', description: 'Move the task to this section ("" for the top of the project).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    async run(ws, a) {
      let { project, task } = resolve(ws, a.id);
      const changes = {};
      if (a.title != null) { if (!a.title.trim()) throw new UserError('title cannot be empty.'); changes.title = a.title.trim(); }
      if (a.priority != null) changes.priority = prio(a.priority);
      if (a.labels != null) changes.labels = cleanLabels(a.labels);
      if (a.due != null) changes.due = checkDate(a.due);
      if (a.description != null) changes.description = a.description;
      if (a.done != null) changes.done = a.done;
      if (Object.keys(changes).length) task = await ws.updateTask(project, task.id, changes);
      if (a.move_to_project != null || a.move_to_section != null) {
        const to = a.move_to_project ? requireProject(ws, a.move_to_project) : project;
        const section = a.move_to_section != null ? (a.move_to_section || null) : (to === project ? sectionName(ws, project, task) : null);
        await ws.moveTask(project, task.id, to, section);
        project = to;
      }
      const found = ws.locate(task.id);
      return { updated: viewTask(ws, found.project, found.task) };
    },
  },
  {
    name: 'complete_task',
    title: 'Complete task',
    description: 'Mark a task as done. It stays in the file (ticked) until clear_completed is used.',
    annotations: WRITE,
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Task id from list_tasks.' } }, required: ['id'], additionalProperties: false },
    async run(ws, a) {
      const { project, task } = resolve(ws, a.id);
      await ws.updateTask(project, task.id, { done: true });
      return { completed: viewTask(ws, project, task) };
    },
  },
  {
    name: 'delete_task',
    title: 'Delete task',
    description: 'Delete a task completely (for duplicates or mistakes; use complete_task for finished work). Git history keeps a copy.',
    annotations: DESTROY,
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Task id from list_tasks.' } }, required: ['id'], additionalProperties: false },
    async run(ws, a) {
      const { project, task } = resolve(ws, a.id);
      await ws.deleteTask(project, task.id);
      return { deleted: { title: task.title, project } };
    },
  },
  {
    name: 'add_project',
    title: 'Add project',
    description: 'Create a work project. Use parent for a sub-project, e.g. name "Acme", parent "Clients".',
    annotations: WRITE,
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, parent: { type: 'string', description: 'Existing parent project path.' } },
      required: ['name'],
      additionalProperties: false,
    },
    async run(ws, a) {
      const parent = a.parent ? requireProject(ws, a.parent) : null;
      return { project: await ws.addProject(a.name, parent) };
    },
  },
  {
    name: 'add_section',
    title: 'Add section',
    description: 'Add a section (a heading that groups tasks) to a project.',
    annotations: WRITE,
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string' }, name: { type: 'string' } },
      required: ['project', 'name'],
      additionalProperties: false,
    },
    async run(ws, a) {
      const project = requireProject(ws, a.project);
      await ws.addSection(project, a.name);
      return { project, sections: ws.doc(project).sections.slice(1).map((s) => s.name) };
    },
  },
  {
    name: 'clear_completed',
    title: 'Clear completed tasks',
    description: 'Remove ticked (done) tasks from a project, or from every project if none is given, to tidy the list. Git history keeps them.',
    annotations: DESTROY,
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string', description: 'Only this project (not its sub-projects). Omit for all projects.' } },
      additionalProperties: false,
    },
    async run(ws, a) {
      const targets = a.project ? [requireProject(ws, a.project)] : [...ws.projects.keys()];
      let removed = 0;
      for (const p of targets) {
        const n = allTasks(ws.doc(p)).filter((x) => x.task.done).length;
        if (!n) continue;
        await ws.edit(p, (doc) => { for (const s of doc.sections) s.items = s.items.filter((it) => !(it.kind === 'task' && it.done)); }, `Clear ${n} completed task${n > 1 ? 's' : ''}`);
        removed += n;
      }
      return { removed };
    },
  },
];

function sectionName(ws, project, task) {
  return allTasks(ws.doc(project)).find((x) => x.task.id === task.id)?.section.name || null;
}

export const INSTRUCTIONS = `These tools manage Alex's WORK to-do list (not personal tasks). It works like Todoist: projects (nested with "/"), sections inside projects, an Inbox, priorities p1 (urgent) to p4 (normal), labels, due dates and a description per task.
- Before adding, call list_projects and file the task in the best matching project; use the Inbox when unsure. Don't create projects unless asked.
- Task ids come from list_tasks and can go stale after other edits; if a tool says so, list again.
- "Today" means tasks due on or before today's date (overdue included).
- To tidy or consolidate: list tasks, then merge duplicates (update one, delete the others), move stray Inbox tasks into projects, and fix priorities or labels. Summarise what you plan to change before deleting anything.
- Every change is a Git commit in the tasks-work repository, so mistakes can be undone from history.`;
