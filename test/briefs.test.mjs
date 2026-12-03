import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefFromPath, parseBrief, renderBrief, briefFileName, byNewest } from '../core/briefs.js';
import { Workspace } from '../core/workspace.js';

test('brief paths and front matter', () => {
  const b = briefFromPath('Briefs/2026-12-02-080005-pip.md', 's1');
  assert.deepEqual([b.stamp, b.assistant, b.archived], ['2026-12-02T08:00:05', 'Pip', false]);
  assert.equal(briefFromPath('Briefs/Archived/2026-12-01-080000-pip.md').archived, true);
  assert.equal(briefFromPath('Briefs/notes.md'), null);
  assert.equal(briefFromPath('Work/2026-12-01-080000-pip.md'), null);
  const list = ['Briefs/2026-12-01-080000-pip.md', 'Briefs/2026-12-02-073000-dot.md', 'Briefs/2026-12-02-080000-pip.md'].map((p) => briefFromPath(p)).sort(byNewest);
  assert.deepEqual(list.map((x) => x.assistant), ['Pip', 'Dot', 'Pip']);
  assert.equal(briefFileName(new Date(2026, 11, 2, 8, 0, 5), 'Pip Bot'), '2026-12-02-080005-pip-bot.md');
  const p = parseBrief('---\nassistant: Pip\ntime: 2026-12-02T08:00:05+01:00\n---\n\nHello');
  assert.deepEqual(p, { assistant: 'Pip', time: '2026-12-02T08:00:05+01:00', body: 'Hello' });
  assert.equal(parseBrief('Just text').body, 'Just text');
});

const link = {
  target: (t) => (t === 'Work' ? { attrs: 'data-go-project="Work"' } : t === 'Buy milk' ? { attrs: 'data-go-task="t1"', class: 'bl-task' } : null),
  project: (n) => (n === 'DS Tasks' ? { attrs: 'data-go-project="DS Tasks"' } : null),
  tasks: [{ title: 'Finish the MBES slides', attrs: 'data-go-task="t2"' }],
};

test('markdown rendering', () => {
  const html = renderBrief('# Hi\n\nSome **bold** and *it* `code`.\n\n1. one\n2. two\n\nMid\n\n4. four\n- a\n  - b\n\n> quote\n\n[x](https://e.com) <script>', link);
  assert.match(html, /<h2>Hi<\/h2>/);
  assert.match(html, /<strong>bold<\/strong> and <em>it<\/em> <code>code<\/code>/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<ol start="4"><li>four<\/li><\/ol><ul><li>a<ul><li>b<\/li><\/ul><\/li><\/ul>/);
  assert.match(html, /<blockquote>quote<\/blockquote>/);
  assert.match(html, /<a href="https:\/\/e.com" target="_blank" rel="noopener">x<\/a> &lt;script&gt;/);
});

test('brief links', () => {
  const html = renderBrief('See [[Work]], [[Nope]] and [[Buy milk|the milk]]. Check (Project DS Tasks) and (Project Other). Finish the MBES slides today. 4 tagged Do ASAP, 21 marked P1, Urgent ones, 12 Waiting, 3 with No urgency, Priority 2.', link);
  assert.match(html, /<a class="blink " data-go-project="Work">Work<\/a>/);
  assert.match(html, /<span class="blink-missing">Nope<\/span>/);
  assert.match(html, /<a class="blink bl-task" data-go-task="t1">the milk<\/a>/);
  assert.match(html, /\(Project <a class="blink " data-go-project="DS Tasks">DS Tasks<\/a>\) and \(Project Other\)/);
  assert.match(html, /<a class="blink bl-task" data-go-task="t2">Finish the MBES slides<\/a> today/);
  assert.match(html, /data-go-view="asap">Do ASAP</);
  assert.match(html, /data-go-view="p1">P1</);
  assert.match(html, /data-go-view="p1">Urgent</);
  assert.match(html, /data-go-view="u4">Waiting</);
  assert.match(html, /data-go-view="u5">No urgency</);
  assert.match(html, /data-go-view="p2">Priority 2</);
});

test('workspace lists briefs, hides the folder, archives', async () => {
  const files = {
    'Work/tasks.md': '# Work\n',
    'Briefs/2026-12-01-080000-pip.md': 'old',
    'Briefs/2026-12-02-080000-pip.md': '---\nassistant: Pip\n---\nnew',
  };
  let reads = 0;
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + files[path].length })); },
    async readFile(p) { reads++; return files[p]; },
    async writeFile(p, t) { files[p] = t; return p + t.length; },
    async commit(ch) { for (const c of ch) { if (c.from) { files[c.path] = files[c.from]; delete files[c.from]; } else files[c.path] = c.text; } return {}; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  assert.deepEqual(ws.tree().map((n) => n.name), ['Work']);
  assert.deepEqual(ws.briefs.map((b) => b.stamp), ['2026-12-02T08:00:00', '2026-12-01T08:00:00']);
  assert.match(ws.briefTextNow('Briefs/2026-12-02-080000-pip.md'), /new$/);
  assert.equal(ws.briefTextNow('Briefs/2026-12-01-080000-pip.md'), null);
  await ws.archiveBrief('Briefs/2026-12-02-080000-pip.md');
  assert.ok(files['Briefs/Archived/2026-12-02-080000-pip.md']);
  assert.deepEqual(ws.briefs.map((b) => [b.stamp, b.archived]), [['2026-12-02T08:00:00', true], ['2026-12-01T08:00:00', false]]);
  await assert.rejects(ws.addProject('Briefs'), /briefs go/);
});

test('forgiving project mentions', () => {
  const html = renderBrief('A (project: DS Tasks), B (Project – DS Tasks), C (Project “DS Tasks”).', link);
  assert.equal((html.match(/data-go-project="DS Tasks"/g) || []).length, 3);
});

test('a bare project name in brackets links', () => {
  const html = renderBrief('1. **Do the thing** (DS Tasks). Then (not a project).', link);
  assert.match(html, /<strong>Do the thing<\/strong> \(<a class="blink " data-go-project="DS Tasks">DS Tasks<\/a>\)\. Then \(not a project\)/);
});
