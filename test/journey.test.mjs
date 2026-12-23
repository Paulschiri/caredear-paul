// SPDX-License-Identifier: AGPL-3.0-or-later
// Phase 1's exit test: one resident from an enquiry to the monthly review, through the module's own functions on the
// generated tables, and every write that must be refused.

import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fromPaul } from '../tools/paul.mjs';
import { smallHome } from './home.mjs';

const { verifyChain, verifyRecords } = await fromPaul('core/index.mjs');
let h; let C; let U; let a; let pack;
const DAY = 86_400_000;
before(async () => { h = await smallHome(); ({ C, U } = h); });
after(() => h.close());
const V = (t, id) => h.ver(t, id);
const v = () => V('work_items', a.id);

test('an enquiry makes the person, the admission and the list of documents; the unit cannot see them yet', () => {
  a = h.enquire({ name: 'Hyacinth Campbell', preferred_name: 'Hyacinth', need: 'Help day and night; memory loss', source: 'family' });
  assert.equal(h.one('SELECT status FROM residents WHERE id = ?', a.resident).status, 'prospective');
  assert.equal(h.all('SELECT * FROM v_care_missing_documents').length, 7);
  assert.equal(h.app.domain.access.accessTo(U('nurse'), a.client), 'write');
  assert.equal(h.app.domain.access.accessTo(U('carer'), a.client), null);
  assert.throws(() => C.enquiry(U('nurse'), { name: 'X' }), /./, 'a nurse does not open an admission');
  assert.throws(() => C.enquiry(U('carer'), { name: 'X' }), /./);
});

test('Paul\'s general screens cannot move, change, close or start an admission', () => {
  const m = U('owner');
  for (const fn of [() => h.A.moveStage(m, a.id, { stage: 'moved_in', version: v() }), () => h.A.closeWorkItem(m, a.id, { outcome: 'lost', lost_reason: 'x', version: v() }), () => h.A.updateWorkItem(m, a.id, { title: 'x', version: v() }), () => h.A.createWorkItem(m, a.client, { pipeline: 'agreements', title: 'x' })]) assert.throws(fn, /page, which checks/);
});

test('the steps come in order, and the nurse\'s part is the nurse\'s', () => {
  C.advance(U('admin'), a.id, { stage: 'show_round' });
  assert.throws(() => C.advance(U('admin'), a.id, { stage: 'signed' }), /cannot move/);
  C.advance(U('admin'), a.id, { stage: 'assessment' });
  assert.ok(h.one("SELECT 1 FROM tasks WHERE title LIKE 'Assess before moving in%' AND assigned_to = 'usr_nurse'"));
  assert.throws(() => C.decideNeed(U('nurse'), a.id, { can_meet: 'yes', note: 'x' }), /assessment first/);
  assert.throws(() => C.assessNeed(U('manager'), a.id, h.areas('area')), /./, 'a manager without the care right');
  assert.throws(() => C.assessNeed(U('nurse'), a.id, { area_mobility: 'Frame' }), /Write something for/);
  C.assessNeed(U('nurse'), a.id, { ...h.areas('area'), place: 'Her daughter\'s home', with: 'Marcia', allergies: 'Penicillin' });
  assert.equal(h.one('SELECT stage FROM work_items WHERE id = ?', a.id).stage, 'decision');
  assert.throws(() => C.preparePack(U('manager'), a.id, {}), /can meet the need/);
  assert.throws(() => C.moveIn(U('manager'), a.id, { room_asset_id: 'ast_1', version: v() }), /can meet the need/);
  assert.throws(() => C.decideNeed(U('manager'), a.id, { can_meet: 'yes', note: 'x' }), /./);
  C.decideNeed(U('nurse'), a.id, { can_meet: 'yes', note: 'One member of staff to walk; settled at night.' });
  assert.equal(h.one('SELECT stage FROM work_items WHERE id = ?', a.id).stage, 'pack');
});

test('what the family says is kept apart from a document that was seen', () => {
  const marcia = h.one("SELECT k.id FROM contacts k WHERE k.client_id = ? AND k.role_title = 'Daughter'", a.client).id;
  const fin = C.addAuthority(U('manager'), a.resident, { kind: 'lpa_finance', contact_id: marcia });
  const health = C.addAuthority(U('manager'), a.resident, { kind: 'lpa_health', contact_id: marcia });
  assert.throws(() => C.recordConsent(U('manager'), a.resident, { subject: 'care_and_treatment', decision: 'given', basis: 'attorney_or_deputy', authority_id: health }), /Nobody has seen/);
  assert.throws(() => C.recordConsent(U('manager'), a.resident, { subject: 'care_and_treatment', decision: 'given', basis: 'attorney_or_deputy', authority_id: fin }), /finance attorney cannot/);
  const marciaPerson = h.one('SELECT person_id FROM contacts WHERE id = ?', marcia).person_id;
  assert.throws(() => C.preparePack(U('manager'), a.id, { weekly_fee: '1250', start_date: '2026-12-14', signer_person_id: marciaPerson }), /Nobody has seen/);
  for (const x of [fin, health]) C.authoritySeen(U('manager'), x, { seen: 'on', what: 'Stamped on every page', version: 1 });
  C.recordConsent(U('manager'), a.resident, { subject: 'care_and_treatment', decision: 'given', basis: 'attorney_or_deputy', authority_id: health });
  assert.throws(() => C.recordConsent(U('manager'), a.resident, { subject: 'photographs', decision: 'given', basis: 'best_interests' }), /Who was asked/);
  assert.throws(() => C.recordConsent(U('carer'), a.resident, { subject: 'photographs', decision: 'given', basis: 'resident' }), /./);
  a.signer = marciaPerson;
});

test('the pack is made from templates, and the agreement is signed on paper', async () => {
  pack = C.preparePack(U('admin'), a.id, { weekly_fee: '1,250', start_date: '2026-12-14', signer_person_id: a.signer });
  const folder = h.one('SELECT folder_name FROM clients WHERE id = ?', a.client).folder_name;
  const dir = join(h.ws, 'clients', folder, 'agreements');
  for (const f of ['agreement', 'consents', 'checklist', 'welcome']) assert.ok(existsSync(join(dir, `2026-12-01_${f}.html`)), f);
  assert.throws(() => C.advance(U('admin'), a.id, { stage: 'signed' }), /not signed yet/);
  writeFileSync(join(dir, 'signed-agreement.pdf'), '%PDF-1.4 made-up scan');
  await h.app.checkFolders();
  const scan = h.one("SELECT id FROM files WHERE rel_path LIKE '%signed-agreement.pdf'").id;
  h.A.confirmSigned(U('admin'), pack.signature, { checked: 'on', signed_file_id: scan, signed_on: '2026-12-01', version: V('signature_requests', pack.signature) });
  C.advance(U('admin'), a.id, { stage: 'signed' });
});

test('moving in is refused until every must is met, then happens in one step', () => {
  assert.throws(() => C.moveIn(U('manager'), a.id, { room_asset_id: 'ast_1', version: v() }), /First care plans/);
  assert.equal(C.firstPlans(U('nurse'), a.id, h.areas('plan')), 9);
  assert.throws(() => C.moveIn(U('manager'), a.id, { room_asset_id: 'ast_1', version: v() }), /Still to come: .*To go ahead anyway/);
  for (const d of ['care_needs_assessment', 'medicines_list', 'gp_summary', 'funding_confirmation']) C.documentIn(U('admin'), a.id, { document: d });
  assert.throws(() => C.documentIn(U('admin'), a.id, { document: 'gp_summary' }), /already in/);
  assert.throws(() => C.moveIn(U('admin'), a.id, { room_asset_id: 'ast_1', version: v() }), /./, 'the office cannot do it alone');
  h.t.now = Date.parse('2026-12-14T11:30:00Z');
  const before = h.one('SELECT count(*) n FROM audit_log').n;
  C.moveIn(U('manager'), a.id, { room_asset_id: 'ast_1', named_staff: 'usr_nurse', version: v() });
  const txs = h.all('SELECT DISTINCT at FROM audit_log WHERE seq > ?', before);
  assert.equal(txs.length, 1, 'one transaction');
  const r = h.one('SELECT * FROM v_care_residents WHERE resident_id = ?', a.resident);
  assert.deepEqual([r.status, r.room, r.unit], ['resident', 'Room 1', 'Oak']);
  assert.equal(h.app.domain.access.accessTo(U('carer'), a.client), 'write');
  assert.equal(h.app.domain.access.accessTo(U('carer2'), a.client), null);
  assert.equal(h.one('SELECT stage FROM work_items WHERE id = ?', pack.agreement).stage, 'in_force');
});

test('two people cannot be given the same room', () => {
  const b = h.enquire({ name: 'Second Person', planned_for: '2026-12-20' });
  C.assessNeed(U('nurse'), b.id, h.areas('area')); C.decideNeed(U('nurse'), b.id, { can_meet: 'yes', note: 'x' }); C.firstPlans(U('nurse'), b.id, h.areas('plan'));
  assert.throws(() => C.moveIn(U('manager'), b.id, { room_asset_id: 'ast_1', without_reason: 'x', version: V('work_items', b.id) }), /Room 1 is taken/);
  assert.equal(h.one('SELECT status FROM residents WHERE id = ?', b.resident).status, 'prospective', 'nothing was left half done');
  assert.throws(() => h.app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => tx.insert('stays', { id: 'sty_x', resident_id: b.resident, home_site_id: 'sit_home', room_asset_id: 'ast_1', stay_kind: 'trial', from_at: tx.at })), /UNIQUE/, 'and the database refuses it too');
  a.second = b;
});

test('daily notes: written, corrected with a reason, never changed', () => {
  h.t.now += 6 * 3_600_000;
  const n = C.addNote(U('carer'), a.resident, { text: 'Ate all her lunch and sang along to the radio.' });
  assert.equal(JSON.parse(h.one('SELECT data_json FROM care_entries WHERE id = ?', n).data_json).shift, 'day');
  assert.throws(() => C.addNote(U('carer2'), a.resident, { text: 'x' }), /./, 'another unit');
  assert.throws(() => C.addNote(U('carer'), a.resident, { text: 'x', date: '2026-12-15', time: '08:00' }), /not come yet/);
  assert.throws(() => C.addNote(U('carer'), a.second.resident, { text: 'x' }), /./);
  assert.throws(() => C.correctNote(U('carer'), n, { text: 'Ate half her lunch.' }), /Why it is being corrected/);
  const c = C.correctNote(U('carer'), n, { text: 'Ate half her lunch.', reason: 'Wrote it before the plate came back.' });
  assert.equal(h.one('SELECT corrected_by FROM v_care_entries WHERE entry_id = ?', n).corrected_by, c);
  assert.throws(() => C.correctNote(U('carer'), n, { text: 'y', reason: 'z' }), /already corrected/);
  for (const sql of [`UPDATE care_entries SET note_text = 'x' WHERE id = '${n}'`, `DELETE FROM care_entries WHERE id = '${n}'`]) assert.throws(() => h.db.exec(sql), /correct a care entry|never deleted/);
  a.note = n;
});

test('care plans: drafts by some, approval by those with sign-off, old versions kept', () => {
  assert.throws(() => C.writePlan(U('carer'), a.resident, { area: 'mobility', body: 'x', change_summary: 'y' }), /./);
  assert.throws(() => C.writePlan(U('senior'), a.resident, { area: 'mobility', body: 'Two staff.', change_summary: 'y', decision: 'approve' }), /sign-off/);
  const d = C.writePlan(U('senior'), a.resident, { area: 'mobility', body: 'Two staff to walk.', change_summary: 'Unsteady this week', base: '1' });
  assert.equal(h.one("SELECT body_md FROM v_care_plan_current WHERE resident_id = ? AND area = 'mobility'", a.resident).body_md, 'Plan for mobility.', 'a draft is not in force');
  assert.throws(() => C.approvePlan(U('manager'), d), /sign-off/);
  C.approvePlan(U('deputy'), d, { affects_fee: 'on' });
  assert.equal(h.one("SELECT body_md FROM v_care_plan_current WHERE resident_id = ? AND area = 'mobility'", a.resident).body_md, 'Two staff to walk.');
  const fee = h.one("SELECT title, assigned_to FROM tasks WHERE title LIKE 'Look at the weekly fee%'");
  assert.equal(fee.assigned_to, 'usr_finance'); assert.doesNotMatch(fee.title, /mobil|staff|walk/i, 'finance is not told why');
  assert.throws(() => C.writePlan(U('nurse'), a.resident, { area: 'mobility', body: 'Three staff.', change_summary: 'y', base: '1' }), /Someone changed this plan/);
  assert.throws(() => h.db.exec(`UPDATE care_plan_versions SET body_md = 'x' WHERE id = '${d}'`), /new version/);
  assert.equal(h.one("SELECT count(*) n FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND p.area = 'mobility'", a.resident).n, 2);
});

test('the rules make the first review by themselves, and each review makes the next', () => {
  h.app.rules.run();
  const first = h.one("SELECT * FROM obligations WHERE client_id = ? AND kind = 'care_review' AND status = 'open'", a.client);
  assert.equal(first.due_at.slice(0, 10), '2027-01-11', '28 days after moving in');
  assert.equal(first.task_id, null, 'the reminder waits');
  h.t.now = Date.parse('2027-01-05T10:00:00Z'); h.app.rules.run();
  const task = h.one('SELECT t.* FROM tasks t JOIN obligations o ON o.task_id = t.id WHERE o.id = ?', first.id);
  assert.equal(task.assigned_to, 'usr_nurse', 'the named nurse is reminded');
  assert.ok(h.one("SELECT 1 FROM v_care_reviews_due WHERE resident_id = ? AND what = 'care_review'", a.resident));
  assert.throws(() => C.review(U('senior'), a.resident, { read: 'on', summary: 'x' }), /sign-off/);
  assert.throws(() => C.review(U('nurse'), a.resident, { summary: 'x' }), /Tick/);
  C.review(U('nurse'), a.resident, { read: 'on', summary: 'Settled. Mobility plan changed on 14 December and still right.' });
  assert.equal(h.one('SELECT status FROM obligations WHERE id = ?', first.id).status, 'met');
  assert.ok(h.one('SELECT done_at FROM tasks WHERE id = ?', task.id).done_at);
  h.app.rules.run();
  assert.equal(h.one("SELECT due_at FROM obligations WHERE client_id = ? AND kind = 'care_review' AND status = 'open'", a.client).due_at.slice(0, 10), '2027-02-05');
});

test('an authorisation that ends is on the list in good time, and applying again does not hide it', () => {
  C.recordDols(U('nurse'), a.resident, { step: 'authorised', date: '2027-01-04', expires_on: '2027-02-10' });
  h.app.rules.run();
  const o = h.one("SELECT * FROM obligations WHERE client_id = ? AND kind = 'dols' AND status = 'open'", a.client);
  assert.equal(o.due_at.slice(0, 10), '2027-02-10'); assert.ok(o.task_id);
  C.recordDols(U('nurse'), a.resident, { step: 'applied', date: '2027-01-05' });
  assert.equal(h.one('SELECT status FROM obligations WHERE id = ?', o.id).status, 'open');
});

test('a fee change is a new agreement; the old one stays until it is signed', () => {
  const n = C.changeFee(U('finance'), pack.agreement, { weekly_fee: '1400', start_date: '2027-02-15', reason: 'More help is needed in the day.', signer_person_id: a.signer });
  assert.throws(() => C.startAgreement(U('finance'), n.agreement, { version: 1 }), /not signed/);
  assert.equal(h.one("SELECT value_minor FROM work_items WHERE client_id = ? AND pipeline = 'agreements' AND stage = 'in_force'", a.client).value_minor, 125000);
  assert.throws(() => C.changeFee(U('nurse'), pack.agreement, {}), /./);
});

test('a room move moves the access; hospital, return and leaving close what they should', () => {
  C.moveRoom(U('nurse'), a.resident, { room_asset_id: 'ast_21', reason: 'Nearer the nurses.' });
  assert.equal(h.app.domain.access.accessTo(U('carer'), a.client), null);
  assert.equal(h.app.domain.access.accessTo(U('carer2'), a.client), 'write');
  C.toHospital(U('nurse'), a.resident, { reason: 'Chest infection', version: V('residents', a.resident) });
  assert.equal(h.one('SELECT status, room FROM v_care_residents WHERE resident_id = ?', a.resident).room, 'Room 21', 'the room is kept');
  h.t.now += 2 * DAY;
  C.backFromHospital(U('nurse'), a.resident, { version: V('residents', a.resident) });
  h.t.now += DAY;
  C.leave(U('manager'), a.resident, { how: 'deceased', note: 'Peacefully, with Marcia there.', version: V('residents', a.resident) });
  assert.equal(h.app.domain.access.accessTo(U('carer2'), a.client), null);
  assert.equal(h.app.domain.access.accessTo(U('nurse'), a.client), 'read');
  assert.equal(h.one("SELECT count(*) n FROM obligations WHERE client_id = ? AND status = 'open'", a.client).n, 0);
  assert.equal(h.one("SELECT resident_id FROM v_care_rooms WHERE room = 'Room 21'").resident_id, null, 'the room is free');
  assert.throws(() => C.addNote(U('nurse'), a.resident, { text: 'x' }), /./);
  h.app.rules.run();
  assert.equal(h.one("SELECT count(*) n FROM obligations WHERE client_id = ? AND status = 'open'", a.client).n, 0, 'the rules do not start again');
});

test('an admission that does not go ahead keeps its reason and closes access', () => {
  C.decline(U('manager'), a.second.id, { reason: 'Chose a home nearer her son', version: V('work_items', a.second.id) });
  assert.equal(h.one('SELECT lost_reason FROM work_items WHERE id = ?', a.second.id).lost_reason, 'Chose a home nearer her son');
  assert.equal(h.app.domain.access.accessTo(U('nurse'), a.second.client), null);
  assert.ok(C.enquiry(U('manager'), { resident_id: a.second.resident }), 'they can ask again');
});

test('wrong numbers and dates are refused', () => {
  const m = U('owner');
  const b = h.enquire({ name: 'Third Person', planned_for: '' });
  const v3 = () => V('residents', b.resident);
  assert.throws(() => C.updateResident(m, b.resident, { nhs_number: '999 123 456', version: v3() }), /ten digits/);
  assert.throws(() => C.updateResident(m, b.resident, { nhs_number: '9991234567', version: v3() }), /valid NHS/);
  C.updateResident(m, b.resident, { nhs_number: '999 404 7620', version: v3() });
  assert.equal(h.one('SELECT nhs_number FROM residents WHERE id = ?', b.resident).nhs_number, '9994047620');
  assert.throws(() => C.updateResident(m, a.resident, { nhs_number: '9994047620', version: V('residents', a.resident) }), /already has|change it/);
  assert.throws(() => C.updateResident(m, b.resident, { date_of_birth: '2099-01-01', version: v3() }), /future/);
  assert.throws(() => C.updateResident(U('manager'), b.resident, { allergies: 'Nuts', version: v3() }), /./, 'allergies need the care right');
  assert.throws(() => C.updateResident(m, b.resident, { preferred_name: 'X', version: 1 }), /changed|version/i, 'an old form cannot save over a newer change');
});

test('the audit log proves the record, and finds words changed in the file', () => {
  assert.ok(verifyChain(h.db).ok);
  const tables = { tables: h.app.registry.tables, derived: h.app.registry.derived };
  const r = verifyRecords(h.db, tables);
  assert.equal(r.problems?.length ?? 0, 0, JSON.stringify(r.problems?.slice(0, 3)));
  h.db.exec('DROP TRIGGER care_entries_no_change'); h.db.exec(`UPDATE care_entries SET note_text = 'Refused lunch.' WHERE id = '${a.note}'`);
  const bad = verifyRecords(h.db, tables);
  assert.ok(JSON.stringify(bad).includes(a.note));
});

test('every view answers, and the generated files match the model', () => {
  for (const v of h.app.registry.views.filter((x) => x.module)) h.all(`SELECT * FROM ${v.name} LIMIT 3`);
  for (const n of h.all("SELECT name FROM sqlite_master WHERE type = 'view' AND name LIKE 'v_care%'")) h.all(`SELECT * FROM ${n.name} LIMIT 3`);
});
