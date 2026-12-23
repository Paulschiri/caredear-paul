// SPDX-License-Identifier: AGPL-3.0-or-later
// A day in Paul's Home through the pages themselves: a carer's shift, a hospital trip, a room move, then a nurse's
// monthly review. Every form is the one on the page.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signIn } from './browse.mjs';
import { NOW, sampleHome } from './sample-copy.mjs';

let h; let carer; let senior; let nurse; let manager; let deputy; let finance;
const at = (name) => `/care/residents/${h.resident(name).resident_id}`;
before(async () => {
  h = await sampleHome({ workspace: false });
  const by = (role, unit) => h.one("SELECT u.id FROM users u JOIN team_members m ON m.user_id = u.id AND m.to_date IS NULL JOIN teams t ON t.id = m.team_id AND t.name = ? WHERE u.role = ? AND u.status = 'active' ORDER BY u.id LIMIT 1", unit, role).id;
  [carer, senior, nurse, manager, deputy, finance] = await Promise.all([by('carer', 'Oak'), by('senior', 'Oak'), by('nurse', 'Nurses'), h.user('Fatima Iqbal'), h.user('Nadia Varghese'), h.user('Gillian Frost')].map((u) => signIn(h.base, u)));
});
after(() => h?.close());

test('a carer finds a resident, reads what happened, and writes a note in two steps', async () => {
  const list = await carer.open('/care'); assert.equal(list.status, 200);
  assert.match(list.words, /Oak/); assert.doesNotMatch(list.words, /Willow|Rowan/, 'only their own unit');
  const page = await carer.open(at('Sylvia Marsh')); assert.match(page.words, /Write a note/); assert.match(page.words, /Allergies/);
  const saved = await carer.fill(`${at('Sylvia Marsh')}/note`, `${at('Sylvia Marsh')}/note`, { text: 'Sylvia enjoyed the carols. <b>Ate all her tea.</b>' });
  assert.equal(saved.flash, 'Note saved.'); assert.match(saved.words, /enjoyed the carols/); assert.doesNotMatch(saved.html, /<b>Ate all/, 'words cannot become markup');
});
test('an empty note is refused and nothing typed is lost', async () => {
  const p = `${at('Sylvia Marsh')}/note`;
  const back = await carer.fill(p, p, { text: 'Something', date: '2027-01-01', time: '10:00' });
  assert.match(back.problem, /has not come yet/); assert.match(back.html, />Something<\/textarea>/);
});
test('a note is put right by its author, with a reason, and both versions show', async () => {
  const id = h.one("SELECT id FROM care_entries WHERE note_text LIKE 'Sylvia enjoyed%'").id;
  const p = `/care/entries/${id}/correct`;
  const done = await carer.fill(p, p, { text: 'Sylvia enjoyed the carols. Ate half her tea.', reason: 'Wrong amount' });
  assert.match(done.flash, /Corrected/); assert.match(done.words, /Ate half/); assert.match(done.html, /<s>Sylvia enjoyed/); assert.match(done.words, /Wrong amount/);
  const other = h.one("SELECT entry_id e FROM v_care_entries e JOIN v_care_residents r ON r.resident_id = e.resident_id WHERE r.full_name = 'Sylvia Marsh' AND e.kind = 'daily_note' AND e.recorded_by_role = 'senior' ORDER BY occurred_at DESC LIMIT 1").e;
  assert.match((await carer.post(`/care/entries/${other}/correct`, { text: 'x', reason: 'y' })).problem, /Only the person who wrote it/);
});
test('a senior logs a call with family', async () => {
  const p = `${at('Sylvia Marsh')}/family`;
  const done = await senior.fill(p, `${p}/log`, { channel: 'call', subject: 'Christmas visit', summary: 'Coming on the 25th at 11.' });
  assert.equal(done.flash, 'Written down.'); assert.match(done.words, /Christmas visit/);
});
test('someone goes to hospital, keeps the room, and comes back', async () => {
  const p = `${at('Kenneth Ashworth')}/move`;
  let page = await senior.fill(p, `${p}/hospital`, { reason: 'Chest pain', hospital: 'Testbury General Hospital' });
  assert.match(page.words, /in hospital/); assert.equal(h.resident('Kenneth Ashworth').room, 'Room 15');
  h.t.now += 3 * 3_600_000;
  page = await senior.fill(p, `${p}/back`, { note: 'All clear.' });
  assert.equal(h.resident('Kenneth Ashworth').status, 'resident');
  assert.ok(h.one("SELECT 1 FROM tasks WHERE title LIKE 'Check care plans after hospital%' AND done_at IS NULL"));
});
test('a room move to another unit takes the record with it', async () => {
  const oak = 'Sylvia Marsh'; const path = `${at(oak)}/move`;
  const page = await nurse.open(path); const room = page.choice('room_asset_id', 'Room 45');
  const done = await nurse.fill(path, `${path}/room`, { room_asset_id: room, reason: 'Needs a quieter unit' }); assert.equal(done.flash, 'Moved.');
  assert.equal((await carer.open(at(oak))).status, 404, 'Oak staff no longer see the record'); assert.equal((await nurse.open(at(oak))).status, 200);
});
test('an agency nurse is signed out when their contract ends', async () => {
  const id = h.user('Kemi Adebola'); const agency = await signIn(h.base, id);
  assert.equal((await agency.open('/care')).status, 200);
  const was = h.t.now; h.t.now = Date.parse('2027-01-01T09:00:00Z');
  assert.equal((await agency.open('/care')).path, '/signin'); h.t.now = was;
});

// ---------- phase 4: a nurse's monthly review ----------
test('the nurse finds a late review, and has to deal with waiting drafts first', async () => {
  const due = await nurse.open('/care/reviews'); assert.match(due.words, /Kenneth Ashworth/); assert.match(due.words, /late/);
  const review = `${at('Kenneth Ashworth')}/review`; const page = await nurse.open(review);
  assert.match(page.words, /Decide these drafts first/); assert.match(page.words, /Notes since the last review/);
  assert.match((await nurse.fill(review, review, { summary: 'Reviewed', read: 'on' })).problem, /drafts are waiting/);
});
test('a senior may write a plan but not approve it; the nurse compares and approves', async () => {
  const [falls, mobility] = ['falls', 'mobility'].map((a) => h.one("SELECT v.id FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id JOIN v_care_residents r ON r.resident_id = p.resident_id WHERE r.full_name = 'Kenneth Ashworth' AND v.status = 'draft' AND p.area = ?", a).id);
  assert.doesNotMatch((await senior.open(`/care/versions/${falls}`)).html, /\/approve"/); assert.match((await senior.post(`/care/versions/${falls}/approve`, {})).problem, /sign-off/);
  const page = await nurse.open(`/care/versions/${falls}`); assert.match(page.html, /class="added">Now: [^<]*near miss/i, 'the change is marked');
  assert.match((await nurse.fill(`/care/versions/${falls}`, `/care/versions/${falls}/approve`)).flash, /in force/);
  await nurse.fill(`/care/versions/${mobility}`, `/care/versions/${mobility}/approve`, { affects_fee: 'on' });
  assert.match((await finance.open('/tasks')).words, /Look at the weekly fee: Kenneth Ashworth/); assert.doesNotMatch((await finance.open('/tasks')).words, /stairs|mobility/i, 'finance is not told why');
});
test('the nurse updates one area and finishes the review; the next date appears and the old version can still be read', async () => {
  const plan = `${at('Kenneth Ashworth')}/plan`; const cp = h.one("SELECT care_plan_id c, version_id v FROM v_care_plan_current p JOIN v_care_residents r ON r.resident_id = p.resident_id WHERE r.full_name = 'Kenneth Ashworth' AND area = 'nutrition'");
  const changed = await nurse.fill(`/care/plans/${cp.c}`, `${plan}/write`, { body: '### What Kenneth needs\nA soft diet since his new teeth.', change_summary: 'New teeth in November', decision: 'approve' });
  assert.equal(changed.flash, 'Saved.'); assert.match(changed.words, /in force/);
  const review = `${at('Kenneth Ashworth')}/review`;
  assert.match((await nurse.fill(review, review, { summary: 'Settled month' })).problem, /Tick to say/);
  const done = await nurse.fill(review, review, { summary: 'Settled month. Diet changed.', read: 'on' }); assert.match(done.flash, /Review finished/);
  h.app.rules.run();
  const next = h.one("SELECT due_on FROM v_care_reviews_due d JOIN v_care_residents r ON r.resident_id = d.resident_id WHERE r.full_name = 'Kenneth Ashworth' AND what = 'care_review'").due_on; assert.match(next, /^2027-01-1[12]$/);
  assert.match((await nurse.open(at('Kenneth Ashworth'))).words, /Monthly care review/);
  const old = await nurse.open(`/care/versions/${cp.v}`); assert.equal(old.status, 200); assert.match(old.words, /replaced/);
  assert.ok(h.t.now > NOW);
});
test('two people changing one plan: the second is told, not overwritten', async () => {
  const cp = h.one("SELECT care_plan_id c, version_no n, resident_id r FROM v_care_plan_current p WHERE area = 'skin' AND resident_id = ?", h.resident('Harold Bainbridge').resident_id);
  const save = (b, body) => b.post(`/care/residents/${cp.r}/plan/write`, { area: 'skin', base: String(cp.n), body, change_summary: 'x', decision: 'approve', back: '/care' });
  assert.equal((await save(nurse, 'One.')).flash, 'Saved.'); assert.match((await save(deputy, 'Two.')).problem, /Someone changed this plan/);
});
test('assessments are recorded and corrected; consents need the right person', async () => {
  const a = `${at('Harold Bainbridge')}/assessments`;
  assert.match((await nurse.fill(a, a, { tool: 'waterlow', band: 'high' })).problem, /whole number/);
  assert.equal((await nurse.fill(a, a, { tool: 'waterlow', score: '20', band: 'very high risk', review_due: '2027-01-10' })).flash, 'Saved.');
  const c = `${at('Margaret Ellison')}/consents`; const page = await manager.open(c); assert.equal(page.status, 200);
  assert.match((await manager.fill(c, c, { subject: 'photographs_public', decision: 'given', basis: 'best_interests' })).problem, /Who was asked/);
  assert.equal((await manager.fill(c, c, { subject: 'photographs_public', decision: 'refused', basis: 'resident' })).flash, 'Recorded.');
});
test('someone dies: the room is free, the unit no longer sees the record, the nurse still can', async () => {
  const p = `${at('Ronald Pickering')}/move`;
  assert.match((await nurse.fill(p, `${p}/leave`, { how: 'deceased' })).problem, /Tick to say you are sure/);
  assert.equal((await nurse.fill(p, `${p}/leave`, { how: 'deceased', sure: 'on', note: 'Died in hospital.' })).flash, 'Recorded.');
  const r = h.resident('Ronald Pickering'); assert.equal(r.status, 'deceased'); assert.equal(r.room, null); assert.equal((await nurse.open(at('Ronald Pickering'))).status, 200);
  assert.equal((await nurse.open(`${at('Ronald Pickering')}/note`)).status, 403, 'read only');
});
