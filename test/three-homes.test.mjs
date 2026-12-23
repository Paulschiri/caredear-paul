// SPDX-License-Identifier: AGPL-3.0-or-later
// The made-up group: three homes in two regions, each with its own Paul, all running at once. Head office works across them,
// the homes stay apart, and the joined totals are what the three records say.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { joinTotals } from '../tools/group-totals.mjs';
import { fromPaul, ROOT } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { sampleHome } from './sample-copy.mjs';

const { verifyChain, verifyRecords } = await fromPaul('core/index.mjs');
const H = {}; let dir;
// The two smaller homes are built here, not taken from samples/, which someone may have been trying out.
const build = async (slug, as = slug) => { const out = join(dir, 'samples', as); mkdirSync(out, { recursive: true }); await promisify(execFile)(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'sample-group', 'make.mjs'), slug, out]); return out; };
const facts = (r) => Object.fromEntries(r.facts); const U = (k, name) => H[k].app.userContext(H[k].user(name));
const MANAGER = { paul: 'Fatima Iqbal', penny: 'Tobias Renwick', quay: 'Delphine Oakes' };
before(async () => { dir = mkdtempSync(join(tmpdir(), 'caredear-three-')); const [penny, quay] = await Promise.all([build('penny-larch'), build('little-quay'), build('penny-larch', 'again')]);
  H.paul = await sampleHome({ workspace: false }); H.penny = await sampleHome({ from: penny, workers: true }); H.quay = await sampleHome({ from: quay, workers: true }); });
after(async () => { for (const h of Object.values(H)) await h.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const fileOf = (k) => { const h = H[k]; const sql = h.C.totals(U(k, 'Imogen Hartley')); const cols = ['home_code', 'home', 'region', 'company', 'month', 'measure', 'value', 'whole_month']; mkdirSync(join(dir, k), { recursive: true }); const f = join(dir, k, 'home_totals.csv'); writeFileSync(f, [cols.join(','), ...sql.map((r) => cols.map((c) => r[c]).join(','))].join('\r\n')); return f; };

test('the same code makes the same homes, and each record verifies', () => {
  const print = (d) => createHash('sha256').update(JSON.stringify(d.prepare('SELECT * FROM audit_log ORDER BY seq').all())).digest('hex');
  const a = new DatabaseSync(join(dir, 'samples', 'again', 'server', 'crm.db'), { readOnly: true }); const b = new DatabaseSync(join(dir, 'samples', 'penny-larch', 'server', 'crm.db'), { readOnly: true });
  try { assert.equal(print(a), print(b)); } finally { a.close(); b.close(); }
  for (const h of Object.values(H)) { assert.ok(verifyChain(h.app.db).ok); assert.ok(verifyRecords(h.app.db).ok); assert.equal(h.one('SELECT count(*) n FROM people WHERE email IS NOT NULL AND email NOT LIKE \'%@example.com\'').n, 0); }
});
test('one company, two regions, three homes, and nobody shared but the company\'s own people', () => {
  const org = Object.values(H).map((h) => { const o = h.C.organisation(); return [o.provider.code, o.region.code, o.branch.code]; });
  assert.deepEqual(org, [['PAULS-CARE', 'TEST-NORTH', 'PAULS-HOME'], ['PAULS-CARE', 'TEST-NORTH', 'PENNY-LARCH'], ['PAULS-CARE', 'TEST-SOUTH', 'LITTLE-QUAY']]);
  const count = (sql) => { const n = new Map(); for (const [k, h] of Object.entries(H)) for (const r of h.all(sql)) n.set(r.n, [...(n.get(r.n) ?? []), k]); return Object.fromEntries([...n].filter(([, v]) => v.length > 1)); };
  assert.deepEqual(count('SELECT display_name n FROM users'), { 'Helen Ainsworth': ['paul', 'penny', 'quay'], 'Gillian Frost': ['paul', 'penny', 'quay'], 'Imogen Hartley': ['paul', 'penny', 'quay'], 'Morgan Ellery': ['paul', 'penny', 'quay'], 'Rowena Sharpe': ['paul', 'penny'] });
  assert.deepEqual(count('SELECT full_name n FROM v_care_residents'), { 'Cerys Hallam': ['penny', 'quay'] }, 'only the one who moved');
  assert.deepEqual(count('SELECT nhs_number n FROM residents WHERE nhs_number IS NOT NULL'), {}); assert.deepEqual(count('SELECT id n FROM residents'), {});
});
test('being signed in to one home opens nothing in another', async () => {
  const cookies = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const first = await fetch(`${H.penny.base}/signin`); const pre = /name="pre" value="([^"]+)"/.exec(await first.text())[1];
  const into = await fetch(`${H.penny.base}/dev-signin`, { method: 'POST', redirect: 'manual', headers: { cookie: cookies(first), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ pre, user_id: H.penny.user('Tobias Renwick') }) });
  const session = cookies(into); assert.match(session, /paul_sid/); assert.equal((await fetch(`${H.penny.base}/care`, { headers: { cookie: session } })).status, 200);
  const there = `/care/residents/${H.quay.resident('Olive Merrin').resident_id}`;
  for (const path of ['/care', there]) { const r = await fetch(`${H.quay.base}${path}`, { redirect: 'manual', headers: { cookie: session } }); assert.ok(r.status !== 200 && !/Olive|Merrin/.test(await r.text()), path); }
  const me = await signIn(H.penny.base, H.penny.user('Tobias Renwick')); assert.equal((await me.open(there)).status, 404, 'an address from another home is not found here');
});
test('head office asks all three; each manager answers only their own, and no resident is named to it', async () => {
  for (const k of Object.keys(H)) {
    const io = await signIn(H[k].base, H[k].user('Imogen Hartley')); const asked = await io.fill('/care/reports', '/care/reports', { title: 'Staff training', question: 'How many staff have done fire training this year?', purpose: 'Comparing the three homes', due_on: '2026-12-18' }); assert.match(asked.flash, /has a task to answer/);
    const q = H[k].one("SELECT id FROM report_requests WHERE title = 'Staff training'").id; const boss = await signIn(H[k].base, H[k].user(MANAGER[k]));
    assert.equal((await boss.fill(`/care/reports/${q}`, `/care/reports/${q}/answer`, { answer: `All but two, at ${k}.`, names: 'no', checked: 'on' })).flash, 'Sent to head office.');
    const words = [(await io.open('/care/reports')).words, (await io.open(`/care/reports/${q}`)).words].join(' '); assert.match(words, new RegExp(`All but two, at ${k}`));
    for (const r of H[k].all('SELECT full_name n FROM v_care_residents')) assert.ok(!words.includes(r.n), r.n);
    for (const p of [`/care/residents/${H[k].one('SELECT id FROM residents LIMIT 1').id}`, '/care/incidents', '/care/incidents/new', '/care/reports/home/falls', '/care/admissions']) assert.equal((await io.open(p)).status, 404, `${k} ${p}`);
  }
});
test('a regional manager has an account only in the homes of their region', () => {
  const has = (n) => Object.entries(H).filter(([, h]) => h.one('SELECT 1 x FROM users WHERE display_name = ?', n)).map(([k]) => k);
  assert.deepEqual([has('Rowena Sharpe'), has('Callum Frayne')], [['paul', 'penny'], ['quay']]);
  assert.deepEqual(Object.keys(H).map((k) => H[k].C.holder('regional_manager').holder_name), ['Rowena Sharpe', 'Rowena Sharpe', 'Callum Frayne']);
});
test('the joined totals are what the three records say', () => {
  const r = joinTotals(Object.keys(H).map(fileOf)); assert.deepEqual([r.problems, r.homes, r.behind], [[], ['LITTLE-QUAY', 'PAULS-HOME', 'PENNY-LARCH'], []]);
  const sum = (m, month = '2026-12', by = () => true) => r.rows.filter((x) => x.measure === m && x.month === month && by(x)).reduce((n, x) => n + Number(x.value), 0);
  const count = (sql) => Object.values(H).reduce((n, h) => n + h.one(sql).n, 0);
  assert.equal(sum('living_here'), count("SELECT count(*) n FROM residents WHERE status IN ('resident', 'in_hospital')")); assert.equal(sum('living_here'), 74); assert.equal(sum('rooms'), 82);
  assert.equal(sum('living_here', '2026-12', (x) => x.region === 'North'), 65); assert.equal(sum('living_here', '2026-12', (x) => x.region === 'South'), 9);
  assert.equal(sum('died', '2026-11') + sum('died'), count("SELECT count(*) n FROM stays WHERE end_reason = 'deceased'"));
  assert.deepEqual(['PAULS-HOME', 'PENNY-LARCH', 'LITTLE-QUAY'].map((c) => sum('reviews_late', '2026-12', (x) => x.home_code === c)), Object.values(H).map((h) => h.one("SELECT count(*) n FROM v_care_reviews_due WHERE due_on < '2026-12-12'").n)); assert.equal(sum('reviews_late', '2026-12', (x) => x.home_code === 'PENNY-LARCH'), 6);
  const text = readFileSync(join(dir, 'penny', 'home_totals.csv'), 'utf8'); for (const h of Object.values(H)) for (const p of h.all('SELECT full_name n FROM people')) assert.ok(!text.includes(p.n), p.n);
});
test('falls and incidents are counted; safeguarding concerns and complaints are not there at all', () => {
  const of = (k) => Object.fromEntries(H[k].C.totals(U(k, 'Imogen Hartley')).filter((t) => /^2026-1[12]$/.test(t.month)).map((t) => [`${t.month.slice(5)} ${t.measure}`, t.value]));
  const seen = (k) => ['11 falls', '11 falls_hurt', '12 falls', '12 falls_hurt', '11 other_incidents', '12 other_incidents'].map((m) => of(k)[m]);
  assert.deepEqual(seen('penny'), [2, 1, 1, 1, 0, 0], 'the safeguarding concern on 2 December does not show'); assert.deepEqual(seen('quay'), [1, 0, 1, 0, 1, 0]);
  const added = ['falls', 'pressure_ulcers', 'other_incidents'].reduce((n, m) => n + of('paul')[`11 ${m}`] + of('paul')[`12 ${m}`], 0);
  assert.equal(added, H.paul.one("SELECT count(*) n FROM incidents WHERE kind NOT IN ('safeguarding', 'complaint') AND outcome IS NOT 'error'").n); assert.ok(H.paul.one("SELECT count(*) n FROM incidents WHERE kind IN ('safeguarding', 'complaint')").n >= 3);
  for (const h of Object.values(H)) assert.ok(!Object.keys(h.C.MEASURES).some((m) => /safeguard|complaint/.test(m)));
});
test('the two files of the smaller homes, as Paul wrote them, say the same', async () => {
  for (const k of ['penny', 'quay']) { await H[k].app.projector.idle(); H[k].app.projector.run({ full: true }); }
  const written = ['penny', 'quay'].map((k) => { const f = join(dir, `written-${k}.csv`); cpSync(join(H[k].ws, 'exports', 'group', 'home_totals.csv'), f); return f; });
  const plain = (r) => r.rows.map((x) => [x.home_code, x.month, x.measure, Number(x.value)]); assert.deepEqual(plain(joinTotals(written)), plain(joinTotals([fileOf('penny'), fileOf('quay')])));
});
test('someone who moves between homes leaves one and arrives in the other, and is counted once', () => {
  const [here, there] = [H.quay.resident('Cerys Hallam'), H.penny.resident('Cerys Hallam')]; assert.deepEqual([here.status, there.status, there.room], ['discharged', 'resident', 'Room 10']); assert.equal(here.date_of_birth, there.date_of_birth);
  assert.equal(here.allergies, there.allergies, 'typed again by hand: nothing in Paul compares the two');
  assert.equal(facts(H.quay.C.fixedReport(U('quay', MANAGER.quay), 'moves', { from: '2026-12-01', to: '2026-12-12' })).Left, 1); assert.equal(facts(H.penny.C.fixedReport(U('penny', MANAGER.penny), 'moves', { from: '2026-12-01', to: '2026-12-12' }))['Moved in'], 1);
});
test('a home with no nurses works: the manager gets the tasks, and named people approve plans', () => {
  const h = H.quay; assert.equal(h.one("SELECT count(*) n FROM users WHERE role = 'nurse'").n, 0);
  assert.equal(h.one("SELECT u.display_name n FROM tasks t JOIN users u ON u.id = t.assigned_to WHERE t.title LIKE 'Check care plans after hospital%'").n, 'Delphine Oakes');
  assert.equal(h.one("SELECT count(*) n FROM care_plan_versions WHERE status = 'approved'").n, 90); assert.throws(() => h.C.approvePlan(U('quay', 'Zofia Brandt'), 'cpv_x'), /.+/);
  const p = H.penny; assert.equal(p.one("SELECT u.display_name n FROM tasks t JOIN users u ON u.id = t.assigned_to WHERE t.title LIKE 'Prepare the admission pack%'").n, 'Tobias Renwick', 'the registered manager, not the deputy');
});
test('each home\'s own reports tell its own story', () => {
  const r = (k, key, q = { from: '2026-11-01', to: '2026-12-12' }) => H[k].C.fixedReport(U(k, MANAGER[k]), key, q); const rows = (x, key) => x.tables.find((t) => t.key === key).rows.map((y) => y.cells);
  assert.deepEqual(rows(r('penny', 'falls'), 'again').map((c) => [c[0], c[2]]), [['Percival Stoat', 3]]); assert.deepEqual(rows(r('penny', 'falls'), 'times').map((c) => c[1]), [3, 0, 0, 0]);
  assert.deepEqual(rows(r('penny', 'dols', {}), 'refused').map((c) => c[0]), ['Clarence Obi']); assert.equal(facts(r('penny', 'safeguarding')).Open ?? facts(r('penny', 'safeguarding'))['Open now, whatever the date'], 1);
  assert.deepEqual(rows(r('quay', 'notify'), 'waiting').map((c) => [c[0], c[3]]), [['Incident 1: Medicine error', 17]]);
});
test('a report built once gives each home its own answer, and one still waits in Paul\'s Home', () => {
  const got = (k, key) => { const u = U(k, MANAGER[k]); const r = H[k].C.reportsInUse(u).find((x) => x.report_key === key); return r && H[k].C.ownReport(u, r.id, { from: '2026-11-14', to: '2026-12-12' }); };
  const n = (key) => Object.keys(H).map((k) => got(k, key)?.facts[0][1]); assert.deepEqual(n('falls-after-hospital'), [0, 0, 1]); assert.deepEqual(n('open-incidents'), [1, 0, 1]); assert.deepEqual(n('days-without-notes'), [undefined, 0, 1]);
  assert.deepEqual(got('quay', 'days-without-notes').tables[0].rows.map((x) => x.cells), [['Wallace Tremaine', 'Lantern', 1, '2026-12-06', '2026-12-06']], 'days before the record began are not gaps'); assert.equal(got('quay', 'falls-after-hospital').tables[0].rows[0].cells[0], 'Sidney Cope');
  assert.equal(H.paul.C.reportStep(U('paul', 'Fatima Iqbal'), H.paul.C.reportVersions(U('paul', 'Fatima Iqbal'))[0]), 'figures');
  for (const h of Object.values(H)) for (const r of h.all("SELECT * FROM report_versions WHERE status = 'approved'")) assert.equal(new Set([r.written_by, r.safe_by, r.figures_by]).size, 3);
});
test('a late file is noticed, and a home that changes region keeps its past', () => {
  const late = join(dir, 'late.csv'); writeFileSync(late, readFileSync(fileOf('quay'), 'utf8').split('\r\n').filter((l) => !l.includes(',2026-12,')).join('\r\n'));
  assert.deepEqual(joinTotals([fileOf('paul'), fileOf('penny'), late]).behind, ['LITTLE-QUAY']);
  const h = H.quay; const o = h.C.organisation(); h.t.now = Date.parse('2027-02-05T10:00:00Z');
  h.app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => {
    const north = tx.insert('org_units', { id: h.app.domain.kit.newId('org'), unit_kind: 'region', code: 'TEST-NORTH', name: 'North' }).id; tx.insert('org_unit_parents', { org_unit_id: north, parent_id: o.provider.id, from_date: '2027-01-01' });
    tx.update('org_unit_parents', { org_unit_id: o.branch.id, from_date: '2026-11-16' }, { to_date: '2026-12-31' }); tx.insert('org_unit_parents', { org_unit_id: o.branch.id, parent_id: north, from_date: '2027-01-01' });
  });
  assert.deepEqual([...new Set(h.C.totals(U('quay', 'Imogen Hartley')).map((t) => `${t.month} ${t.region}`))], ['2026-11 South', '2026-12 South', '2027-01 North', '2027-02 North']);
});
