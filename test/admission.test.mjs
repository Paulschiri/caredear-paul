// SPDX-License-Identifier: AGPL-3.0-or-later
// The whole Hyacinth journey on the pages, from the first call to a room, signed on paper, with no AI.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { signIn } from './browse.mjs';
import { smallHome } from './home.mjs';

let h; let manager; let nurse; let admin; let carer; let other; let adm; let res; let agr;
before(async () => { h = await smallHome({ serve: true }); [manager, nurse, admin, carer, other] = await Promise.all(['manager', 'nurse', 'admin', 'carer', 'carer2'].map((u) => signIn(h.base, `usr_${u}`))); });
after(() => h?.close());

test('the office writes down an enquiry and asks for an assessment', async () => {
  const p = await admin.fill('/care/admissions/new', '/care/admissions/new', { name: 'Hyacinth Campbell', date_of_birth: '1943-06-21', contact_name: 'Marcia Campbell-Reid', contact_relation: 'Daughter', contact_phone: '07700 900417', contact_email: 'marcia@example.com', source: 'hospital', planned_for: '2026-12-14', funding: 'Self-funded', weekly_fee: '1,240', need: 'Two falls at home' });
  assert.equal(p.flash, 'Saved.'); adm = p.path; res = `/care/residents/${h.one('SELECT id FROM residents').id}`;
  assert.match(p.words, /£1,240 a week/);
  await admin.fill(adm, `${adm}/stage`, {}, { name: 'visit' }); const q = await admin.fill(adm, `${adm}/stage`, {}, { name: 'assess' }); assert.equal(q.flash, 'Moved on.');
  assert.match((await nurse.open('/tasks')).words, /Assess before moving in/);
  for (const b of [carer, other]) assert.equal((await b.open(res)).status, 404, 'carers see nobody who has not moved in');
});
test('nothing goes on without the nurse: the office cannot assess, decide, make a pack or move in', async () => {
  assert.equal((await admin.open(`${adm}/assess`)).status, 403);
  assert.equal((await admin.post(`${adm}/decide`, { can_meet: 'yes', note: 'x' })).status, 404); assert.match((await manager.post(`${adm}/decide`, { can_meet: 'yes', note: 'x' })).problem, /not change it|sign-off/);
  assert.match((await admin.post(`${adm}/pack`, { weekly_fee: '1240', start_date: '2026-12-14' })).problem, /has not recorded that the home can meet the need/);
  assert.match((await manager.post(`${adm}/move-in`, { room_asset_id: 'ast_1', version: '1' })).problem, /has not recorded/);
});
test('the nurse assesses once, decides, and the words carry into the first plans', async () => {
  const areas = h.C.care.first_plans;
  const p = await nurse.fill(`${adm}/assess`, `${adm}/assess`, { place: 'Ward 6', allergies: 'Penicillin', ...Object.fromEntries(areas.map((a) => [`area_${a}`, `Seen about ${a}.`])) });
  assert.equal(p.flash, 'Assessment saved.'); assert.match(p.words, /Seen about falls/); assert.doesNotMatch(p.words, /£/, 'the nurse sees no fee');
  assert.match((await nurse.fill(adm, `${adm}/decide`, { can_meet: 'yes' })).problem, /reason/i);
  assert.equal((await nurse.fill(adm, `${adm}/decide`, { can_meet: 'yes', note: 'Within what we do.', conditions: 'Sensor mat first.' })).flash, 'Decision recorded.');
  const page = await nurse.open(`${adm}/plans`); assert.match(page.html, /<textarea name="plan_falls"[^>]*>Seen about falls\.<\/textarea>/);
  assert.equal((await nurse.fill(`${adm}/plans`, `${adm}/plans`, { read: 'on', plan_falls: 'Sensor mat by the bed.' })).flash, 'Plans approved.');
  assert.match((await nurse.open(`${res}/plan`)).words, /Sensor mat by the bed/);
});
test('papers are ticked off, and an attorney may sign only once the document has been seen', async () => {
  for (const d of ['care_needs_assessment', 'medicines_list', 'gp_summary', 'funding_confirmation']) assert.equal((await admin.fill(adm, `${adm}/document`, { note: 'On paper' }, { name: `doc-${d}` })).flash, 'Marked as in.');
  assert.equal((await admin.fill(adm, `${adm}/not-needed`, { reason: 'There is no form' }, { name: 'no-resuscitation_form' })).flash, 'Taken off the list.');
  const c = `${res}/consents`; const page = await admin.open(c);
  assert.match((await admin.fill(c, `${c}/authority`, { contact_id: page.choice('contact_id', 'Marcia'), kind: 'lpa_finance' })).flash, /still has to be seen/);
  const pack = await admin.open(adm); const marcia = pack.choice('signer_person_id', 'Marcia'); assert.match(pack.words, /document not seen/);
  assert.match((await admin.fill(adm, `${adm}/pack`, { signer_person_id: marcia, funding: 'Self-funded' })).problem, /Nobody has seen the document/);
  const aut = h.one("SELECT id FROM resident_authorities WHERE kind = 'lpa_finance'").id;
  assert.equal((await admin.fill(c, `/care/authorities/${aut}/seen`, { what: 'Stamped on every page', seen: 'on' })).flash, 'Recorded as seen.');
  assert.equal((await admin.fill(c, c, { subject: 'care_and_treatment', decision: 'given', basis: 'resident' })).flash, 'Recorded.');
  const made = await admin.fill(adm, `${adm}/pack`, { signer_person_id: marcia, funding: 'Self-funded' }); assert.match(made.flash, /pack is ready/); agr = made.path;
  const docs = made.links.filter((l) => l.startsWith('/care/documents/')); const doc = await admin.open(docs[0]); assert.match(doc.words, /Hyacinth Campbell/); assert.match(doc.words, /£1,240\.00/); assert.match(doc.words, /Marcia Campbell-Reid/);
});
test('it is signed on paper: printed, scanned, found in the folder and confirmed by a person', async () => {
  assert.match((await admin.open(agr)).words, /No scan in the folder yet/);
  const folder = h.one('SELECT folder_name f FROM clients').f; writeFileSync(join(h.ws, 'clients', folder, 'agreements', 'scan-001.pdf'), '%PDF-1.4 a made-up scan');
  await admin.fill(agr, `${agr}/check`); const sig = h.one('SELECT id FROM signature_requests').id;
  assert.match((await admin.fill(agr, `/care/signatures/${sig}/confirm`)).problem, /Tick to say/);
  const done = await admin.fill(agr, `/care/signatures/${sig}/confirm`, { checked: 'on' }); assert.equal(done.flash, 'Recorded as signed.');
  assert.equal(h.one("SELECT stage FROM work_items WHERE pipeline = 'admissions'").stage, 'signed', 'the admission moves on by itself');
});
test('moving in is one step: room, unit access, agreement, first review', async () => {
  assert.match((await manager.open(adm)).words, /Everything is ready/);
  const done = await manager.fill(adm, `${adm}/move-in`, { room_asset_id: 'ast_1', named_staff: 'usr_senior' }); assert.equal(done.flash, 'Moved in.');
  assert.match(done.words, /Room 1, Oak/); h.app.rules.run();
  assert.equal(h.one("SELECT stage FROM work_items WHERE pipeline = 'agreements'").stage, 'in_force');
  assert.equal((await carer.open(res)).status, 200, 'Oak carers can see her now'); assert.equal((await other.open(res)).status, 404, 'Willow carers cannot');
  assert.ok(h.one("SELECT 1 FROM obligations WHERE kind = 'care_review' AND status = 'open'"));
});
test('two people cannot be given the same room, even from two open pages', async () => {
  const a = h.enquire({ name: 'Ann One' }); const b = h.enquire({ name: 'Bea Two' });
  assert.match((await manager.post(`/care/admissions/${a.id}/move-in`, { room_asset_id: 'ast_2', version: '1' })).problem, /has not recorded/);
  for (const x of [a, b]) { h.C.assessNeed(h.U('nurse'), x.id, h.areas('area')); h.C.decideNeed(h.U('nurse'), x.id, { can_meet: 'yes', note: 'ok' }); h.C.firstPlans(h.U('nurse'), x.id, h.areas('plan')); }
  const go = (x) => manager.post(`/care/admissions/${x.id}/move-in`, { room_asset_id: 'ast_2', without_reason: 'Test', version: String(h.ver('work_items', x.id)), back: `/care/admissions/${x.id}` });
  const both = [await go(a), await go(b)]; assert.equal(both[0].flash, 'Moved in.'); assert.match(both[1].problem, /is taken/);
  assert.equal(h.one("SELECT count(*) n FROM stays WHERE room_asset_id = 'ast_2' AND to_at IS NULL").n, 1);
});
test('an admission that is turned down keeps its reason; Paul\'s general work page sends people to the right one', async () => {
  const c = h.enquire({ name: 'Cal Three' });
  const p = await admin.fill(`/care/admissions/${c.id}`, `/care/admissions/${c.id}/decline`, { whose: 'home', reason: 'No nurse at night' }); assert.equal(p.flash, 'Closed.'); assert.match(p.words, /No nurse at night/);
  const d = h.enquire({ name: 'Dee Four' }); const work = await manager.open(`/work/${d.id}`); assert.match(work.words, /Open it on the admissions page/);
  assert.match((await manager.post(`/work/${d.id}/stage`, { stage: 'moved_in', version: '1', back: `/work/${d.id}` })).problem ?? '', /Admissions page/);
});
test('a fee change is a letter to sign, and the old agreement stays until then', async () => {
  const p = await admin.open(agr); const marcia = p.choice('signer_person_id', 'Marcia');
  const n = await admin.fill(agr, `${agr}/fee`, { weekly_fee: '1300', start_date: '2027-01-04', reason: 'More help at night', signer_person_id: marcia }); assert.match(n.words, /£1,300 a week/);
  assert.equal(h.one('SELECT stage FROM work_items WHERE id = ?', agr.split('/').at(-1)).stage, 'in_force');
});
