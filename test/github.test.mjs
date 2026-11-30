// Exercises GitHubStore + Workspace against an in-memory fake of the GitHub REST API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubStore } from '../core/github.js';
import { fakeGitHub } from './fake-github.mjs';
import { Workspace } from '../core/workspace.js';

test('GitHub store end to end with a space folder', async () => {
  const gh = fakeGitHub();
  const store = new GitHubStore({ owner: 'me', repo: 'tasks', token: 'tok', root: 'home' });
  assert.match(await store.test(), /private/);
  const ws = new Workspace(store);
  await ws.sync(); // empty repo
  const t = await ws.addTask('Inbox', { title: 'Café ☕ run', priority: 1 });
  assert.equal(gh.read('home/Inbox/tasks.md'), '# Inbox\n\n- [ ] Café ☕ run !p1\n');
  await ws.addProject('Garden', null);
  await ws.addTask('Garden', { title: 'Mow' }, 'Summer');
  await ws.moveProject('Garden', 'Outside/Yard');
  assert.equal(gh.read('home/Outside/Yard/tasks.md'), '# Yard\n\n## Summer\n\n- [ ] Mow\n');
  assert.ok(!gh.files().has('home/Garden/tasks.md'));

  // A second device makes an edit; the first device's stale write must be refused, then succeed after sync.
  const other = new Workspace(new GitHubStore({ owner: 'me', repo: 'tasks', token: 'tok', root: 'home' }));
  await other.sync();
  await other.addTask('Inbox', { title: 'From phone' });
  await assert.rejects(ws.updateTask('Inbox', t.id, { done: true }), (e) => e.conflict);
  const again = ws.everyTask().find((x) => x.task.title === 'Café ☕ run');
  await ws.updateTask('Inbox', again.task.id, { done: true });
  assert.equal(gh.read('home/Inbox/tasks.md'), '# Inbox\n\n- [x] Café ☕ run !p1\n- [ ] From phone\n');

  await ws.deleteProject('Outside');
  await ws.sync();
  assert.deepEqual(ws.tree(), []);
});
