// Starts the Paul server for one firm.
//   node server/main.mjs <server folder> [--port 8080] [--host 127.0.0.1] [--dev-sign-in] [--now 2026-12-14T08:00:00Z]
// The server folder holds crm.db and config.yaml. Sign-in with the firm's identity provider is set in config.yaml:
//   sign_in: { issuer: "https://login.example.com", client_id: "paul", redirect: "https://paul.example.com/auth/callback" }
// and the client secret, if the provider needs one, in the PAUL_OIDC_CLIENT_SECRET environment variable.
// --dev-sign-in (sample firms only) lets anyone at this machine pick a user; it is refused unless the host is local.
// --now starts the server's clock at a fixed time (it then runs on), so a sample firm's "today" has its diary.

import { createServer } from 'node:http';
import { openApp } from './app.mjs';
import { createOidc } from './oidc.mjs';
import { loadConfig } from './config.mjs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a) => !a.startsWith('--') && !['--port', '--host', '--now'].includes(args[args.indexOf(a) - 1]));
if (!dir) { console.error('Usage: node server/main.mjs <server folder> [--port 8080] [--host 127.0.0.1] [--dev-sign-in] [--now <ISO time>]'); process.exit(2); }
const port = Number(flag('--port') ?? 8080);
const host = flag('--host') ?? '127.0.0.1';
const devSignIn = args.includes('--dev-sign-in');
if (devSignIn && !['127.0.0.1', 'localhost', '::1'].includes(host)) { console.error('--dev-sign-in is only allowed on a local host.'); process.exit(2); }
const start = flag('--now') ? Date.parse(flag('--now')) : null;
const boot = Date.now();
const clock = start ? () => start + (Date.now() - boot) : () => Date.now();

const cfg = loadConfig(join(dir, 'config.yaml'));
const si = cfg.sign_in;
const oidc = si?.issuer ? createOidc({ issuer: si.issuer, clientId: si.client_id, clientSecret: process.env.PAUL_OIDC_CLIENT_SECRET ?? null, redirectUri: si.redirect, clock }) : null;
const app = await openApp({ dir, clock, oidc, devSignIn, secureCookies: si?.redirect?.startsWith('https:') ?? false });
const server = createServer((req, res) => { app.handle(req, res); });
server.listen(port, host, () => console.log(`Paul for ${cfg.business?.name ?? dir} on http://${host}:${port}${devSignIn ? ' (development sign-in on)' : ''}${start ? ` (clock starts ${new Date(start).toISOString()})` : ''}`));
const stop = async () => { server.close(); await app.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
