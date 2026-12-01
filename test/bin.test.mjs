import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace, BIN } from '../core/workspace.js';

function memStore(files) {
  let n = 0;
  return {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + ':' + files[path].length + ':' + n })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; n++; return p + ':' + t.length + ':' + n; },
    async commit(ch) { for (const c of ch) { if (c.delete) delete files[c.path]; else if (c.from) { files[c.path] = files[c.from]; delete files[c.from]; } else files[c.path] = c.text; } n++; return {}; },
  };
}
const strip = (t) => t.replace(/ (created|modified|deleted):\d{4}-\d{2}-\d{2}/g, '');
const title = (ws, p, t) => ws.doc(p).sections.flatMap((s) => s.items).find((x) => x.title === t);

test('tasks and sections go to the Bin and come back', async () => {
  const files = { 'Home/tasks.md': '# Home\n\n- [ ] Paint\n- [x] Fix tap\n\n## Garden\n\nOutdoor stuff.\n\n- [ ] Mow\n- [x] Rake\n' };
  const ws = new Workspace(memStore(files));
  await ws.sync();
  await ws.deleteTask('Home', title(ws, 'Home', 'Paint').id);
  assert.equal(strip(files['Home/tasks.md']), '# Home\n\n- [x] Fix tap\n\n## Garden\n\nOutdoor stuff.\n\n- [ ] Mow\n- [x] Rake\n');
  assert.match(files['Bin/tasks.md'], /^# Bin\n\nDeleted items[^\n]*\n\n## Home\n\n- \[ \] Paint created:\d{4}|^# Bin\n\nDeleted items[^\n]*\n\n## Home\n\n- \[ \] Paint deleted:\d{4}/);
  assert.equal(ws.everyTask().some((x) => x.task.title === 'Paint'), false);
  assert.equal(await ws.binCompleted('Home'), 2);
  assert.equal(strip(files['Home/tasks.md']), '# Home\n\n## Garden\n\nOutdoor stuff.\n\n- [ ] Mow\n');
  assert.equal(strip(files['Bin/tasks.md']).split('\n').slice(4).join('\n'), '## Home\n\n- [ ] Paint\n- [x] Fix tap\n\n## Home > Garden\n\n- [x] Rake\n');
  await ws.deleteSection('Home', 'Garden');
  assert.equal(strip(files['Home/tasks.md']), '# Home\n');
  const items = ws.binItems();
  assert.deepEqual(items.map((i) => [i.task.title, i.from, i.section]), [['Paint', 'Home', null], ['Fix tap', 'Home', null], ['Rake', 'Home', 'Garden'], ['Mow', 'Home', 'Garden']]);
  await ws.restoreTask(items.find((i) => i.task.title === 'Mow').id);
  await ws.restoreTask(items.find((i) => i.task.title === 'Paint').id);
  assert.equal(strip(files['Home/tasks.md']), '# Home\n\n- [ ] Paint\n\n## Garden\n\n- [ ] Mow\n');
  assert.ok(!/Mow|Paint/.test(files['Bin/tasks.md']));
});

test('projects go to the Bin and come back; empty bin', async () => {
  const files = { 'Work/tasks.md': '# Work\n\n- [ ] A\n', 'Work/Hiring/tasks.md': '# Hiring\n\n- [ ] B\n', 'Inbox/tasks.md': '# Inbox\n' };
  const ws = new Workspace(memStore(files));
  await ws.sync();
  await ws.deleteProject('Work');
  assert.deepEqual(Object.keys(files).sort(), ['Bin/Work/Hiring/tasks.md', 'Bin/Work/tasks.md', 'Inbox/tasks.md']);
  assert.match(files['Bin/Work/tasks.md'], /^---\ndeleted: \d{4}-\d{2}-\d{2}\nfrom: Work\n---\n\n# Work\n\n- \[ \] A\n$/);
  assert.deepEqual(ws.tree().map((n) => n.name), []);
  const [item] = ws.binItems();
  assert.equal(item.kind, 'project'); assert.equal(item.from, 'Work'); assert.equal(item.count, 2);
  assert.equal(await ws.restoreProject(item.path), 'Work');
  assert.equal(files['Work/tasks.md'], '# Work\n\n- [ ] A\n');
  assert.ok(files['Work/Hiring/tasks.md']);
  await ws.deleteTask('Work', title(ws, 'Work', 'A').id);
  await ws.emptyBin();
  assert.deepEqual(Object.keys(files).filter((f) => f.startsWith(BIN)), []);
  await assert.rejects(ws.addProject('Bin'));
});
