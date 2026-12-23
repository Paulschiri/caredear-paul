// What a signed-in person may see and do, and every change they can make.
// Each action checks role and client access (WRITE_PATH step 1), validates against the pack (step 2),
// then writes through the data core in one transaction (steps 3–6). Nothing else in the server writes.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { validate, metByWork, metByCheck, ruleByKey } from '../packs/engine.mjs';
import { replaceFile, sha256 } from '../workers/fsutil.mjs';
import { utcFor } from '../tools/lib/time.mjs';
import { ulid } from '../core/index.mjs';

export class Refused extends Error { constructor(m, extra = {}) { super(m); this.code = 'refused'; Object.assign(this, extra); } }
export class NotFound extends Error { constructor() { super('Not found, or not one of your clients'); this.code = 'not_found'; } }

const iso = (ms) => new Date(ms).toISOString();
const clean = (s) => (s == null ? '' : String(s).trim());
const opt = (s) => (clean(s) === '' ? null : clean(s));
const slugify = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'client';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CHANNELS = ['call', 'email_out', 'email_in', 'sms_out', 'sms_in', 'whatsapp_out', 'whatsapp_in', 'letter_out', 'letter_in', 'visit', 'meeting', 'note'];
const directionOf = (ch) => (ch.endsWith('_in') ? 'inbound' : ch === 'note' ? 'internal' : 'outbound');

// The signed-in person, read fresh on every request so a suspension, leaving or the end of a temporary account
// takes effect at once.
export function userContext(db, config, userId, clock = () => Date.now()) {
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active' AND archived_at IS NULL").get(userId);
  if (!u || (u.ends_at && Date.parse(u.ends_at) <= clock())) return null;
  const caps = config.roles?.[u.role] ?? {};
  // Kinds of information (D77): what this role may see and change, on top of which clients the person may see.
  const see = new Set([...(caps.see ?? []), ...(caps.see_sensitive ? ['sensitive'] : [])]);
  const change = new Set(caps.write === false ? [] : caps.change ?? []);
  return {
    maySee: (kind) => see.has(kind), mayChange: (kind) => see.has(kind) && change.has(kind),
    id: u.id, name: u.display_name, email: u.email, role: u.role, allClients: !!u.all_clients,
    canWrite: caps.write !== false, seeSensitive: see.has('sensitive'), manageUsers: !!caps.users,
    seesEveryone: ['owner', 'manager'].includes(u.role),
    // general: false keeps a role out of Paul's own client, work, diary and file screens and AI views; it uses a
    // module's screens instead, with its own tasks and proposals. has() asks about any other yes/no right in the role.
    general: caps.general !== false, has: (right) => caps[right] === true,
  };
}

// Why this contact may not be emailed for this purpose now, or null. Asked when an email is queued and again by the
// outbox worker just before it is sent (P5), so a bounce or an unsubscribe in between stops it.
export function emailRefusal(db, contactId, purpose) {
  const k = db.prepare(`SELECT k.id, k.ended_at, k.archived_at, p.full_name, coalesce(k.email, p.email) email, p.suppressed, p.erased_at FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ?`).get(contactId);
  if (!k || k.ended_at || k.archived_at) return 'That person no longer has this role.';
  if (!k.email) return `${k.full_name} has no email address.`;
  if (k.suppressed || k.erased_at) return `${k.full_name} must not be emailed.`;
  if (db.prepare("SELECT 1 FROM contact_preferences b JOIN contacts k ON k.person_id = b.person_id WHERE k.id = ? AND b.channel = 'email' AND b.purpose IN ('all', ?) AND b.status = 'blocked' AND b.ended_at IS NULL").get(k.id, purpose)) return `Email to ${k.full_name} is blocked (a bounce or a request to stop).`;
  // Marketing follows the same rule as v_ai_contactable: a corporate work address or live consent.
  if (purpose === 'marketing' && !db.prepare('SELECT 1 FROM v_ai_contactable WHERE contact_id = ?').get(k.id)) return `${k.full_name} has not agreed to marketing email.`;
  return null;
}

// guards: checks that modules add to a stage move or a close of their own pipelines (modules/index.mjs).
// workspace: the shared folder, or null. signing: { ready, why } for the signing service, or null.
export function createDomain({ db, writer, config, pack, clock, tz = config.business?.timezone ?? 'Europe/London', guards = [], workspace = null, signing = null, serverDir = null }) {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);

  // ---------- access ----------
  const accessTo = (user, clientId) => one('SELECT access FROM v_user_clients WHERE user_id = ? AND client_id = ?', user.id, clientId)?.access ?? null;
  function client(user, id, { write = false } = {}) {
    const c = one('SELECT * FROM clients WHERE id = ?', id);
    if (!c) throw new NotFound();
    const a = accessTo(user, c.merged_into_id ?? c.id);
    if (!a) throw new NotFound(); // the same answer as "no such client", so ids cannot be probed
    if (write && (!user.canWrite || a !== 'write')) throw new Refused('You can look at this client but not change it.');
    return c;
  }
  const workItem = (user, id, opts) => { const w = one('SELECT * FROM work_items WHERE id = ?', id); if (!w) throw new NotFound(); client(user, w.client_id, opts); return w; };
  const task = (user, id, opts) => {
    const t = one('SELECT * FROM tasks WHERE id = ?', id); if (!t) throw new NotFound();
    if (t.client_id) client(user, t.client_id, opts); else if (t.assigned_to !== user.id && !user.seesEveryone) throw new NotFound();
    return t;
  };
  const appointment = (user, id, opts) => {
    const a = one('SELECT * FROM appointments WHERE id = ?', id); if (!a) throw new NotFound();
    client(user, a.client_id, opts);
    return { ...a, onIt: !!one('SELECT 1 FROM appointment_staff WHERE appointment_id = ? AND user_id = ?', id, user.id) };
  };
  // A person is visible through a role at a client the user can see.
  function person(user, id, { write = false } = {}) {
    const p = one('SELECT * FROM people WHERE id = ?', id);
    if (!p) throw new NotFound();
    const via = all('SELECT c.client_id, v.access FROM contacts c JOIN v_user_clients v ON v.client_id = c.client_id AND v.user_id = ? WHERE c.person_id = ?', user.id, id);
    if (!via.length) throw new NotFound();
    if (write && (!user.canWrite || !via.some((v) => v.access === 'write'))) throw new Refused('You can look at this person but not change them.');
    return p;
  }

  const pipeline = (key) => { const p = pack.pipelines?.[key]; if (!p) throw new Refused(`There is no pipeline ${key} in the ${pack.key} pack.`); return p; };
  // The person acts; when they approve an AI proposal, assistedBy names it on every audit row,
  // and alsoInTx (marking the proposal executed) runs inside the same transaction as the change.
  const actor = (user) => ({ kind: 'user', id: user.id, ...(user.assistedBy ? { assistedBy: user.assistedBy } : {}) });
  const inTx = (user, fn) => writer.transaction(actor(user), (tx) => { const r = fn(tx); user.alsoInTx?.(tx, r); return r; });
  const need = (v, what) => { if (clean(v) === '') throw new Refused(`${what} is needed.`); return clean(v); };
  const money = (v, what = 'Amount') => {
    if (clean(v) === '') return 0;
    const n = Number(String(v).replace(/[£,\s]/g, ''));
    if (!Number.isFinite(n) || n < 0) throw new Refused(`${what} must be an amount in pounds.`);
    return Math.round(n * 100);
  };
  const version = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Refused('The form is missing the record version; reload the page.'); return n; };
  const localTime = (date, time) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(clean(date)) || !/^\d\d:\d\d$/.test(clean(time))) throw new Refused('Give a date and a time.');
    const [h, mi] = time.split(':').map(Number);
    return utcFor(date, h, mi, tz);
  };
  const newId = (prefix) => `${prefix}_${ulid(clock())}`;

  // Details from a pack form: the schema decides the fields. Money (…_minor) is typed in pounds.
  function details(schema, input) {
    const out = {};
    for (const [k, s] of Object.entries(schema?.properties ?? {})) {
      const raw = input[`d_${k}`];
      if (s.type === 'boolean') { if (raw != null) out[k] = raw === 'on' || raw === 'true'; continue; }
      if (clean(raw) === '') continue;
      if (k.endsWith('_minor')) out[k] = money(raw, k.replace(/_minor$/, '').replace(/_/g, ' '));
      else if (s.type === 'integer') out[k] = Number.parseInt(raw, 10);
      else if (s.type === 'number') out[k] = Number(raw);
      else if (s.type === 'array') out[k] = String(raw).split(',').map((x) => x.trim()).filter(Boolean);
      else out[k] = clean(raw);
    }
    const problems = validate(schema ?? { type: 'object' }, out);
    if (problems.length) throw new Refused(`The details do not fit the pack: ${problems.join('; ').replace(/\$\./g, '')}.`);
    return out;
  }

  // A client's legal form, Companies House number and pack details (year end, VAT…), from a form (d_ fields) or a proposal (details object).
  // Required pack fields are not forced here: a client can be added before everything is known.
  const LEGAL_FORMS = ['sole_trader', 'partnership', 'ltd', 'llp', 'plc', 'cic', 'charity'];
  function clientFacts(kind, f) {
    const out = { legal_form: null, company_number: null, metadata: {} };
    const form = opt(f.legal_form);
    if (form) {
      if (kind !== 'business') throw new Refused('Only a business has a legal form.');
      if (!LEGAL_FORMS.includes(form)) throw new Refused(`Legal form must be one of ${LEGAL_FORMS.join(', ')}.`);
      out.legal_form = form;
    }
    let no = opt(f.company_number)?.toUpperCase().replace(/\s/g, '');
    if (no) {
      if (kind !== 'business') throw new Refused('Only a business has a company number.');
      if (/^\d{6,7}$/.test(no)) no = no.padStart(8, '0'); // a spreadsheet drops the leading zeros
      if (!/^(\d{8}|[A-Z]{2}\d{6})$/.test(no)) throw new Refused(`${f.company_number} is not a Companies House number (8 digits, or 2 letters and 6 digits).`);
      if (['sole_trader', 'partnership'].includes(out.legal_form)) throw new Refused('A sole trader or partnership has no company number.');
      out.company_number = no;
    }
    const schema = pack.client_metadata_schema?.[kind];
    const given = f.details && typeof f.details === 'object' ? f.details : Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith('d_')).map(([k, v]) => [k.slice(2), v]));
    const props = schema?.properties ?? {};
    if (f.details) {
      const unknown = Object.keys(given).filter((k) => !(k in props));
      if (unknown.length) throw new Refused(Object.keys(props).length ? `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not ${kind} details in the ${pack.key} pack. Details: ${Object.keys(props).join(', ')}.` : `The ${pack.key} pack keeps no details for a ${kind}.`);
    }
    // Blank means not known, so a blank yes/no is left out rather than read as no.
    const raw = Object.fromEntries(Object.entries(given).filter(([k, v]) => k in props && v != null && String(v).trim() !== '').map(([k, v]) => {
      if (props[k].type !== 'boolean') return [`d_${k}`, typeof v === 'object' ? v : String(v)];
      const b = { true: 'true', yes: 'true', on: 'true', false: 'false', no: 'false' }[String(v).trim().toLowerCase()];
      if (!b) throw new Refused(`${k.replace(/_/g, ' ')} must be yes or no.`);
      return [`d_${k}`, b];
    }));
    out.metadata = details({ ...(schema ?? { type: 'object' }), required: [] }, raw);
    return out;
  }

  // ---------- documents Paul writes into a client's folder ----------
  // Written before the transaction that indexes it: if that fails, the folder check finds the file, and there is
  // never an index row without its file. index(tx) returns the files id.
  function saveDocument(clientId, { folder = 'deliverables', name, content }) {
    if (!workspace) throw new Refused('No shared folder is set in config.yaml, so Paul cannot save documents.');
    const c = one('SELECT folder_name FROM clients WHERE id = ?', clientId);
    const m = /^(.*?)(\.[a-z0-9]+)$/.exec(name);
    let rel = `clients/${c.folder_name}/${folder}/${name}`;
    for (let n = 2; existsSync(join(workspace, rel)) || one('SELECT 1 FROM files WHERE rel_path = ?', rel); n++) rel = `clients/${c.folder_name}/${folder}/${m[1]}_${n}${m[2]}`;
    replaceFile(join(workspace, rel), content);
    const row = { sha256: `sha256:${sha256(content)}`, size_bytes: Buffer.byteLength(content), kind: folder === 'agreements' ? 'agreement' : folder === 'comms' ? 'comms' : 'deliverable' };
    return {
      rel,
      index(tx) {
        const had = one('SELECT id FROM files WHERE rel_path = ?', rel); // the folder check may have been quicker
        if (had) { tx.update('files', had.id, { ...row, source: 'server', last_seen_at: tx.at }); return had.id; }
        return tx.insert('files', { id: newId('fil'), client_id: clientId, rel_path: rel, ...row, modified_at: tx.at, source: 'server', status: 'present', first_seen_at: tx.at, last_seen_at: tx.at }).id;
      },
    };
  }
  // The bytes of an indexed file, only while they are still what the index says.
  function fileBytes(file) {
    if (!workspace) throw new Refused('No shared folder is set in config.yaml.');
    let bytes;
    try { bytes = readFileSync(join(workspace, ...file.rel_path.split('/'))); } catch { throw new Refused('That file is not in the client\'s folder any more.'); }
    if (`sha256:${sha256(bytes)}` !== file.sha256) throw new Refused('That file has changed since Paul last looked. Check the folders on the Files page, then look at it again.');
    return bytes;
  }

  // ---------- checks ----------
  // Records a check inside a transaction: the deadlines it meets are closed and their reminders done.
  // The rules worker then works out the next deadline from it. f: kind, client_id, one subject, done_at, result…
  function recordCheck(tx, user, f) {
    const kind = pack.check_kinds?.[f.kind];
    if (!kind) throw new Refused(`${f.kind} is not a kind of check in the ${pack.key} pack.`);
    const id = tx.insert('checks', {
      id: newId('chk'), kind: f.kind, client_id: f.client_id, person_id: f.person_id ?? null, site_id: f.site_id ?? null, asset_id: f.asset_id ?? null, work_item_id: f.work_item_id ?? null,
      done_at: f.done_at ?? tx.at, done_by: f.done_by_other ? null : user.id, done_by_other: f.done_by_other ?? null, result: f.result ?? 'pass', expires_at: f.expires_at ?? null,
      evidence_file_id: f.evidence_file_id ?? null, details_json: JSON.stringify(f.details ?? {}), corrects: f.corrects ?? null,
    }).id;
    for (const o of all("SELECT * FROM obligations WHERE client_id = ? AND status = 'open' AND rule_key IS NOT NULL", f.client_id)) {
      const rule = ruleByKey(pack, o.rule_key);
      if (!rule || !metByCheck(rule, f.kind)) continue;
      if (['person_id', 'site_id', 'asset_id', 'work_item_id'].some((k) => o[k] && o[k] !== (f[k] ?? null))) continue;
      closeObligation(tx, user, o, { met_by_check_id: id });
    }
    return id;
  }
  function closeObligation(tx, user, o, fields) {
    tx.update('obligations', o.id, { status: 'met', closed_at: tx.at, ...fields }, { version: o.version });
    if (!o.task_id) return;
    const t = one('SELECT version, done_at FROM tasks WHERE id = ?', o.task_id);
    if (!t.done_at) tx.update('tasks', o.task_id, { done_at: tx.at, done_by: user.id }, { version: t.version });
  }

  // ---------- access that starts and ends ----------
  // Which teams may see a client, in one step: the teams in the list may, any other team no longer may.
  function setTeamAccess(tx, user, clientId, teams) {
    const now = all('SELECT team_id, access FROM team_client_access WHERE client_id = ?', clientId);
    for (const t of now) if (!teams[t.team_id] && t.access !== 'none') tx.update('team_client_access', { team_id: t.team_id, client_id: clientId }, { access: 'none', granted_by: user.id, granted_at: tx.at });
    for (const [team, access] of Object.entries(teams)) {
      const had = now.find((t) => t.team_id === team);
      if (!had) tx.insert('team_client_access', { team_id: team, client_id: clientId, access, granted_by: user.id, granted_at: tx.at });
      else if (had.access !== access) tx.update('team_client_access', { team_id: team, client_id: clientId }, { access, granted_by: user.id, granted_at: tx.at });
    }
  }

  // ---------- signatures ----------
  const signatureRow = (user, id, opts) => { const s = one('SELECT * FROM signature_requests WHERE id = ?', id); if (!s) throw new NotFound(); client(user, s.client_id, opts); return s; };
  // Asks one person to sign one file, inside a transaction. The file's fingerprint is kept with the request.
  function requestSignature(tx, user, f) {
    const file = one("SELECT * FROM files WHERE id = ? AND client_id = ? AND status = 'present'", f.file_id, f.client_id);
    if (!file) throw new Refused('Choose a document in this client\'s folder.');
    const k = one(`SELECT k.id, p.full_name, coalesce(k.email, p.email) email FROM contacts k JOIN people p ON p.id = k.person_id
      WHERE k.client_id = ? AND k.person_id = ? AND k.ended_at IS NULL AND p.erased_at IS NULL`, f.client_id, f.signer_person_id);
    if (!k) throw new Refused('Choose who signs from the people at this client.');
    const method = f.method === 'service' ? 'service' : 'paper';
    if (method === 'service') {
      if (!signing?.ready) throw new Refused(signing?.why ?? 'No signing service is set up. Sign on paper instead.');
      if (!/\.pdf$/i.test(file.rel_path)) throw new Refused('The signing service needs a PDF. Open the document, print it to PDF, save it in the client\'s folder and choose that.');
      const no = emailRefusal(db, k.id, 'service');
      if (no) throw new Refused(no);
    }
    if (one("SELECT 1 FROM signature_requests WHERE file_id = ? AND signer_person_id = ? AND status = 'waiting'", file.id, f.signer_person_id)) throw new Refused(`${k.full_name} has already been asked to sign that document.`);
    const id = tx.insert('signature_requests', {
      id: newId('sig'), client_id: f.client_id, work_item_id: f.work_item_id ?? null, title: need(f.title, 'What the document is'), file_id: file.id, document_sha256: file.sha256,
      signer_person_id: f.signer_person_id, signer_capacity: opt(f.signer_capacity), method, requested_by: user.id,
    }).id;
    if (method === 'service') tx.outbox({ plugin: 'esign', action: 'request', recordTable: 'signature_requests', recordId: id, payload: { signature_request_id: id, client_id: f.client_id, contact_id: k.id } });
    return id;
  }

  // ---------- writes ----------
  function grantCreator(tx, user, clientId) {
    if (user.allClients) return;
    const team = one('SELECT team_id FROM team_members WHERE user_id = ? AND to_date IS NULL ORDER BY from_date LIMIT 1', user.id);
    if (team) tx.insert('team_client_access', { team_id: team.team_id, client_id: clientId, access: 'write', granted_by: user.id, granted_at: tx.at });
    else tx.insert('user_client_access', { user_id: user.id, client_id: clientId, access: 'write', granted_by: user.id, granted_at: tx.at });
  }
  function personFor(tx, { name, email, phone }) {
    const e = opt(email);
    if (e && !EMAIL.test(e)) throw new Refused(`${e} is not an email address.`);
    // One person, one row: someone already known by their email is linked, not copied.
    const known = e ? one('SELECT id FROM people WHERE email = ? COLLATE NOCASE AND erased_at IS NULL AND merged_into_id IS NULL', e) : null;
    if (known) return known.id;
    return tx.insert('people', { id: newId('per'), full_name: need(name, 'A name'), email: e, phone: opt(phone) }).id;
  }

  const actions = {
    createClient(user, f) {
      if (!user.canWrite) throw new Refused('Your role cannot add clients.');
      const kind = ['business', 'household', 'person'].includes(f.client_kind) ? f.client_kind : 'person';
      const name = need(f.name || f.person_name, 'A name');
      const facts = clientFacts(kind, f);
      return inTx(user, (tx) => {
        const id = newId('cli');
        let slug = slugify(name);
        for (let n = 2; one('SELECT 1 FROM clients WHERE slug = ?', slug); n++) slug = `${slugify(name).slice(0, 52)}-${n}`;
        let siteId = null;
        if (clean(f.line1)) {
          siteId = tx.insert('sites', { id: newId('sit'), site_kind: kind === 'business' ? 'premises' : 'home', line1: need(f.line1, 'The first address line'), town: need(f.town, 'The town'), postcode: opt(f.postcode)?.toUpperCase() ?? null }).id;
        }
        tx.insert('clients', {
          id, client_kind: kind, slug, name, folder_name: `${slug}_${id.slice(-6).toLowerCase()}`, relationship: opt(f.relationship) ?? 'customer',
          lifecycle_stage: ['prospect', 'active'].includes(f.lifecycle_stage) ? f.lifecycle_stage : 'prospect', owner_user_id: user.id, main_site_id: siteId,
          legal_form: facts.legal_form, company_number: facts.company_number, metadata_json: JSON.stringify(facts.metadata),
        });
        if (siteId) tx.insert('client_sites', { client_id: id, site_id: siteId, role: kind === 'business' ? 'premises' : 'occupier' });
        if (clean(f.person_name) || kind === 'person') {
          const per = personFor(tx, { name: f.person_name || name, email: f.email, phone: f.phone });
          tx.insert('contacts', { id: newId('con'), client_id: id, person_id: per, role_title: opt(f.role_title), email: null, phone: null, subscriber_type: ['ltd', 'llp', 'plc'].includes(facts.legal_form) ? 'corporate' : 'individual', is_primary: 1 });
          // Marketing consent is recorded only when the list says where it came from (P11).
          if (clean(f.consent_source)) {
            if (!opt(f.email)) throw new Refused('Consent to email needs an email address.');
            tx.insert('consents', { id: newId('cns'), person_id: per, purpose: 'marketing_email', lawful_basis: 'consent', source: need(f.consent_source, 'Where consent came from'), wording: opt(f.consent_wording), given_at: opt(f.consent_given_at) ?? tx.at, recorded_by: user.id });
          }
        }
        grantCreator(tx, user, id);
        return id;
      }).result;
    },
    updateClient(user, id, f) {
      const c = client(user, id, { write: true });
      const fields = { name: need(f.name, 'A name') };
      if (opt(f.lifecycle_stage)) fields.lifecycle_stage = f.lifecycle_stage;
      inTx(user, (tx) => tx.update('clients', c.id, fields, { version: version(f.version) }));
    },
    addContact(user, clientId, f) {
      const c = client(user, clientId, { write: true });
      inTx(user, (tx) => {
        const per = personFor(tx, { name: f.person_name, email: f.email, phone: f.phone });
        if (one('SELECT 1 FROM contacts WHERE client_id = ? AND person_id = ? AND ended_at IS NULL', c.id, per)) throw new Refused('That person already has a role at this client.');
        tx.insert('contacts', { id: newId('con'), client_id: c.id, person_id: per, role_title: opt(f.role_title), subscriber_type: 'individual', is_primary: 0 });
      });
    },
    updatePerson(user, id, f) {
      const p = person(user, id, { write: true });
      if (p.erased_at) throw new Refused('This person was erased; their record cannot be filled in again.');
      const e = opt(f.email);
      if (e && !EMAIL.test(e)) throw new Refused(`${e} is not an email address.`);
      inTx(user, (tx) => tx.update('people', p.id, { full_name: need(f.full_name, 'A name'), email: e, phone: opt(f.phone) }, { version: version(f.version) }));
    },
    addSite(user, clientId, f) {
      const c = client(user, clientId, { write: true });
      inTx(user, (tx) => {
        const s = tx.insert('sites', { id: newId('sit'), site_kind: opt(f.site_kind) ?? 'home', label: opt(f.label), line1: need(f.line1, 'The first address line'), town: need(f.town, 'The town'), postcode: opt(f.postcode)?.toUpperCase() ?? null });
        tx.insert('client_sites', { client_id: c.id, site_id: s.id, role: ['owner', 'occupier', 'premises', 'billing'].includes(f.role) ? f.role : 'occupier' });
      });
    },
    createWorkItem(user, clientId, f) {
      const c = client(user, clientId, { write: true });
      const key = need(f.pipeline, 'A pipeline');
      const p = pipeline(key);
      for (const g of guards) g.createWork?.(user, c, key);
      const d = details(p.details_schema, f);
      const priority = p.service_levels ? (opt(f.priority) ?? 'normal') : null;
      const sl = priority ? p.service_levels[priority] : null;
      if (priority && !sl) throw new Refused(`The ${key} pipeline has no service level for ${priority}.`);
      const site = opt(f.site_id); const contact = opt(f.contact_id);
      if (site && !one('SELECT 1 FROM client_sites WHERE client_id = ? AND site_id = ?', c.id, site)) throw new Refused('That place is not one of this client\'s.');
      if (contact && !one('SELECT 1 FROM contacts WHERE client_id = ? AND id = ?', c.id, contact)) throw new Refused('That person is not at this client.');
      return inTx(user, (tx) => {
        const id = newId('wki');
        tx.insert('work_items', {
          id, client_id: c.id, site_id: site, item_type: p.item_type, pipeline: key, stage: p.stages[0], title: need(f.title, 'A title'),
          value_minor: money(f.value), due_at: opt(f.due_date) ? iso(localTime(f.due_date, '17:00')) : null, assigned_to: user.id,
          primary_contact_id: contact, priority, respond_by: sl ? iso(tx.ms + sl.respond_hours * 3_600_000) : null,
          resolve_by: sl ? iso(tx.ms + sl.resolve_hours * 3_600_000) : null, details_json: JSON.stringify(d),
        });
        // The one lead is the record's assigned_to, with an open lead row.
        tx.insert('work_item_team', { id: newId('wtm'), work_item_id: id, user_id: user.id, role: pack.team_roles?.[0] ?? 'lead', is_lead: 1, from_date: localDate(tx.ms) });
        return id;
      }).result;
    },
    updateWorkItem(user, id, f) {
      const w = workItem(user, id, { write: true });
      for (const g of guards) g.changeWork?.(user, w, f);
      const d = details(pipeline(w.pipeline).details_schema, f);
      inTx(user, (tx) => tx.update('work_items', w.id, {
        title: need(f.title, 'A title'), value_minor: money(f.value), due_at: opt(f.due_date) ? iso(localTime(f.due_date, '17:00')) : null, details_json: JSON.stringify(d),
      }, { version: version(f.version) }));
    },
    // Moving a stage: the first move on a care ticket is its response; a closing or won stage closes it;
    // an obligation the pack says this stage meets is met, and its reminder task is done.
    moveStage(user, id, f) {
      const w = workItem(user, id, { write: true });
      if (w.closed_at) throw new Refused('This is closed. Reopening is not a stage move.');
      const p = pipeline(w.pipeline);
      const stage = clean(f.stage);
      if (!p.stages.includes(stage)) throw new Refused(`${stage} is not a stage of ${w.pipeline}.`);
      if (stage === w.stage) throw new Refused(`It is already at ${stage}.`);
      for (const g of guards) g.moveStage?.(user, w, stage);
      inTx(user, (tx) => {
        const fields = { stage };
        if (w.priority && !w.responded_at) fields.responded_at = tx.at;
        if ((p.won ?? []).includes(stage)) Object.assign(fields, { outcome: 'won', closed_at: tx.at, probability: w.probability == null ? null : 100 });
        else if ((p.closed ?? []).includes(stage)) Object.assign(fields, { outcome: 'resolved', closed_at: tx.at });
        tx.update('work_items', w.id, fields, { version: version(f.version) });
        for (const o of all("SELECT * FROM obligations WHERE client_id = ? AND status = 'open' AND rule_key IS NOT NULL AND (work_item_id IS NULL OR work_item_id = ?)", w.client_id, w.id)) {
          const rule = ruleByKey(pack, o.rule_key);
          if (!rule || !metByWork(rule, w.pipeline, stage)) continue;
          // Work for one period meets that period's deadline only (last year's accounts do not file this year's),
          // and a personal deadline only for the person the work is for.
          const wp = p.period_detail ? JSON.parse(w.details_json || '{}')[p.period_detail] : null;
          if (wp && o.period && o.period !== wp) continue;
          if (o.person_id && w.primary_contact_id && one('SELECT person_id FROM contacts WHERE id = ?', w.primary_contact_id)?.person_id !== o.person_id) continue;
          closeObligation(tx, user, o, { met_by_work_item_id: w.id });
        }
      });
    },
    closeWorkItem(user, id, f) {
      const w = workItem(user, id, { write: true });
      if (w.closed_at) throw new Refused('This is already closed.');
      const outcome = ['lost', 'cancelled'].includes(f.outcome) ? f.outcome : null;
      if (!outcome) throw new Refused('Choose lost or cancelled.');
      for (const g of guards) g.closeWork?.(user, w, outcome);
      inTx(user, (tx) => tx.update('work_items', w.id, {
        outcome, closed_at: tx.at, lost_reason: outcome === 'lost' ? need(f.lost_reason, 'A reason') : opt(f.lost_reason), ...(w.probability != null ? { probability: 0 } : {}),
      }, { version: version(f.version) }));
    },
    createTask(user, f) {
      let clientId = opt(f.client_id); const wiId = opt(f.work_item_id);
      if (wiId) clientId = workItem(user, wiId, { write: true }).client_id;
      else if (clientId) client(user, clientId, { write: true });
      else if (!user.canWrite) throw new Refused('Your role cannot add tasks.');
      const assignee = opt(f.assigned_to) ?? user.id;
      if (assignee !== user.id && !(clientId && one('SELECT 1 FROM v_user_clients v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? AND v.client_id = ? AND u.status = \'active\'', assignee, clientId))) throw new Refused('That person cannot see this client, so cannot be given the task.');
      inTx(user, (tx) => tx.insert('tasks', { id: newId('tsk'), client_id: clientId, work_item_id: wiId, title: need(f.title, 'A title'), due_at: opt(f.due_date) ? iso(localTime(f.due_date, '17:00')) : null, assigned_to: assignee }));
    },
    completeTask(user, id, f) {
      const t = task(user, id, { write: true });
      if (t.done_at) throw new Refused('That task is already done.');
      inTx(user, (tx) => tx.update('tasks', t.id, { done_at: tx.at, done_by: user.id }, { version: version(f.version) }));
    },
    logInteraction(user, f) {
      let clientId = opt(f.client_id); const wiId = opt(f.work_item_id);
      if (wiId) clientId = workItem(user, wiId, { write: true }).client_id; else client(user, clientId, { write: true });
      const channel = CHANNELS.includes(f.channel) ? f.channel : null;
      if (!channel) throw new Refused('Choose how it happened (call, email, visit…).');
      const contact = opt(f.contact_id);
      if (contact && !one('SELECT 1 FROM contacts WHERE client_id = ? AND id = ?', clientId, contact)) throw new Refused('That person is not at this client.');
      inTx(user, (tx) => {
        const id = newId('int');
        tx.insert('interactions', { id, client_id: clientId, contact_id: contact, work_item_id: wiId, channel, direction: directionOf(channel), subject: need(f.subject, 'A subject'), summary_md: opt(f.summary), occurred_at: tx.at, recorded_by: user.id, assisted_by: user.assistedBy ?? null, sensitive: f.sensitive === 'on' ? 1 : 0 });
        tx.insert('interaction_staff', { interaction_id: id, user_id: user.id, role: 'lead' });
      });
    },
    // Booking: a clash with the same person's diary is allowed only with a reason (D41).
    bookAppointment(user, wiId, f) {
      const w = workItem(user, wiId, { write: true });
      const start = localTime(f.date, f.time);
      const mins = Number.parseInt(f.mins, 10);
      if (!(mins >= 10 && mins <= 600)) throw new Refused('Length must be between 10 and 600 minutes.');
      if (start < clock() - 3_600_000) throw new Refused('That time has passed. Record what happened as an interaction instead.');
      const staff = opt(f.staff) ?? user.id;
      if (staff !== user.id && !user.seesEveryone) throw new Refused('Only an owner or manager books someone else.');
      if (!one('SELECT 1 FROM v_user_clients v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? AND v.client_id = ? AND u.status = \'active\'', staff, w.client_id)) throw new Refused('That person cannot see this client.');
      const end = start + mins * 60_000;
      const clash = one(`SELECT a.kind, a.starts_at FROM appointments a JOIN appointment_staff s ON s.appointment_id = a.id
        WHERE s.user_id = ? AND a.status = 'booked' AND a.starts_at < ? AND a.ends_at > ? ORDER BY a.starts_at LIMIT 1`, staff, iso(end), iso(start));
      const reason = opt(f.clash_reason);
      if (clash && !reason) throw new Refused(`That clashes with a ${clash.kind} at ${new Date(clash.starts_at).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}. Choose another time or give a reason to book it anyway.`, { clash: true });
      return inTx(user, (tx) => {
        const id = newId('apt');
        tx.insert('appointments', { id, client_id: w.client_id, work_item_id: w.id, site_id: w.site_id, contact_id: w.primary_contact_id, kind: need(f.kind, 'A kind of visit'), starts_at: iso(start), ends_at: iso(end), assigned_to: staff, status: 'booked', notes: opt(f.notes), clash_reason: clash ? reason : null });
        tx.insert('appointment_staff', { appointment_id: id, user_id: staff, role: 'lead' });
        return id;
      }).result;
    },
    // An approved email goes to the outbox; the email plugin (phase 8) sends it. Whether the person may be
    // emailed is checked now and again at sending (P5).
    queueEmail(user, f) {
      const c = client(user, opt(f.client_id), { write: true });
      const k = one(`SELECT k.id, p.full_name, coalesce(k.email, p.email) email, p.suppressed, p.erased_at FROM contacts k JOIN people p ON p.id = k.person_id
        WHERE k.id = ? AND k.client_id = ? AND k.ended_at IS NULL AND k.archived_at IS NULL`, opt(f.contact_id), c.id);
      if (!k) throw new Refused('That person is not at this client.');
      if (!k.email) throw new Refused(`${k.full_name} has no email address.`);
      if (k.suppressed || k.erased_at) throw new Refused(`${k.full_name} must not be emailed.`);
      const purpose = f.purpose === 'marketing' ? 'marketing' : 'service';
      const no = emailRefusal(db, k.id, purpose);
      if (no) throw new Refused(no);
      const subject = need(f.subject, 'A subject'); const body = need(f.body, 'The message');
      const wi = opt(f.work_item_id);
      if (wi && !one('SELECT 1 FROM work_items WHERE id = ? AND client_id = ?', wi, c.id)) throw new Refused('That work is not this client\'s.');
      return inTx(user, (tx) => tx.outbox({ plugin: 'email', action: 'send', recordTable: 'contacts', recordId: k.id,
        payload: { to: k.email, to_name: k.full_name, subject, body, purpose, client_id: c.id, contact_id: k.id, work_item_id: wi, queued_by: user.id, assisted_by: user.assistedBy ?? null } })).result;
    },
    // An email the service refused, or one cancelled at send time, goes back in the queue; the send-time check runs again.
    retryEmail(user, id) {
      if (!user.seesEveryone) throw new Refused('Only an owner or manager can send an email again.');
      const o = one("SELECT * FROM plugin_outbox WHERE id = ? AND plugin = 'email'", id);
      if (!o) throw new NotFound();
      if (!['dead', 'cancelled'].includes(o.status)) throw new Refused(`This email is ${o.status}; only one that was not sent can be tried again.`);
      inTx(user, (tx) => tx.update('plugin_outbox', id, { status: 'pending', attempts: 0, last_error: null, done_at: null, next_attempt_at: tx.at }));
    },
    // A reply Paul could not place is read again on the next poll (after its sender was added to a client).
    retryInbound(user, id) {
      if (!user.seesEveryone) throw new Refused('Only an owner or manager can do this.');
      const r = one("SELECT * FROM plugin_inbox WHERE id = ? AND plugin = 'email'", id);
      if (!r) throw new NotFound();
      if (!String(r.result ?? '').startsWith('unmatched')) throw new Refused('Only a reply Paul could not place is read again.');
      inTx(user, (tx) => tx.update('plugin_inbox', id, { processed_at: null, result: null }));
    },
    // ---------- signatures ----------
    askToSign(user, f) {
      const w = opt(f.work_item_id) ? workItem(user, f.work_item_id, { write: true }) : null;
      const c = client(user, w?.client_id ?? opt(f.client_id), { write: true });
      return inTx(user, (tx) => requestSignature(tx, user, { ...f, client_id: c.id, work_item_id: w?.id ?? null })).result;
    },
    // Signed on paper: the scan is already in the client's folder, and this person has looked at it.
    confirmSigned(user, id, f) {
      const s = signatureRow(user, id, { write: true });
      if (s.status !== 'waiting') throw new Refused(`This request is already ${s.status}.`);
      if (s.method !== 'paper') throw new Refused('This one is signed through the signing service, which reports back by itself.');
      if (f.checked !== 'on') throw new Refused('Tick to say you have looked at the scan and it is signed.');
      const scan = one("SELECT * FROM files WHERE id = ? AND client_id = ? AND status = 'present'", opt(f.signed_file_id), s.client_id);
      if (!scan || scan.id === s.file_id) throw new Refused('Choose the scan of the signed document. If it is not in the list, save it in the client\'s folder and check the folder.');
      if (one('SELECT sha256 FROM files WHERE id = ?', s.file_id).sha256 !== s.document_sha256) throw new Refused('The document has changed since it was sent for signing. Cancel this request and make a new one.');
      const on = opt(f.signed_on);
      if (!/^\d{4}-\d\d-\d\d$/.test(on ?? '')) throw new Refused('Give the date it was signed.');
      if (on > localDate(clock())) throw new Refused('It cannot have been signed in the future.');
      inTx(user, (tx) => tx.update('signature_requests', s.id, { status: 'signed', signed_on: on, signed_file_id: scan.id, confirmed_by: user.id, closed_at: tx.at }, { version: version(f.version) }));
    },
    closeSignature(user, id, f) {
      const s = signatureRow(user, id, { write: true });
      if (s.status !== 'waiting') throw new Refused(`This request is already ${s.status}.`);
      const status = ['declined', 'cancelled'].includes(f.status) ? f.status : null;
      if (!status) throw new Refused('Choose declined or cancelled.');
      inTx(user, (tx) => {
        tx.update('signature_requests', s.id, { status, closed_at: tx.at, close_note: need(f.close_note, 'A reason') }, { version: version(f.version) });
        for (const o of all("SELECT id, status FROM plugin_outbox WHERE plugin = 'esign' AND record_id = ? AND status IN ('pending', 'failed')", s.id)) tx.update('plugin_outbox', o.id, { status: 'cancelled', done_at: tx.at, next_attempt_at: null });
        // Told to the service too, if it already has the request.
        if (s.method === 'service' && one("SELECT 1 FROM external_mappings WHERE plugin = 'esign' AND local_id = ?", s.id)) tx.outbox({ plugin: 'esign', action: 'cancel', recordTable: 'signature_requests', recordId: s.id, payload: { signature_request_id: s.id } });
      });
    },
    // ---------- people who sign in (owner only: "Manage users and access") ----------
    inviteUser(user, f) {
      if (!user.manageUsers) throw new Refused('Only the owner manages users.');
      const email = need(f.email, 'An email');
      if (!EMAIL.test(email)) throw new Refused(`${email} is not an email address.`);
      const role = clean(f.role);
      if (!config.roles?.[role]) throw new Refused(`There is no role ${role} in config.yaml.`);
      if (one('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE', email)) throw new Refused('Someone with that email already has an account.');
      // They sign in with their work account; the first sign-in links it to this invitation by its verified email.
      inTx(user, (tx) => tx.insert('users', { id: newId('usr'), email, display_name: need(f.display_name, 'A name'), role, status: 'invited', all_clients: f.all_clients === 'on' || ['owner', 'manager'].includes(role) ? 1 : 0, ends_at: endOf(f.ends_on) }));
    },
    setUserStatus(user, id, f) {
      if (!user.manageUsers) throw new Refused('Only the owner manages users.');
      const u = one('SELECT * FROM users WHERE id = ?', id);
      if (!u) throw new NotFound();
      if (u.id === user.id) throw new Refused('You cannot suspend yourself.');
      const status = ['active', 'suspended'].includes(f.status) ? f.status : null;
      if (!status || u.status === 'left') throw new Refused('Choose active or suspended; a leaver stays left.');
      inTx(user, (tx) => tx.update('users', u.id, { status }, { version: version(f.version) }));
    },
    grantAccess(user, clientId, f) {
      if (!user.manageUsers) throw new Refused('Only the owner grants access.');
      const c = client(user, clientId);
      const to = one("SELECT * FROM users WHERE id = ? AND status IN ('active', 'invited')", clean(f.user_id));
      if (!to) throw new Refused('Choose someone with an account.');
      const access = ['read', 'none'].includes(f.access) ? f.access : 'write';
      const had = one('SELECT access FROM user_client_access WHERE user_id = ? AND client_id = ?', to.id, c.id);
      inTx(user, (tx) => {
        if (!had && access === 'none') throw new Refused('They have no grant of their own to end.');
        if (had) tx.update('user_client_access', { user_id: to.id, client_id: c.id }, { access, granted_by: user.id, granted_at: tx.at });
        else tx.insert('user_client_access', { user_id: to.id, client_id: c.id, access, granted_by: user.id, granted_at: tx.at });
      });
    },
    // A visit that happened is recorded once: the appointment points to its interaction, which lists the same staff
    // and the same parties (P2 phase rules).
    attendAppointment(user, id, f) {
      const a = appointment(user, id);
      if (!user.canWrite) throw new Refused('Your role cannot record visits.');
      if (!a.onIt) client(user, a.client_id, { write: true });
      if (a.status !== 'booked') throw new Refused(`This appointment is already ${a.status.replace('_', ' ')}.`);
      const status = ['done', 'no_show', 'cancelled'].includes(f.status) ? f.status : null;
      if (!status) throw new Refused('Choose done, no show or cancelled.');
      if (status !== 'cancelled' && clock() < Date.parse(a.starts_at)) throw new Refused('This visit has not started yet. Record it once it has happened, or cancel it.');
      inTx(user, (tx) => {
        let interactionId = null;
        if (status === 'done') {
          const channel = CHANNELS.includes(f.channel) ? f.channel : a.site_id ? 'visit' : 'meeting';
          interactionId = newId('int');
          tx.insert('interactions', { id: interactionId, client_id: a.client_id, contact_id: a.contact_id, work_item_id: a.work_item_id, channel, direction: directionOf(channel), subject: opt(f.subject) ?? `${a.kind[0].toUpperCase()}${a.kind.slice(1)}`, summary_md: need(f.summary, 'What happened'), occurred_at: tx.at, recorded_by: user.id, assisted_by: user.assistedBy ?? null, sensitive: f.sensitive === 'on' ? 1 : 0 });
          for (const s of all('SELECT user_id, role FROM appointment_staff WHERE appointment_id = ?', a.id)) tx.insert('interaction_staff', { interaction_id: interactionId, user_id: s.user_id, role: s.role });
          for (const p of all('SELECT client_id, contact_id, role FROM appointment_parties WHERE appointment_id = ?', a.id)) tx.insert('interaction_parties', { interaction_id: interactionId, client_id: p.client_id, contact_id: p.contact_id, role: p.role });
        }
        tx.update('appointments', a.id, { status, interaction_id: interactionId }, { version: version(f.version) });
      });
    },
  };

  // The end of a day, for an account that stops then.
  const endOf = (date) => {
    if (opt(date) == null) return null;
    const t = localTime(clean(date), '23:59');
    if (t <= clock()) throw new Refused('The last day must be today or later.');
    return iso(t);
  };
  const localDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const access = { client, workItem, task, appointment, person, accessTo, signature: signatureRow };
  // What a module builds its own actions from: the same access checks, transaction and form helpers Paul uses.
  // needSee answers "not found", like a client the person may not see; needChange says why.
  const kit = {
    db, one, all, clock, tz, pack, config, access, inTx, need, opt, version, money, localTime, localDate, newId, details, validate, Refused, NotFound,
    actions, personFor, grantCreator, slugify, saveDocument, fileBytes, recordCheck, closeObligation, setTeamAccess, requestSignature, signing, serverDir,
    needSee: (user, kind) => { if (!user.maySee(kind)) throw new NotFound(); },
    needChange: (user, kind) => { if (!user.maySee(kind)) throw new NotFound(); if (!user.mayChange(kind)) throw new Refused('Your role can look at this but not change it.'); },
  };
  return { actions, access, pipeline, localDate, tz, clientFacts, LEGAL_FORMS, kit, fileBytes, signing, modules: {} };
}

