// The signing plugin (version 1): sends a document to a signing service and files the signed copy when it comes back.
// Paper signing needs none of this and always works. Like email, it never writes crm.db itself: the outbox worker
// and the poller call it inside their transactions (D67).
//
// Out: plugin_outbox rows { plugin: 'esign', action: 'request' | 'cancel' }. Just before sending, check() asks again
// whether the request still stands, the file is still the one that was chosen, and the signer may be emailed.
// The outbox id is the idempotency key. external_mappings links the request to the service's id.
// In: signed, declined, expired and cancelled events. For a signed one the signed PDF and the service's evidence are fetched and
// saved in the client's agreements/ folder first, then the request is closed in one transaction.
// Paul records what the service said. It makes no claim about the legal standing of the signature.
//
// Adapters speak to a service. An adapter has four calls: request(document, key), cancel(id, key, reason),
// events(cursor, waiting) and documents(id). It may have a fifth, account(), which says whose key it is and changes nothing. The API key is in PAUL_ESIGN_API_KEY.
//   esignkit  eSignKit's signing API. Nothing is emailed until the owner of the eSignKit account approves it there.
//             Its token needs the permissions read, draft and request.
//   fakesign  tools/fakesign, for tests and demonstrations.

import { createHash } from 'node:crypto';
import { ulid } from '../../core/index.mjs';
import { emailRefusal } from '../domain.mjs';

export const MANIFEST = {
  key: 'esign', version: 1, actions: ['request', 'cancel'], events: ['signed', 'declined', 'expired', 'cancelled'],
  secrets: ['PAUL_ESIGN_API_KEY'], settings: ['adapter (esignkit, fakesign)', 'base_url', 'every (poll)', 'send_every'],
};
const ESIGNKIT_URL = 'https://esignkit.co.uk/api/v1';
export const ACTOR = { kind: 'plugin', id: 'plg_esign' };
const MAX_PDF = 15_000_000;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

export const ADAPTERS = {
  esignkit({ base_url: base = ESIGNKIT_URL }, key) {
    const at = base.replace(/\/+$/, ''); const doc = (id) => `/documents/${encodeURIComponent(id)}`;
    class Problem extends Error { constructor(message, again) { super(message); this.again = again; } }
    async function call(method, path, body, idem) {
      let res;
      try { res = await fetch(`${at}${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(idem ? { 'idempotency-key': idem } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000), redirect: 'error' }); }
      catch (e) { throw new Problem(`No answer from eSignKit (${e.name === 'TimeoutError' ? 'timed out' : e.message})`, true); }
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Problem(`eSignKit: ${out.error?.message ?? 'refused'} (${res.status})`, res.status === 429 || res.status >= 500);
      return out;
    }
    const tried = async (work) => { try { return await work(); } catch (e) { return { status: e instanceof Problem && !e.again ? 'failed' : 'retry', error: e.message }; } };
    return {
      note: 'It is sent once the owner of the eSignKit account approves it there.',
      max: 10_000_000, every: 900_000, // the token has a daily limit on calls
      async account() {
        const me = await call('GET', '/me'); const has = me.token?.scopes ?? [];
        return { name: me.workspace?.name || 'an account with no name', missing: ['read', 'draft', 'request'].filter((s) => !has.includes(s)) };
      },
      request: (d, idem) => tried(async () => {
        const id = (await call('POST', '/drafts', { fileName: d.fileName, fileBase64: d.bytes.toString('base64'), title: d.title }, idem)).deckId;
        let now = await call('GET', doc(id));
        for (let i = 0; i < 8 && ['processing', 'uploading'].includes(now.status); i++) { await wait(1500); now = await call('GET', doc(id)); }
        if (['processing', 'uploading'].includes(now.status)) return { status: 'retry', error: 'eSignKit is still preparing the document.' };
        if (['draft', 'ready'].includes(now.status)) {
          await call('PATCH', `/drafts/${encodeURIComponent(id)}`, { recipients: [{ name: d.signerName, email: d.signerEmail }] });
          await call('POST', `${doc(id)}/requests`, { action: 'send', note: 'Asked for in Paul.' });
        } else if (now.status === 'error') return { status: 'failed', error: 'eSignKit could not read the document.' };
        return { status: 'accepted', externalId: id };
      }),
      // A draft that still waits for approval cannot be cancelled there. Changing its title makes the approval refuse
      // itself, so it can no longer go out by mistake. One already sent is cancelled when the account owner approves.
      cancel: (id, _idem, reason) => tried(async () => {
        const now = await call('GET', doc(id));
        if (['draft', 'ready'].includes(now.status)) { if (!now.title.startsWith('CANCELLED')) await call('PATCH', `/drafts/${encodeURIComponent(id)}`, { title: `CANCELLED, do not send: ${now.title}`.slice(0, 200) }); }
        else if (['pending', 'stage_processing'].includes(now.status)) await call('POST', `${doc(id)}/requests`, { action: 'void', reason: reason ?? 'Cancelled by the sender', note: 'Cancelled in Paul.' });
        return { status: 'accepted', externalId: id };
      }),
      // The account may hold documents that are none of Paul's business: only those Paul waits for are kept.
      async events(cursor, waiting) {
        if (!waiting.length) return { events: [], cursor, more: false };
        const mine = new Set(waiting.map((w) => w.id)); const found = [];
        let since = new Date(Math.min(...waiting.map((w) => Date.parse(w.since))) - 3_600_000).toISOString();
        for (let page = 0; page < 20; page++) {
          const got = (await call('GET', `/events?limit=200&since=${encodeURIComponent(since)}`)).events;
          for (const e of got) {
            if (!mine.has(e.documentId)) continue;
            const down = e.type === 'approval_decided' && e.detail?.action === 'send' && e.detail.decision !== 'approved';
            const type = { completed: 'signed', declined: 'declined', expired: 'expired', voided: 'cancelled' }[e.type] ?? (down ? 'cancelled' : null);
            if (type) found.push({ id: e.id, type, at: e.at, requestId: e.documentId, signedOn: null, reason: down ? 'It was not approved in eSignKit, so nobody was asked to sign.' : e.detail?.reason ?? null });
          }
          if (got.length < 200 || got.at(-1).at === since) break;
          since = got.at(-1).at;
        }
        return { events: found, cursor, more: false };
      },
      async documents(id) {
        const [file, ev] = await Promise.all([call('GET', `${doc(id)}/file`), call('GET', `${doc(id)}/evidence`)]);
        const signed = Buffer.from(file.fileBase64, 'base64'); const hash = createHash('sha256').update(signed).digest('hex');
        if (hash !== ev.completedSha256) throw new Error('the signed document does not match the fingerprint in eSignKit\'s evidence');
        return { signed, evidence: ['eSignKit evidence', '', `Certificate: ${ev.certificateId ?? 'none'}`, `Completed: ${ev.completedAt ?? 'unknown'}`, `SHA-256 as sent: ${ev.sentSha256 ?? 'unknown'}`, `SHA-256 as completed: ${ev.completedSha256}`, `Check it at: ${ev.verifyUrl}`, '', 'What happened', ...ev.auditTrail.map((a) => `${a.at ?? ''}  ${a.by}: ${a.description || a.action}`), ''].join('\n') };
      },
    };
  },
  fakesign({ base_url: base }, key) {
    const call = (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
    const send = async (path, body, idem) => {
      let res;
      try { res = await call(path, { method: 'POST', headers: { 'idempotency-key': idem }, body: JSON.stringify(body) }); }
      catch (e) { return { status: 'retry', error: `No answer from the signing service (${e.name === 'TimeoutError' ? 'timed out' : e.message})` }; }
      const out = await res.json().catch(() => ({}));
      if (res.ok) return { status: 'accepted', externalId: out.id };
      const error = `${out.message ?? 'Refused'} (${res.status})`;
      return res.status === 429 || res.status >= 500 ? { status: 'retry', error } : { status: 'failed', error };
    };
    return {
      request: (d, idem) => send('/requests', { title: d.title, file_name: d.fileName, file_base64: d.bytes.toString('base64'), signer: { name: d.signerName, email: d.signerEmail } }, idem),
      cancel: (id, idem) => send(`/requests/${encodeURIComponent(id)}/cancel`, {}, idem),
      async events(cursor) {
        const res = await call(`/events?limit=50${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`);
        if (!res.ok) throw new Error(`The signing service refused the event list (${res.status})`);
        const body = await res.json();
        return { events: body.data.map((e) => ({ id: e.id, type: e.type, at: e.created_at, requestId: e.request_id, signedOn: e.signed_on ?? null, reason: e.reason ?? null })), cursor: body.data.at(-1)?.id ?? cursor, more: !!body.has_more };
      },
      async documents(id) {
        const res = await call(`/requests/${encodeURIComponent(id)}/documents`);
        if (!res.ok) throw new Error(`The signing service did not give the signed document (${res.status})`);
        const b = await res.json();
        return { signed: Buffer.from(b.signed_base64, 'base64'), evidence: String(b.evidence_text ?? '') };
      },
    };
  },
};

export function esignSetup(config, env = process.env) {
  const cfg = config.plugins?.esign ?? {};
  const why = !cfg.adapter ? 'No signing service is set up. Sign on paper instead.'
    : !ADAPTERS[cfg.adapter] ? `Paul has no signing adapter for ${cfg.adapter}.`
    : !cfg.base_url && cfg.adapter !== 'esignkit' ? 'No address for the signing service (plugins.esign.base_url in config.yaml).'
    : cfg.base_url && !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(cfg.base_url) ? 'The address of the signing service must start with https://.'
    : !env.PAUL_ESIGN_API_KEY ? 'The signing service key is not in PAUL_ESIGN_API_KEY.' : null;
  return { ready: !why, why, cfg, note: why ? null : ADAPTERS[cfg.adapter](cfg, '').note ?? null };
}

// Asks the service whose key this is. Nothing is sent, and no document leaves the computer.
export async function checkSigning(config, env = process.env) {
  const { ready, why, cfg } = esignSetup(config, env);
  if (!ready) return { ok: false, says: why };
  const service = ADAPTERS[cfg.adapter](cfg, env.PAUL_ESIGN_API_KEY);
  if (!service.account) return { ok: false, says: `The ${cfg.adapter} adapter cannot be checked this way.` };
  try {
    const { name, missing } = await service.account();
    return missing.length ? { ok: false, says: `The key works, but it may not ${missing.join(' or ')}. Make a new one with the permissions read, draft and request.` } : { ok: true, says: `Connected to ${name}. ${service.note ?? ''}`.trim() };
  } catch (e) { return { ok: false, says: e.message }; }
}

export function createEsignPlugin({ db, config, domain, clock, env = process.env }) {
  const { ready, why, cfg } = esignSetup(config, env);
  if (!ready) return { key: 'esign', ready: false, why };
  const service = ADAPTERS[cfg.adapter](cfg, env.PAUL_ESIGN_API_KEY);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const max = service.max ?? MAX_PDF; let looked = -Infinity;
  const requestOf = (row) => one('SELECT * FROM signature_requests WHERE id = ?', JSON.parse(row.payload_json).signature_request_id);
  const fileOf = (s) => one('SELECT * FROM files WHERE id = ?', s.file_id);
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'document';

  return {
    key: 'esign', ready: true, actor: ACTOR, manifest: MANIFEST, every: cfg.every ?? (service.every ? `${service.every / 60_000}m` : undefined), sendEvery: cfg.send_every,
    check(row) {
      const s = requestOf(row);
      if (!s) return 'The signature request is not there.';
      if (row.action === 'cancel') return null;
      if (s.status !== 'waiting') return `The request is already ${s.status}.`;
      const f = fileOf(s);
      if (f.status !== 'present' || f.sha256 !== s.document_sha256) return 'The document has changed or is missing since it was chosen.';
      try { if (domain.fileBytes(f).length > max) return `The document is too large to send (${max / 1_000_000} MB at most).`; } catch (e) { return e.message; }
      return emailRefusal(db, JSON.parse(row.payload_json).contact_id, 'service');
    },
    async perform(row) {
      const s = requestOf(row);
      if (row.action === 'cancel') return service.cancel(one("SELECT external_id FROM external_mappings WHERE plugin = 'esign' AND local_id = ?", s.id).external_id, row.id, s.close_note);
      const f = fileOf(s);
      const k = one('SELECT p.full_name, coalesce(k.email, p.email) email FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ?', JSON.parse(row.payload_json).contact_id);
      return service.request({ title: s.title, fileName: f.rel_path.split('/').at(-1), bytes: domain.fileBytes(f), signerName: k.full_name, signerEmail: k.email }, row.id);
    },
    record(tx, row, r) {
      if (row.action === 'request') tx.insert('external_mappings', { id: `map_${ulid(tx.ms)}`, local_table: 'signature_requests', local_id: JSON.parse(row.payload_json).signature_request_id, plugin: 'esign', external_id: r.externalId, last_synced_at: tx.at });
    },

    async poll(cursor) {
      if (service.every && clock() - looked < service.every) return { events: [], cursor, more: false };
      const waiting = db.prepare("SELECT m.external_id id, m.last_synced_at since FROM external_mappings m JOIN signature_requests s ON s.id = m.local_id WHERE m.plugin = 'esign' AND s.status = 'waiting'").all();
      const r = await service.events(cursor, waiting); looked = clock();
      return { ...r, events: r.events.filter((e) => !one("SELECT 1 FROM plugin_inbox WHERE plugin = 'esign' AND external_event_id = ?", e.id)) };
    },
    async prepareEvent(ev) {
      const s = one("SELECT s.* FROM external_mappings m JOIN signature_requests s ON s.id = m.local_id WHERE m.plugin = 'esign' AND m.external_id = ?", ev.requestId);
      if (!s || s.status !== 'waiting' || ev.type !== 'signed') return { s };
      const d = await service.documents(ev.requestId);
      if (d.signed.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('the signed document is not a PDF');
      const base = `${new Date(clock()).toISOString().slice(0, 10)}_${slug(s.title)}_signed`;
      return { s, signed: domain.kit.saveDocument(s.client_id, { folder: 'agreements', name: `${base}.pdf`, content: d.signed }), evidence: d.evidence ? domain.kit.saveDocument(s.client_id, { folder: 'agreements', name: `${base}_evidence.txt`, content: d.evidence }) : null };
    },
    apply(tx, ev, { s, signed, evidence }) {
      if (!s) return `unmatched: no request for ${ev.requestId}`;
      const now = one('SELECT status, version FROM signature_requests WHERE id = ?', s.id);
      if (now.status !== 'waiting') return `already ${now.status}, nothing changed`;
      if (ev.type === 'signed') {
        tx.update('signature_requests', s.id, { status: 'signed', signed_on: ev.signedOn ?? String(ev.at).slice(0, 10), signed_file_id: signed.index(tx), evidence_file_id: evidence?.index(tx) ?? null, closed_at: tx.at }, { version: now.version });
      } else if (['declined', 'expired', 'cancelled'].includes(ev.type)) {
        tx.update('signature_requests', s.id, { status: ev.type, closed_at: tx.at, close_note: ev.reason ? String(ev.reason).slice(0, 500) : `Reported by the signing service` }, { version: now.version });
      } else return `ignored: ${ev.type}`;
      const who = one("SELECT id FROM users WHERE id = ? AND status = 'active'", s.requested_by)?.id ?? one("SELECT id FROM users WHERE role = 'owner' AND status = 'active' ORDER BY created_at, id LIMIT 1")?.id ?? null;
      tx.insert('tasks', { id: `tsk_${ulid(tx.ms)}`, client_id: s.client_id, work_item_id: s.work_item_id, title: `${s.title}: ${ev.type}`.slice(0, 200), due_at: new Date(tx.ms + 86_400_000).toISOString(), assigned_to: who });
      return ev.type;
    },
  };
}
