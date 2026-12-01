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

// A tiny history: { sha: { parent, message, files: {path: text} } }; details are computed.
function historyStore(list) {
  const byS = new Map(list.map((c) => [c.sha, c]));
  const commits = [];
  return {
    commits,
    head: list[list.length - 1].sha,
    async recentCommits() { return [...list].reverse().map((c) => ({ sha: c.sha, message: c.message, date: '2026-12-01T08:00:00Z' })); },
    async headSha() { return this.head; },
    async commitDetails(sha) {
      const c = byS.get(sha), prev = byS.get(c.parent)?.files || {};
      const files = [];
      const gone = Object.keys(prev).filter((k) => !(k in c.files));
      const added = Object.keys(c.files).filter((k) => !(k in prev));
      for (const k of added) {
        const from = c.renames?.[k];
        if (from) files.push({ path: k, status: 'renamed', previous: from });
        else files.push({ path: k, status: 'added' });
      }
      for (const k of gone) if (!Object.values(c.renames || {}).includes(k)) files.push({ path: k, status: 'removed' });
      for (const k of Object.keys(c.files)) if (k in prev && prev[k] !== c.files[k]) files.push({ path: k, status: 'modified' });
      return { parent: c.parent, files };
    },
    async readAt(path, ref) { return byS.get(ref).files[path] ?? null; },
    async commit(changes, message, opts) { commits.push({ changes, message, opts }); },
  };
}
const sha = (n) => n.repeat(8);

test('undo a project rename, keeping tasks added since', async () => {
  const store = historyStore([
    { sha: sha('a'), files: { 'Work/tasks.md': '# Work\n\n- [ ] A\n' } },
    { sha: sha('b'), parent: sha('a'), message: '[agent:pip] Rename Work to Jobs', renames: { 'Jobs/tasks.md': 'Work/tasks.md' }, files: { 'Jobs/tasks.md': '# Jobs\n\n- [ ] A\n' } },
    { sha: sha('c'), parent: sha('b'), message: '[app] Add task: Mine', files: { 'Jobs/tasks.md': '# Jobs\n\n- [ ] A\n- [ ] Mine\n' } },
  ]);
  const [c] = await recentAgentChanges(store);
  await undoAgentChange(store, c);
  assert.deepEqual(store.commits[0].changes, [{ path: 'Work/tasks.md', text: '# Work\n\n- [ ] A\n- [ ] Mine\n' }, { path: 'Jobs/tasks.md', delete: true }]);
});

test('undo a project moved to the Bin', async () => {
  const store = historyStore([
    { sha: sha('a'), files: { 'Work/tasks.md': '# Work\n\n- [ ] A\n', 'Work/Hiring/tasks.md': '# Hiring\n' } },
    { sha: sha('b'), parent: sha('a'), message: '[agent:pip] Delete project: Work', renames: { 'Bin/Work/tasks.md': 'Work/tasks.md', 'Bin/Work/Hiring/tasks.md': 'Work/Hiring/tasks.md' },
      files: { 'Bin/Work/tasks.md': '---\ndeleted: 2026-12-01\nfrom: Work\n---\n\n# Work\n\n- [ ] A\n', 'Bin/Work/Hiring/tasks.md': '# Hiring\n' } },
  ]);
  const [c] = await recentAgentChanges(store);
  await undoAgentChange(store, c);
  const ch = store.commits[0].changes;
  assert.deepEqual(ch.find((x) => x.path === 'Work/tasks.md'), { path: 'Work/tasks.md', text: '# Work\n\n- [ ] A\n' });
  assert.ok(ch.find((x) => x.path === 'Work/Hiring/tasks.md'));
  assert.ok(ch.find((x) => x.path === 'Bin/Work/tasks.md' && x.delete));
});

test('refuses a rename undo when the old name is taken again', async () => {
  const store = historyStore([
    { sha: sha('a'), files: { 'Work/tasks.md': '# Work\n' } },
    { sha: sha('b'), parent: sha('a'), message: '[agent:pip] Rename', renames: { 'Jobs/tasks.md': 'Work/tasks.md' }, files: { 'Jobs/tasks.md': '# Jobs\n' } },
    { sha: sha('c'), parent: sha('b'), message: '[app] Add project: Work', files: { 'Jobs/tasks.md': '# Jobs\n', 'Work/tasks.md': '# Work\n' } },
  ]);
  const [c] = await recentAgentChanges(store);
  await assert.rejects(undoAgentChange(store, c), (e) => e instanceof UndoRefused && /Work \(exists again\)/.test(e.message));
  assert.equal(store.commits.length, 0);
});

test('sections: rename, bin and empty sections come back in place', () => {
  const before = '# P\n\n- [ ] Top\n\n## Next\n\nSoon things.\n\n- [ ] N1\n\n## Empty\n\n## Later\n\n- [ ] L1\n';
  // Agent renamed Next -> Soon, deleted Empty, and binned Later (its task moved to the Bin file).
  const after = '# P\n\n- [ ] Top\n\n## Soon\n\nSoon things.\n\n- [ ] N1\n';
  const r = revertText(before, after, after + '- [ ] Mine\n');
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.text, '# P\n\n- [ ] Top\n\n## Next\n\nSoon things.\n\n- [ ] N1\n\n## Empty\n\n## Later\n\n- [ ] L1\n\n## Soon\n\nSoon things.\n\n- [ ] Mine\n');
  const clean = revertText(before, after, after);
  assert.equal(clean.text, before);
});

test('section reorder', () => {
  const before = '# P\n\n## A\n\n- [ ] a\n\n## B\n\n## C\n\n- [ ] c\n';
  const after = '# P\n\n## C\n\n- [ ] c\n\n## A\n\n- [ ] a\n\n## B\n';
  assert.equal(revertText(before, after, after).text, before);
  assert.deepEqual(revertText(before, after, '# P\n\n## A\n\n- [ ] a\n\n## C\n\n- [ ] c\n\n## B\n').conflicts, ['the section order']);
});

test('task reorder within a section', () => {
  const before = '# P\n\n- [ ] A\n- [ ] B\n- [ ] C\n';
  const after = '# P\n\n- [ ] B\n- [ ] A\n- [ ] C\n';
  const r = revertText(before, after, after + '- [ ] Mine\n');
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.changed, true);
  assert.equal(r.text, '# P\n\n- [ ] A\n- [ ] B\n- [ ] C\n- [ ] Mine\n');
  assert.deepEqual(revertText(before, after, '# P\n\n- [ ] C\n- [ ] B\n- [ ] A\n').conflicts, ['the task order in the project']);
});
