import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../core/workspace.js';

function memStore(files) {
  let n = 0;
  return {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + ':' + files[path].length + ':' + n })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; n++; return p + ':' + t.length + ':' + n; },
    async commit(ch) { for (const c of ch) { if (c.delete) delete files[c.path]; else if (c.from) { files[c.path] = files[c.from]; delete files[c.from]; } else files[c.path] = c.text; } n++; return {}; },
  };
}

const base = () => ({
  'Inbox/tasks.md': '# Inbox\n',
  'Work/tasks.md': '# Work\n\nWork stuff.\n\n- [ ] A\n\n## Later\n\n- [ ] B\n  - [ ] B1\n',
  'Work/Hiring/tasks.md': '# Hiring\n\n- [ ] C\n',
  'Work/Budget/tasks.md': '# Budget\n',
  'Home/tasks.md': '# Home\n',
  'project-order.md': '# Project order\n\n- Work\n  - Hiring\n  - Budget\n- Home\n',
});

test('add a project above or below another', async () => {
  const files = base();
  const ws = new Workspace(memStore(files));
  await ws.sync();
  assert.equal(await ws.addProjectAt('Side', '', 'Home'), 'Side');
  assert.deepEqual(ws.childOrder(''), ['Work', 'Side', 'Home']);
  assert.equal(await ws.addProjectAt('Last', '', null), 'Last');
  assert.deepEqual(ws.childOrder(''), ['Work', 'Side', 'Home', 'Last']);
  assert.equal(await ws.addProjectAt('Interviews', 'Work', 'Hiring'), 'Work/Interviews');
  assert.deepEqual(ws.childOrder('Work'), ['Interviews', 'Hiring', 'Budget']);
  assert.ok(files['Work/Interviews/tasks.md']);
  await assert.rejects(ws.addProjectAt('Home', '', null), /already/);
});

test('duplicate a project with its sections, tasks and sub-projects', async () => {
  const files = base();
  const ws = new Workspace(memStore(files));
  await ws.sync();
  assert.equal(await ws.duplicateProject('Work'), 'Work copy');
  assert.equal(files['Work copy/tasks.md'], files['Work/tasks.md'].replace('# Work', '# Work copy'));
  assert.equal(files['Work copy/Hiring/tasks.md'], '# Hiring\n\n- [ ] C\n');
  assert.ok(files['Work/Hiring/tasks.md']);
  assert.deepEqual(ws.childOrder(''), ['Work', 'Work copy', 'Home']);
  assert.deepEqual(ws.childOrder('Work copy'), ['Hiring', 'Budget']);
  assert.equal(await ws.duplicateProject('Work'), 'Work copy 2');
  assert.deepEqual(ws.childOrder(''), ['Work', 'Work copy 2', 'Work copy', 'Home']);
  assert.equal(await ws.duplicateProject('Work/Budget'), 'Work/Budget copy');
  assert.deepEqual(ws.childOrder('Work'), ['Hiring', 'Budget', 'Budget copy']);
});
