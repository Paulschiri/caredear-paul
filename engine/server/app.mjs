// The Paul server: one process, one writer connection to crm.db, server-rendered screens.
// createApp() returns a request handler; main.mjs binds it to a port.

import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createRegistry, loadModules, route } from '../modules/index.mjs';
import { openDb, migrate, createWriter, ConflictError, BusyError } from '../core/index.mjs';
import { loadPack } from '../packs/engine.mjs';
import { runRules } from '../workers/rules.mjs';
import { createEmailPlugin } from './plugins/email.mjs';
import { createEsignPlugin, esignSetup } from './plugins/esign.mjs';
import { createOutboxWorker } from '../workers/outbox.mjs';
import { createPoller } from '../workers/poller.mjs';
import { loadConfig } from './config.mjs';
import { randomToken } from './oidc.mjs';
import { createDomain, userContext, Refused, NotFound } from './domain.mjs';
import { createScreens } from './screens.mjs';
import { createProjector, csv } from '../workers/projections.mjs';
import { reconcile } from '../workers/reconcile.mjs';
import { duration } from '../workers/fsutil.mjs';
import { createProposals } from './ai/proposals.mjs';
import { createMcp, createKey, userIdForKey } from './ai/mcp.mjs';
import { createAiAccess } from './ai/access.mjs';
import { html, page } from './html.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CSS = readFileSync(join(HERE, 'static', 'app.css'));
const IDLE_MS = 8 * 3_600_000;
const MAX_MS = 12 * 3_600_000;
const hash = (t) => createHash('sha256').update(t).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// dir: the firm's server folder (crm.db and config.yaml). oidc: from createOidc(), or null.
// devSignIn: lets anyone at this machine pick a user with no password. For the sample firms on localhost only.
// workers: run the projection worker and the reconciler when config.yaml names a workspace (tests may turn them off).
// modules: what loadModules() returned for the folders config.yaml names; openApp() below does both.
export async function openApp(options) {
  const file = join(options.dir, 'config.yaml');
  return createApp({ ...options, modules: await loadModules(loadConfig(file).modules, options.dir) });
}

export function createApp({ dir, modules = [], clock = () => Date.now(), oidc = null, devSignIn = false, secureCookies = false, workers = true, projectorOptions = {}, log = console.log }) {
  const config = loadConfig(join(dir, 'config.yaml'));
  // A firm whose config names a module must never run without it: its records, rules and access would be ignored.
  if ((config.modules ?? []).length !== modules.length) throw new Error('config.yaml names modules that are not loaded: start Paul with openApp()');
  const registry = createRegistry(modules);
  registry.checkRoles(config.roles);
  const copiesOff = registry.checkCopies(config.copies?.off);
  const aiOn = registry.aiOptIn ? config.ai?.enabled === true : config.ai?.enabled !== false;
  const pack = loadPack(config.pack, registry.packDirs);
  const db = openDb(join(dir, 'crm.db'));
  try {
    migrate(db, [{ module: 'paul', dir: join(ROOT, 'schema', 'migrations') }, ...registry.migrations], { clock }); // refuses a database that does not match this release
    registry.checkDatabase(db);
  } catch (e) { db.close(); throw e; }
  const writer = createWriter(db, { clock });
  const sharedFolder = config.workspace ? resolve(dir, config.workspace) : null;
  const guards = [];
  const signing = esignSetup(config);
  const domain = createDomain({ db, writer, config, pack, clock, guards, workspace: sharedFolder, signing, serverDir: dir });
  for (const m of modules) { domain.modules[m.key] = m.domain?.(domain.kit) ?? {}; if (m.guards) guards.push(m.guards(domain.kit)); }

  // ---------- workers: read copies (P2) and the files index (P7) ----------
  const workspace = config.workspace && workers ? resolve(dir, config.workspace) : null;
  let projector = null; let reconTimer = null; let reconciling = null; let lastCheck = null;
  if (workspace) {
    projector = createProjector({ db, workspace, clock, debounceMs: duration(config.files?.refresh_after, 5_000), exports: registry.exports, tables: registry.tables, documents: registry.documents, off: copiesOff, quietDeadlines: registry.quietDeadlines, log, ...projectorOptions });
    writer.onCommit(() => projector.notify());
    projector.notify(); // the first run rebuilds everything
    reconTimer = setInterval(() => { checkFolders(); }, duration(config.files?.reconcile_every, 600_000));
    reconTimer.unref?.();
  }
  function checkFolders() {
    if (!workspace) return Promise.resolve(null);
    reconciling ??= reconcile({ db, writer, workspace, clock })
      .then((r) => { lastCheck = r; if (r.added.length + r.changed.length + r.moved.length + r.missing.length + r.restored.length) log(`folders checked: ${r.added.length} new, ${r.changed.length} changed, ${r.moved.length} moved, ${r.missing.length} missing, ${r.restored.length} back`); return r; },
        (e) => { lastCheck = { error: e instanceof BusyError ? 'Paul was busy; the next check will catch up.' : e.message, at: new Date(clock()).toISOString() }; return lastCheck; })
      .finally(() => { reconciling = null; });
    return reconciling;
  }
  const files = { enabled: !!workspace, status: () => projector?.status() ?? null, lastCheck: () => lastCheck };

  // ---------- rules: deadlines and reminders from the pack ----------
  // At start, every hour (a reminder's day comes, a new period begins), and just after a client is added or changed.
  let rulesTimer = null; let lastRules = null; let closed = false;
  const rules = {
    run(clientIds = null) {
      try { lastRules = { ...runRules({ db, writer, pack, clock, clientIds }), at: new Date(clock()).toISOString() }; if (lastRules.obligations + lastRules.tasks + lastRules.ended) log(`rules: ${lastRules.obligations} deadlines, ${lastRules.tasks} reminders added${lastRules.ended ? `, ${lastRules.ended} temporary accounts ended` : ''}`); }
      catch (e) { lastRules = { error: e instanceof BusyError ? 'Paul was busy; the next run will catch up.' : e.message, at: new Date(clock()).toISOString() }; log(`rules failed: ${lastRules.error}`); }
      return lastRules;
    },
    last: () => lastRules,
  };
  if (workers) {
    rules.run();
    rulesTimer = setInterval(() => rules.run(), duration(config.rules?.every, 3_600_000));
    rulesTimer.unref?.();
    writer.onCommit((changes) => {
      const ids = [...new Set(changes.flatMap((c) => (c.table === 'clients' ? [c.key] : ['contacts', 'checks'].includes(c.table) ? [db.prepare(`SELECT client_id FROM ${c.table} WHERE id = ?`).get(c.key)?.client_id] : []).filter(Boolean)))];
      if (ids.length) setImmediate(() => { if (!closed) rules.run(ids); });
    });
  }

  // ---------- plugins: email out through the outbox (P5), events in by polling (P6) ----------
  // Sent just after the change that queues it, and every minute for retries; polled every 5 minutes.
  const plugins = {
    email: createEmailPlugin({ db, config, workspace: sharedFolder, clock, env: process.env }),
    esign: createEsignPlugin({ db, config, domain, clock, env: process.env }),
  };
  const active = Object.values(plugins).filter((p) => p.ready);
  const outbox = createOutboxWorker({ db, writer, plugins, clock, log });
  const poller = createPoller({ db, writer, plugins, clock, log });
  let sendTimer = null; let pollTimer = null;
  const ignore = (e) => log(`plugin worker stopped: ${e.message}`);
  if (workers && active.length) {
    const soonest = (key, dflt) => Math.min(...active.map((p) => duration(p[key], dflt)));
    writer.onCommit((changes) => { if (changes.some((c) => c.table === 'plugin_outbox' && c.action === 'insert')) setImmediate(() => { if (!closed) outbox.runOnce().catch(ignore); }); });
    sendTimer = setInterval(() => outbox.runOnce().catch(ignore), soonest('sendEvery', 60_000));
    pollTimer = setInterval(() => poller.runOnce().catch(ignore), soonest('every', 300_000));
    sendTimer.unref?.(); pollTimer.unref?.();
    setImmediate(() => { if (!closed) outbox.runOnce().then(() => poller.runOnce()).catch(ignore); });
  }
  const email = { plugin: plugins.email, outbox, poller };

  // ---------- AI tools (P3, P4, P11) ----------
  const proposals = createProposals({ db, writer, domain, pack, clock, actions: registry.actions });
  const mcp = createMcp({ db, writer, domain, proposals, registry, workspace: sharedFolder, dbPath: join(dir, 'crm.db'), clock, firm: config.business?.name ?? 'this firm' });
  const aiAccess = createAiAccess({ db, writer, config, clock, on: aiOn, manager: registry.aiManager });
  const ai = {
    on: aiOn, proposals, access: aiAccess,
    createKey(u, f) {
      if (!aiAccess.level(u)) throw new Refused(aiAccess.named ? `AI use is by name here. Ask the ${aiAccess.title}.` : 'AI tools are switched off here.');
      return createKey(writer, u, { label: f.label, days: aiAccess.keyDays(u, Number(f.days) || 90), clock });
    },
  };
  const extensions = { nav: [], clientSections: [], workSections: [], notices: registry.notices }; // filled from the modules below
  const screens = createScreens({ db, config, pack, domain, clock, files, ai, email, actions: registry.actions, extensions });

  async function handleMcp(req, res) {
    const allow = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST', ...allow }); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Paul answers MCP requests by POST only.' } })); }
    // A browser page on another site must not drive the tools (DNS rebinding); assistants send no Origin.
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) { res.writeHead(403, allow); return res.end(); }
    if (!aiOn) { res.writeHead(403, allow); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'AI tools are switched off here. The owner turns them on in config.yaml: ai: { enabled: true }.' } })); }
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim();
    const userId = token && userIdForKey(db, token, clock);
    const user = userId && userContext(db, config, userId, clock);
    if (!user) { res.writeHead(401, { 'www-authenticate': 'Bearer realm="paul", error="invalid_token"', ...allow }); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Make a key on Paul\'s "Connect an AI assistant" page and send it as a Bearer token. Keys expire and can be revoked.' } })); }
    const level = aiAccess.level(user);
    if (!level) { res.writeHead(403, allow); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: `${user.name} may not use AI here. The ${aiAccess.title} decides who may.` } })); }
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 1_000_000) { res.writeHead(413, allow); return res.end(); } chunks.push(c); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400, allow); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })); }
    const sid = req.headers['mcp-session-id'];
    const msgs = Array.isArray(body) ? body : [body];
    const out = []; let newSid = null;
    for (const m of msgs) {
      const r = await mcp.handle(m, { ...user, aiLevel: level }, sid);
      if (r == null) continue;
      if (r.response) { out.push(r.response); newSid = r.sessionId; } else out.push(r);
    }
    if (!out.length) { res.writeHead(202, allow); return res.end(); }
    res.writeHead(200, { ...allow, ...(newSid ? { 'mcp-session-id': newSid } : {}) });
    res.end(JSON.stringify(Array.isArray(body) ? out : out[0]));
  }
  const sessions = new Map(); // hash(token) -> { userId, csrf, started, seen, flash, typed }
  const pending = new Map();  // OIDC state -> { nonce, verifier, at }

  // ---------- plumbing ----------
  const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${secureCookies ? '; Secure' : ''}${maxAge != null ? `; Max-Age=${maxAge}` : ''}`;
  const headers = { 'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'cache-control': 'no-store' };
  function send(res, status, body, extra = {}) {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers, ...extra });
    res.end(String(body));
  }
  const redirect = (res, to, extra = {}) => { res.writeHead(303, { location: to, ...headers, ...extra }); res.end(); };
  const safeBack = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') ? p : '/');
  async function form(req) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 100_000) throw new Refused('That form is too large.'); chunks.push(c); }
    return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
  }
  function session(req) {
    const t = cookies(req).paul_sid;
    if (!t) return null;
    const s = sessions.get(hash(t));
    if (!s) return null;
    const now = clock();
    if (now - s.seen > IDLE_MS || now - s.started > MAX_MS) { sessions.delete(hash(t)); return null; }
    s.seen = now;
    return s;
  }
  function signIn(res, userId, method) {
    const token = randomToken();
    sessions.set(hash(token), { userId, csrf: randomToken(), started: clock(), seen: clock() });
    writer.transaction({ kind: 'user', id: userId }, (tx) => tx.note('sign_in', 'users', userId, [method]));
    redirect(res, '/', { 'set-cookie': cookie('paul_sid', token, MAX_MS / 1000) });
  }
  const bare = (title, body) => page({ title, body, firm: config.business?.name ?? 'Paul', notices: registry.notices });

  // ---------- sign-in ----------
  function signinPage(req, res, problem = null) {
    // Two sign-in pages open at once share one code, so opening the second does not spoil the first.
    const held = cookies(req).paul_pre; const pre = /^[\w-]{20,}$/.test(held ?? '') ? held : randomToken();
    const users = devSignIn ? db.prepare("SELECT id, display_name, role FROM users WHERE status = 'active' AND (ends_at IS NULL OR ends_at > ?) ORDER BY role <> 'owner', role <> 'manager', role, display_name").all(new Date(clock()).toISOString()) : [];
    send(res, problem ? 401 : 200, bare('Sign in', html`<h1>Sign in to Paul</h1>${problem ? html`<p class="problem">${problem}</p>` : ''}
${oidc ? html`<p><a class="button" href="/auth/start">Sign in with your work account</a></p>` : html`<p class="muted">Sign-in with the firm's identity provider is not set up (config.yaml sign_in).</p>`}
${devSignIn ? html`<section class="dev"><h2>Development sign-in</h2><p class="muted">Sample firm on this machine only. Anyone at this computer can be anyone below; never turn this on for a real firm.</p>
<form method="post" action="/dev-signin" class="stack"><input type="hidden" name="pre" value="${pre}">${users.map((u) => html`<button name="user_id" value="${u.id}" class="wide">${u.display_name} · ${u.role}</button>`)}</form></section>` : ''}`),
    { 'set-cookie': cookie('paul_pre', pre, 600) });
  }
  async function authStart(req, res) {
    const s = await oidc.start();
    pending.set(s.state, { nonce: s.nonce, verifier: s.verifier, at: clock() });
    for (const [k, v] of pending) if (clock() - v.at > 600_000) pending.delete(k);
    redirect(res, s.url, { 'set-cookie': cookie('paul_state', s.state, 600) });
  }
  async function authCallback(req, res, url) {
    const state = url.searchParams.get('state');
    const p = state && pending.get(state);
    if (!p || !same(cookies(req).paul_state, state) || clock() - p.at > 600_000) return signinPage(req, res, 'That sign-in had expired or did not start here. Try again.');
    pending.delete(state);
    if (url.searchParams.get('error')) return signinPage(req, res, `Your work account said no: ${url.searchParams.get('error')}.`);
    let claims;
    try { claims = await oidc.finish({ code: url.searchParams.get('code'), verifier: p.verifier, nonce: p.nonce }); } catch (e) { return signinPage(req, res, `Sign-in failed: ${e.message}.`); }
    let u = db.prepare('SELECT * FROM users WHERE oidc_sub = ?').get(claims.sub);
    // First sign-in: an invited or active account with that verified email, not yet linked, is linked to this subject.
    if (!u && claims.email && claims.email_verified === true) {
      const byEmail = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE AND oidc_sub IS NULL AND status IN ('invited', 'active')").get(claims.email);
      if (byEmail) {
        writer.transaction({ kind: 'system', id: 'sys_signin' }, (tx) => tx.update('users', byEmail.id, { oidc_sub: claims.sub, status: 'active' }, { version: byEmail.version }));
        u = db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id);
      }
    }
    if (!u || !userContext(db, config, u.id, clock)) return signinPage(req, res, 'Your work account is not set up in Paul, or has been switched off. Ask the owner.');
    signIn(res, u.id, 'oidc');
  }

  // ---------- routes ----------
  const GET = [
    [/^\/$/, (c) => screens.today(c)],
    [/^\/diary$/, (c) => screens.diary(c)],
    [/^\/clients$/, (c) => screens.clients(c)],
    [/^\/clients\/new$/, (c) => screens.newClient(c)],
    [/^\/clients\/(cli_\w+)$/, (c, id) => screens.client360(c, id)],
    [/^\/clients\/(cli_\w+)\/work\/new$/, (c, id) => screens.newWork(c, id)],
    [/^\/people\/(per_\w+)$/, (c, id) => screens.person(c, id)],
    [/^\/work\/(wki_\w+)$/, (c, id) => screens.work(c, id)],
    [/^\/appointments\/(apt_\w+)$/, (c, id) => screens.appointment(c, id)],
    [/^\/pipeline$/, (c) => screens.pipeline(c)],
    [/^\/tasks$/, (c) => screens.tasks(c)],
    [/^\/admin\/users$/, (c) => screens.users(c)],
    [/^\/files$/, (c) => screens.files(c)],
    [/^\/proposals$/, (c) => screens.proposals(c)],
    [/^\/proposals\/(prp_\w+)$/, (c, id) => screens.proposal(c, id)],
    [/^\/me\/ai$/, (c) => screens.connectAi(c)],
    [/^\/admin\/ai$/, (c) => screens.aiLog(c)],
    [/^\/admin\/ai\/people$/, (c) => screens.aiPeople(c)],
    [/^\/email$/, (c) => screens.email(c)],
    [/^\/signatures\/(sig_\w+)$/, (c, id) => screens.signature(c, id)],
    [/^\/files\/(fil_\w+)\/open$/, (c, id) => openDocument(c, id)],
  ];
  // A document Paul made, shown for reading or printing while it is still exactly what Paul wrote.
  // Anything else in the folder is opened from the folder: Paul does not serve files that people put there.
  function openDocument(ctx, id) {
    const file = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
    if (!file?.client_id) throw new NotFound();
    domain.access.client(ctx.user, file.client_id);
    if (file.source !== 'server' || !file.rel_path.endsWith('.html')) throw new Refused('Open this one from the client\'s folder in the shared workspace.');
    return domain.fileBytes(file).toString('utf8');
  }
  const A = domain.actions;
  const POST = [
    [/^\/clients$/, (u, f) => `/clients/${A.createClient(u, f)}`, 'Client added.'],
    [/^\/clients\/(cli_\w+)\/edit$/, (u, f, id) => A.updateClient(u, id, f), 'Saved.'],
    [/^\/clients\/(cli_\w+)\/contacts$/, (u, f, id) => A.addContact(u, id, f), 'Person added.'],
    [/^\/clients\/(cli_\w+)\/sites$/, (u, f, id) => A.addSite(u, id, f), 'Place added.'],
    [/^\/clients\/(cli_\w+)\/email$/, (u, f, id) => { A.queueEmail(u, { ...f, client_id: id }); }, email.plugin.ready ? 'Queued; it goes in a moment.' : 'Queued. It will wait until email is set up.'],
    [/^\/email\/(obx_\w+)\/retry$/, (u, f, id) => A.retryEmail(u, id), 'Back in the queue.'],
    [/^\/email\/inbound\/(ibx_\w+)\/retry$/, (u, f, id) => A.retryInbound(u, id), 'It will be read again in a few minutes.'],
    [/^\/clients\/(cli_\w+)\/work$/, (u, f, id) => `/work/${A.createWorkItem(u, id, f)}`, 'Work created.'],
    [/^\/people\/(per_\w+)$/, (u, f, id) => A.updatePerson(u, id, f), 'Saved.'],
    [/^\/work\/(wki_\w+)\/stage$/, (u, f, id) => A.moveStage(u, id, f), 'Moved on.'],
    [/^\/work\/(wki_\w+)\/edit$/, (u, f, id) => A.updateWorkItem(u, id, f), 'Saved.'],
    [/^\/work\/(wki_\w+)\/close$/, (u, f, id) => A.closeWorkItem(u, id, f), 'Closed.'],
    [/^\/work\/(wki_\w+)\/appointments$/, (u, f, id) => `/appointments/${A.bookAppointment(u, id, f)}`, 'Booked.'],
    [/^\/tasks$/, (u, f) => A.createTask(u, f), 'Task added.'],
    [/^\/tasks\/(tsk_\w+)\/done$/, (u, f, id) => A.completeTask(u, id, f), 'Done.'],
    [/^\/interactions$/, (u, f) => A.logInteraction(u, f), 'Saved to the history.'],
    [/^\/admin\/users$/, (u, f) => A.inviteUser(u, f), 'Invited. They can sign in with their work account now.'],
    [/^\/admin\/users\/(usr_\w+)\/status$/, (u, f, id) => A.setUserStatus(u, id, f), 'Saved.'],
    [/^\/clients\/(cli_\w+)\/access$/, (u, f, id) => A.grantAccess(u, id, f), 'Access granted.'],
    [/^\/proposals\/(prp_\w+)\/approve$/, (u, f, id) => {
      const edits = Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith('e_') && !k.startsWith('e_d_')).map(([k, v]) => [k.slice(2), v]));
      // Pack details come as e_d_<name>; a blank one clears that detail (see proposals.approve).
      const d = Object.entries(f).filter(([k]) => k.startsWith('e_d_'));
      if (d.length) edits.details = Object.fromEntries(d.map(([k, v]) => [k.slice(4), v]));
      const r = proposals.approve(u, id, Object.keys(edits).length ? edits : null);
      if (r.status === 'stale') throw new Refused('The record changed after the AI looked at it, so this proposal is now stale. Ask the AI to look again.');
      if (r.status === 'failed') throw new Refused(`It could not be done: ${r.error}`);
    }, 'Approved and done.'],
    [/^\/proposals\/(prp_\w+)\/reject$/, (u, f, id) => proposals.reject(u, id, f.note), 'Rejected.'],
    [/^\/proposals\/batch$/, (u, f) => {
      const ids = Object.keys(f).filter((k) => /^p_prp_\w+$/.test(k) && f[k] === 'on').map((k) => k.slice(2));
      if (!ids.length) throw new Refused('Tick the proposals to approve.');
      const problems = [];
      for (const id of ids) { try { const r = proposals.approve(u, id); if (r.status !== 'executed') problems.push(`${id}: ${r.status}`); } catch (e) { if (!(e instanceof Refused || e instanceof NotFound || e instanceof ConflictError)) throw e; problems.push(e.message); } }
      if (problems.length) throw new Refused(`${ids.length - problems.length} approved. Not done: ${problems.join(' ')}`);
    }, 'All approved and done.'],
    [/^\/admin\/ai\/people$/, (u, f) => aiAccess.allow(u, f), 'Allowed.'],
    [/^\/admin\/ai\/people\/(aia_\w+)\/withdraw$/, (u, f, id) => aiAccess.withdraw(u, id), 'Withdrawn. Their assistant is cut off now.'],
    [/^\/me\/ai\/keys$/, (u, f, s) => { const k = ai.createKey(u, f); s.newKey = k.token; }, 'Key made. Copy it now: it is shown once.'],
    [/^\/me\/ai\/keys\/(tok_\w+)\/revoke$/, (u, f, id) => {
      const k = db.prepare('SELECT * FROM api_tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL').get(id, u.id);
      if (!k) throw new NotFound();
      writer.transaction({ kind: 'user', id: u.id }, (tx) => tx.update('api_tokens', id, { revoked_at: tx.at }));
    }, 'Key revoked. Assistants using it are cut off now.'],
    [/^\/signatures$/, (u, f) => `/signatures/${A.askToSign(u, f)}`, 'Ready to be signed.'],
    [/^\/signatures\/(sig_\w+)\/confirm$/, (u, f, id) => A.confirmSigned(u, id, f), 'Recorded as signed.'],
    [/^\/signatures\/(sig_\w+)\/close$/, (u, f, id) => A.closeSignature(u, id, f), 'Closed.'],
    [/^\/signatures\/(sig_\w+)\/check$/, async (u, f, id) => { domain.access.signature(u, id, { write: true }); await checkFolders(); }, 'Folder checked.'],
    [/^\/files\/check$/, async (u) => { if (!u.seesEveryone) throw new Refused('Only an owner or manager checks the folders.'); await checkFolders(); }, 'Folders checked.'],
    [/^\/appointments\/(apt_\w+)\/attend$/, (u, f, id) => A.attendAppointment(u, id, f), 'Recorded.'],
  ];

  // ---------- modules' screens: after Paul's own, each under its module's name ----------
  const homes = [];
  // The pages a role with general: false may still use, besides its module's own.
  const PERSONAL = /^\/(signout|tasks(\/tsk_\w+\/done)?|proposals(\/.*)?|me\/ai(\/.*)?|admin\/ai(\/.*)?)$/;
  const forRole = (user, path) => user.general || PERSONAL.test(path) || homes.some((h) => path === h || path.startsWith(`${h}/`));
  for (const m of modules) {
    const x = m.screens?.({ ...screens.kit, checkFolders, NotFound, Refused, domain: domain.modules[m.key], config, pack, clock });
    if (!x) continue;
    for (const n of x.nav ?? []) { route(m.key, n.href); extensions.nav.push(n); }
    if (x.clientSection) extensions.clientSections.push(x.clientSection);
    if (x.workSection) extensions.workSections.push(x.workSection);
    // Where a role with general: false goes instead of Today and a client's page.
    if (x.home) { homes.push(`/${m.key}`); route(m.key, x.home); extensions.home ??= x.home; }
    if (x.clientPage) extensions.clientPage ??= x.clientPage;
    for (const [p, fn] of x.get ?? []) GET.push([route(m.key, p), fn]);
    for (const [p, fn, done] of x.post ?? []) POST.push([route(m.key, p), fn, done]);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://paul.local');
    const path = url.pathname;
    try {
      if (req.method === 'GET' && path === '/static/app.css') { res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'max-age=3600', 'x-content-type-options': 'nosniff' }); return res.end(CSS); }
      if (path === '/favicon.ico') { res.writeHead(204, { 'cache-control': 'max-age=86400' }); return res.end(); } // browsers ask by themselves
      if (path === '/mcp') return await handleMcp(req, res);
      if (req.method === 'GET' && path === '/signin') return signinPage(req, res);
      if (req.method === 'GET' && path === '/auth/start' && oidc) return await authStart(req, res);
      if (req.method === 'GET' && path === '/auth/callback' && oidc) return await authCallback(req, res, url);
      // A form must come from Paul's own pages: the browser's Origin, when sent, must be this host.
      if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return send(res, 403, bare('Refused', html`<h1>Refused</h1><p>That form came from another site.</p>`));
      if (req.method === 'POST' && path === '/dev-signin' && devSignIn) {
        const f = await form(req);
        if (!same(f.pre, cookies(req).paul_pre)) return signinPage(req, res, 'That page had expired. Try again.');
        const u = db.prepare("SELECT id FROM users WHERE id = ? AND status = 'active' AND (ends_at IS NULL OR ends_at > ?)").get(f.user_id, new Date(clock()).toISOString());
        if (!u) return signinPage(req, res, 'No such active user.');
        return signIn(res, u.id, 'dev');
      }

      const s = session(req);
      const user = s && userContext(db, config, s.userId, clock);
      if (!user) {
        if (s) sessions.delete(hash(cookies(req).paul_sid));
        return req.method === 'GET' ? redirect(res, '/signin') : send(res, 401, bare('Signed out', html`<h1>Signed out</h1><p><a href="/signin">Sign in again</a>; what you typed was not saved.</p>`));
      }
      const ctx = { user, session: s, query: url.searchParams, origin: `${secureCookies ? 'https' : 'http'}://${req.headers.host}`, flash: s.flash ?? null, problem: s.problem ?? null, typed: s.typed ?? null };
      s.flash = s.problem = s.typed = null;
      if (!forRole(user, path)) {
        const c = req.method === 'GET' && /^\/clients\/(cli_\w+)$/.exec(path);
        const to = req.method !== 'GET' ? null : path === '/' ? extensions.home : c && domain.access.accessTo(user, c[1]) ? extensions.clientPage?.(user, c[1]) : null;
        if (to) { s.flash = ctx.flash; s.problem = ctx.problem; return redirect(res, to); }
        if (req.method === 'GET' || req.method === 'POST') return send(res, 404, screens.notFound(ctx));
      }

      if (req.method === 'GET') {
        for (const [re, fn] of GET) {
          const m = re.exec(path);
          if (!m) continue;
          try {
            const out = fn(ctx, ...m.slice(1));
            if (out?.redirect) { s.flash = out.flash ?? null; return redirect(res, out.redirect); }
            if (out?.csv) return send(res, 200, csv(out.head, out.rows), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${out.csv.replace(/[^\w.-]+/g, '_')}"` });
            return send(res, 200, out);
          } catch (e) {
            if (e instanceof NotFound) return send(res, 404, screens.notFound(ctx));
            if (e instanceof Refused) return send(res, 403, screens.notFound({ ...ctx, problem: e.message }));
            throw e;
          }
        }
        return send(res, 404, screens.notFound(ctx));
      }
      if (req.method !== 'POST') return send(res, 405, 'Method not allowed', { allow: 'GET, POST' });
      const f = await form(req);
      if (!same(f.csrf, s.csrf)) return send(res, 403, bare('Refused', html`<h1>Refused</h1><p>That form had expired. Go back, reload the page and try again.</p>`));
      if (path === '/signout') { sessions.delete(hash(cookies(req).paul_sid)); return redirect(res, '/signin', { 'set-cookie': cookie('paul_sid', '', 0) }); }
      const backTo = safeBack(f.back ?? new URL(req.headers.referer ?? '/', 'http://paul.local').pathname);
      for (const [re, fn, ok] of POST) {
        const m = re.exec(path);
        if (!m) continue;
        try {
          const to = await fn(user, f, ...m.slice(1), s);
          s.flash = ok;
          return redirect(res, typeof to === 'string' ? to : backTo);
        } catch (e) {
          if (e instanceof NotFound) return send(res, 404, screens.notFound(ctx));
          if (e instanceof ConflictError) { s.problem = 'Someone else changed this while you had it open. The page now shows their version; make your change again if it is still needed.'; return redirect(res, backTo); }
          if (e instanceof Refused) {
            s.problem = e.message;
            const { csrf, ...values } = f; void csrf;
            if (f.form) s.typed = { form: f.form, values };
            return redirect(res, backTo);
          }
          if (/CHECK constraint failed|FOREIGN KEY|UNIQUE constraint/.test(e.message)) { s.problem = `The database refused that: ${e.message.replace(/^.*?: /, '')}.`; return redirect(res, backTo); }
          throw e;
        }
      }
      return send(res, 404, screens.notFound(ctx));
    } catch (e) {
      if (e instanceof BusyError) return send(res, 503, bare('Busy', html`<h1>Paul is busy</h1><p>Another change is being saved. Try again in a moment.</p>`), { 'retry-after': '2' });
      console.error(e);
      return send(res, 500, bare('Something went wrong', html`<h1>Something went wrong</h1><p>Nothing was saved. The error is in the server log.</p>`));
    }
  }

  async function close() {
    closed = true;
    clearInterval(reconTimer);
    clearInterval(rulesTimer);
    clearInterval(sendTimer); clearInterval(pollTimer);
    await Promise.all([outbox.idle(), poller.idle()]);
    if (reconciling) await reconciling.catch(() => {});
    projector?.stop();
    db.close();
  }
  return { handle, db, writer, close, registry, sessions, projector, checkFolders, domain, proposals, rules, email, plugins, aiOn, aiAccess, userContext: (id) => userContext(db, config, id, clock) };
}
