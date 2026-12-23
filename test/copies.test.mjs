// SPDX-License-Identifier: AGPL-3.0-or-later
// The CSV copies and the handover sheet: complete, readable by Excel, and with no clinical facts in the office folder.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { sampleHome } from './sample-copy.mjs';

let h; let dir;
before(async () => { h = await sampleHome({ workers: true, workspace: false }); await h.app.projector.idle(); h.app.projector.run({ full: true }); dir = join(h.ws, 'exports'); });
after(() => h?.close());

export function parse(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  const [head, ...rest] = rows; return rest.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
}
const read = (f) => parse(readFileSync(join(dir, f), 'utf8'));
const files = (sub) => readdirSync(join(dir, sub)).sort();

test('the copies are the ones in the design, and Paul\'s general copies are held back', () => {
  assert.deepEqual(readdirSync(dir).sort(), ['_manifest.json', 'care', 'group', 'office']);
  assert.deepEqual(files('office'), ['admissions.csv', 'agreements.csv', 'contacts.csv', 'documents_missing.csv', 'occupancy.csv']);
  assert.deepEqual(files('care'), ['assessments.csv', 'care_entries_2026-11.csv', 'care_entries_2026-12.csv', 'care_plans_current.csv', 'family_contacts.csv', 'handover', 'residents.csv', 'reviews_due.csv'].sort());
  assert.deepEqual(files('care/handover'), ['oak.md', 'rowan.md', 'willow.md']);
});
test('every row is there', () => {
  const n = (sql) => h.one(sql).n;
  assert.equal(read('care/residents.csv').length, n('SELECT count(*) n FROM residents'));
  assert.equal(files('care').filter((f) => f.startsWith('care_entries_')).reduce((s, f) => s + read(`care/${f}`).length, 0), n('SELECT count(*) n FROM care_entries'));
  assert.equal(read('care/care_plans_current.csv').length, n('SELECT count(*) n FROM v_care_plan_current'));
  assert.equal(read('care/assessments.csv').length, n('SELECT count(*) n FROM assessments'));
  assert.equal(read('care/reviews_due.csv').length, n('SELECT count(*) n FROM v_care_reviews_due'));
  assert.equal(read('office/occupancy.csv').length, n('SELECT count(*) n FROM v_care_rooms'));
  assert.equal(read('office/agreements.csv').length, n("SELECT count(*) n FROM work_items WHERE pipeline = 'agreements'"));
  assert.equal(read('office/admissions.csv').length, n('SELECT count(*) n FROM v_care_admissions'));
  assert.equal(read('office/documents_missing.csv').length, n('SELECT count(*) n FROM v_care_missing_documents'));
});
test('NHS and phone numbers are written so that Excel keeps them as text', () => {
  const nhs = read('care/residents.csv').map((r) => r.nhs_number).filter(Boolean); assert.ok(nhs.length > 40);
  for (const x of nhs) assert.match(x, /^\d{3} \d{3} \d{4}$/);
  for (const f of ['care/family_contacts.csv', 'office/contacts.csv']) { const ph = read(f).map((r) => r.phone).filter(Boolean); assert.ok(ph.length > 40); for (const x of ph) assert.match(x, /^0\d+ \d/, x); }
});
test('no clinical words in the office folder or the client summaries', () => {
  const words = [...h.all("SELECT allergies x FROM residents WHERE allergies NOT LIKE 'no known%' AND allergies IS NOT NULL"), ...h.all('SELECT DISTINCT lost_reason x FROM work_items WHERE lost_reason IS NOT NULL'), ...h.all("SELECT details_json ->> 'need' x FROM work_items WHERE pipeline = 'admissions' AND details_json ->> 'need' IS NOT NULL"), ...h.all('SELECT nhs_number x FROM residents WHERE nhs_number IS NOT NULL')].map((r) => r.x);
  assert.ok(words.length > 50);
  const clinical = /penicillin|dementia|pressure|resuscitat(?!ion form)|deprivation|dols|care review|waterlow|catheter|insulin|tracheostomy|\bfalls?\b/i;
  const profiles = readdirSync(join(h.ws, 'clients')).map((c) => ['profile ' + c, readFileSync(join(h.ws, 'clients', c, '_profile.md'), 'utf8')]);
  for (const [name, text] of [...files('office').map((f) => [f, readFileSync(join(dir, 'office', f), 'utf8')]), ...profiles]) {
    assert.doesNotMatch(text, clinical, name); for (const w of words) assert.ok(!text.includes(w), `${name} holds "${w}"`);
  }
});
test('the handover sheet has who is there, the warnings, the plans and the last day in full', () => {
  const oak = readFileSync(join(dir, 'care', 'handover', 'oak.md'), 'utf8');
  assert.match(oak, /\| Room 15 \| Kenneth Ashworth \|/); assert.match(oak, /Reginald Morgan \| [^|]*[Pp]enicillin[^|]*\| Not recorded \|/); assert.match(oak, /Brian Barker \| [^|]*\| \*\*DO NOT ATTEMPT\*\*/); assert.match(oak, /Ronald Pickering|Oak: handover/); assert.doesNotMatch(oak, /Harold Bainbridge/, 'one unit only');
  const n = h.one("SELECT note_text t FROM v_care_entries e JOIN v_care_residents r ON r.resident_id = e.resident_id WHERE r.full_name = 'Kenneth Ashworth' AND e.kind = 'daily_note' ORDER BY occurred_at DESC LIMIT 1").t;
  assert.ok(oak.includes(n.split('\n')[0]), 'the newest note in full');
  const r = h.resident('Kenneth Ashworth').resident_id;
  h.C.addNote(h.app.userContext(h.user('Daniel Lewis')), r, { text: '# Not a heading\n| nor | a table |' });
  h.app.projector.run(); const after2 = readFileSync(join(dir, 'care', 'handover', 'oak.md'), 'utf8'); assert.match(after2, /^> # Not a heading$/m);
});
test('a home can turn the care copies off, and the ones already made are taken away', async () => {
  const off = await sampleHome({ workers: true, config: (c) => `${c}\ncopies: { off: [care] }\n` });
  try {
    await off.app.projector.idle(); off.app.projector.run({ full: true });
    const d = join(off.ws, 'exports'); assert.ok(existsSync(join(d, 'office', 'occupancy.csv')));
    assert.deepEqual(existsSync(join(d, 'care')) ? readdirSync(join(d, 'care'), { recursive: true }).filter((f) => /\.(csv|md)$/.test(f)) : [], []);
  } finally { await off.close(); }
});
