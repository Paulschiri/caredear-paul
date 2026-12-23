// The email plugin (version 1): sends queued email through an email service and reads back what happened.
// It never writes crm.db itself: the outbox worker and the poller call it inside their transactions (D67).
//
// Out (P5): plugin_outbox rows { plugin: 'email', action: 'send' }. Just before sending, check() asks again whether
// this person may be emailed for this purpose (a bounce or an unsubscribe since it was queued cancels it). The
// outbox id is the idempotency key, so a retry after a timeout never sends twice. Once accepted: the email goes on
// the client's history (an interaction, with who queued it and any AI proposal), its copy is saved in the client's
// comms/ folder, and external_mappings links the interaction to the service's message id.
// In (P6): the poller reads events after a cursor into plugin_inbox, once each. A hard bounce or a complaint
// blocks all email to the person; an unsubscribe blocks marketing and withdraws marketing consent; a reply goes on
// the history of the client it answers (by the message it replies to, else by the sender's address), with its copy
// and a task for whoever sent the original. A reply nobody can place is left for a person on the Email screen.
//
// Adapters speak to a service: fakemail (tools/fakemail) for tests and demonstrations. Resend and Postmark adapters
// implement the same two calls, send(message, key) and events(cursor). The API key is in PAUL_EMAIL_API_KEY.

import { join } from 'node:path';
import { replaceFile, sha256 } from '../../workers/fsutil.mjs';
import { ulid } from '../../core/index.mjs';
import { emailRefusal } from '../domain.mjs';

export const MANIFEST = {
  key: 'email', version: 1,
  actions: ['send'],
  events: ['delivered', 'bounce_hard', 'bounce_soft', 'complaint', 'unsubscribe', 'reply'],
  secrets: ['PAUL_EMAIL_API_KEY'],
  settings: ['adapter (fakemail)', 'base_url', 'from', 'reply_to', 'every (poll)', 'send_every'],
};
export const ACTOR = { kind: 'plugin', id: 'plg_email' };
const DAY = 86_400_000;

// ---------- adapters ----------
// send -> { status: 'accepted', externalId } | { status: 'retry', error } | { status: 'failed', error }
// events(cursor) -> { events: [{ id, type, at, messageId?, email?, from?, subject?, text?, inReplyTo? }], cursor, more }
const ADAPTERS = {
  fakemail({ base_url: base }, key) {
    const call = async (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15_000) });
    const TYPES = { 'email.delivered': 'delivered', 'email.complained': 'complaint', 'email.unsubscribed': 'unsubscribe', 'email.received': 'reply' };
    return {
      async send(m, idempotencyKey) {
        let res;
        try { res = await call('/emails', { method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: JSON.stringify({ from: m.from, to: [m.to], reply_to: m.replyTo, subject: m.subject, text: m.text, headers: m.headers }) }); }
        catch (e) { return { status: 'retry', error: `No answer from the email service (${e.name === 'TimeoutError' ? 'timed out' : e.message})` }; }
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.id) return { status: 'accepted', externalId: body.id };
        const error = `${body.message ?? 'Refused'} (${res.status})`;
        return res.status === 429 || res.status >= 500 ? { status: 'retry', error } : { status: 'failed', error };
      },
      async events(cursor) {
        const res = await call(`/events?limit=50${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`);
        if (!res.ok) throw new Error(`The email service refused the event list (${res.status})`);
        const body = await res.json();
        return {
          events: body.data.map((e) => ({
            id: e.id, at: e.created_at, type: e.type === 'email.bounced' ? (e.data.bounce?.type === 'soft' ? 'bounce_soft' : 'bounce_hard') : TYPES[e.type] ?? e.type,
            messageId: e.data.message_id ?? null, email: e.data.email ?? null, from: e.data.from ?? null, subject: e.data.subject ?? null, text: e.data.text ?? null, inReplyTo: e.data.in_reply_to ?? null, detail: e.data.bounce?.message ?? null,
          })),
          cursor: body.data.at(-1)?.id ?? cursor, more: !!body.has_more,
        };
      },
    };
  },
};

// Null when email is not set up (no adapter, or no key in the environment): queued email then waits.
export function createEmailPlugin({ db, config, workspace, clock, env = process.env }) {
  const cfg = config.plugins?.email ?? {};
  const why = !cfg.adapter ? 'No email service is set up (plugins.email.adapter in config.yaml).'
    : !ADAPTERS[cfg.adapter] ? `Paul has no adapter for ${cfg.adapter}.`
    : !env.PAUL_EMAIL_API_KEY ? 'The email service key is not in PAUL_EMAIL_API_KEY.'
    : !cfg.from ? 'No sender address (plugins.email.from in config.yaml).' : null;
  if (why) return { key: 'email', ready: false, why };
  const service = ADAPTERS[cfg.adapter](cfg, env.PAUL_EMAIL_API_KEY);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const iso = (ms) => new Date(ms).toISOString();
  const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'email';

  // A copy in the client's comms/ folder, written before the transaction that indexes it (a failed transaction
  // leaves a file the reconciler will find, never an index row without its file).
  function saveCopy(clientId, name, text) {
    if (!workspace) return null;
    const c = one('SELECT folder_name FROM clients WHERE id = ?', clientId);
    if (!c) return null;
    const rel = `clients/${c.folder_name}/comms/${name}`;
    replaceFile(join(workspace, ...rel.split('/')), text);
    return { rel, sha: sha256(text), size: Buffer.byteLength(text) };
  }
  const indexCopy = (tx, clientId, copy) => (copy ? tx.insert('files', { id: `fil_${ulid(tx.ms)}`, client_id: clientId, rel_path: copy.rel, kind: 'comms', sha256: copy.sha, size_bytes: copy.size, modified_at: tx.at, source: 'plugin', status: 'present', first_seen_at: tx.at, last_seen_at: tx.at }).id : null);
  const front = (o) => `---\n${Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${String(v).replace(/\n/g, ' ')}`).join('\n')}\n---\n\n`;

  return {
    key: 'email', ready: true, manifest: MANIFEST, every: cfg.every, sendEvery: cfg.send_every,

    // ---------- out (P5) ----------
    check(row) {
      if (row.action !== 'send') return `The email plugin has no action ${row.action}.`;
      const p = JSON.parse(row.payload_json);
      if (!p.contact_id || !p.subject || !p.body) return 'The queued email is missing its recipient, subject or message.';
      return emailRefusal(db, p.contact_id, p.purpose ?? 'service');
    },
    async perform(row) {
      const p = JSON.parse(row.payload_json);
      // The address is read again: a correction since it was queued is used, never an old one.
      const k = one('SELECT coalesce(k.email, pe.email) email, pe.full_name FROM contacts k JOIN people pe ON pe.id = k.person_id WHERE k.id = ?', p.contact_id);
      const text = p.purpose === 'marketing' ? `${p.body}\n\n--\nYou can stop these emails at any time: use the unsubscribe link in your email program, or reply STOP.` : p.body;
      const r = await service.send({ from: cfg.from, replyTo: cfg.reply_to ?? null, to: k.email, subject: p.subject, text, headers: p.purpose === 'marketing' ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {} }, row.id);
      return { ...r, to: k.email, toName: k.full_name, text };
    },
    prepare(row, r) {
      const p = JSON.parse(row.payload_json);
      const intId = `int_${ulid(clock())}`;
      const copy = saveCopy(p.client_id, `${iso(clock()).slice(0, 10)}_${slug(p.subject)}_${intId.slice(-4).toLowerCase()}.md`,
        `${front({ interaction: intId, direction: 'outbound', date: iso(clock()), from: cfg.from, to: `${r.toName} <${r.to}>`, subject: p.subject, purpose: p.purpose, message_id: r.externalId, outbox: row.id })}${r.text}\n`);
      return { intId, copy };
    },
    record(tx, row, r, { intId, copy }) {
      const p = JSON.parse(row.payload_json);
      const fileId = indexCopy(tx, p.client_id, copy);
      tx.insert('interactions', { id: intId, client_id: p.client_id, contact_id: p.contact_id, work_item_id: p.work_item_id ?? null, channel: 'email_out', direction: 'outbound',
        subject: p.subject, summary_md: r.text.length > 2000 ? `${r.text.slice(0, 2000)}…` : r.text, file_id: fileId, occurred_at: tx.at, recorded_by: p.queued_by ?? null, assisted_by: p.assisted_by ?? null });
      tx.insert('external_mappings', { id: `map_${ulid(tx.ms)}`, local_table: 'interactions', local_id: intId, plugin: 'email', external_id: r.externalId, last_synced_at: tx.at });
    },

    // ---------- in (P6) ----------
    poll: (cursor) => service.events(cursor),
    // Work for a reply that needs a file: done before the transaction, like a sent email's copy.
    prepareEvent(ev, inboxId) {
      if (ev.type !== 'reply') return null;
      const place = placeReply(ev);
      if (!place) return null;
      const intId = `int_${ulid(clock())}`;
      const copy = saveCopy(place.client_id, `${iso(clock()).slice(0, 10)}_${slug(ev.subject)}_${intId.slice(-4).toLowerCase()}.md`,
        `${front({ interaction: intId, direction: 'inbound', date: ev.at, from: ev.from, subject: ev.subject, in_reply_to: ev.inReplyTo, event: ev.id, inbox: inboxId })}${ev.text ?? ''}\n`);
      return { place, intId, copy };
    },
    apply(tx, ev, prep) {
      if (ev.type === 'delivered') return 'delivered';
      if (ev.type === 'bounce_soft') return `soft bounce, nothing changed${ev.detail ? ` (${ev.detail})` : ''}`;
      if (['bounce_hard', 'complaint', 'unsubscribe'].includes(ev.type)) {
        const people = db.prepare(`SELECT DISTINCT p.id FROM people p LEFT JOIN contacts k ON k.person_id = p.id WHERE (p.email = ? COLLATE NOCASE OR k.email = ? COLLATE NOCASE) AND p.erased_at IS NULL`).all(ev.email, ev.email);
        if (!people.length) return `no one in Paul has ${ev.email}`;
        const purpose = ev.type === 'unsubscribe' ? 'marketing' : 'all';
        const reason = { bounce_hard: 'hard_bounce', complaint: 'complaint', unsubscribe: 'unsubscribed' }[ev.type];
        for (const { id } of people) {
          if (!one("SELECT 1 FROM contact_preferences WHERE person_id = ? AND channel = 'email' AND purpose IN ('all', ?) AND status = 'blocked' AND ended_at IS NULL", id, purpose)) {
            tx.insert('contact_preferences', { id: `cpf_${ulid(tx.ms)}`, person_id: id, channel: 'email', purpose, status: 'blocked', reason, source: `Email service event ${ev.id}${ev.detail ? `: ${ev.detail}` : ''}`, set_at: tx.at });
          }
          if (ev.type !== 'bounce_hard') for (const c of db.prepare("SELECT id FROM consents WHERE person_id = ? AND purpose = 'marketing_email' AND withdrawn_at IS NULL").all(id)) tx.update('consents', c.id, { withdrawn_at: tx.at });
        }
        return `suppressed: ${purpose === 'all' ? 'all email' : 'marketing email'} to ${people.length} ${people.length === 1 ? 'person' : 'people'}`;
      }
      if (ev.type === 'reply') {
        // "STOP" as the first word of a reply is an unsubscribe, as the marketing footer promises.
        const stop = /^\s*(stop|unsubscribe)\b/i.test(ev.text ?? '') ? this.apply(tx, { ...ev, type: 'unsubscribe', email: (/<([^>]+)>/.exec(ev.from ?? '')?.[1] ?? ev.from ?? '').trim() }) : null;
        if (!prep) return stop ? `STOP reply; ${stop}` : `unmatched: no client for ${ev.from}`;
        const { place, intId, copy } = prep;
        const fileId = indexCopy(tx, place.client_id, copy);
        tx.insert('interactions', { id: intId, client_id: place.client_id, contact_id: place.contact_id, work_item_id: place.work_item_id, channel: 'email_in', direction: 'inbound',
          subject: ev.subject, summary_md: (ev.text ?? '').slice(0, 2000), file_id: fileId, occurred_at: ev.at && ev.at <= tx.at ? ev.at : tx.at, recorded_by: null });
        const who = place.reply_to_user && one("SELECT id FROM users WHERE id = ? AND status = 'active'", place.reply_to_user) ? place.reply_to_user
          : one("SELECT u.id FROM clients c JOIN users u ON u.id = c.owner_user_id AND u.status = 'active' WHERE c.id = ?", place.client_id)?.id
          ?? one("SELECT id FROM users WHERE role = 'owner' AND status = 'active' ORDER BY created_at, id LIMIT 1")?.id ?? null;
        const name = place.contact_id ? one('SELECT p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ?', place.contact_id)?.full_name : ev.from;
        tx.insert('tasks', { id: `tsk_${ulid(tx.ms)}`, client_id: place.client_id, work_item_id: place.work_item_id, title: `Reply from ${name}: ${ev.subject ?? '(no subject)'}`.slice(0, 200), due_at: iso(tx.ms + DAY), assigned_to: who });
        return `reply on ${place.how}${stop ? `; STOP: ${stop}` : ''}`;
      }
      return `ignored: ${ev.type}`;
    },
  };

  // Which client a reply belongs to: the email it answers, else the one current role with the sender's address.
  function placeReply(ev) {
    if (ev.inReplyTo) {
      const i = one(`SELECT i.client_id, i.contact_id, i.work_item_id, i.recorded_by FROM external_mappings m JOIN interactions i ON i.id = m.local_id
        WHERE m.plugin = 'email' AND m.local_table = 'interactions' AND m.external_id = ?`, ev.inReplyTo);
      if (i) return { client_id: i.client_id, contact_id: i.contact_id, work_item_id: i.work_item_id, reply_to_user: i.recorded_by, how: 'the email it answers' };
    }
    if (!ev.from) return null;
    const address = (/<([^>]+)>/.exec(ev.from)?.[1] ?? ev.from).trim();
    const roles = db.prepare(`SELECT k.id, k.client_id FROM contacts k JOIN people p ON p.id = k.person_id JOIN clients c ON c.id = k.client_id
      WHERE (k.email = ? COLLATE NOCASE OR p.email = ? COLLATE NOCASE) AND k.ended_at IS NULL AND k.archived_at IS NULL AND p.erased_at IS NULL AND c.archived_at IS NULL`).all(address, address);
    if (new Set(roles.map((r) => r.client_id)).size !== 1) return null; // nobody, or more than one client: a person decides
    return { client_id: roles[0].client_id, contact_id: roles.length === 1 ? roles[0].id : null, work_item_id: null, reply_to_user: null, how: 'the sender\'s address' };
  }
}
