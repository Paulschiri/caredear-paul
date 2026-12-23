// SPDX-License-Identifier: AGPL-3.0-or-later
// Residents, the daily record, family and professionals, and moves in and out of rooms.

import { iso } from './base.mjs';

// An NHS number is ten digits and the last one checks the others.
export function nhsNumber(v) {
  const d = String(v ?? '').replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(d)) return null;
  const c = 11 - ([...d.slice(0, 9)].reduce((s, x, i) => s + Number(x) * (10 - i), 0) % 11);
  return (c === 11 ? 0 : c) === Number(d[9]) ? d : null;
}

export function residents(b) {
  const { one, all, inTx, needChange, needSee, need, opt, version, newId, Refused, NotFound, resident, change, living, when, dateOf, entry, access, personFor } = b;
  const RESUS = ['not_recorded', 'attempt', 'do_not_attempt'];

  // The facts a form may set. Allergies and the resuscitation decision are clinical, so they need the care right too.
  function facts(user, f, r = {}) {
    const out = {};
    if ('preferred_name' in f) out.preferred_name = opt(f.preferred_name);
    if ('date_of_birth' in f) out.date_of_birth = dateOf(f.date_of_birth, 'Date of birth', { future: false });
    if ('nhs_number' in f) {
      out.nhs_number = opt(f.nhs_number) ? nhsNumber(f.nhs_number) : null;
      if (opt(f.nhs_number) && !out.nhs_number) throw new Refused('That is not a valid NHS number: check the ten digits.');
      const other = out.nhs_number && one('SELECT id FROM residents WHERE nhs_number = ? AND id IS NOT ?', out.nhs_number, r.id ?? null);
      if (other) throw new Refused('Another resident already has that NHS number.');
    }
    for (const [k, v] of [['allergies', 'allergies' in f ? opt(f.allergies) : undefined], ['resuscitation', 'resuscitation' in f ? (RESUS.includes(f.resuscitation) ? f.resuscitation : 'not_recorded') : undefined]]) {
      if (v === undefined || v === (r[k] ?? (k === 'resuscitation' ? 'not_recorded' : null))) continue;
      needChange(user, 'care');
      out[k] = v;
    }
    return out;
  }

  const LEFT = { discharged: 'left the home', deceased: 'died' };

  return {
    nhsNumber,
    resident,
    updateResident(user, id, f) {
      const r = change(user, id, 'residents');
      const fields = facts(user, f, r);
      inTx(user, (tx) => tx.update('residents', r.id, fields, { version: version(f.version) }));
    },
    // The member of staff who looks after this resident's reviews: Paul gives them the reminders.
    setNamedStaff(user, id, f) {
      const r = change(user, id, 'residents');
      const who = one("SELECT u.id FROM users u JOIN v_user_clients v ON v.user_id = u.id AND v.client_id = ? WHERE u.id = ? AND u.status = 'active'", r.client_id, opt(f.user_id));
      if (!who) throw new Refused('Choose someone who works with this resident.');
      const c = one('SELECT version FROM clients WHERE id = ?', r.client_id);
      inTx(user, (tx) => tx.update('clients', r.client_id, { owner_user_id: who.id }, { version: c.version }));
    },

    // ---------- the daily record ----------
    addNote(user, id, f) {
      const r = living(change(user, id, 'notes'));
      const text = need(f.text, 'The note');
      const at = when(f, { back: 7 });
      return inTx(user, (tx) => entry(tx, user, r, { kind: 'daily_note', text, at, data: { shift: b.shiftAt(at) } })).result;
    },
    // Put right by a new entry that names the old one. Its author may, or someone with sign-off rights or a manager.
    correctNote(user, entryId, f) {
      needChange(user, 'notes');
      const e = one('SELECT * FROM v_care_entries WHERE entry_id = ?', entryId);
      if (!e) throw new NotFound();
      const r = resident(user, e.resident_id, { info: 'notes', write: true });
      if (e.kind !== 'daily_note') throw new Refused('Only a note is corrected here.');
      if (e.corrected_by) throw new Refused('That note was already corrected. Correct the newer one.');
      if (e.redacted_at) throw new Refused('That note has been removed under the retention rules.');
      if (e.recorded_by !== user.id && !b.maySignOff(user) && !user.seesEveryone) throw new Refused('Only the person who wrote it, a nurse or a manager can correct it. Write a new note instead.');
      const text = need(f.text, 'The note'); const reason = need(f.reason, 'Why it is being corrected');
      if (text === e.note_text) throw new Refused('The words are the same as before.');
      return inTx(user, (tx) => entry(tx, user, r, { kind: e.kind, text, at: Date.parse(e.occurred_at), data: JSON.parse(e.data_json), corrects: e.entry_id, reason })).result;
    },

    // ---------- family and professionals ----------
    addFamily(user, id, f) {
      if (!user.mayChange('residents')) needChange(user, 'admissions');
      const r = resident(user, id, { write: true });
      return inTx(user, (tx) => {
        const per = personFor(tx, { name: f.name, email: f.email, phone: f.phone });
        if (per === r.person_id) throw new Refused('That is the resident. Give the other person\'s own email address.');
        if (one('SELECT 1 FROM contacts WHERE client_id = ? AND person_id = ? AND ended_at IS NULL', r.client_id, per)) throw new Refused('That person is already listed.');
        const k = tx.insert('contacts', { id: newId('con'), client_id: r.client_id, person_id: per, role_title: need(f.relation, 'Who they are to the resident'), subscriber_type: 'individual', is_primary: f.main === 'on' ? 1 : 0 }).id;
        if (f.next_of_kin === 'on') tx.insert('resident_authorities', { id: newId('aut'), resident_id: r.id, person_id: per, kind: 'next_of_kin' });
        return k;
      }).result;
    },
    endFamily(user, contactId, f) {
      const k = one('SELECT k.*, r.id AS resident_id FROM contacts k JOIN residents r ON r.client_id = k.client_id WHERE k.id = ?', contactId);
      if (!k) throw new NotFound();
      const r = change(user, k.resident_id, 'residents');
      if (k.person_id === r.person_id) throw new Refused('That is the resident.');
      inTx(user, (tx) => {
        tx.update('contacts', k.id, { ended_at: tx.at }, { version: version(f.version) });
        for (const a of all('SELECT id, version FROM resident_authorities WHERE resident_id = ? AND person_id = ? AND to_date IS NULL', r.id, k.person_id)) tx.update('resident_authorities', a.id, { to_date: tx.at.slice(0, 10) }, { version: a.version });
      });
    },
    // A call with family or a visit from a GP. Marked sensitive, so Paul keeps the words out of general views and copies.
    logContact(user, id, f) {
      const r = change(user, id, 'notes');
      const contact = opt(f.contact_id);
      if (contact && !one('SELECT 1 FROM contacts WHERE id = ? AND client_id = ?', contact, r.client_id)) throw new Refused('Choose someone from the list.');
      const channel = ['call', 'visit', 'meeting', 'email_in', 'letter_in'].includes(f.channel) ? f.channel : null;
      if (!channel) throw new Refused('Choose how it happened.');
      const at = when(f, { back: 30 });
      return inTx(user, (tx) => {
        const i = tx.insert('interactions', { id: newId('int'), client_id: r.client_id, contact_id: contact, channel, direction: channel === 'call' ? (f.direction === 'outbound' ? 'outbound' : 'inbound') : 'inbound', subject: need(f.subject, 'What it was about'), summary_md: opt(f.summary), occurred_at: iso(at), recorded_by: user.id, assisted_by: user.assistedBy ?? null, sensitive: 1 }).id;
        tx.insert('interaction_staff', { interaction_id: i, user_id: user.id, role: 'lead' });
        return i;
      }).result;
    },

    // ---------- moves ----------
    moveRoom(user, id, f) {
      const r = living(change(user, id, 'residents'));
      const at = when(f, { back: 7 });
      inTx(user, (tx) => {
        const from = r.room; const s = b.endStay(tx, r, 'room_move', at);
        const a = b.placeIn(tx, user, r, f.room_asset_id, at, s.stay_kind);
        entry(tx, user, r, { kind: 'movement', at, text: `Moved from ${from} to ${a.room}.${opt(f.reason) ? ` ${opt(f.reason)}` : ''}`, data: { event: 'room_move', from, to: a.room } });
      });
    },
    toHospital(user, id, f) {
      const r = change(user, id, 'residents');
      if (r.status !== 'resident') throw new Refused(`${r.preferred_name} is not in the home now.`);
      const at = when(f, { back: 3 });
      inTx(user, (tx) => {
        tx.update('residents', r.id, { status: 'in_hospital' }, { version: version(f.version) });
        entry(tx, user, r, { kind: 'movement', at, text: `Went to hospital: ${need(f.reason, 'Why')}`, data: { event: 'to_hospital', hospital: opt(f.hospital) } });
      });
    },
    backFromHospital(user, id, f) {
      const r = change(user, id, 'residents');
      if (r.status !== 'in_hospital') throw new Refused(`${r.preferred_name} is not recorded as in hospital.`);
      const at = when(f, { back: 3 });
      inTx(user, (tx) => {
        tx.update('residents', r.id, { status: 'resident' }, { version: version(f.version) });
        entry(tx, user, r, { kind: 'movement', at, text: `Back from hospital.${opt(f.note) ? ` ${opt(f.note)}` : ''}`, data: { event: 'back_from_hospital' } });
        b.taskFor(tx, r.client_id, 'nurse', `Check care plans after hospital: ${r.preferred_name}`, 1);
      });
    },
    // Leaving for good, or dying. Frees the room, ends unit access, closes what was due, and tells finance.
    leave(user, id, f) {
      const r = living(change(user, id, 'residents'));
      const how = Object.hasOwn(LEFT, f.how) ? f.how : null;
      if (!how) throw new Refused('Choose what happened.');
      const at = when(f, { back: 7 });
      inTx(user, (tx) => {
        b.endStay(tx, r, how, at);
        tx.update('residents', r.id, { status: how }, { version: version(f.version) });
        entry(tx, user, r, { kind: 'movement', at, text: `${r.preferred_name} ${LEFT[how]}.${opt(f.note) ? ` ${opt(f.note)}` : ''}`, data: { event: how } });
        b.shareWith(tx, user, r, { nurses: 'read' });
        const c = one('SELECT version FROM clients WHERE id = ?', r.client_id);
        tx.update('clients', r.client_id, { lifecycle_stage: 'churned' }, { version: c.version });
        if (how === 'deceased') { const p = one('SELECT version, suppressed FROM people WHERE id = ?', r.person_id); if (!p.suppressed) tx.update('people', r.person_id, { suppressed: 1, suppressed_reason: 'manual' }, { version: p.version }); }
        for (const o of all("SELECT * FROM obligations WHERE client_id = ? AND status = 'open'", r.client_id)) b.closeObligation(tx, user, o, { status: 'waived', waived_reason: `The resident ${LEFT[how]}` });
        if (one("SELECT 1 FROM work_items WHERE client_id = ? AND pipeline = 'agreements' AND closed_at IS NULL", r.client_id)) b.taskFor(tx, r.client_id, 'finance', `Close the agreement: ${r.full_name}`, 3);
      });
    },
    visible: (user) => { needSee(user, 'residents'); return all('SELECT v.* FROM v_care_residents v JOIN v_user_clients g ON g.client_id = v.client_id AND g.user_id = ? ORDER BY v.unit, v.room, v.full_name', user.id); },
    access,
  };
}
