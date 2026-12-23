// Test helpers: a stand-in identity provider, a browser with a cookie jar, and a Paul server on a copy of a firm.

import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { mkdtempSync, copyFileSync, rmSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openApp } from '../app.mjs';
import { createOidc } from '../oidc.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}`)));
const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

// A minimal OpenID provider. The test says who signs in next with as(sub, email); tamper() breaks the next token.
export async function fakeIssuer({ clock }) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'k1';
  const codes = new Map();
  let next = null;
  let tamper = null;
  let base;
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url, base);
    if (u.pathname === '/.well-known/openid-configuration') return json(res, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, jwks_uri: `${base}/jwks` });
    if (u.pathname === '/jwks') return json(res, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
    if (u.pathname === '/authorize') {
      const code = randomBytes(12).toString('hex');
      codes.set(code, { ...next, nonce: u.searchParams.get('nonce'), challenge: u.searchParams.get('code_challenge'), aud: u.searchParams.get('client_id') });
      const back = new URL(u.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code); back.searchParams.set('state', u.searchParams.get('state'));
      res.writeHead(302, { location: back.toString() }); return res.end();
    }
    if (u.pathname === '/token') {
      let body = ''; for await (const c of req) body += c;
      const p = new URLSearchParams(body);
      const c = codes.get(p.get('code')); codes.delete(p.get('code'));
      if (!c || createHash('sha256').update(p.get('code_verifier')).digest('base64url') !== c.challenge) { res.writeHead(400); return res.end('{"error":"invalid_grant"}'); }
      const now = Math.floor(clock() / 1000);
      const claims = { iss: base, sub: c.sub, aud: c.aud, exp: now + 300, iat: now, nonce: c.nonce, email: c.email, email_verified: true, ...(tamper?.claims ?? {}) };
      const head = b64u({ alg: 'RS256', kid, typ: 'JWT' });
      const pay = b64u(claims);
      let sig = sign('sha256', Buffer.from(`${head}.${pay}`), privateKey).toString('base64url');
      if (tamper?.signature) sig = sig.slice(0, -4) + (sig.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      tamper = null;
      return json(res, { id_token: `${head}.${pay}.${sig}`, token_type: 'Bearer', access_token: 'x' });
    }
    res.writeHead(404); res.end();
  });
  base = await listen(srv);
  return { base, as: (sub, email = null) => { next = { sub, email }; }, tamper: (t) => { tamper = t; }, close: () => srv.close() };
}
function json(res, o) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); }

// A Paul server on a copy of a sample firm, with a clock the test moves.
// workspace: also copy the firm's client folders and exports (times kept) and run the file workers.
// config: changes the copied config.yaml text (a test turns on a plugin).
export async function firmServer(firm, { start, devSignIn = false, workspace = false, projectorOptions = {}, config = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), `paul-${firm}-`));
  const dir = join(root, 'server');
  mkdirSync(dir);
  for (const f of ['crm.db', 'config.yaml']) copyFileSync(join(ROOT, 'samples', firm, 'server', f), join(dir, f));
  if (config) writeFileSync(join(dir, 'config.yaml'), config(readFileSync(join(dir, 'config.yaml'), 'utf8')));
  if (workspace) cpSync(join(ROOT, 'samples', firm, 'workspace'), join(root, 'workspace'), { recursive: true, preserveTimestamps: true });
  const t = { now: start };
  const clock = () => t.now;
  const idp = await fakeIssuer({ clock });
  let base;
  const holder = {};
  const srv = createServer((req, res) => holder.app.handle(req, res));
  srv.keepAliveTimeout = 60_000; // a test may pause for seconds (Excel starting); an idle socket must not be dropped as it is reused
  base = await listen(srv);
  const oidc = createOidc({ issuer: idp.base, clientId: 'paul-test', redirectUri: `${base}/auth/callback`, clock });
  holder.app = await openApp({ dir, clock, oidc, devSignIn, workers: workspace, projectorOptions, log: () => {} });
  return {
    base, idp, app: holder.app, db: holder.app.db, t, dir, workspace: join(root, 'workspace'),
    async close() { srv.close(); idp.close(); await holder.app.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); },
  };
}

// A browser: keeps cookies, follows redirects (across hosts, as a real one would), sends forms.
export function browser(origin) {
  const jar = new Map();
  const absorb = (res, url) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(';'); const [k, ...v] = kv.split('=');
      const host = new URL(url).host;
      if (/Max-Age=0/.test(c)) jar.delete(`${host}|${k}`); else jar.set(`${host}|${k}`, v.join('='));
    }
  };
  const cookieFor = (url) => { const host = new URL(url).host; return [...jar].filter(([k]) => k.startsWith(`${host}|`)).map(([k, v]) => `${k.split('|')[1]}=${v}`).join('; '); };
  async function go(url, init = {}, hops = 0) {
    const abs = new URL(url, origin).toString();
    let res;
    try { res = await fetch(abs, { ...init, redirect: 'manual', headers: { ...(init.headers ?? {}), cookie: cookieFor(abs) } }); } catch (e) { throw new Error(`${init.method ?? 'GET'} ${abs}: ${e.cause?.code ?? ''} ${e.cause?.message ?? e.message}`); }
    absorb(res, abs);
    if ([301, 302, 303].includes(res.status) && hops < 10) return go(new URL(res.headers.get('location'), abs).toString(), {}, hops + 1);
    return { status: res.status, url: abs, text: await res.text() };
  }
  return {
    get: (u) => go(u),
    post: (u, fields, headers = {}) => go(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() }),
    jar,
  };
}

export const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1];
// The hidden fields of the form posting to `action` on a page.
export function formFields(html, action) {
  const i = html.indexOf(`action="${action}"`);
  if (i < 0) return null;
  const end = html.indexOf('</form>', i);
  const chunk = html.slice(i, end);
  const out = {};
  for (const m of chunk.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) out[m[1]] = m[2].replace(/&amp;/g, '&');
  return out;
}
export const flashOf = (html) => /class="flash"[^>]*>([^<]*)/.exec(html)?.[1] ?? null;
export const problemOf = (html) => /class="problem"[^>]*>([^<]*)/.exec(html)?.[1]?.replace(/&#39;/g, "'") ?? null;
