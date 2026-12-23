// Sign-in through the firm's identity provider (Microsoft Entra, Google Workspace, Okta…) with OpenID Connect:
// authorization code with PKCE, state and nonce. The ID token is checked here: signature against the
// provider's published keys, issuer, audience, expiry and nonce. MFA and passkeys are the provider's job.
// The client secret comes from an environment variable, never from config.yaml.

import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const randomToken = (n = 32) => b64u(randomBytes(n));

export function createOidc({ issuer, clientId, clientSecret = null, redirectUri, fetch: f = globalThis.fetch, clock = () => Date.now() }) {
  let meta = null;
  let keys = null;
  let keysAt = 0;

  async function getJson(url, init) {
    const res = await f(url, init);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }
  async function discover() {
    if (meta) return meta;
    const m = await getJson(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (m.issuer !== issuer) throw new Error(`the provider calls itself ${m.issuer}, not ${issuer}`);
    meta = m;
    return meta;
  }
  async function jwks(force = false) {
    if (!keys || force || clock() - keysAt > 3_600_000) {
      keys = (await getJson((await discover()).jwks_uri)).keys ?? [];
      keysAt = clock();
    }
    return keys;
  }

  // Where to send the browser, and what to remember until it comes back.
  async function start() {
    const m = await discover();
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken(48);
    const challenge = b64u(createHash('sha256').update(verifier).digest());
    const u = new URL(m.authorization_endpoint);
    for (const [k, v] of Object.entries({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'openid email profile',
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
    })) u.searchParams.set(k, v);
    return { url: u.toString(), state, nonce, verifier };
  }

  async function verifyIdToken(token, nonce) {
    const parts = String(token).split('.');
    if (parts.length !== 3) throw new Error('not a JWT');
    const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
    const alg = { RS256: ['sha256', {}], ES256: ['sha256', { dsaEncoding: 'ieee-p1363' }] }[header.alg];
    if (!alg) throw new Error(`token algorithm ${header.alg} is not accepted`);
    let jwk = (await jwks()).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await jwks(true)).find((k) => k.kid === header.kid); // keys rotated
    if (!jwk) throw new Error('token signed with an unknown key');
    const ok = verify(alg[0], Buffer.from(`${parts[0]}.${parts[1]}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), ...alg[1] }, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new Error('token signature does not verify');
    const now = Math.floor(clock() / 1000);
    if (claims.iss !== issuer) throw new Error('token from another issuer');
    if (!(Array.isArray(claims.aud) ? claims.aud.includes(clientId) : claims.aud === clientId)) throw new Error('token for another application');
    if (!(claims.exp > now - 60)) throw new Error('token has expired');
    if (claims.iat && claims.iat > now + 300) throw new Error('token issued in the future');
    if (claims.nonce !== nonce) throw new Error('token nonce does not match');
    if (!claims.sub) throw new Error('token has no subject');
    return claims;
  }

  // The browser came back with ?code=…; swap it for tokens and check the ID token.
  async function finish({ code, verifier, nonce }) {
    const m = await discover();
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier });
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (clientSecret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64')}`;
    const tokens = await getJson(m.token_endpoint, { method: 'POST', headers, body });
    if (!tokens.id_token) throw new Error('the provider sent no ID token');
    return verifyIdToken(tokens.id_token, nonce);
  }

  return { start, finish, verifyIdToken };
}
