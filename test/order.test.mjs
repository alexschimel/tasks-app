import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrder, serializeOrder, moveInOrder } from '../core/order.js';
import { Workspace } from '../core/workspace.js';

test('order file parse and serialize', () => {
  const text = '# Project order\n\nThe order of projects in the sidebar. Indented items are sub-projects.\n\n- Work\n  - Hiring\n  - Budget\n- Personal\n';
  const map = parseOrder(text);
  assert.deepEqual(map.get(''), ['Work', 'Personal']);
  assert.deepEqual(map.get('Work'), ['Hiring', 'Budget']);
  const paths = ['Personal', 'Work', 'Work/Budget', 'Work/Hiring', 'Zoo'];
  assert.equal(serializeOrder(map, paths), text.replace('- Personal\n', '- Personal\n- Zoo\n'));
  const moved = moveInOrder(map, paths, 'Work/Budget', '', 'Work');
  assert.deepEqual(moved.get(''), ['Budget', 'Work', 'Personal', 'Zoo']);
  assert.deepEqual(moved.get('Work'), ['Hiring']);
});

test('drag projects: reorder, nest, un-nest, rename keeps place', async () => {
  const files = { 'Work/tasks.md': '# Work\n', 'Work/Hiring/tasks.md': '# Hiring\n\n- [ ] Ad\n', 'Personal/tasks.md': '# Personal\n', 'Admin/tasks.md': '# Admin\n' };
  let n = 0;
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + files[path].length + ':' + n })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; n++; return String(n); },
    async commit(ch) { for (const c of ch) { if (c.delete) delete files[c.path]; else if (c.from) { files[c.path] = files[c.from]; delete files[c.from]; } else files[c.path] = c.text; } n++; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const names = () => ws.projectPaths();
  assert.deepEqual(names(), ['Admin', 'Personal', 'Work', 'Work/Hiring']);
  await ws.placeProject('Work', '', 'Admin');                 // Work first
  assert.deepEqual(names(), ['Work', 'Work/Hiring', 'Admin', 'Personal']);
  await ws.placeProject('Admin', 'Work', 'Hiring');           // nest Admin under Work, before Hiring
  assert.deepEqual(names(), ['Work', 'Work/Admin', 'Work/Hiring', 'Personal']);
  assert.ok(files['Work/Admin/tasks.md']);
  await ws.placeProject('Work/Hiring', '', null);             // un-nest, to the end
  assert.deepEqual(names(), ['Work', 'Work/Admin', 'Personal', 'Hiring']);
  assert.match(files['Hiring/tasks.md'], /- \[ \] Ad/);
  await ws.moveProject('Personal', 'Home');                   // a rename keeps its place
  assert.deepEqual(names(), ['Work', 'Work/Admin', 'Home', 'Hiring']);
  assert.equal(files['project-order.md'].split('\n\n').pop(), '- Work\n  - Admin\n- Home\n- Hiring\n');
  await assert.rejects(ws.placeProject('Work', 'Work/Admin', null), /inside itself/);
});
