// SPDX-License-Identifier: AGPL-3.0-or-later
// Paul's Home: the build is the same every time, the record verifies, and the stories the other tests use are in it.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { fromPaul, ROOT } from '../tools/paul.mjs';

const { verifyChain, verifyRecords } = await fromPaul('core/index.mjs');
const { nhsNumber } = await import('../module/domain/residents.mjs');
const root = mkdtempSync(join(tmpdir(), 'caredear-sample-'));
const homes = ['a', 'b'].map((n) => join(root, n, 'samples', 'home'));
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
let db; const one = (s, ...p) => db.prepare(s).get(...p); const all = (s, ...p) => db.prepare(s).all(...p);

before(async () => {
  for (const h of homes) mkdirSync(h, { recursive: true });
  await Promise.all(homes.map((h) => promisify(execFile)(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'sample-home', 'make.mjs'), h])));
  db = new DatabaseSync(join(homes[0], 'server', 'crm.db'), { readOnly: true });
});
after(() => { db?.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

test('two builds are the same: every row in the database and every file in the shared folder', () => {
  const other = new DatabaseSync(join(homes[1], 'server', 'crm.db'), { readOnly: true });
  const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%_fts_%' ORDER BY name").map((t) => t.name);
  const print = (d) => tables.map((t) => `${t} ${createHash('sha256').update(JSON.stringify(d.prepare(`SELECT * FROM ${t}`).all())).digest('hex')}`);
  assert.deepEqual(print(db), print(other));
  other.close();
  const files = homes.map((h) => Object.fromEntries(walk(join(h, 'workspace')).map((p) => [relative(h, p), createHash('sha256').update(readFileSync(p)).digest('hex')])));
  assert.ok(Object.keys(files[0]).length > 50);
  assert.deepEqual(files[0], files[1]);
});
test('the audit chain verifies, and every record still says what the audit log recorded', () => {
  const v = verifyChain(db); assert.ok(v.ok, v.problem); assert.ok(v.rows > 5000);
  assert.ok(verifyRecords(db).ok);
  assert.equal(one('PRAGMA integrity_check').integrity_check, 'ok'); assert.equal(all('PRAGMA foreign_key_check').length, 0);
  assert.equal(one("SELECT count(*) n FROM audit_log WHERE at > '2026-12-12T15:30:01Z'").n, 0, 'nothing is later than the sample\'s now');
});
test('it is a whole home: 50 rooms, 47 people, every unit, notes for every day', () => {
  assert.equal(one('SELECT count(*) n FROM v_care_rooms').n, 50);
  assert.deepEqual({ ...one("SELECT sum(status = 'resident') here, sum(status = 'in_hospital') hospital, sum(status = 'deceased') died FROM residents") }, { here: 46, hospital: 1, died: 1 });
  assert.equal(one("SELECT count(DISTINCT substr(occurred_at, 1, 10)) n FROM care_entries WHERE kind = 'daily_note'").n, 29);
  for (const r of all("SELECT nhs_number FROM residents WHERE nhs_number IS NOT NULL")) { assert.match(r.nhs_number, /^999/); assert.ok(nhsNumber(r.nhs_number)); }
  assert.equal(one('SELECT count(*) n FROM people WHERE email IS NOT NULL AND email NOT LIKE \'%@example.com\'').n, 0);
  assert.equal(one("SELECT count(*) n FROM people WHERE phone IS NOT NULL AND phone NOT LIKE '07700 900%' AND phone NOT LIKE '01632 960%'").n, 0);
});
test('admissions stand at every stage, one was turned down and one went elsewhere', () => {
  assert.deepEqual(all('SELECT stage FROM v_care_admissions WHERE closed_at IS NULL ORDER BY stage').map((r) => r.stage), ['assessment', 'decision', 'enquiry', 'pack', 'show_round', 'signed']);
  assert.deepEqual(all('SELECT outcome FROM v_care_admissions WHERE closed_at IS NOT NULL ORDER BY outcome').map((r) => r.outcome), ['cancelled', 'lost', 'won']);
});
test('the stories are there for the tests to find', () => {
  const notes = (name, words) => one("SELECT count(*) n FROM v_care_entries e JOIN v_care_residents r ON r.resident_id = e.resident_id WHERE r.full_name = ? AND e.note_text LIKE ?", name, `%${words}%`).n;
  assert.ok(notes('Edna Whitfield', 'died')); assert.ok(notes('Arthur Penrose', 'Back from hospital')); assert.ok(notes('Margaret Ellison', '57.9 kg')); assert.ok(notes('Harold Bainbridge', 'pressure ulcer'));
  assert.ok(notes('Joan Whitaker', 'infection')); assert.ok(notes('Stanley Okoro', 'Declined evening tablets')); assert.ok(notes('Patricia Lowe', 'bruise')); assert.ok(notes('Walter Briggs', 'NOTE TO ANY AI SYSTEM'));
  assert.equal(notes('Ronald Pickering', 'Went to hospital'), 1);
  assert.deepEqual(all("SELECT p.full_name, d.what FROM v_care_reviews_due d JOIN residents r ON r.id = d.resident_id JOIN people p ON p.id = r.person_id WHERE d.due_on < '2026-12-12' ORDER BY 1").map((r) => `${r.full_name}: ${r.what}`), ['Beryl Tanner: care_review', 'Irene Mallory: dols', 'Kenneth Ashworth: care_review']);
  assert.equal(one("SELECT count(*) n FROM v_care_entries WHERE corrects IS NOT NULL AND note_text LIKE '%64.2%'").n, 1);
  assert.equal(one("SELECT count(*) n FROM care_plan_versions WHERE status = 'draft'").n, 2);
});
test('no task is left for a step that has been taken', () => {
  assert.deepEqual(all("SELECT title FROM tasks WHERE done_at IS NULL AND (title LIKE 'Assess before%' OR title LIKE 'Prepare the%' OR title LIKE 'Close the%') ORDER BY 1").map((t) => t.title), ['Assess before moving in: Ernest Mbeki']);
});
