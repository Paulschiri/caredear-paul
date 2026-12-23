// SPDX-License-Identifier: AGPL-3.0-or-later
// Follows docs/WALKTHROUGH.md on a fresh Paul's Home, so that what it tells a newcomer to do still works.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { sampleHome } from './sample-copy.mjs';

let h; let nurse; let office; let manager; const guide = readFileSync(join(ROOT, 'docs/WALKTHROUGH.md'), 'utf8');
before(async () => { h = await sampleHome({ workers: true }); nurse = await signIn(h.base, h.user('Daniel Lewis')); office = await signIn(h.base, h.user('Jake Okafor')); manager = await signIn(h.base, h.user('Fatima Iqbal')); });
after(() => h?.close());
const ok = (r) => { assert.ok(!r.problem, r.problem); assert.equal(r.status, 200); return r; };

test('the words in the guide are the words on the pages', async () => {
  const carer = await signIn(h.base, h.one("SELECT u.id FROM users u JOIN team_members m ON m.user_id = u.id JOIN teams t ON t.id = m.team_id WHERE t.name = 'Oak' AND u.role = 'carer' AND u.status = 'active' LIMIT 1").id);
  const res = `/care/residents/${h.resident('Walter Briggs').resident_id}`; await carer.fill(`${res}/note`, `${res}/note`, { text: 'Read the paper after breakfast.' }); const page = await carer.open(res); const all = [page, await nurse.open('/care/reviews'), await nurse.open('/proposals')].map((p) => p.words).join(' ');
  for (const w of ['Write a note', 'Correct this', 'Sign out', 'Reviews', 'Admissions', 'Connect your AI assistant', 'Proposals']) { assert.ok(guide.includes(`**${w}**`), `guide: ${w}`); assert.ok(all.toLowerCase().includes(w.toLowerCase()), `pages: ${w}`); }
});
test('part 2: Kenneth\'s two drafts are decided and his review is finished', async () => {
  const id = h.resident('Kenneth Ashworth').resident_id; const review = `/care/residents/${id}/review`; assert.match((await nurse.open('/care/reviews')).words, /Kenneth Ashworth/);
  const drafts = (await nurse.open(review)).links.filter((l) => l.startsWith('/care/versions/')); assert.equal(drafts.length, 2);
  ok(await nurse.fill(drafts[0], `${drafts[0]}/approve`)); ok(await nurse.fill(drafts[1], `${drafts[1]}/withdraw`));
  assert.match(ok(await nurse.fill(review, review, { summary: 'A settled month.', read: 'on' })).flash, /Review finished/);
});
test('part 3: Hyacinth\'s last plans, the scan, the papers and the move, by the people the guide names', async () => {
  const r = h.resident('Hyacinth Campbell'); const w = h.one("SELECT id FROM work_items WHERE pipeline = 'admissions' AND client_id = ?", r.client_id).id; const adm = `/care/admissions/${w}`;
  const first = await nurse.open(adm); assert.match(first.words, /Before moving in First care plans still to write: falls, continence/);
  const plan = `/care/residents/${r.resident_id}/plan`; for (const area of ['falls', 'continence']) ok(await nurse.fill(plan, `${plan}/write`, { body: '- One person walks beside her.', change_summary: 'First plan', decision: 'approve' }, { name: `plan-${r.resident_id}-${area}` }));
  const agr = `/care/agreements/${h.one("SELECT id FROM work_items WHERE pipeline = 'agreements' AND client_id = ? AND closed_at IS NULL", r.client_id).id}`; assert.ok((await office.open(adm)).links.includes(agr));
  const folder = h.one('SELECT folder_name f FROM clients WHERE id = ?', r.client_id).f; assert.ok(folder.startsWith('hyacinth-campbell_')); writeFileSync(join(h.ws, 'clients', folder, 'agreements', 'anything.pdf'), '%PDF-1.4 pretend');
  ok(await office.fill(agr, `${agr}/check`)); const sig = h.one("SELECT id FROM signature_requests WHERE client_id = ? AND status = 'waiting'", r.client_id).id;
  ok(await office.fill(agr, `/care/signatures/${sig}/confirm`, { checked: 'on' }));
  const done = ok(await manager.fill(adm, `${adm}/move-in`, { without_reason: 'They follow on Monday' })); assert.equal(done.flash, 'Moved in.'); assert.match(done.words, /Room 45, Rowan/); assert.ok(guide.includes('**As Fatima Iqbal, the manager:**'));
  assert.match((await office.open(agr)).words, /in force/i);
});
test('the copies are where the guide says', () => { for (const p of ['exports/office/admissions.csv', 'exports/care/residents.csv', 'exports/care/handover/oak.md']) assert.ok(readFileSync(join(h.ws, p), 'utf8').length > 100, p); });
