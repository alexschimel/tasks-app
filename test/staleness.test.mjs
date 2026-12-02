import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSettings, serializeSettings, projectStaleness, STALE_DEFAULTS } from '../core/staleness.js';
import { Workspace } from '../core/workspace.js';

test('settings parse with defaults', () => {
  assert.deepEqual(parseSettings(''), STALE_DEFAULTS);
  const s = parseSettings(serializeSettings({ stale_after_days: 30 }));
  assert.deepEqual(s, { ...STALE_DEFAULTS, stale_after_days: 30 });
  assert.equal(parseSettings('- stale_after_days_p1: nope').stale_after_days_p1, 14);
});

test('staleness: strictest rule wins', () => {
  const f = { track_staleness: 'yes', created: '2026-11-01', reviewed: '2026-11-20' };
  assert.equal(projectStaleness({}, [], {}, '2026-12-02'), null);
  let s = projectStaleness(f, [{ priority: 4 }], {}, '2026-12-02');
  assert.deepEqual([s.days, s.staleOn, s.stale, s.overdue], [21, '2026-12-11', false, -9]);
  s = projectStaleness(f, [{ priority: 1 }], {}, '2026-12-02');
  assert.deepEqual([s.days, s.staleOn, s.stale, s.overdue], [14, '2026-12-04', false, -2]);
  s = projectStaleness(f, [{ priority: 1, urgency: 1 }], {}, '2026-12-02');
  assert.deepEqual([s.days, s.staleOn, s.stale, s.overdue], [7, '2026-11-27', true, 5]);
});

test('track, review and list stale projects', async () => {
  const files = { 'Work/tasks.md': '# Work\n\n- [ ] A !u1\n', 'Home/tasks.md': '# Home\n' };
  const store = {
    async listFiles() { return Object.keys(files).map((path) => ({ path, sha: path + files[path].length })); },
    async readFile(p) { return files[p]; },
    async writeFile(p, t) { files[p] = t; return p + t.length; },
    async commit(ch) { for (const c of ch) files[c.path] = c.text; return {}; },
    async firstCommitDate() { return '2026-11-15T10:00:00Z'; },
  };
  const ws = new Workspace(store);
  await ws.sync();
  await ws.trackStaleness('Work', true, '2026-12-02');
  await ws.trackStaleness('Home', true, '2026-12-02');
  assert.match(files['Work/tasks.md'], /^---\ntrack_staleness: yes\ncreated: 2026-11-15\nreviewed: 2026-11-15\n---\n\n# Work\n/);
  assert.deepEqual(ws.staleProjects('2026-12-02').map((p) => [p.path, p.overdue]), [['Work', 10]]);
  await ws.markReviewed('Work', '2026-12-02');
  assert.deepEqual(ws.staleProjects('2026-12-02'), []);
  await ws.trackStaleness('Work', false, '2026-12-02');
  assert.match(files['Work/tasks.md'], /^---\ncreated: 2026-11-15\nreviewed: 2026-12-02\n---\n/);
  assert.equal(ws.staleness('Work', '2026-12-02'), null);
  await ws.saveSettings({ stale_after_days: 10 });
  assert.match(files['settings.md'], /- stale_after_days: 10\n/);
  assert.equal(ws.staleness('Home', '2026-12-02').days, 10);
});
