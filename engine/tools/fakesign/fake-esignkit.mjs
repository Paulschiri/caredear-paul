// A stand-in for eSignKit's signing API (/api/v1), for tests: it sends nothing and signs nothing.
// It keeps the parts Paul uses, with the same shapes and refusals: drafts that take a moment to prepare, recipients,
// a request that a person approves before anything is sent, events, evidence and the finished file.
// act(what, id): approve | turnDown | sign | decline | expire | void, as the account owner or the signer would.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const sha = (b) => createHash('sha256').update(b).digest('hex');

export async function startFakeEsignkit({ port = 0, key = 'esk_fake_token', clock = () => Date.now(), host = '127.0.0.1', others = 0, scopes = ['read', 'draft', 'request'], name = 'A made-up account' } = {}) {
  const docs = []; const events = []; const calls = []; let failNext = 0; let tick = 0;
  const now = () => new Date(clock() + tick++).toISOString();
  const event = (type, d, detail = {}) => events.push({ id: `${d.id}-${events.length}`, documentId: d.id, title: d.title, type, signer: null, stage: null, detail, at: now() });
  for (let i = 0; i < others; i++) event('completed', { id: `someone-elses-${i}`, title: 'Not Paul\'s' });
  const print = (d) => JSON.stringify([d.title, d.signers]);
  const act = {
    approve(d) { const r = d.send; if (r?.status !== 'waiting') return; if (r.print !== print(d)) { r.status = 'stale'; return event('approval_decided', d, { action: 'send', decision: 'stale' }); } r.status = 'approved'; d.status = 'pending'; event('sent', d); event('approval_decided', d, { action: 'send', decision: 'approved' }); },
    turnDown(d) { d.send.status = 'declined'; event('approval_decided', d, { action: 'send', decision: 'declined' }); },
    sign(d) { if (d.status !== 'pending') return; d.status = 'completed'; d.final = Buffer.concat([d.pdf, Buffer.from(`\n% Signed by ${d.signers[0].name} (made up)\n`)]); event('signed', d); event('completed', d); },
    decline(d) { if (d.status !== 'pending') return; d.status = 'declined'; event('declined', d, { reason: 'I want to talk first' }); },
    expire(d) { d.status = 'expired'; event('expired', d); },
    void(d) { d.status = 'voided'; event('voided', d, { reason: 'Sent by mistake' }); },
  };
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const no = (res, status, message) => json(res, status, { error: { code: 'refused', message } });
  const view = (d) => ({ id: d.id, title: d.title, status: d.status, signers: d.signers.map((s) => ({ ...s, status: d.status === 'completed' ? 'signed' : 'pending' })) });
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const path = u.pathname.replace(/^\/api\/v1/, ''); const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; calls.push(`${req.method} ${path}`);
    if (req.headers.authorization !== `Bearer ${key}`) return no(res, 401, 'That token is not valid.');
    if (failNext > 0) { failNext--; return no(res, 503, 'Busy'); }
    if (path === '/me') return json(res, 200, { workspace: { id: 'ws_fake', name }, token: { id: 'tok_fake', name: 'Paul', scopes } });
    if (path === '/drafts' && req.method === 'POST') {
      const idem = req.headers['idempotency-key']; let d = idem && docs.find((x) => x.idem === idem);
      if (!d) {
        const pdf = Buffer.from(String(body.fileBase64 ?? ''), 'base64'); if (pdf.subarray(0, 4).toString('latin1') !== '%PDF') return no(res, 400, 'Only PDF and Word documents can be uploaded.');
        d = { id: `api-${docs.length + 1}`, idem, title: body.title, pdf, signers: [], status: 'processing', looks: 0 }; docs.push(d);
      }
      return json(res, 201, { deckId: d.id, status: d.status });
    }
    if (path === '/events') { const since = u.searchParams.get('since') ?? ''; return json(res, 200, { events: events.filter((e) => e.at > since).slice(0, Number(u.searchParams.get('limit')) || 50) }); }
    const m = /^\/(documents|drafts)\/([\w-]+)(?:\/(requests|evidence|file))?$/.exec(path); const d = m && docs.find((x) => x.id === m[2]);
    if (!d) return no(res, 404, 'Document not found.');
    if (m[1] === 'drafts') {
      if (d.status !== 'ready') return no(res, 409, 'Only a draft can be edited.');
      if (body.title !== undefined) d.title = body.title;
      if (body.recipients) d.signers = body.recipients.map((r) => ({ name: r.name, email: r.email.toLowerCase(), role: 'signer' }));
      return json(res, 200, view(d));
    }
    if (!m[3]) { if (d.status === 'processing' && ++d.looks > 1) d.status = 'ready'; return json(res, 200, view(d)); }
    if (m[3] === 'requests') {
      const want = body.action === 'send' ? 'ready' : 'pending'; if (d.status !== want || !d.signers.length) return no(res, 409, 'That cannot be done now.');
      const had = d[body.action]?.status === 'waiting'; if (!had) d[body.action] = { status: 'waiting', print: print(d), note: body.note, reason: body.reason };
      return json(res, had ? 200 : 202, { id: `${d.id}-${body.action}`, status: 'waiting' });
    }
    if (d.status !== 'completed') return no(res, 409, 'The document isn\'t completed yet.');
    if (m[3] === 'file') return json(res, 200, { documentId: d.id, fileName: `${d.title}.pdf`, sha256: sha(d.final), fileBase64: (d.swapped ?? d.final).toString('base64') });
    json(res, 200, { documentId: d.id, status: d.status, certificateId: 'ESK-FAKE-0000-0001', sentSha256: sha(d.pdf), completedSha256: sha(d.final), completedAt: now(), verifyUrl: 'https://example.com/verify', auditTrail: [{ action: 'signed', description: `${d.signers[0].name} signed (made up)`, by: d.signers[0].name, at: now() }] });
  });
  await new Promise((ok) => srv.listen(port, host, ok));
  return { base: `http://${host}:${srv.address().port}/api/v1`, key, docs, events, calls, act: (what, id) => act[what](docs.find((d) => d.id === id)), failNext: (n = 1) => { failNext = n; }, close: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}
