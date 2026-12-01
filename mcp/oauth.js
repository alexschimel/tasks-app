// A tiny single-user OAuth 2.1 authorization server, as required by ChatGPT
// (and so by OpenAI dots) for custom MCP servers.
//
// It is stateless: client ids, authorization codes and tokens are all signed
// JSON blobs (HMAC-SHA256), so the Worker needs no database. The signing key
// is derived from PASSPHRASE, so changing the passphrase signs everyone out.
//
// "Logging in" means typing the passphrase on the /authorize page. Nobody
// without it can get a token.

const enc = new TextEncoder();
const ACCESS_TTL = 60 * 60;            // 1 hour
const REFRESH_TTL = 180 * 24 * 60 * 60; // 180 days
const CODE_TTL = 5 * 60;
export const SCOPES = ['tasks', 'offline_access'];

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const now = () => Math.floor(Date.now() / 1000);

const keys = new Map();
async function keyFor(secret) {
  if (!keys.has(secret)) {
    const raw = await crypto.subtle.digest('SHA-256', enc.encode('tasks-mcp-signing|' + secret));
    keys.set(secret, await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
  }
  return keys.get(secret);
}

export async function sign(secret, payload) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await keyFor(secret), enc.encode(body));
  return body + '.' + b64url(sig);
}

/** Returns the payload if the signature is valid, the type matches and it hasn't expired. */
export async function verify(secret, token, type) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  try {
    const ok = await crypto.subtle.verify('HMAC', await keyFor(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (p.t !== type) return null;
    if (p.exp && p.exp < now()) return null;
    return p;
  } catch { return null; }
}

async function sha256b64url(s) { return b64url(await crypto.subtle.digest('SHA-256', enc.encode(s))); }

/** Constant-time string comparison (compares hashes so lengths can differ). */
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...headers } });
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function metadata(origin) {
  return {
    resource: {
      resource: origin + '/mcp',
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: SCOPES,
      resource_name: 'Work tasks',
    },
    server: {
      issuer: origin,
      authorization_endpoint: origin + '/authorize',
      token_endpoint: origin + '/token',
      registration_endpoint: origin + '/register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: SCOPES,
    },
  };
}

const validRedirect = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname)); } catch { return false; } };

/** Dynamic client registration: the client id itself carries the allowed redirect URIs. */
export async function register(request, secret) {
  const body = await request.json().catch(() => null);
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || !uris.every(validRedirect)) return oauthError('invalid_redirect_uri', 'redirect_uris must be https URLs');
  const client_id = await sign(secret, { t: 'client', r: uris, n: String(body.client_name || '').slice(0, 80) });
  return json({
    client_id,
    client_id_issued_at: now(),
    client_name: body.client_name,
    redirect_uris: uris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  }, 201);
}

async function checkAuthRequest(params, secret) {
  const client = await verify(secret, params.get('client_id'), 'client');
  if (!client) return { fatal: 'Unknown app. Remove the connector and add it again.' };
  const redirect = params.get('redirect_uri') || client.r[0];
  if (!client.r.includes(redirect)) return { fatal: 'This redirect address was not registered by the app.' };
  if (params.get('response_type') !== 'code') return { fatal: 'Unsupported response_type.' };
  if (!params.get('code_challenge') || (params.get('code_challenge_method') || 'plain') !== 'S256') return { fatal: 'PKCE (S256) is required.' };
  return { client, redirect };
}

function page(title, inner, status = 200) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:0 16px;color:#202020;background:#fafafa}
h1{font-size:20px}input{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid #ccc;border-radius:8px}
button{margin-top:12px;width:100%;font:inherit;padding:10px;border:0;border-radius:8px;background:#db4c3f;color:#fff}.err{color:#b3261e}.muted{color:#666;font-size:14px}</style>
</head><body>${inner}</body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });
}

/** GET shows the passphrase form; POST checks it and redirects back with a code. */
export async function authorize(request, secret, passphrase) {
  const url = new URL(request.url);
  const params = request.method === 'POST' ? new URLSearchParams(await request.text()) : url.searchParams;
  const chk = await checkAuthRequest(params, secret);
  if (chk.fatal) return page('Error', `<h1>Can't connect</h1><p class="err">${esc(chk.fatal)}</p>`, 400);

  let error = '';
  if (request.method === 'POST') {
    if (params.get('action') === 'deny') {
      const back = new URL(chk.redirect);
      back.searchParams.set('error', 'access_denied');
      if (params.get('state')) back.searchParams.set('state', params.get('state'));
      return Response.redirect(back.toString(), 302);
    }
    if (await sameSecret(params.get('passphrase') || '', passphrase)) {
      const code = await sign(secret, {
        t: 'code', exp: now() + CODE_TTL,
        c: await sha256b64url(params.get('client_id')), r: chk.redirect,
        ch: params.get('code_challenge'), s: params.get('scope') || 'tasks',
      });
      const back = new URL(chk.redirect);
      back.searchParams.set('code', code);
      if (params.get('state')) back.searchParams.set('state', params.get('state'));
      back.searchParams.set('iss', url.origin);
      return Response.redirect(back.toString(), 302);
    }
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    error = '<p class="err">Wrong passphrase.</p>';
  }
  const keep = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']
    .filter((k) => params.get(k) != null)
    .map((k) => `<input type="hidden" name="${k}" value="${esc(params.get(k))}">`).join('');
  const who = chk.client.n ? esc(chk.client.n) : 'An app';
  return page('Connect work tasks', `<h1>Connect your work tasks</h1>
<p>${who} wants to read and change the tasks in your work list.</p>${error}
<form method="post">${keep}<input type="password" name="passphrase" placeholder="Passphrase" autocomplete="current-password" autofocus required>
<button name="action" value="allow">Allow</button></form>
<form method="post">${keep}<p class="muted">Not you? <button name="action" value="deny" style="background:none;color:#666;width:auto;padding:0;margin:0;text-decoration:underline" formnovalidate>Deny</button></p></form>`, error ? 401 : 200);
}

async function issueTokens(secret, scope) {
  return json({
    access_token: await sign(secret, { t: 'access', exp: now() + ACCESS_TTL }),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL,
    refresh_token: await sign(secret, { t: 'refresh', exp: now() + REFRESH_TTL, s: scope }),
    scope,
  });
}

export async function token(request, secret) {
  const type = request.headers.get('Content-Type') || '';
  const params = type.includes('json') ? new URLSearchParams(await request.json().catch(() => ({}))) : new URLSearchParams(await request.text());
  const grant = params.get('grant_type');
  if (grant === 'authorization_code') {
    const code = await verify(secret, params.get('code'), 'code');
    if (!code) return oauthError('invalid_grant', 'Code is invalid or expired');
    if (params.get('client_id') && code.c !== await sha256b64url(params.get('client_id'))) return oauthError('invalid_grant', 'Code was issued to another client');
    if (params.get('redirect_uri') && params.get('redirect_uri') !== code.r) return oauthError('invalid_grant', 'redirect_uri mismatch');
    const verifier = params.get('code_verifier');
    if (!verifier || await sha256b64url(verifier) !== code.ch) return oauthError('invalid_grant', 'PKCE check failed');
    return issueTokens(secret, code.s);
  }
  if (grant === 'refresh_token') {
    const r = await verify(secret, params.get('refresh_token'), 'refresh');
    if (!r) return oauthError('invalid_grant', 'Refresh token is invalid or expired');
    return issueTokens(secret, r.s || 'tasks');
  }
  return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
}

/** True if the request carries a valid access token. */
export async function authenticated(request, secret) {
  const h = request.headers.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return !!(m && await verify(secret, m[1].trim(), 'access'));
}

export function unauthorized(origin) {
  return json({ error: 'invalid_token', error_description: 'Sign in required' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="tasks"`,
  });
}

export { CORS };
