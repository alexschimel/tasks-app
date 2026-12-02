// GitHub storage backend. Uses only fetch + the GitHub REST API, so it runs in
// a browser (no server needed) and in Node 18+.
//
// config: { owner, repo, branch, root, token }
// "root" is the folder inside the repo that holds this space, e.g. "home".

const API = 'https://api.github.com';

export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export class ConflictError extends Error {
  constructor(path) { super(`"${path}" was changed somewhere else`); this.path = path; this.conflict = true; }
}

const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

export class GitHubStore {
  constructor(cfg) {
    this.cfg = { branch: 'main', root: '', ...cfg };
    this.root = (this.cfg.root || '').replace(/^\/+|\/+$/g, '');
  }

  full(path) { return this.root ? `${this.root}/${path}` : path; }
  rel(full) { return this.root ? full.slice(this.root.length + 1) : full; }

  async api(method, url, body) {
    const res = await fetch(API + url, {
      method,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.cfg.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    this.lastLink = res.headers.get('link');
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`GitHub ${res.status}: ${data.message || res.statusText}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  get repoUrl() { return `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`; }

  /** Check the token and repo; returns a short description. */
  async test() {
    const r = await this.api('GET', this.repoUrl);
    if (!r.permissions?.push) throw new Error('The token can read this repository but not write to it.');
    return `${r.full_name}${r.private ? ' (private)' : ' (PUBLIC, consider making it private)'}`;
  }

  /** Every file under the space root: [{ path, sha }]. Paths are relative to root. */
  async listFiles() {
    let tree;
    try {
      tree = await this.api('GET', `${this.repoUrl}/git/trees/${encodeURIComponent(this.cfg.branch)}?recursive=1`);
    } catch (e) {
      if (e.status === 409 || e.status === 404) return []; // empty repo or missing branch
      throw e;
    }
    const prefix = this.root ? this.root + '/' : '';
    return tree.tree
      .filter((t) => t.type === 'blob' && t.path.startsWith(prefix))
      .map((t) => ({ path: t.path.slice(prefix.length), sha: t.sha }));
  }

  async readFile(path, sha) {
    if (sha) {
      const blob = await this.api('GET', `${this.repoUrl}/git/blobs/${sha}`);
      return b64decode(blob.content);
    }
    const f = await this.api('GET', `${this.repoUrl}/contents/${encPath(this.full(path))}?ref=${encodeURIComponent(this.cfg.branch)}`);
    return b64decode(f.content);
  }

  /**
   * Latest run of the repo's format-check workflow (any GitHub Actions
   * workflow with "format" in its name or file) on this branch:
   * { status: 'failure' | 'success' | 'running', url, sha, at }, or null when
   * there is none or the token may not read Actions.
   */
  async formatCheck() {
    let data;
    try {
      data = await this.api('GET', `${this.repoUrl}/actions/runs?branch=${encodeURIComponent(this.cfg.branch)}&per_page=30`);
    } catch (e) {
      if (e.status === 403 || e.status === 404) return null;
      throw e;
    }
    const run = (data.workflow_runs || []).find((r) => /format/i.test(`${r.name || ''} ${r.path || ''}`));
    if (!run) return null;
    const status = run.status !== 'completed' ? 'running' : run.conclusion === 'success' || run.conclusion === 'skipped' ? 'success' : run.conclusion === 'cancelled' ? 'success' : 'failure';
    return { status, url: run.html_url, sha: run.head_sha, at: run.updated_at };
  }

  // ---- history, for undoing agent changes ----

  async headSha() {
    const ref = await this.api('GET', `${this.repoUrl}/git/ref/heads/${encodeURIComponent(this.cfg.branch)}`);
    return ref.object.sha;
  }

  /** Newest first: [{ sha, message, date }]. */
  async recentCommits(n = 50) {
    const q = `sha=${encodeURIComponent(this.cfg.branch)}&per_page=${n}` + (this.root ? `&path=${encodeURIComponent(this.root)}` : '');
    const list = await this.api('GET', `${this.repoUrl}/commits?${q}`);
    return list.map((c) => ({ sha: c.sha, message: c.commit.message, date: c.commit.author?.date || c.commit.committer?.date }));
  }

  /** Date (ISO) of the first commit that touched a file, or null. */
  async firstCommitDate(path) {
    const base = `${this.repoUrl}/commits?sha=${encodeURIComponent(this.cfg.branch)}&path=${encodeURIComponent(this.full(path))}&per_page=100`;
    let list = await this.api('GET', base);
    const last = (this.lastLink || '').match(/[?&]page=(\d+)>; rel="last"/);
    if (last) list = await this.api('GET', `${base}&page=${last[1]}`);
    const c = list[list.length - 1];
    return c ? (c.commit.author?.date || c.commit.committer?.date || null) : null;
  }

  /** { parent, files: [{ path, status, previous }] } with paths relative to the space. */
  async commitDetails(sha) {
    const c = await this.api('GET', `${this.repoUrl}/commits/${sha}`);
    const prefix = this.root ? this.root + '/' : '';
    const inSpace = (p) => p && p.startsWith(prefix);
    return {
      parent: c.parents[0]?.sha,
      files: (c.files || []).filter((f) => inSpace(f.filename) || inSpace(f.previous_filename))
        .map((f) => ({ path: this.rel(f.filename), status: f.status, previous: f.previous_filename ? this.rel(f.previous_filename) : null })),
    };
  }

  /** A file's text at a commit, or null if it did not exist there. */
  async readAt(path, ref) {
    try {
      const f = await this.api('GET', `${this.repoUrl}/contents/${encPath(this.full(path))}?ref=${encodeURIComponent(ref)}`);
      return b64decode(f.content);
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  /** Write one file. prevSha null means "create". Returns the new blob sha. */
  async writeFile(path, text, prevSha, message) {
    try {
      const r = await this.api('PUT', `${this.repoUrl}/contents/${encPath(this.full(path))}`, {
        message: (this.cfg.commitPrefix || '') + (message || `Update ${path}`),
        content: b64encode(text),
        branch: this.cfg.branch,
        ...(prevSha ? { sha: prevSha } : {}),
      });
      return r.content.sha;
    } catch (e) {
      if (e.status === 409 || e.status === 422) throw new ConflictError(path);
      throw e;
    }
  }

  /**
   * Apply several changes in one commit.
   * changes: [{ path, text }] to write, [{ path, delete: true }] to remove,
   *          [{ path, from }] to move an existing file (keeps its content).
   * Returns { [path]: newSha } for written files.
   */
  async commit(changes, message, { expectHead = null } = {}) {
    const ref = await this.api('GET', `${this.repoUrl}/git/ref/heads/${encodeURIComponent(this.cfg.branch)}`);
    if (expectHead && ref.object.sha !== expectHead) throw new ConflictError(changes[0]?.path || '');
    const head = await this.api('GET', `${this.repoUrl}/git/commits/${ref.object.sha}`);
    const existing = new Map((await this.listFiles()).map((f) => [f.path, f.sha]));
    const tree = [];
    for (const c of changes) {
      if (c.delete) {
        if (existing.has(c.path)) tree.push({ path: this.full(c.path), mode: '100644', type: 'blob', sha: null });
      } else if (c.from != null) {
        const sha = existing.get(c.from);
        if (!sha) continue;
        tree.push({ path: this.full(c.path), mode: '100644', type: 'blob', sha });
        tree.push({ path: this.full(c.from), mode: '100644', type: 'blob', sha: null });
      } else {
        tree.push({ path: this.full(c.path), mode: '100644', type: 'blob', content: c.text });
      }
    }
    if (!tree.length) return {};
    const newTree = await this.api('POST', `${this.repoUrl}/git/trees`, { base_tree: head.tree.sha, tree });
    const commit = await this.api('POST', `${this.repoUrl}/git/commits`, { message: (this.cfg.commitPrefix || '') + message, tree: newTree.sha, parents: [head.sha] });
    try {
      await this.api('PATCH', `${this.repoUrl}/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`, { sha: commit.sha });
    } catch (e) {
      if (e.status === 422) throw new ConflictError(changes[0]?.path || '');
      throw e;
    }
    const shas = {};
    const written = new Set(changes.filter((c) => !c.delete).map((c) => this.full(c.path)));
    for (const t of newTree.tree || []) if (written.has(t.path)) shas[this.rel(t.path)] = t.sha;
    // The trees response is not recursive; fetch shas for nested paths.
    if (Object.keys(shas).length < written.size) {
      const after = await this.listFiles();
      for (const f of after) if (written.has(this.full(f.path))) shas[f.path] = f.sha;
    }
    return shas;
  }
}
