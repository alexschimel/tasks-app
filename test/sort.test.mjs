import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortNames } from '../core/order.js';
import { Workspace } from '../core/workspace.js';

test('sort by importance and urgency with tie-breaks', () => {
  const counts = { A: { p1: 1, p2: 0 }, B: { p1: 1, p2: 2 }, C: { p1: 2 }, D: {}, E: { u1: 1, u2: 3 }, F: { u1: 1, u2: 3, p1: 1 } };
  assert.deepEqual(sortNames(['D', 'A', 'B', 'C', 'E', 'F'], 'importance', counts), ['C', 'B', 'F', 'A', 'E', 'D']);
  assert.deepEqual(sortNames(['D', 'A', 'B', 'C', 'E', 'F'], 'urgency', counts), ['F', 'E', 'C', 'A', 'B', 'D']);
  assert.deepEqual(sortNames(['b', 'C', 'a'], 'alpha'), ['a', 'b', 'C']);
});

test('reorganize writes the order file and counts nested tasks', async () => {
  const files = {
    'Work/tasks.md': '# Work\n',
    'Work/Alpha/tasks.md': '# Alpha\n\n- [ ] x !p2\n',
    'Work/Beta/tasks.md': '# Beta\n\n- [ ] y\n',
    'Work/Beta/Deep/tasks.md': '# Deep\n\n- [ ] z !p1 !u1\n- [x] done !p1\n',
    'Work/Gamma/tasks.md': '# Gamma\n\n- [ ] w !p2\n  - [ ] sub !p2\n',
  };
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + files[path].length })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; return p + t.length; },
    async commit(ch) { for (const c of ch) files[c.path] = c.text; return {}; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  const counts = ws.subProjectCounts('Work');
  assert.equal(counts.Beta.p1, 1);
  assert.equal(counts.Gamma.p2, 2);
  await ws.setChildOrder('Work', sortNames(ws.childOrder('Work'), 'importance', counts));
  assert.deepEqual(ws.childOrder('Work'), ['Beta', 'Gamma', 'Alpha']);
  assert.match(files['project-order.md'], /- Work\n  - Beta\n    - Deep\n  - Gamma\n  - Alpha\n/);
});
