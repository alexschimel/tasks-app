import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTaskLine, parseFile, serializeFile, formatTaskLine, makeTask } from '../core/format.js';

test('repeated tokens parse to one value each', () => {
  const t = parseTaskLine('Call bank !u1 !p2 !u1 !p1 @admin @Admin @x due:2026-12-03 due:2026-12-09');
  assert.equal(t.title, 'Call bank');
  assert.equal(t.priority, 1);
  assert.equal(t.urgency, 1);
  assert.deepEqual(t.labels, ['admin', 'x']);
  assert.equal(t.due, '2026-12-03');
});

test('a messy line is written back cleanly', () => {
  const doc = parseFile('# P\n\n- [ ] Call bank !u1 !u1 !p3 !p2 @a @a\n');
  assert.equal(serializeFile(doc), '# P\n\n- [ ] Call bank !p2 !u1 @a\n');
});

test('tokens left in a title never duplicate the fields', () => {
  const line = formatTaskLine(makeTask({ title: 'Pay rent !u1 !p1 @home', priority: 1, urgency: 1, labels: ['home'] }));
  assert.equal(line, '- [ ] Pay rent !p1 !u1 @home');
  // The field wins over a stray token in the title.
  assert.equal(formatTaskLine(makeTask({ title: 'X !u3', urgency: 1 })), '- [ ] X !u1');
  assert.equal(formatTaskLine(makeTask({ title: 'X !p3' })), '- [ ] X !p3');
});

test('setting a new priority or urgency replaces the old one', () => {
  const t = parseTaskLine('Y !p2 !u1');
  const line = formatTaskLine(makeTask({ ...t, priority: 1, urgency: 2 }));
  assert.equal(line, '- [ ] Y !p1 !u2');
});

test('an older urgency label is never written next to the urgency token', async () => {
  assert.equal(formatTaskLine(makeTask({ title: 'Z', urgency: 1, labels: ['do_ASAP', 'home'] })), '- [ ] Z !u1 @home');
  assert.equal(formatTaskLine(makeTask({ title: 'Z', labels: ['do_soon'] })), '- [ ] Z !u2');
});

test('quick add takes each shortcut once', async () => {
  const { parseQuickAdd } = await import('../core/quickadd.js');
  const q = parseQuickAdd('Call u1 p2 !p1 u1 @a @A');
  assert.equal(q.title, 'Call');
  assert.equal(q.priority, 1);
  assert.equal(q.urgency, 1);
  assert.deepEqual(q.labels, ['a']);
});

test('setting priority on a task with repeated Do ASAP saves one of each', async () => {
  const { Workspace } = await import('../core/workspace.js');
  const files = { 'Work/tasks.md': '# Work\n\n- [ ] Report !u1 !u1 @do_ASAP\n- [ ] Sub parent\n  - [ ] Child !p2 !p2\n' };
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + files[path].length })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; return p + t.length; },
    async commit(ch) { for (const c of ch) files[c.path] = c.text; return {}; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const find = (t) => ws.everyTask().find((x) => x.task.title === t);
  await ws.updateTask('Work', find('Report').task.id, { priority: 1 });
  await ws.updateTask('Work', find('Child').task.id, { urgency: 1 });
  const text = files['Work/tasks.md'].replace(/ (created|modified):\S+/g, '');
  assert.equal(text, '# Work\n\n- [ ] Report !p1 !u1\n- [ ] Sub parent\n  - [ ] Child !p2 !u1\n');
});

test('u4 is Waiting, u5 means no urgency', async () => {
  const { URGENCY } = await import('../core/format.js');
  const { parseQuickAdd } = await import('../core/quickadd.js');
  assert.equal(URGENCY[4], 'Waiting');
  assert.equal(parseTaskLine('Reply from Sam !u4').urgency, 4);
  assert.equal(parseTaskLine('Whenever !u5').urgency, null);
  assert.equal(formatTaskLine(makeTask({ ...parseTaskLine('Whenever !u5') })), '- [ ] Whenever');
  assert.equal(parseTaskLine('Old @waiting').urgency, 4);
  assert.equal(parseQuickAdd('Call back u5').urgency, null);
  assert.equal(parseQuickAdd('Call back u4').urgency, 4);
});
