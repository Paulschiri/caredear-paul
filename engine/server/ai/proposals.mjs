// AI proposes, a person commits (P4). The AI calls propose(); nothing changes until a person approves.
// On approval the change runs as the reviewer, through the same domain actions as the screens, with
// assisted_by naming the proposal on every audit row, and the proposal is marked executed in the same transaction.
// A proposal to change a record carries the version it saw; if the record has moved on, it is marked stale.

import { ConflictError, ulid } from '../../core/index.mjs';
import { Refused, NotFound } from '../domain.mjs';

const S = (about, required = false) => ({ type: 'string', about, required });
// Each action: what it does, its payload, where its client comes from, and how it runs on approval.
export const ACTIONS = {
  create_client: {
    about: 'Add a new client (a business, a household or a person) with its first contact and address. Used for imports (P11). Check v_ai_people by email first: an existing person should get create_contact or update_person instead.',
    fields: {
      client_kind: { type: 'string', enum: ['business', 'household', 'person'], about: 'business, household or person', required: true },
      name: S('Client name (for a business or household)'), person_name: S('The contact person\'s full name', true), role_title: S('Their role, e.g. Office manager'),
      email: S('Email'), phone: S('Phone'), line1: S('First address line'), town: S('Town'), postcode: S('Postcode'),
      consent_source: S('Only if the list says where marketing consent came from, e.g. "Sign-up sheet, Hollinsford home show, 12 Oct 2026". Leave out otherwise.'),
      consent_wording: S('The wording they agreed to, if the list gives it'),
      lifecycle_stage: { type: 'string', enum: ['prospect', 'active'], about: 'active if the firm already works for them (a list of existing clients handed over); prospect (the default) for someone who may become a client. Paul tracks deadlines for active clients only' },
      legal_form: { type: 'string', enum: ['sole_trader', 'partnership', 'ltd', 'llp', 'plc', 'cic', 'charity'], about: 'For a business. A name ending Ltd or Limited is ltd, LLP is llp, CIC is cic. Leave out if the list does not show it' },
      company_number: S('Companies House number, for a company, copied as the list gives it (Paul adds leading zeros a spreadsheet dropped)'),
      details: { type: 'object', about: 'The pack\'s details for this kind of client, by name, e.g. {"year_end_month": 3, "vat_registered": true}. See "Client details" below. Give only what the list says' },
    },
    // Checked when proposed, so a wrong legal form, number or detail comes back to the AI at once.
    normalise: (p, one, domain) => {
      const f = domain.clientFacts(p.client_kind, p);
      if (f.company_number) p.company_number = f.company_number;
      if (Object.keys(f.metadata).length) p.details = f.metadata; else delete p.details;
      return p;
    },
    run: (A, u, p) => A.createClient(u, p),
  },
  create_contact: {
    about: 'Add a person (new or already in Paul, matched by email) to an existing client, in a role.',
    fields: { client_id: S('The client', true), person_name: S('Full name', true), role_title: S('Their role'), email: S('Email'), phone: S('Phone') },
    client: (p) => p.client_id,
    run: (A, u, p) => A.addContact(u, p.client_id, p),
  },
  update_person: {
    about: 'Correct a person\'s name, email or phone. Give only the fields that change.',
    fields: { person_id: S('The person (v_ai_people.person_id)', true), full_name: S('Full name'), email: S('Email'), phone: S('Phone') },
    target: { table: 'people', id: 'person_id' },
    run: (A, u, p, cur) => A.updatePerson(u, p.person_id, { full_name: p.full_name ?? cur.full_name, email: 'email' in p ? p.email : cur.email, phone: 'phone' in p ? p.phone : cur.phone, version: cur.base_version }),
  },
  log_interaction: {
    about: 'Record a call, email, visit, meeting or note on a client\'s history.',
    fields: { client_id: S('The client', true), channel: S('call, email_in, email_out, sms_out, visit, meeting or note', true), subject: S('Subject', true), summary: S('What happened'), contact_id: S('The contact it was with'), work_item_id: S('The work it is about') },
    client: (p) => p.client_id,
    run: (A, u, p) => A.logInteraction(u, p),
  },
  create_task: {
    about: 'Add a follow-up task for a client, due on a date (YYYY-MM-DD).',
    fields: { client_id: S('The client', true), title: S('What to do', true), due_date: S('YYYY-MM-DD'), work_item_id: S('The work it belongs to'), assigned_to: S('A user id; the person asking if left out') },
    client: (p) => p.client_id,
    run: (A, u, p) => A.createTask(u, p),
  },
  update_work_item: {
    about: 'Change a job or deal\'s title, value (pounds), due date or pack details. Give only the fields that change. Stage moves are done on screen.',
    fields: { work_item_id: S('The work item', true), title: S('Title'), value: { type: 'number', about: 'Value in pounds' }, due_date: S('YYYY-MM-DD'), details: { type: 'object', about: 'Pack details to change, by name' } },
    target: { table: 'work_items', id: 'work_item_id' },
    run: (A, u, p, cur) => {
      const d = { ...JSON.parse(cur.details_json || '{}'), ...(p.details ?? {}) };
      const f = { title: p.title ?? cur.title, value: p.value ?? (cur.value_minor == null ? '' : cur.value_minor / 100), due_date: p.due_date ?? cur.due_at?.slice(0, 10) ?? '', version: cur.base_version };
      for (const [k, v] of Object.entries(d)) f[`d_${k}`] = k.endsWith('_minor') && typeof v === 'number' ? v / 100 : v;
      return A.updateWorkItem(u, p.work_item_id, f);
    },
  },
  book_appointment: {
    about: 'Book a visit or meeting for a work item: date (YYYY-MM-DD), time (HH:MM, London), length in minutes. A clash with the person\'s diary needs clash_reason.',
    fields: { work_item_id: S('The work item', true), kind: S('What kind, e.g. survey, service, viewing', true), date: S('YYYY-MM-DD', true), time: S('HH:MM', true), mins: { type: 'number', about: 'Length in minutes', required: true }, staff: S('Who goes (a user id); the person asking if left out'), notes: S('Notes'), clash_reason: S('Why it may overlap another booking') },
    target: { table: 'work_items', id: 'work_item_id', versioned: false },
    run: (A, u, p) => A.bookAppointment(u, p.work_item_id, { ...p, mins: String(p.mins) }),
  },
  send_email: {
    about: 'Send an email to one person at a client. purpose "service" (the default) is about their own work with the firm; "marketing" is anything else and needs them in v_ai_contactable. Paul checks blocks, suppression and consent again at approval. The reviewer sees the exact recipient, subject and body.',
    fields: {
      client_id: S('The client', true), person_id: S('The person (v_ai_people.person_id); or give contact_id'), contact_id: S('Their role at the client (v_ai_contactable.contact_id); or give person_id'),
      purpose: { type: 'string', enum: ['service', 'marketing'], about: 'service (default) or marketing' }, subject: S('Subject', true), body: S('Plain text body', true),
    },
    client: (p) => p.client_id,
    // The person's role at this client is found here, so the AI need not know contact ids.
    normalise: (p, one) => {
      if (!p.contact_id && !p.person_id) throw new Refused('send_email needs person_id (or contact_id).');
      if (!p.contact_id) {
        const k = one('SELECT id FROM contacts WHERE client_id = ? AND person_id = ? AND ended_at IS NULL AND archived_at IS NULL ORDER BY is_primary DESC, id LIMIT 1', p.client_id, p.person_id);
        if (!k) throw new Refused('That person has no current role at this client.');
        p.contact_id = k.id;
      }
      delete p.person_id;
      p.purpose ??= 'service';
      return p;
    },
    run: (A, u, p) => A.queueEmail(u, p),
  },
};

// actions: Paul's and the modules' (modules/index.mjs). A module's action runs its own domain functions.
export function createProposals({ db, writer, domain, pack = null, clock, actions: ACTIONS_ = ACTIONS }) {
  const specOf = (type) => (Object.hasOwn(ACTIONS_, type) ? ACTIONS_[type] : null);
  const runner = (spec) => (spec.module ? domain.modules[spec.module] : domain.actions);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const iso = (ms) => new Date(ms).toISOString();

  // reviewer: true while a person approves. A field marked reviewer is a tick only that person can give ("I have read the
  // notes"): the AI is not told of it and cannot send it, and without it nothing is approved, alone or in a batch.
  function validate(type, payload, { reviewer = false } = {}) {
    const spec = specOf(type);
    if (!spec) throw new Refused(`${type} is not an action Paul accepts. Actions: ${Object.keys(ACTIONS_).join(', ')}.`);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Refused('payload must be an object.');
    const out = {};
    for (const [k, v] of Object.entries(payload)) {
      const f = spec.fields[k];
      if (!f || (f.reviewer && !reviewer)) throw new Refused(`${type} has no field ${k}. Fields: ${Object.entries(spec.fields).filter(([, s]) => !s.reviewer).map(([n]) => n).join(', ')}.`);
      if (v == null || v === '') continue;
      if (f.type === 'object' ? typeof v !== 'object' || Array.isArray(v) : f.type === 'number' ? !Number.isFinite(Number(v)) : typeof v !== 'string') throw new Refused(`${k} must be a ${f.type}.`);
      if (f.enum && !f.enum.includes(v)) throw new Refused(`${k} must be one of ${f.enum.join(', ')}.`);
      out[k] = f.type === 'number' ? Number(v) : f.type === 'string' ? v.trim() : v;
    }
    for (const [k, f] of Object.entries(spec.fields)) {
      if (f.reviewer) { if (reviewer && out[k] !== 'on') throw new Refused(`Open it and tick to say: ${f.about}`); } else if (f.required && !(k in out)) throw new Refused(`${type} needs ${k}.`);
    }
    return { spec, payload: out };
  }

  // Which client a proposal is about, checked against what the person may change.
  function resolve(user, spec, payload) {
    let clientId = spec.client?.(payload) ?? null;
    let cur = null;
    if (spec.target) {
      const id = payload[spec.target.id];
      if (spec.target.load) { cur = spec.target.load(runner(spec), user, id); clientId = cur.client_id; domain.access.client(user, clientId, { write: true }); }
      else if (spec.target.table === 'people') { cur = domain.access.person(user, id, { write: true }); clientId = null; }
      else { cur = domain.access.workItem(user, id, { write: true }); clientId = cur.client_id; }
    } else if (clientId) domain.access.client(user, clientId, { write: true });
    return { clientId, cur };
  }

  // Facts the reviewer should see beside the proposal: a person who is already in Paul, a contact who cannot be emailed.
  function notes(type, p) {
    const out = [];
    if ((type === 'create_client' || type === 'create_contact') && (p.email || p.postcode)) {
      const byEmail = p.email && one('SELECT id, full_name FROM people WHERE email = ? COLLATE NOCASE AND erased_at IS NULL', p.email);
      const byName = !byEmail && p.postcode && one(`SELECT p.id, p.full_name FROM people p JOIN contacts k ON k.person_id = p.id JOIN client_sites cs ON cs.client_id = k.client_id JOIN sites s ON s.id = cs.site_id
        WHERE p.full_name = ? COLLATE NOCASE AND replace(upper(s.postcode), ' ', '') = replace(upper(?), ' ', '') AND p.erased_at IS NULL LIMIT 1`, p.person_name, p.postcode);
      const m = byEmail || byName;
      if (m) out.push({ warn: true, text: `${m.full_name} is already in Paul (${byEmail ? 'same email' : 'same name and postcode'}); approving adds a new role for the same person, not a second person.` });
    }
    if (specOf(type)?.notes) out.push(...specOf(type).notes(runner(specOf(type)), p));
    if (type === 'create_client' && p.company_number) {
      const c = one('SELECT name FROM clients WHERE company_number = ? AND merged_into_id IS NULL', p.company_number);
      if (c) out.push({ warn: true, text: `Company ${p.company_number} is already a client, ${c.name}: this may be a duplicate.` });
      if (!p.legal_form) out.push({ warn: true, text: 'A company number but no legal form: Companies House deadlines follow the legal form, so set it before approving.' });
    }
    const need = type === 'create_client' ? (pack?.client_metadata_schema?.[p.client_kind]?.required ?? []).filter((k) => p.details?.[k] == null) : [];
    if (need.length) out.push({ warn: false, text: `Not given: ${need.map((k) => k.replace(/_/g, ' ')).join(', ')}. Fill in what you know under "Change it before approving".` });
    if (type === 'create_client' && p.lifecycle_stage !== 'active' && p.details && Object.keys(p.details).length) out.push({ warn: false, text: 'Added as a prospect: Paul tracks deadlines for active clients only. Choose active if the firm already works for them.' });
    if (type === 'create_client' && !p.consent_source) out.push({ warn: false, text: 'No consent source given, so no marketing consent will be recorded.' });
    if (type === 'send_email' && p.purpose === 'marketing' && !one('SELECT 1 FROM v_ai_contactable WHERE contact_id = ?', p.contact_id)) out.push({ warn: true, text: 'This is marketing, and this person has not agreed to marketing email: approval will be refused.' });
    return out;
  }

  return {
    propose(user, { action_type: type, payload, rationale, drafted_by }) {
      if (!user.canWrite) throw new Refused('Your role cannot propose changes.');
      const v = validate(type, payload);
      if (v.spec.info ? !user.mayChange(v.spec.info) : !user.general && !v.spec.module) throw new Refused('Your role cannot propose changes to that kind of information.');
      const { clientId, cur } = resolve(user, v.spec, v.payload);
      if (v.spec.normalise) v.payload = v.spec.normalise(v.payload, one, v.spec.module ? runner(v.spec) : domain, user);
      const id = `prp_${ulid(clock())}`;
      const versioned = v.spec.target && v.spec.target.versioned !== false;
      writer.transaction({ kind: 'user', id: user.id }, (tx) => tx.insert('ai_proposals', {
        id, client_id: clientId, requested_by: user.id, action_type: type, target_table: v.spec.target?.table ?? null, target_id: v.spec.target ? v.payload[v.spec.target.id] : null,
        base_version: versioned ? cur.version : null, payload_json: JSON.stringify(v.payload), rationale: rationale ? String(rationale).slice(0, 2000) : null, drafted_by: String(drafted_by || 'AI assistant').slice(0, 200), status: 'pending',
      }));
      return { id, status: 'pending', notes: notes(type, v.payload).map((n) => n.text) };
    },

    // Proposals this person may review: their own, and for an owner or manager everyone's on clients they can see.
    // A proposal on a kind of information (a module's action) shows only to those who may see that kind; one from a
    // module that is no longer here shows to nobody, because Paul cannot tell what it holds.
    visible(user, { status = 'pending', id = null } = {}) {
      const open = JSON.stringify(Object.entries(ACTIONS_).filter(([k, a]) => k.includes('.') && (!a.info || user.maySee(a.info))).map(([k]) => k));
      return all(`SELECT p.*, u.display_name requester, c.name client, r.display_name reviewer FROM ai_proposals p JOIN users u ON u.id = p.requested_by LEFT JOIN clients c ON c.id = p.client_id LEFT JOIN users r ON r.id = p.reviewed_by
        WHERE (p.requested_by = $me OR ($everyone AND (p.client_id IS NULL OR p.client_id IN (SELECT client_id FROM v_user_clients WHERE user_id = $me))))
          AND ((instr(p.action_type, '.') = 0 AND $general) OR p.action_type IN (SELECT value FROM json_each($open)))
          AND ($status = 'all' OR p.status = $status) AND ($id IS NULL OR p.id = $id) ORDER BY p.created_at DESC, p.id DESC LIMIT 200`,
      { me: user.id, everyone: user.seesEveryone ? 1 : 0, general: user.general ? 1 : 0, status, id, open });
    },
    // What stands now, beside what is proposed, for an action that can say so.
    before(p, user) { const s = specOf(p.action_type); return s?.now ? s.now(runner(s), user, JSON.parse(p.payload_json)) : null; },
    notes: (p) => (specOf(p.action_type) ? notes(p.action_type, JSON.parse(p.payload_json)) : []),

    // The record as it stands now, for the reviewer's comparison and the stale check.
    current(p) {
      if (!p.target_table) return null;
      const table = specOf(p.action_type)?.target?.table ?? (p.target_table === 'people' ? 'people' : 'work_items'); // never from the row itself
      return one(`SELECT * FROM ${table} WHERE id = ?`, p.target_id) ?? null;
    },

    approve(reviewer, id, edits = null) {
      const p = this.visible(reviewer, { id, status: 'all' })[0];
      if (!p) throw new NotFound();
      if (p.status !== 'pending') throw new Refused(`This proposal is ${p.status}.`);
      if (!reviewer.canWrite) throw new Refused('Your role cannot approve changes.');
      const spec = specOf(p.action_type);
      if (!spec) throw new Refused(`${p.action_type} is no longer an action Paul runs. Reject it.`);
      if (spec.info && !reviewer.mayChange(spec.info)) throw new Refused('Your role cannot approve changes to that kind of information.');
      const draft = JSON.parse(p.payload_json);
      // A form sends every field and CRLF line breaks: only a real difference counts as an edit.
      // Details from a form are text ("3", "yes"), so they are compared after Paul has read them.
      const kind = edits?.client_kind ?? draft.client_kind;
      // Edited details go over the draft's: a detail not on the form is kept, a blank one is cleared.
      if (edits?.details) edits = { ...edits, details: Object.fromEntries(Object.entries({ ...draft.details, ...edits.details }).filter(([, v]) => v != null && String(v).trim() !== '')) };
      const same = (k, v) => (k === 'details' ? JSON.stringify(domain.clientFacts(kind, { details: v ?? {} }).metadata) === JSON.stringify(draft.details ?? {}) : String(v ?? '').trim() === String(draft[k] ?? '').trim());
      const changed = Object.fromEntries(Object.entries(edits ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : v]).filter(([k, v]) => !same(k, v)));
      let payload = draft;
      if (Object.keys(changed).length || Object.values(spec.fields).some((f) => f.reviewer)) {
        payload = validate(p.action_type, { ...draft, ...changed }, { reviewer: true }).payload;
        if (spec.normalise) payload = spec.normalise(payload, one, spec.module ? runner(spec) : domain, reviewer);
      }
      // The reviewer may correct the words, not point the change at a different record.
      if (spec.target && payload[spec.target.id] !== p.target_id) throw new Refused('A proposal cannot be moved to another record. Reject it and ask again.');
      if (spec.module && p.client_id) {
        if (spec.client && spec.client(payload) !== p.client_id) throw new Refused('A proposal cannot be moved to another client. Reject it and ask again.');
        domain.access.client(reviewer, p.client_id, { write: true });
      }
      // A module may need the reviewer to hold a right of their own (signing off a plan, say).
      spec.mayApprove?.(runner(spec), reviewer, payload);
      const cur = this.current(p);
      if (p.base_version != null && cur && cur.version !== p.base_version) {
        writer.transaction({ kind: 'user', id: reviewer.id }, (tx) => tx.update('ai_proposals', p.id, { status: 'stale', review_note: `The record changed after the AI looked at it (version ${p.base_version} → ${cur.version}).` }));
        return { status: 'stale' };
      }
      const user = {
        ...reviewer, assistedBy: p.id,
        alsoInTx: (tx, made) => {
          if (tx.done) return;
          tx.done = true;
          // Approved twice at once: only the first commits.
          if (db.prepare('SELECT status FROM ai_proposals WHERE id = ?').get(p.id).status !== 'pending') throw new ConflictError('ai_proposals', p.id, 'pending', 'already reviewed');
          tx.update('ai_proposals', p.id, { status: 'executed', reviewed_by: reviewer.id, reviewed_at: tx.at, executed_at: tx.at, approved_payload_json: JSON.stringify(payload), ...(p.action_type === 'create_client' && typeof made === 'string' ? { client_id: made } : {}) });
        },
      };
      try {
        const result = spec.run(runner(spec), user, payload, cur ? { ...cur, base_version: p.base_version ?? cur.version } : null);
        return { status: 'executed', result };
      } catch (e) {
        if (e instanceof Refused || e instanceof NotFound || e instanceof ConflictError) throw e; // still pending: the reviewer can edit and try again, or reject
        writer.transaction({ kind: 'user', id: reviewer.id }, (tx) => tx.update('ai_proposals', p.id, { status: 'failed', reviewed_by: reviewer.id, reviewed_at: tx.at, error: e.message.slice(0, 500) }));
        return { status: 'failed', error: e.message };
      }
    },

    reject(reviewer, id, note) {
      const p = this.visible(reviewer, { id, status: 'all' })[0];
      if (!p) throw new NotFound();
      if (p.status !== 'pending') throw new Refused(`This proposal is ${p.status}.`);
      const info = specOf(p.action_type)?.info;
      if (info && p.requested_by !== reviewer.id && !reviewer.mayChange(info)) throw new Refused('Your role cannot decide on that kind of information.');
      writer.transaction({ kind: 'user', id: reviewer.id }, (tx) => tx.update('ai_proposals', p.id, { status: 'rejected', reviewed_by: reviewer.id, reviewed_at: tx.at, review_note: note ? String(note).slice(0, 1000) : null }));
    },
  };
}
