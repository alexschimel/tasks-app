import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revertText, undoAgentChange, recentAgentChanges, UndoRefused } from '../core/undo.js';

const before = '# Work\n\n- [ ] Email Sam\n- [ ] Book room !p2\n- [ ] Old idea\n';
const after = '# Work\n\n- [ ] Email Sam\n- [ ] Book room !p1 @follow_up\n- [ ] New from agent\n';

test('reverses only the agent change, keeping later edits', () => {
  // Since the agent: I added a task and completed Email Sam.
  const current = '# Work\n\n- [x] Email Sam\n- [ ] Book room !p1 @follow_up\n- [ ] New from agent\n- [ ] Mine\n';
  const r = revertText(before, after, current);
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.text, '# Work\n\n- [x] Email Sam\n- [ ] Book room !p2\n- [ ] Old idea\n- [ ] Mine\n');
});

test('refuses when a touched task was edited since', () => {
  const current = '# Work\n\n- [ ] Email Sam\n- [ ] Book room !p1 @follow_up due:2026-12-05\n- [ ] New from agent\n';
  const r = revertText(before, after, current);
  assert.deepEqual(r.conflicts, ['Book room']);
});

test('sections and descriptions', () => {
  const b = '# P\n\n- [ ] A\n';
  const a = '# P\n\nAgent notes.\n\n## Agent section\n\n- [ ] A\n';
  const r = revertText(b, a, a);
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.text, b);
});

function fakeStore(history, head) {
  const commits = [];
  return {
    commits,
    async recentCommits() { return history.map((h) => ({ sha: h.sha, message: h.message, date: '2026-12-01T08:00:00Z' })); },
    async headSha() { return head.sha; },
    async commitDetails(sha) { const h = history.find((x) => x.sha === sha); return { parent: h.parent, files: h.files }; },
    async readAt(path, ref) { return (ref === head.sha ? head.files : history.find((x) => x.sha === ref)?.files_at ?? {})[path] ?? null; },
    async commit(changes, message, opts) { commits.push({ changes, message, opts }); return {}; },
  };
}

test('undo end to end, and the history list', async () => {
  const history = [
    { sha: 'c3', message: '[app] Complete task: Email Sam', files: [], files_at: {} },
    { sha: 'c2aaaaaaaa', parent: 'c1', message: '[agent:pip] Tidy Work inbox', files: [{ path: 'Work/tasks.md', status: 'modified' }, { path: 'Ideas/tasks.md', status: 'added' }],
      files_at: { 'Work/tasks.md': after, 'Ideas/tasks.md': '# Ideas\n\n- [ ] X\n' } },
    { sha: 'c1', message: 'manual edit', files: [], files_at: { 'Work/tasks.md': before } },
  ];
  const head = { sha: 'c3', files: { 'Work/tasks.md': after.replace('- [ ] Email Sam', '- [x] Email Sam'), 'Ideas/tasks.md': '# Ideas\n\n- [ ] X\n' } };
  const store = fakeStore(history, head);
  const list = await recentAgentChanges(store);
  assert.equal(list.length, 1);
  assert.equal(list[0].agent, 'pip');
  assert.equal(list[0].subject, 'Tidy Work inbox');
  assert.equal(list[0].undone, false);
  await undoAgentChange(store, list[0]);
  const c = store.commits[0];
  assert.equal(c.message, 'Undo agent change c2aaaaa: Tidy Work inbox');
  assert.equal(c.opts.expectHead, 'c3');
  assert.deepEqual(c.changes.find((x) => x.path === 'Ideas/tasks.md'), { path: 'Ideas/tasks.md', delete: true });
  assert.equal(c.changes.find((x) => x.path === 'Work/tasks.md').text, '# Work\n\n- [x] Email Sam\n- [ ] Book room !p2\n- [ ] Old idea\n');

  // Shown as undone afterwards.
  history.unshift({ sha: 'c4', message: '[app] Undo agent change c2aaaaa: Tidy Work inbox', files: [] });
  assert.equal((await recentAgentChanges(store))[0].undone, true);

  // A conflicting later edit: refused, nothing written.
  head.files['Work/tasks.md'] = after.replace('New from agent', 'New from agent !p1');
  await assert.rejects(undoAgentChange(store, list[0]), (e) => e instanceof UndoRefused && /New from agent/.test(e.message));
  assert.equal(store.commits.length, 1);
});
