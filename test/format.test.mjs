import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile, serializeFile } from '../core/format.js';
import { parseQuickAdd } from '../core/quickadd.js';
import { Workspace } from '../core/workspace.js';

const sample = `---
color: blue
---

# Groceries

Notes about this project.

- [ ] Buy milk !p1 @errands @shop due:2026-12-01
  Semi-skimmed.

  - a nested bullet
      deeper
- [x] Done thing
- [ ] Email bob@example.com about it
Some loose line

## Weekend

- [ ] Bake bread !p3
`;

test('parses tasks, sections, tokens and descriptions', () => {
  const d = parseFile(sample);
  assert.equal(d.frontMatter, 'color: blue');
  assert.deepEqual(d.preamble, ['# Groceries', '', 'Notes about this project.']);
  const [a, b, c] = d.sections[0].items;
  assert.equal(a.title, 'Buy milk');
  assert.equal(a.priority, 1);
  assert.deepEqual(a.labels, ['errands', 'shop']);
  assert.equal(a.due, '2026-12-01');
  assert.equal(a.description, 'Semi-skimmed.\n\n- a nested bullet\n    deeper');
  assert.equal(b.done, true);
  assert.equal(c.title, 'Email bob@example.com about it');
  assert.deepEqual(c.labels, []);
  assert.equal(d.sections[0].items[3].text, 'Some loose line');
  assert.equal(d.sections[1].name, 'Weekend');
  assert.equal(d.sections[1].items[0].priority, 3);
});

test('round-trips without changing a well-formed file', () => {
  const once = serializeFile(parseFile(sample));
  assert.equal(serializeFile(parseFile(once)), once);
  assert.equal(once, sample);
});

test('forgiving of messy hand edits', () => {
  const d = parseFile('* [X] star bullet\r\n-  not a task\n\tTabbed line\n##   Spaced   \n');
  assert.equal(d.sections[0].items[0].done, true);
  assert.equal(d.sections[1].name, 'Spaced');
});

test('quick add', () => {
  const now = new Date(2026, 10, 30); // Monday
  assert.deepEqual(parseQuickAdd('Call mum tomorrow p1 @phone #Family', now),
    { title: 'Call mum', priority: 1, urgency: null, labels: ['phone'], due: '2026-12-01', project: 'Family' });
  assert.equal(parseQuickAdd('Gym friday', now).due, '2026-12-04');
  assert.equal(parseQuickAdd('Read up on p100 values', now).priority, 4);
});

test('workspace with in-memory store', async () => {
  const files = {};
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: files[path].length + ':' + path })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; return t.length + ':' + p; },
    async commit(ch) { for (const c of ch) { if (c.delete) delete files[c.path]; else if (c.from) { files[c.path] = files[c.from]; delete files[c.from]; } else files[c.path] = c.text; } return {}; },
  };
  const ws = new Workspace(store);
  await ws.addProject('Home');
  await ws.addProject('Garden', 'Home');
  const t = await ws.addTask('Home/Garden', { title: 'Mow', priority: 2 }, 'Summer');
  assert.match(files['Home/Garden/tasks.md'], /## Summer\n\n- \[ \] Mow !p2/);
  await ws.updateTask('Home/Garden', t.id, { done: true });
  assert.match(files['Home/Garden/tasks.md'], /- \[x\] Mow/);
  await ws.moveTask('Home/Garden', t.id, 'Inbox');
  assert.match(files['Inbox/tasks.md'], /Mow/);
  await ws.moveProject('Home/Garden', 'Garden');
  assert.ok(files['Garden/tasks.md']);
  await ws.sync();
  assert.deepEqual(ws.tree().map((n) => n.name), ['Home', 'Garden']); // a moved project goes last
});

test('urgency token, legacy labels and quick add', () => {
  const d = parseFile('- [ ] Call bank !p2 !u1 @phone\n- [ ] Old one @do_soon @follow_up\n- [ ] Plain\n');
  const [a, b, c] = d.sections[0].items;
  assert.equal(a.urgency, 1);
  assert.equal(b.urgency, 2);
  assert.deepEqual(b.labels, ['follow_up']);
  assert.equal(c.urgency, null);
  assert.equal(serializeFile(d), '- [ ] Call bank !p2 !u1 @phone\n- [ ] Old one !u2 @follow_up\n- [ ] Plain\n');
  assert.equal(parseQuickAdd('Fix bug u1 p2').urgency, 1);
  assert.equal(parseQuickAdd('Buy U2 tickets').urgency, null);
  assert.equal(parseQuickAdd('Buy U2 tickets').title, 'Buy U2 tickets');
});

test('drag and drop places a task, merging with remote edits', async () => {
  const files = { 'P/tasks.md': '# P\n\n- [ ] A\n- [ ] B\n- [ ] C\n- [ ] A\n\n## Later\n\n- [ ] D\n' };
  let n = 0;
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: String(n) })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; return String(++n); },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const ids = () => ws.doc('P').sections.map((s) => s.items.filter((t) => t.kind === 'task').map((t) => t.title).join(''));
  const id = (title, nth = 0) => ws.doc('P').sections.flatMap((s) => s.items).filter((t) => t.title === title)[nth].id;
  await ws.placeTask('P', id('C'), null, id('A'));          // C to the top
  assert.deepEqual(ids(), ['CABA', 'D']);
  await ws.placeTask('P', id('A'), null, id('A', 1));       // first A just before the second A
  assert.deepEqual(ids(), ['CBAA', 'D']);
  await ws.placeTask('P', id('B'), 'Later', null);          // B to the end of Later
  assert.deepEqual(ids(), ['CAA', 'DB']);
  assert.equal(files['P/tasks.md'], '# P\n\n- [ ] C\n- [ ] A\n- [ ] A\n\n## Later\n\n- [ ] D\n- [ ] B\n');
  // Replay onto a file that changed elsewhere: anchor found by title.
  const { applyOp } = await import('../core/workspace.js');
  const doc = parseFile('- [ ] X\n- [ ] C\n- [ ] A\n');
  applyOp(doc, { kind: 'place', match: { title: 'A', section: null, nth: 0 }, section: null, before: { title: 'X', section: null, nth: 0 } });
  assert.equal(serializeFile(doc), '- [ ] A\n- [ ] X\n- [ ] C\n');
});

test('project and section descriptions', async () => {
  const { projectDescription, setProjectDescription } = await import('../core/format.js');
  const text = '# Trip\n\nPlanning the summer trip.\n\nBudget 2k.\n\n- [ ] Book\n\n## Packing\n\nCheck the weather first.\n\n- [ ] Socks\n';
  const doc = parseFile(text);
  assert.equal(projectDescription(doc), 'Planning the summer trip.\n\nBudget 2k.');
  assert.equal(doc.sections[1].description, 'Check the weather first.');
  assert.equal(serializeFile(doc), text);
  setProjectDescription(doc, '');
  doc.sections[1].description = 'Line one\n- [ ] not a task\n## not a section';
  const out = serializeFile(doc);
  assert.equal(out, '# Trip\n\n- [ ] Book\n\n## Packing\n\nLine one\n\\- [ ] not a task\n\\## not a section\n\n- [ ] Socks\n');
  const back = parseFile(out);
  assert.equal(back.sections.length, 2);
  assert.equal(back.sections[1].description, 'Line one\n- [ ] not a task\n## not a section');
  assert.equal(back.sections[1].items.length, 1);
});

test('created and modified stamps', async () => {
  const t = parseFile('- [ ] Call bank !p2 due:2026-12-05 created:2026-11-01 modified:2026-11-20\n').sections[0].items[0];
  assert.equal(t.title, 'Call bank');
  assert.equal(t.created, '2026-11-01');
  assert.equal(t.modified, '2026-11-20');
  const files = { 'P/tasks.md': '# P\n\n- [ ] Old task\n' };
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: files[path] })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, x) { files[p] = x; return x; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  await ws.addTask('P', { title: 'New' });
  assert.match(files['P/tasks.md'], new RegExp(`- \\[ \\] New created:${today} modified:${today}`));
  const old = ws.doc('P').sections[0].items[0];
  await ws.placeTask('P', old.id, null, null);                  // reordering is not a change
  assert.match(files['P/tasks.md'], /- \[ \] Old task\n/);
  await ws.updateTask('P', old.id, { priority: 1, created: '1999-01-01' });
  assert.match(files['P/tasks.md'], new RegExp(`- \\[ \\] Old task !p1 modified:${today}\n`)); // no invented created date
});
