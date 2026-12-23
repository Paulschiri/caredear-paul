// A fake signing service for tests and demonstrations: it sends nothing and signs nothing.
//   POST /requests                 Authorization: Bearer <key>, Idempotency-Key  { title, file_name, file_base64, signer: { name, email } } -> { id }
//   POST /requests/<id>/cancel     -> { id }
//   GET  /events?after=<id>&limit= -> { data: [{ id, type, request_id, created_at, signed_on? }], has_more }
//   GET  /requests/<id>/documents  -> { signed_base64, evidence_text }
// POST /_test/sign | /_test/decline { request_id } does what the signer would do. The page at / has the same buttons.
//
// Usage: node tools/fakesign/fakesign.mjs [port]   (key from FAKESIGN_KEY, default "fake-key")

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export async function startFakeSign({ port = 0, key = 'fake-key', clock = () => Date.now(), host = '127.0.0.1' } = {}) {
  const requests = []; const events = []; const byKey = new Map(); let failNext = 0;
  const now = () => new Date(clock()).toISOString();
  const find = (id) => requests.find((r) => r.id === id);
  const event = (type, r, more = {}) => events.push({ id: `sev_${String(events.length + 1).padStart(6, '0')}`, type, request_id: r.id, created_at: now(), ...more });
  const act = {
    sign(r) { if (r.status !== 'sent') return; r.status = 'signed'; event('signed', r, { signed_on: now().slice(0, 10) }); },
    decline(r) { if (r.status !== 'sent') return; r.status = 'declined'; event('declined', r, { reason: 'The signer said no.' }); },
    expire(r) { if (r.status !== 'sent') return; r.status = 'expired'; event('expired', r); },
  };
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const chunks = []; for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString('utf8');
    const form = (req.headers['content-type'] ?? '').includes('urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : null;
    let body = form; if (!form) { try { body = text ? JSON.parse(text) : {}; } catch { return json(res, 400, { message: 'Body must be JSON' }); } }
    const t = /^\/_test\/(sign|decline|expire)$/.exec(u.pathname);
    if (t && req.method === 'POST') {
      const r = find(body.request_id); if (!r) return json(res, 404, { message: 'No such request' });
      act[t[1]](r);
      if (form) { res.writeHead(303, { location: '/' }); return res.end(); }
      return json(res, 200, { status: r.status });
    }
    if (u.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>Fake signing service</title><style>body{font:15px system-ui;margin:2em;max-width:50em}article{border:1px solid #ccc;border-radius:6px;padding:.8em 1em;margin:1em 0}</style><h1>Fake signing service</h1><p>Nothing here leaves this computer, and nothing is really signed.</p>${requests.map((r) => `<article><b>${esc(r.title)}</b><p>${esc(r.signer.name)} (${esc(r.signer.email)}): ${r.status}</p>${r.status === 'sent' ? ['sign', 'decline'].map((a) => `<form method="post" action="/_test/${a}" style="display:inline"><input type="hidden" name="request_id" value="${r.id}"><button>${a}</button></form> `).join('') : ''}</article>`).join('') || '<p>No requests yet.</p>'}`);
    }
    if (req.headers.authorization !== `Bearer ${key}`) return json(res, 401, { message: 'Missing or wrong API key' });
    if (u.pathname === '/requests' && req.method === 'POST') {
      const idem = req.headers['idempotency-key'];
      if (idem && byKey.has(idem)) return json(res, 200, { id: byKey.get(idem) });
      if (failNext > 0) { failNext--; return json(res, 503, { message: 'Service busy' }); }
      const pdf = Buffer.from(String(body.file_base64 ?? ''), 'base64');
      if (!body.title || !/@/.test(body.signer?.email ?? '') || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return json(res, 422, { message: 'title, signer and a PDF are needed' });
      const r = { id: `req_${String(requests.length + 1).padStart(6, '0')}`, title: body.title, signer: body.signer, pdf, status: 'sent' };
      requests.push(r); if (idem) byKey.set(idem, r.id);
      return json(res, 200, { id: r.id });
    }
    const m = /^\/requests\/(\w+)\/(cancel|documents)$/.exec(u.pathname);
    if (m) {
      const r = find(m[1]); if (!r) return json(res, 404, { message: 'No such request' });
      if (m[2] === 'cancel' && req.method === 'POST') { if (r.status === 'sent') r.status = 'cancelled'; return json(res, 200, { id: r.id }); }
      if (r.status !== 'signed') return json(res, 409, { message: 'Not signed' });
      return json(res, 200, { signed_base64: Buffer.concat([r.pdf, Buffer.from(`\n% Signed by ${r.signer.name} (made up)\n`)]).toString('base64'), evidence_text: `Made-up evidence. ${r.signer.name} <${r.signer.email}> signed "${r.title}". Document SHA-256 ${createHash('sha256').update(r.pdf).digest('hex')}.\n` });
    }
    if (u.pathname === '/events') {
      const after = u.searchParams.get('after'); const limit = Math.min(Number(u.searchParams.get('limit')) || 50, 100);
      const from = after ? events.findIndex((x) => x.id === after) + 1 : 0;
      return json(res, 200, { data: events.slice(from, from + limit), has_more: events.length > from + limit });
    }
    json(res, 404, { message: 'Not found' });
  });
  await new Promise((ok) => srv.listen(port, host, ok));
  return { base: `http://${host}:${srv.address().port}`, key, requests, events, act: (a, id) => act[a](find(id)), failNext: (n = 1) => { failNext = n; }, close: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const s = await startFakeSign({ port: Number(process.argv[2]) || 8026, key: process.env.FAKESIGN_KEY || 'fake-key' });
  console.log(`fake signing service at ${s.base} (key: ${s.key}). Nothing is sent or signed.`);
}
