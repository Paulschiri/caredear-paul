// SPDX-License-Identifier: AGPL-3.0-or-later
// Reports a home makes for itself: two approvals by people who did not write it, nothing run before the first, and
// nothing shown before the second. And the same report over plain files, with no care record beneath it.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { LAYOUT } from '../module/reporting/layout.mjs';
import { problems, run, runCases, SECONDS } from '../module/reporting/run.mjs';
import { fromFiles } from '../tools/lib/from-files.mjs';
import { ROOT } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { smallHome } from './home.mjs';

let h; let C; let U; let ada;
const file = (k) => readFileSync(join(ROOT, 'reports', `${k}.json`), 'utf8'); const def = (k, f = (x) => x) => { const d = JSON.parse(file(k)); return f(d) ?? d; };
const v = (id) => String(h.ver('report_versions', id));
const hand = (who, d, f = {}) => C.submitReport(U(who), { definition: typeof d === 'string' ? d : JSON.stringify(d), why: 'Needed', made_up: 'on', ...f });
const safe = (who, id) => C.approveSafe(U(who), id, { checked: 'on', version: v(id) }); const right = (who, id) => C.approveFigures(U(who), id, { checked: 'on', counted: 'Counted by hand: the same.', version: v(id) });
const P = { from: '2026-12-01', to: '2026-12-01' };
before(async () => { h = await smallHome({ serve: true, extra: 'ai: { enabled: true }\n' }); ({ C, U } = h); ada = h.admit('Ada First', 1); C.reportIncident(U('manager'), { kind: 'fall', resident_id: h.one('SELECT resident_id r FROM v_care_admissions WHERE admission_id = ?', ada.id).r, harm: 'none', place: 'lounge', what_happened: 'Slid off a chair.', seen: 'yes', head: 'no' }); });
after(() => h.close());

test('the three reports in the box are sound, and every table in the layout can be filled', () => {
  for (const k of ['falls-after-hospital', 'open-incidents', 'days-without-notes']) { assert.deepEqual(problems(def(k)), [], k); assert.ok(runCases(def(k)).every((c) => c.ok), k); }
  const rows = C.reportRows({ uses: Object.keys(LAYOUT) }); for (const [t, list] of Object.entries(rows)) for (const r of list) assert.deepEqual(Object.keys(r).filter((c) => !Object.hasOwn(LAYOUT[t].cols, c)), [], t);
});
test('a report that is wrong, vague or reaches too far is refused before anyone is asked', () => {
  const no = (change, why) => assert.throws(() => hand('deputy', def('open-incidents', change)), why);
  no((d) => { d.cases[0].expect.facts['Open, all'] = 3; }, /made-up cases wrong.*should be 3 but came out as 2/); no((d) => { d.cases.pop(); }, /at least two/); no((d) => { delete d.meaning; }, /meaning is missing/);
  no((d) => { d.facts[0].sql = "SELECT count(*) FROM incidents WHERE closed_at < 'now'"; }, /clock or chance/); no((d) => { d.tables[0].sql = 'SELECT 1, 2, 3, 4, 5'; }, /ORDER BY/); no((d) => { d.facts[0].sql = 'DELETE FROM incidents'; }, /SELECT or WITH/);
  no((d) => { d.uses.push('users'); }, /no table called users/); no((d) => { d.facts[0].sql = 'SELECT count(*) FROM notes'; }, /no such table: notes/); no((d) => { d.facts[0].sql = 'SELECT 1) SELECT 1; ATTACH \'x.db\' AS x; --'; }, /does not work|wrong/);
  no((d) => { d.shell = 'x'; }, /not a part/); assert.throws(() => hand('deputy', 'not json'), /cannot be read/);
  assert.throws(() => hand('deputy', file('open-incidents'), { made_up: undefined }), /made-up people/); assert.throws(() => hand('nurse', file('open-incidents')), /Not found/); assert.throws(() => hand('quality', file('open-incidents')), /Not found/);
  assert.equal(h.one('SELECT count(*) n FROM report_versions').n, 0);
});
test('a query that never ends is stopped, and Paul carries on', () => {
  const d = def('open-incidents'); d.facts[0].sql = 'WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM x) SELECT max(n) FROM x'; const t = Date.now();
  assert.throws(() => run(d, {}, { from: '2026-12-01', to: '2026-12-01', today: '2026-12-01' }), /longer than/); assert.ok(Date.now() - t < SECONDS * 1000 + 3000);
});
test('two people who did not write it approve it, in order, and only then is it there', () => {
  const id = hand('deputy', file('open-incidents'), { ai: 'on' }); assert.match(h.one('SELECT title t FROM tasks WHERE assigned_to = \'usr_it\' AND done_at IS NULL').t, /safe to run/);
  assert.equal(C.reportsInUse(U('manager')).length, 0); assert.throws(() => C.tryReport(U('manager'), id, P), /Not found/, 'nothing runs over the record before the IT check');
  assert.throws(() => right('manager', id), /IT has to check it first/); for (const w of ['deputy', 'manager', 'owner']) assert.throws(() => safe(w, id), /someone else|Only the person responsible for IT/, w);
  assert.throws(() => C.approveSafe(U('it'), id, { version: v(id) }), /tick the box/); safe('it', id);
  assert.throws(() => C.tryReport(U('it'), id, P), /Not found/, 'whoever is responsible for IT never sees the figures'); assert.throws(() => C.tryReport(U('deputy'), id, P), /Not found/);
  assert.deepEqual(C.tryReport(U('manager'), id, P).facts, [['Open for more than 14 days', 0], ['Open, all', 1]]); assert.throws(() => C.ownReport(U('manager'), id, P), /Not found/);
  assert.throws(() => right('it', id), /first approval/); assert.throws(() => right('deputy', id), /You wrote this/); assert.throws(() => C.approveFigures(U('manager'), id, { checked: 'on', version: v(id) }), /counted by hand/); right('manager', id);
  const seen = JSON.stringify(h.all('SELECT count(*) n FROM audit_log')); const r = C.ownReport(U('deputy'), id, P); assert.equal(r.facts[1][1], 1); assert.deepEqual(C.ownReport(U('deputy'), id, P), r); assert.equal(JSON.stringify(h.all('SELECT count(*) n FROM audit_log')), seen, 'running one changes nothing');
  for (const w of ['it', 'quality', 'nurse', 'carer', 'admin']) { assert.equal(C.reportsInUse(U(w)).length, 0, w); assert.throws(() => C.ownReport(U(w), id, P), /Not found/, w); }
  assert.equal(h.one("SELECT count(*) n FROM tasks WHERE title LIKE 'Check%' AND done_at IS NULL").n, 0);
});
test('a change needs both approvals again, and the old version stays until then', () => {
  const old = C.reportsInUse(U('manager'))[0]; assert.throws(() => hand('deputy', file('open-incidents')), /Nothing in it has changed/);
  const id = hand('manager', def('open-incidents', (d) => { d.notes = ['Changed.']; })); assert.throws(() => hand('deputy', def('open-incidents', (d) => { d.notes = ['Another.']; })), /already waiting/);
  assert.equal(C.reportsInUse(U('manager'))[0].id, old.id); safe('it', id); assert.throws(() => right('manager', id), /You wrote this/); right('owner', id);
  assert.deepEqual(C.reportsInUse(U('manager')).map((r) => [r.id, r.version_no]), [[id, 2]]); assert.equal(C.reportVersion(U('manager'), old.id).status, 'replaced');
  C.retireReport(U('it'), id, { reason: 'Looks wrong', version: v(id) }); assert.equal(C.reportsInUse(U('manager')).length, 0, 'one person can stop it, and the old one does not come back');
});
test('the owner stands in where the person responsible for IT wrote it', () => {
  const id = hand('it', file('days-without-notes')); assert.throws(() => safe('it', id), /You wrote this/); assert.throws(() => safe('deputy', id), /Only the person/); safe('owner', id); assert.throws(() => right('owner', id), /first approval/); right('manager', id); assert.equal(C.reportsInUse(U('owner')).length, 1);
  const no = hand('deputy', file('falls-after-hospital')); assert.throws(() => C.turnDown(U('owner'), no, { reason: 'x', version: v(no) }), /Only whoever/); C.turnDown(U('it'), no, { reason: 'Reads more than it needs', version: v(no) }); assert.throws(() => safe('it', no), /already decided/);
});
test('the table itself refuses a short cut', () => {
  const put = (f) => h.app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => tx.insert('report_versions', { id: h.app.domain.kit.newId('rpv'), report_key: 'x-y', version_no: 1, title: 'x', definition_json: '{}', why: 'x', written_by: 'usr_deputy', ...f }));
  const at = '2026-12-01T09:00:00.000Z'; assert.throws(() => put({ status: 'approved' }), /CHECK/); assert.throws(() => put({ safe_by: 'usr_deputy', safe_at: at }), /CHECK/);
  assert.throws(() => put({ status: 'approved', safe_by: 'usr_it', safe_at: at, figures_by: 'usr_it', figures_at: at }), /CHECK/); assert.throws(() => put({ status: 'approved', safe_by: 'usr_it', safe_at: at }), /CHECK/);
  const used = C.reportsInUse(U('owner'))[0].id; assert.throws(() => h.db.exec(`UPDATE report_versions SET definition_json = '{}' WHERE id = '${used}'`), /new version/); assert.throws(() => h.db.exec(`DELETE FROM report_versions WHERE id = '${used}'`), /never deleted/);
});
test('AI needs two keys: IT says for what, the registered manager says who', () => {
  const ai = h.app.aiAccess; ai.allow(U('manager'), { user_id: 'usr_nurse', level: 'read', reason: 'Reviews', days: '5' }); assert.equal(ai.level(U('nurse')), 'read');
  const set = (who, use, state) => C.setAiUse(U(who), { use, state, reason: 'Trial over' }); for (const w of ['manager', 'owner']) assert.throws(() => set(w, 'records', 'off'), /Only the person responsible for IT/); set('it', 'records', 'off');
  for (const w of ['manager', 'nurse', 'owner', 'it']) assert.equal(ai.level(U(w)), null, w); assert.throws(() => ai.allow(U('manager'), { user_id: 'usr_nurse', level: 'read', reason: 'x', days: '5' }), /Not found/);
  set('it', 'records', 'on'); assert.equal(ai.level(U('nurse')), 'read'); assert.equal(ai.level(U('it')), null, 'they decide the use, and have none of it');
  set('it', 'reports', 'off'); assert.throws(() => hand('deputy', def('falls-after-hospital', (d) => { d.notes = []; }), { ai: 'on' }), /has not switched on AI/); assert.throws(() => h.db.exec('UPDATE ai_use_decisions SET is_on = 1'), /new row/);
  assert.throws(() => C.namePost(U('owner'), { post: 'it_lead', user_id: 'usr_manager' }), /two people/); assert.throws(() => C.namePost(U('owner'), { post: 'it_lead', user_id: 'usr_nurse' }), /not one for IT/);
  C.namePost(U('owner'), { post: 'it_lead', user_id: 'usr_deputy' }); assert.throws(() => C.namePost(U('owner'), { post: 'registered_manager', user_id: 'usr_deputy' }), /two people/); C.namePost(U('owner'), { post: 'it_lead', user_id: 'usr_it' });
});
test('on the pages: IT sees no resident, and the whole way through works', async () => {
  const S = '/care/configuration'; const dep = await signIn(h.base, 'usr_deputy'); const it = await signIn(h.base, 'usr_it'); const boss = await signIn(h.base, 'usr_manager');
  const front = await it.open('/care'); assert.match(front.words, /Reports and AI set-up/); assert.ok(!front.words.includes('Ada First'));
  for (const p of ['/care/reports', '/care/incidents', '/care/admissions', '/care/reviews', '/clients', `/care/residents/${h.one('SELECT id FROM residents').id}`]) assert.equal((await it.open(p)).status, 404, p);
  const sent = await dep.fill(S, S, { definition: file('open-incidents').replace('"Every week"', '"Every day"'), why: 'Again', made_up: 'on' }); assert.match(sent.flash ?? sent.problem, /came out right/); const id = h.one("SELECT id FROM report_versions WHERE status = 'submitted'").id; const here = `${S}/${id}`;
  assert.match((await it.open(here)).words, /Exactly what it does/); assert.equal((await it.open(`${here}/try`)).status, 404); assert.match((await it.fill(here, `${here}/safe`, { checked: 'on' })).flash, /Checked/);
  const trial = await boss.open(`${here}/try?from=2026-12-01&to=2026-12-01`); assert.match(trial.words, /Not approved yet/); assert.equal((await boss.open(`/care/reports/own/${id}`)).status, 404);
  assert.match((await boss.fill(here, `${here}/figures`, { checked: 'on', counted: 'One open.' })).flash, /In use/); assert.match((await boss.open('/care/reports')).words, /home's own reports.*Incidents left open/);
  const page = await boss.open(`/care/reports/own/${id}?from=2026-12-01&to=2026-12-01`); assert.match(page.words, /Fixed rules, no AI.*approved by Test it and Test manager/); assert.match((await boss.open(`/care/reports/own/${id}/file?table=open&from=2026-12-01&to=2026-12-01`)).html, /^\uFEFF?Incident,Kind/);
});
test('the same report over plain files, with no care record beneath it, gives the same answer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'caredear-files-'));
  try {
    const d = def('open-incidents'); const rows = C.reportRows(d); const q = (x) => (x == null ? '' : `"${String(x).replaceAll('"', '""')}"`);
    for (const t of d.uses) writeFileSync(join(dir, `${t}.csv`), [Object.keys(LAYOUT[t].cols).join(','), ...rows[t].map((r) => Object.keys(LAYOUT[t].cols).map((c) => q(r[c])).join(','))].join('\r\n'));
    const p = { ...P, today: '2026-12-20' }; const out = run(d, fromFiles(d, dir), p); assert.deepEqual(out, run(d, rows, p)); assert.equal(out.facts[0][1], 1);
    const other = join(ROOT, 'reports', 'other-system'); const f = def('falls-after-hospital'); const r = run(f, fromFiles(f, other), { from: '2026-11-01', to: '2026-11-30', today: '2026-11-30' });
    assert.deepEqual([r.facts.map((x) => x[1]), r.tables[0].rows[0].cells[0]], [[1, 2, 1], 'Winnie Example']);
    // A word or a date it does not know stops it. It never turns into a quiet zero.
    const bad = join(dir, 'bad'); mkdirSync(bad); for (const n of ['map.json', 'residents.csv', 'hospital.csv', 'accidents.csv']) writeFileSync(join(bad, n), readFileSync(join(other, n), 'utf8').replace('Medication,08/11/2026', 'Choking,31/02/2026'));
    assert.throws(() => fromFiles(f, bad), /does not say what "Choking" means[\s\S]*not a date with a time/); assert.throws(() => fromFiles(def('days-without-notes'), other), /does not say where stays comes from/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
