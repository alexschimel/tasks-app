// Exercises GitHubStore + Workspace against an in-memory fake of the GitHub REST API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { GitHubStore, b64encode, b64decode } from '../core/github.js';
import { Workspace } from '../core/workspace.js';

function fakeGitHub() {
  const blobs = new Map(); const trees = new Map(); const commits = new Map();
  const sha = (s) => createHash('sha1').update(s).digest('hex');
  const putBlob = (text) => { const k = sha('blob' + text); blobs.set(k, text); return k; };
  let head = null; // commit sha
  const files = () => (head ? new Map(trees.get(commits.get(head).tree)) : new Map());
  const commitFiles = (map, message) => {
    const t = sha('tree' + JSON.stringify([...map])); trees.set(t, map);
    const c = sha('commit' + t + head + message + Math.random()); commits.set(c, { tree: t, parent: head }); head = c; return { c, t };
  };
  const json = (status, body) => new Response(body == null ? null : JSON.stringify(body), { status });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url); const m = opts.method || 'GET'; const body = opts.body ? JSON.parse(opts.body) : null;
    const p = u.pathname.replace('/repos/me/tasks', '');
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    if (p === '' ) return json(200, { full_name: 'me/tasks', private: true, permissions: { push: true } });
    if (m === 'GET' && p.startsWith('/git/trees/')) {
      if (!head) return json(409, { message: 'Git Repository is empty.' });
      return json(200, { tree: [...files()].map(([path, s]) => ({ path, sha: s, type: 'blob' })) });
    }
    if (m === 'GET' && p.startsWith('/git/blobs/')) return json(200, { content: b64encode(blobs.get(p.split('/').pop())) });
    if (m === 'PUT' && p.startsWith('/contents/')) {
      const path = decodeURIComponent(p.slice(10)); const f = files();
      if ((f.get(path) || undefined) !== (body.sha || undefined)) return json(409, { message: 'sha mismatch' });
      const s = putBlob(b64decode(body.content)); f.set(path, s); commitFiles(f, body.message);
      return json(200, { content: { sha: s } });
    }
    if (m === 'GET' && p.startsWith('/git/ref/heads/')) return json(200, { object: { sha: head } });
    if (m === 'GET' && p.startsWith('/git/commits/')) { const k = p.split('/').pop(); return json(200, { sha: k, tree: { sha: commits.get(k).tree } }); }
    if (m === 'POST' && p === '/git/trees') {
      const f = new Map(trees.get(body.base_tree));
      for (const e of body.tree) {
        const path = e.path;
        if (e.sha === null) f.delete(path); else f.set(path, e.content != null ? putBlob(e.content) : e.sha);
      }
      const t = sha('tree' + JSON.stringify([...f]) + Math.random()); trees.set(t, f);
      return json(201, { sha: t, tree: [] });
    }
    if (m === 'POST' && p === '/git/commits') { const c = sha(Math.random() + ''); commits.set(c, { tree: body.tree, parent: body.parents[0] }); return json(201, { sha: c }); }
    if (m === 'PATCH' && p.startsWith('/git/refs/heads/')) { head = body.sha; return json(200, {}); }
    return json(404, { message: 'Not Found ' + m + ' ' + p });
  };
  return { files, read: (path) => blobs.get(files().get(path)) };
}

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
