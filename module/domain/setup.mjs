// SPDX-License-Identifier: AGPL-3.0-or-later
// Setting up a home from its lists: the company, the home, units and rooms, people, and the residents who already live
// there (docs/ROLLOUT.md). Every list is checked in full first, and then written in one step or not at all.
// tools/home.mjs reads the files; nothing here is reachable from a screen or an AI tool.

import { iso } from './base.mjs';
import { ROLES } from '../information.mjs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALL_RESIDENTS = ['owner', 'manager', 'admin', 'finance'];
const ACTOR = { kind: 'system', id: 'sys_setup' };
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

export class ListProblem extends Error {
  constructor(problems) { super(problems.join('\n')); this.problems = problems; }
}

export function setup(b, care, writer, { check = false } = {}) {
  const { one, all, clock, newId, localDate, localTime } = b;
  // check: does everything, and then takes it all back.
  const TAKE_BACK = new Error('taken back');
  const write = (fn) => {
    let result;
    try { writer.transaction(ACTOR, (tx) => { result = fn(tx); if (check) throw TAKE_BACK; }); } catch (e) { if (e !== TAKE_BACK) throw e; }
    return result;
  };
  const stop = (problems) => { if (problems.length) throw new ListProblem(problems); };
  const text = (r, k) => String(r[k] ?? '').trim();
  // Excel in Britain writes 21/06/1943. A date that could be read two ways is always read day first.
  const date = (v) => { const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(v); const d = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; return /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && iso(Date.parse(d)).slice(0, 10) === d ? d : null; };
  const clinical = b.settings.clinical_team;

  // ---------- people ----------
  function checkPeople(rows, units) {
    const bad = []; const seen = new Set();
    const out = rows.map((r, i) => {
      const at = `people.csv row ${i + 2}`; const p = { name: text(r, 'name'), email: text(r, 'email').toLowerCase(), role: text(r, 'role').toLowerCase(), units: text(r, 'units').split(/[;,]/).map((x) => x.trim()).filter(Boolean), ends: text(r, 'ends_on') };
      if (!p.name) bad.push(`${at}: the name is missing.`);
      if (!EMAIL.test(p.email)) bad.push(`${at}: "${p.email}" is not an email address.`); else if (seen.has(p.email)) bad.push(`${at}: ${p.email} is there twice. Everyone needs their own.`);
      seen.add(p.email);
      if (!Object.hasOwn(ROLES, p.role)) bad.push(`${at}: "${p.role}" is not a role. Use one of ${Object.keys(ROLES).join(', ')}.`);
      p.units = p.units.map((u) => { const t = units.find((x) => same(x, u)); if (!t) bad.push(`${at}: there is no unit called ${u}.`); return t; }).filter(Boolean);
      if (['carer', 'senior'].includes(p.role) && !p.units.length) bad.push(`${at}: ${p.name || 'this person'} needs at least one unit, or they will see nobody.`);
      if (p.role === 'nurse') p.units = [clinical];
      if (p.ends) { const d = date(p.ends); if (!d || d < localDate(clock())) bad.push(`${at}: the last day "${p.ends}" is not a date from today on.`); p.ends = d; }
      return p;
    });
    return { bad, out };
  }
  // Adds who is new, changes who is different, moves people between units. Nobody is ever removed because a row is missing.
  function writePeople(tx, people, { status }) {
    const today = localDate(tx.ms); const report = { added: [], changed: [], same: 0 };
    const teams = new Map(all('SELECT id, name FROM teams WHERE archived_at IS NULL').map((t) => [t.name, t.id]));
    for (const p of people) {
      const ends_at = p.ends ? iso(localTime(p.ends, '23:59')) : null; const everyone = ALL_RESIDENTS.includes(p.role) ? 1 : 0;
      const u = one('SELECT * FROM users WHERE email = ? COLLATE NOCASE', p.email);
      let id = u?.id; let touched = false;
      if (!u) id = tx.insert('users', { id: newId('usr'), email: p.email, display_name: p.name, role: p.role, status, all_clients: everyone, ends_at }).id;
      else if (u.display_name !== p.name || u.role !== p.role || u.all_clients !== everyone || (u.ends_at ?? null) !== ends_at) { tx.update('users', u.id, { display_name: p.name, role: p.role, all_clients: everyone, ends_at }, { version: u.version }); touched = true; }
      const want = p.units.map((x) => teams.get(x));
      const now = all('SELECT * FROM team_members WHERE user_id = ? AND to_date IS NULL', id);
      for (const m of now.filter((x) => !want.includes(x.team_id))) { tx.update('team_members', { team_id: m.team_id, user_id: id, from_date: m.from_date }, { to_date: today }); touched = true; }
      for (const t of want.filter((x) => !now.some((m) => m.team_id === x))) {
        if (one('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND from_date = ?', t, id, today)) throw new ListProblem([`${p.name} was taken out of that unit today. Put them back tomorrow, or leave them in.`]);
        tx.insert('team_members', { team_id: t, user_id: id, from_date: today }); touched = true;
      }
      if (!u) report.added.push(p.name); else if (touched) report.changed.push(p.name); else report.same++;
    }
    return report;
  }
  const unitNames = () => all('SELECT name FROM teams WHERE archived_at IS NULL AND name <> ?', clinical).map((t) => t.name);
  function people(rows) {
    if (!b.homeUnit()) throw new ListProblem(['This home is not set up yet. Use "new" first.']);
    const { bad, out } = checkPeople(rows, unitNames()); stop(bad);
    const boss = care.holders().find((p) => p.key === 'registered_manager')?.held;
    const row = boss && out.find((p) => same(p.email, boss.email));
    if (row && !['manager', 'owner'].includes(row.role)) throw new ListProblem([`${row.name} is the registered manager, so their role has to be manager. Name another registered manager first.`]);
    if (!out.some((p) => p.role === 'owner') && !one("SELECT 1 FROM users WHERE role = 'owner' AND status IN ('active', 'invited')")) throw new ListProblem(['Someone has to be the owner.']);
    const missing = all("SELECT display_name, email FROM users WHERE status IN ('active', 'invited') AND archived_at IS NULL").filter((u) => !out.some((p) => same(p.email, u.email))).map((u) => u.display_name);
    return { ...write((tx) => writePeople(tx, out, { status: 'invited' })), missing };
  }

  // ---------- a new home ----------
  // plan: { home, company, region, registered_manager, it_lead, safety_officer } from home.yaml; rooms and people are rows.
  function newHome(plan, roomRows, peopleRows, { practice = false } = {}) {
    if (one('SELECT 1 FROM org_units LIMIT 1') || one('SELECT 1 FROM users LIMIT 1')) throw new ListProblem(['This record already holds a home.']);
    const bad = []; const code = (v, what) => { const c = String(v ?? '').trim().toUpperCase(); if (!/^[A-Z0-9-]{2,24}$/.test(c)) bad.push(`home.yaml: ${what} needs a short code of letters, numbers and dashes, such as OAK-HOUSE.`); return c; };
    const need = (v, what) => { const t = String(v ?? '').trim(); if (!t) bad.push(`home.yaml: ${what} is missing.`); return t; };
    const { home = {}, company = {}, region = null, safety_officer: officer } = plan;
    const org = [['provider', need(company?.name, 'company name'), code(company?.code, 'company')], ...(region?.name ? [['region', String(region.name), code(region.code, 'region')]] : []), ['branch', need(home?.name, 'home name'), code(home?.code, 'home')]];
    if (new Set(org.map((o) => o[2])).size < org.length) bad.push('home.yaml: the company, the region and the home need different codes.');
    const units = []; const rooms = new Set();
    const roomList = roomRows.map((r, i) => {
      const unit = text(r, 'unit'); const room = text(r, 'room'); const at = `rooms.csv row ${i + 2}`;
      if (!unit || !room) { bad.push(`${at}: give a unit and a room.`); return null; }
      if (same(unit, clinical)) bad.push(`${at}: ${clinical} is the name of the nurses' team. Give the unit another name.`);
      const known = units.find((u) => same(u, unit)); if (!known) units.push(unit);
      const label = /^\d+\w?$/.test(room) ? `Room ${room}` : room;
      if (rooms.has(label.toLowerCase())) bad.push(`${at}: ${label} is there twice. Two people who share a room need two bed spaces, such as 12A and 12B.`);
      rooms.add(label.toLowerCase());
      return { unit: known ?? unit, label };
    });
    if (!roomRows.length) bad.push('rooms.csv: there are no rooms.');
    const p = checkPeople(peopleRows, units); bad.push(...p.bad);
    if (!p.out.some((x) => x.role === 'owner')) bad.push('people.csv: someone has to be the owner.');
    const boss = p.out.find((x) => same(x.email, plan.registered_manager ?? ''));
    if (!boss) bad.push('home.yaml: registered_manager has to be the email of someone in people.csv.'); else if (!['manager', 'owner'].includes(boss.role)) bad.push(`home.yaml: ${boss.name} is the registered manager, so their role in people.csv has to be manager.`);
    const safety = need(officer?.name, 'safety_officer name');
    // May be left out, but until someone is named AI stays off and no new report can be approved.
    const tech = plan.it_lead ? p.out.find((x) => same(x.email, plan.it_lead)) : null;
    if (plan.it_lead && !tech) bad.push('home.yaml: it_lead has to be the email of someone in people.csv.'); else if (tech && !['it', 'owner', 'manager'].includes(tech.role)) bad.push(`home.yaml: ${tech.name} is responsible for IT, so their role in people.csv has to be it, owner or manager.`); else if (tech && tech === boss) bad.push('home.yaml: the registered manager and the person responsible for IT have to be two people.');
    stop(bad);
    return write((tx) => {
      const today = localDate(tx.ms);
      const site = tx.insert('sites', { id: newId('sit'), site_kind: 'premises', label: home.name, line1: String(home.address ?? home.name), town: home.town ? String(home.town) : null, postcode: home.postcode ? String(home.postcode) : null }).id;
      let parent = null; let unitId;
      for (const [kind, name, c] of org) {
        unitId = tx.insert('org_units', { id: newId('org'), unit_kind: kind, code: c, name, ...(kind === 'branch' ? { site_id: site, details_json: JSON.stringify(home.cqc_location ? { cqc_location: String(home.cqc_location) } : {}) } : {}) }).id;
        if (parent) tx.insert('org_unit_parents', { org_unit_id: unitId, parent_id: parent, from_date: today });
        parent = unitId;
      }
      const team = Object.fromEntries([clinical, ...units].map((name) => [name, tx.insert('teams', { id: newId('tem'), org_unit_id: unitId, name, team_kind: 'team' }).id]));
      for (const r of roomList) tx.insert('assets', { id: newId('ast'), site_id: site, asset_kind: 'room', label: r.label, details_json: JSON.stringify({ unit_team_id: team[r.unit] }) });
      // For a trial with made-up people the accounts work at once. Otherwise each one starts when the person first signs in.
      const report = writePeople(tx, p.out, { status: practice ? 'active' : 'invited' });
      care.putInPost(tx, unitId, 'registered_manager', { user_id: one('SELECT id FROM users WHERE email = ?', boss.email).id, name: boss.name }, null);
      care.putInPost(tx, unitId, 'clinical_safety_officer', { name: safety, title: officer.title ? String(officer.title) : null }, null);
      if (tech) care.putInPost(tx, one("SELECT id FROM org_units WHERE unit_kind = 'provider'").id, 'it_lead', { user_id: one('SELECT id FROM users WHERE email = ?', tech.email).id, name: tech.name }, null);
      return { home: home.name, units: units.length, rooms: roomList.length, people: report.added.length };
    });
  }

  // ---------- people who already live in the home ----------
  function residents(rows) {
    if (!b.homeUnit()) throw new ListProblem(['This home is not set up yet. Use "new" first.']);
    const bad = []; const today = localDate(clock()); const taken = new Set(); const numbers = new Set();
    const YES = { yes: true, y: true, no: false, n: false };
    const list = rows.map((r, i) => {
      const at = `residents.csv row ${i + 2}`; const name = text(r, 'name'); const x = { name, preferred: text(r, 'preferred_name') };
      const day = (k, what, must) => { const v = text(r, k); if (!v) { if (must) bad.push(`${at}: ${what} is missing.`); return null; } const d = date(v); if (!d || d > today) bad.push(`${at}: ${what} "${v}" is not a date up to today.`); return d; };
      if (!name) bad.push(`${at}: the name is missing.`);
      x.dob = day('date_of_birth', 'the date of birth', true); x.moved = day('moved_in', 'the day they moved in', true);
      if (text(r, 'nhs_number')) { x.nhs = care.nhsNumber(text(r, 'nhs_number')); if (!x.nhs) bad.push(`${at}: the NHS number is not valid.`); else if (numbers.has(x.nhs) || one('SELECT 1 FROM residents WHERE nhs_number = ?', x.nhs)) bad.push(`${at}: that NHS number is already used.`); numbers.add(x.nhs); }
      x.allergies = text(r, 'allergies') || null; if (!x.allergies) bad.push(`${at}: write the allergies, or "None known" if someone has checked.`);
      const dnr = text(r, 'do_not_resuscitate').toLowerCase(); if (dnr && !(dnr in YES)) bad.push(`${at}: do_not_resuscitate is yes, no, or empty if nobody has checked.`);
      x.resuscitation = dnr in YES ? (YES[dnr] ? 'do_not_attempt' : 'attempt') : 'not_recorded';
      const raw = text(r, 'room'); const label = /^\d+\w?$/.test(raw) ? `Room ${raw}` : raw; x.room = one('SELECT * FROM v_care_rooms WHERE lower(room) = lower(?)', label);
      if (!x.room) bad.push(`${at}: there is no room "${raw}".`); else if (x.room.resident_id || taken.has(x.room.room_asset_id)) bad.push(`${at}: ${x.room.room} is already taken.`); else taken.add(x.room.room_asset_id);
      x.stay = text(r, 'stay').toLowerCase() || 'permanent'; if (!['permanent', 'respite', 'trial'].includes(x.stay)) bad.push(`${at}: stay is permanent, respite or trial.`);
      x.contact = { name: text(r, 'contact_name'), relation: text(r, 'contact_relation'), phone: text(r, 'contact_phone'), email: text(r, 'contact_email') };
      if (x.contact.name && !x.contact.relation) bad.push(`${at}: say who ${x.contact.name} is to the resident.`);
      if (x.contact.email && !EMAIL.test(x.contact.email)) bad.push(`${at}: "${x.contact.email}" is not an email address.`);
      if (/^[1-9]\d{8,9}$/.test(x.contact.phone)) bad.push(`${at}: the phone number ${x.contact.phone} has lost its first 0. Format that column as text in Excel.`);
      if (name && x.dob && one('SELECT 1 FROM v_care_residents WHERE lower(full_name) = lower(?) AND date_of_birth = ?', name, x.dob)) bad.push(`${at}: ${name} is already in the record.`);
      return x;
    });
    stop(bad);
    // Access has to be given by someone: the registered manager, who answers for the residents' information.
    const manager = care.holders().find((p) => p.key === 'registered_manager')?.held;
    if (!manager?.user_id) throw new ListProblem(['Name the registered manager first.']);
    const by = { id: manager.user_id };
    write((tx) => {
      for (const x of list) {
        const r = care.newPerson(tx, by, { name: x.name, preferred_name: x.preferred, date_of_birth: x.dob });
        tx.update('residents', r.id, { nhs_number: x.nhs ?? null, allergies: x.allergies, resuscitation: x.resuscitation, status: 'resident' }, { version: 1 });
        tx.update('clients', r.client_id, { lifecycle_stage: 'active' }, { version: 1 });
        b.placeIn(tx, by, { id: r.id, client_id: r.client_id }, x.room.room_asset_id, Math.min(localTime(x.moved, '11:00'), tx.ms), x.stay);
        if (x.contact.name) { const per = b.personFor(tx, x.contact); tx.insert('contacts', { id: newId('con'), client_id: r.client_id, person_id: per, role_title: x.contact.relation, subscriber_type: 'individual', is_primary: 1 }); }
        // Starts the reminders: the first review is due four weeks after the record begins here.
        b.recordCheck(tx, by, { kind: 'care_started', client_id: r.client_id, person_id: r.person_id, done_by_other: 'Brought in from the earlier record', details: { imported: true } });
      }
    });
    return { residents: list.length };
  }
  return { newHome, people, residents };
}
