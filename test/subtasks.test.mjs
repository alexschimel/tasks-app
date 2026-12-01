import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile, serializeFile, allTasks } from '../core/format.js';
import { Workspace } from '../core/workspace.js';
import { revertText } from '../core/undo.js';

const file = `# Training

- [ ] Watch JB videos !p2
  Notes about the series.

  Second paragraph.
  - [ ] Part 1
  - [x] Part 2
    Took notes.
    - [ ] Re-watch the end
  - [ ] Part 3
- [ ] Other
`;

test('subtasks parse apart from the description and round-trip', () => {
  const doc = parseFile(file);
  const [t, other] = doc.sections[0].items;
  assert.equal(t.description, 'Notes about the series.\n\nSecond paragraph.');
  assert.deepEqual(t.subtasks.map((x) => [x.title, x.done]), [['Part 1', false], ['Part 2', true], ['Part 3', false]]);
  assert.equal(t.subtasks[1].description, 'Took notes.');
  assert.equal(t.subtasks[1].subtasks[0].title, 'Re-watch the end');
  assert.equal(other.title, 'Other');
  assert.equal(serializeFile(doc), file);
  assert.equal(allTasks(doc).length, 6);
  // A description line that looks like a subtask stays text.
  t.description = 'Steps:\n- [ ] not a subtask';
  const back = parseFile(serializeFile(doc));
  assert.equal(back.sections[0].items[0].description, 'Steps:\n- [ ] not a subtask');
  assert.equal(back.sections[0].items[0].subtasks.length, 3);
});

test('add, move in and out of subtasks, bin and restore', async () => {
  const files = { 'P/tasks.md': '# P\n\n- [ ] Parent\n- [ ] Loose\n\n## Later\n\n- [ ] L\n' };
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: files[path] })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, x) { files[p] = x; return x; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const id = (t) => allTasks(ws.doc('P')).find((x) => x.task.title === t).task.id;
  const plain = (t) => t.replace(/ (created|modified|deleted):\d{4}-\d{2}-\d{2}/g, '');
  await ws.addTask('P', { title: 'Child' }, null, id('Parent'));
  assert.equal(plain(files['P/tasks.md']), '# P\n\n- [ ] Parent\n  - [ ] Child\n- [ ] Loose\n\n## Later\n\n- [ ] L\n');
  await ws.placeTask('P', id('Loose'), null, null, id('Parent'));      // Loose becomes a subtask (at the end)
  await ws.placeTask('P', id('L'), null, id('Child'), id('Parent'));    // L from another section, before Child
  assert.equal(plain(files['P/tasks.md']), '# P\n\n- [ ] Parent\n  - [ ] L\n  - [ ] Child\n  - [ ] Loose\n\n## Later\n');
  await ws.placeTask('P', id('Child'), 'Later', null);                   // back out, into Later
  assert.equal(plain(files['P/tasks.md']), '# P\n\n- [ ] Parent\n  - [ ] L\n  - [ ] Loose\n\n## Later\n\n- [ ] Child\n');
  await ws.updateTask('P', id('Loose'), { done: true });
  assert.equal(await ws.binCompleted('P'), 1);
  await ws.deleteTask('P', id('Parent'));                                // the parent goes with its subtasks
  assert.equal(plain(files['Bin/tasks.md']).split('\n').slice(4).join('\n'), '## P\n\n- [x] Loose\n- [ ] Parent\n  - [ ] L\n');
  await ws.restoreTask(ws.binItems().find((x) => x.task.title === 'Parent').id);
  assert.match(plain(files['P/tasks.md']), /- \[ \] Parent\n  - \[ \] L\n/);
});

test('undo an agent turning a task into a subtask, and a subtask edit', () => {
  const before = '# P\n\n- [ ] A\n  - [ ] A1\n- [ ] B\n';
  const after = '# P\n\n- [ ] A\n  - [ ] A1 !p1\n  - [ ] B\n';
  assert.equal(revertText(before, after, after).text, before);
  // I added a subtask under B since: B still goes back to the top level, with my subtask.
  const r = revertText(before, after, '# P\n\n- [ ] A\n  - [ ] A1 !p1\n  - [ ] B\n    - [ ] Mine\n');
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.text, '# P\n\n- [ ] A\n  - [ ] A1\n- [ ] B\n  - [ ] Mine\n');
  // Undo an agent-added parent refuses if I added a subtask under it.
  const r2 = revertText('# P\n', '# P\n\n- [ ] New\n', '# P\n\n- [ ] New\n  - [ ] Mine\n');
  assert.deepEqual(r2.conflicts, ['New']);
  // An agent adding a task with subtasks is undone completely.
  assert.equal(revertText('# P\n', '# P\n\n- [ ] New\n  - [ ] Sub\n', '# P\n\n- [ ] New\n  - [ ] Sub\n').text, '# P\n');
  // An agent deleting a task with subtasks: all come back.
  assert.equal(revertText(before, '# P\n\n- [ ] B\n', '# P\n\n- [ ] B\n').text, before);
});
