// Work-tasks MCP server for OpenAI dots / ChatGPT, as a Cloudflare Worker.
//
//   /mcp                                    MCP endpoint (streamable HTTP, JSON responses)
//   /.well-known/oauth-protected-resource   OAuth discovery for the MCP endpoint
//   /.well-known/oauth-authorization-server OAuth server metadata
//   /register, /authorize, /token           OAuth (see oauth.js)
//
// Settings (wrangler.toml [vars] and secrets):
//   GITHUB_OWNER, GITHUB_REPO, GITHUB_BRANCH, GITHUB_ROOT   where the work tasks live
//   GITHUB_TOKEN (secret)  fine-grained token with Contents read/write on that repo only
//   PASSPHRASE   (secret)  what you type once when connecting the dot

import { GitHubStore } from '../core/github.js';
import { Workspace } from '../core/workspace.js';
import * as oauth from './oauth.js';
import { TOOLS, INSTRUCTIONS, UserError } from './tools.js';

const SERVER = { name: 'work-tasks', title: 'Work tasks', version: '1.0.0' };
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// Kept between requests while the Worker stays warm, so a sync only
// downloads files that changed.
let shared = null;
function workspace(env) {
  const key = [env.GITHUB_OWNER, env.GITHUB_REPO, env.GITHUB_BRANCH, env.GITHUB_ROOT, env.GITHUB_TOKEN].join('|');
  if (!shared || shared.key !== key) {
    const store = new GitHubStore({
      owner: env.GITHUB_OWNER, repo: env.GITHUB_REPO, branch: env.GITHUB_BRANCH || 'main',
      root: env.GITHUB_ROOT || '', token: env.GITHUB_TOKEN,
      headers: { 'User-Agent': 'tasks-mcp' },
    });
    shared = { key, ws: new Workspace(store) };
  }
  return shared.ws;
}

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function callTool(env, params) {
  const tool = TOOLS.find((t) => t.name === params?.name);
  if (!tool) return { error: [-32602, `Unknown tool: ${params?.name}`] };
  const ws = workspace(env);
  try {
    await ws.sync();
    const out = await tool.run(ws, params.arguments || {});
    return { result: { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out } };
  } catch (e) {
    const msg = e instanceof UserError ? e.message
      : e.conflict ? 'The list was changed somewhere else at the same moment. List again and retry.'
      : e.status === 401 || e.status === 403 || e.status === 404 ? `GitHub refused access (${e.message}). Check GITHUB_TOKEN and GITHUB_REPO.`
      : `Error: ${e.message}`;
    return { result: { content: [{ type: 'text', text: msg }], isError: true } };
  }
}

async function handleRpc(env, msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid request');
  const isNotification = msg.id === undefined;
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return rpcResult(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
          name, title, description, inputSchema, annotations,
          securitySchemes: [{ type: 'oauth2', scopes: ['tasks'] }],
        })),
      });
    case 'tools/call': {
      const r = await callTool(env, params);
      return r.error ? rpcError(id, ...r.error) : rpcResult(id, r.result);
    }
    case 'resources/list': return rpcResult(id, { resources: [] });
    case 'prompts/list': return rpcResult(id, { prompts: [] });
    default:
      if (isNotification || method.startsWith('notifications/')) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

async function mcp(request, env) {
  if (request.method === 'GET') return new Response('Use POST (no SSE stream on this server)', { status: 405, headers: { Allow: 'POST', ...oauth.CORS } });
  if (request.method === 'DELETE') return new Response(null, { status: 204, headers: oauth.CORS });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: oauth.CORS });
  let body;
  try { body = await request.json(); } catch { return oauth.json(rpcError(null, -32700, 'Parse error'), 400); }
  const batch = Array.isArray(body);
  const replies = (await Promise.all((batch ? body : [body]).map((m) => handleRpc(env, m)))).filter(Boolean);
  if (!replies.length) return new Response(null, { status: 202, headers: oauth.CORS });
  return oauth.json(batch ? replies : replies[0]);
}

function missingSettings(env) {
  return ['GITHUB_OWNER', 'GITHUB_REPO', 'GITHUB_TOKEN', 'PASSPHRASE'].filter((k) => !env[k]);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = url.origin;
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: oauth.CORS });

    const missing = missingSettings(env);
    if (missing.length) return new Response(`Not set up yet. Missing settings: ${missing.join(', ')}`, { status: 503 });
    if (env.PASSPHRASE.length < 12) return new Response('PASSPHRASE must be at least 12 characters.', { status: 503 });
    const secret = env.PASSPHRASE;

    const meta = oauth.metadata(origin);
    if (path.startsWith('/.well-known/oauth-protected-resource')) return oauth.json(meta.resource);
    if (path.startsWith('/.well-known/oauth-authorization-server') || path.startsWith('/.well-known/openid-configuration')) return oauth.json(meta.server);
    if (path === '/register' && request.method === 'POST') return oauth.register(request, secret);
    if (path === '/authorize') return oauth.authorize(request, secret, env.PASSPHRASE);
    if (path === '/token' && request.method === 'POST') return oauth.token(request, secret);
    if (path === '/mcp' || path === '/sse') {
      if (!(await oauth.authenticated(request, secret))) return oauth.unauthorized(origin);
      return mcp(request, env);
    }
    if (path === '/') return new Response(`Work tasks MCP server is running.\nConnector URL: ${origin}/mcp\n`, { headers: { 'Content-Type': 'text/plain' } });
    return new Response('Not found', { status: 404 });
  },
};
