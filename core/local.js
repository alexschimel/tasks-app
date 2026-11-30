// Browser-only storage backend, used for the demo space and for trying the
// app without GitHub. Same interface as GitHubStore.

import { ConflictError } from './github.js';

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16) + ':' + s.length;
}

export class LocalStore {
  constructor(cfg) { this.key = 'todo.local.' + (cfg.id || 'demo'); }
  load() { try { return JSON.parse(localStorage.getItem(this.key)) || {}; } catch { return {}; } }
  save(files) { localStorage.setItem(this.key, JSON.stringify(files)); }
  async test() { return 'Stored in this browser only'; }
  async listFiles() { return Object.entries(this.load()).map(([path, text]) => ({ path, sha: hash(text) })); }
  async readFile(path) { return this.load()[path] ?? ''; }
  async writeFile(path, text, prevSha) {
    const files = this.load();
    const cur = files[path];
    if ((cur == null && prevSha) || (cur != null && prevSha !== hash(cur))) throw new ConflictError(path);
    files[path] = text; this.save(files);
    return hash(text);
  }
  async commit(changes) {
    const files = this.load();
    const shas = {};
    for (const c of changes) {
      if (c.delete) delete files[c.path];
      else if (c.from != null) { if (files[c.from] != null) { files[c.path] = files[c.from]; delete files[c.from]; } }
      else { files[c.path] = c.text; shas[c.path] = hash(c.text); }
    }
    this.save(files);
    return shas;
  }
}
