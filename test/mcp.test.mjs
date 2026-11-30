// Runs the MCP Worker in Node: OAuth sign-in, then tool calls against the fake GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { fakeGitHub } from './fake-github.mjs';
import worker from '../mcp/worker.js';

const env = { GITHUB_OWNER: 'me', GITHUB_REPO: 'tasks', GITHUB_BRANCH: 'main', GITHUB_ROOT: '', GITHUB_TOKEN: 'tok', PASSPHRASE: 'correct horse battery' };
const BASE = 'https://mcp.example.workers.dev';
const call = (path, init = {}) => worker.fetch(new Request(BASE + path, init), env);
const b64url = (b) => Buffer.from(b).toString('base64url');

async function signIn() {
  // Discovery, as ChatGPT does it.
  const unauth = await call('/mcp', { method: 'POST', body: '{}' });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get('WWW-Authenticate'), /resource_metadata="https:\/\/mcp\.example\.workers\.dev\/\.well-known\/oauth-protected-resource"/);
  const prm = await (await call('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(prm.resource, BASE + '/mcp');
  const as = await (await call('/.well-known/oauth-authorization-server')).json();
  assert.ok(as.scopes_supported.includes('offline_access'));

  const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const reg = await call('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [redirect], client_name: 'ChatGPT' }) });
  assert.equal(reg.status, 201);
  const { client_id } = await reg.json();

  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'tasks offline_access' });
  const form = await call('/authorize?' + q);
  assert.equal(form.status, 200);
  assert.match(await form.text(), /ChatGPT wants to read and change/);

  const wrong = await call('/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([...q, ['passphrase', 'nope'], ['action', 'allow']]).toString() });
  assert.equal(wrong.status, 401);

  const ok = await call('/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([...q, ['passphrase', env.PASSPHRASE], ['action', 'allow']]).toString() });
  assert.equal(ok.status, 302);
  const back = new URL(ok.headers.get('Location'));
  assert.equal(back.origin + back.pathname, redirect);
  assert.equal(back.searchParams.get('state'), 'xyz');
  const code = back.searchParams.get('code');

  const tokenReq = (extra) => call('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id, ...extra }).toString() });
  assert.equal((await tokenReq({ code_verifier: 'wrong' })).status, 400);
  const tok = await (await tokenReq({ code_verifier: verifier })).json();
  assert.equal(tok.token_type, 'Bearer');

  const refreshed = await (await call('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }).toString() })).json();
  assert.ok(refreshed.access_token);
  // A refresh token is not an access token.
  assert.equal((await call('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + tok.refresh_token }, body: '{}' })).status, 401);
  return refreshed.access_token;
}

test('OAuth sign-in and MCP tools on the work space', async () => {
  const gh = fakeGitHub();
  const token = await signIn();
  let id = 0;
  const rpc = async (method, params) => {
    const r = await call('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok(!j.error, JSON.stringify(j.error));
    return j.result;
  };
  const tool = async (name, args = {}) => {
    const r = await rpc('tools/call', { name, arguments: args });
    if (r.isError) { const e = new Error(r.content[0].text); e.toolError = true; throw e; }
    return r.structuredContent;
  };

  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.match(init.instructions, /WORK/);
  const note = await call('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(note.status, 202);
  const { tools } = await rpc('tools/list');
  assert.deepEqual(tools.map((t) => t.name), ['list_projects', 'list_tasks', 'add_task', 'update_task', 'complete_task', 'delete_task', 'add_project', 'add_section', 'clear_completed']);
  assert.equal(tools.find((t) => t.name === 'delete_task').annotations.destructiveHint, true);

  // Empty repo to start.
  assert.deepEqual((await tool('list_projects')).projects.map((p) => p.project), ['Inbox']);
  await assert.rejects(tool('add_task', { title: 'x', project: 'Nope' }), /No project called "Nope"/);

  await tool('add_project', { name: 'Clients' });
  assert.equal((await tool('add_project', { name: 'Acme', parent: 'clients' })).project, 'Clients/Acme');
  await tool('add_section', { project: 'Clients/Acme', name: 'Waiting' });
  const a = (await tool('add_task', { title: 'Send Acme the quote', project: 'Clients/Acme', priority: 'p1', labels: ['@email'], due: '2026-12-01', description: 'Use the new template.' })).added;
  assert.equal(a.id, 'Clients/Acme#0-' + a.id.split('-').pop());
  await tool('add_task', { title: 'Book team lunch' });
  await tool('add_task', { title: 'Book team lunch!' });
  await tool('add_task', { title: 'Chase invoice', project: 'Clients/Acme', section: 'Waiting', due: '2026-12-10' });
  assert.equal(gh.read('Clients/Acme/tasks.md'), '# Acme\n\n- [ ] Send Acme the quote !p1 @email due:2026-12-01\n  Use the new template.\n\n## Waiting\n\n- [ ] Chase invoice due:2026-12-10\n');

  let all = (await tool('list_tasks')).tasks;
  assert.deepEqual(all.map((t) => t.title), ['Send Acme the quote', 'Chase invoice', 'Book team lunch', 'Book team lunch!']);
  assert.equal((await tool('list_tasks', { due_on_or_before: '2026-12-05' })).count, 1);
  assert.equal((await tool('list_tasks', { project: 'Clients' })).count, 2);
  assert.equal((await tool('list_tasks', { label: 'email' })).count, 1);
  assert.equal((await tool('list_tasks', { search: 'LUNCH' })).count, 2);
  assert.equal((await tool('list_tasks', { no_due_date: true })).count, 2);

  // Consolidate: delete the duplicate, move the other into the project.
  const dup = all.find((t) => t.title === 'Book team lunch!');
  const keep = all.find((t) => t.title === 'Book team lunch');
  await tool('delete_task', { id: dup.id });
  const moved = (await tool('update_task', { id: keep.id, move_to_project: 'Clients/Acme', move_to_section: 'Waiting', priority: 'p2', labels: ['team'] })).updated;
  assert.equal(moved.project, 'Clients/Acme');
  assert.equal(moved.section, 'Waiting');
  assert.equal(gh.read('Inbox/tasks.md'), '# Inbox\n');

  // Ids from an earlier listing still work after other edits shift positions...
  const chase = all.find((t) => t.title === 'Chase invoice');
  await tool('update_task', { id: a.id, title: 'Send Acme the revised quote', due: '' });
  assert.equal((await tool('complete_task', { id: chase.id })).completed.done, true);
  // ...but a renamed task's old id is refused rather than guessed.
  await assert.rejects(tool('complete_task', { id: a.id }), /List tasks again/);

  all = (await tool('list_tasks', { include_done: true })).tasks;
  assert.equal(all.at(-1).title, 'Chase invoice');
  assert.equal((await tool('list_tasks')).count, 2);
  assert.equal((await tool('clear_completed')).removed, 1);
  assert.equal(gh.read('Clients/Acme/tasks.md'), '# Acme\n\n- [ ] Send Acme the revised quote !p1 @email\n  Use the new template.\n\n## Waiting\n\n- [ ] Book team lunch !p2 @team\n');

  const bad = await rpc('tools/call', { name: 'update_task', arguments: { id: 'garbage' } });
  assert.equal(bad.isError, true);
});

test('refuses to run without settings or with a weak passphrase', async () => {
  const r = await worker.fetch(new Request(BASE + '/mcp'), { ...env, GITHUB_TOKEN: '' });
  assert.equal(r.status, 503);
  const w = await worker.fetch(new Request(BASE + '/mcp'), { ...env, PASSPHRASE: 'short' });
  assert.equal(w.status, 503);
});
