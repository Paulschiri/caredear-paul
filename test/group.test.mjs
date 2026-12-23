// SPDX-License-Identifier: AGPL-3.0-or-later
// A home and its group: head office asks, the registered manager answers, and the totals add up and name nobody.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { joinTotals, toCsv } from '../tools/group-totals.mjs';
import { PAUL } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { smallHome } from './home.mjs';
import { sampleHome } from './sample-copy.mjs';

let h; let U; let C;
before(async () => { h = await smallHome({ serve: true, extra: 'ai: { enabled: true }\n' }); ({ U, C } = h); });
after(() => h?.close());
const ASK = { title: 'Falls in November', question: 'How many falls were there?', purpose: 'Quality meeting', due_on: '2026-12-10' };

test('head office asks, and only the registered manager answers, once', async () => {
  const quality = await signIn(h.base, 'usr_quality');
  assert.match((await quality.open('/care')).words, /Head office does not open residents' records/, 'the first page is the reports');
  const asked = await quality.fill('/care/reports', '/care/reports', ASK); assert.match(asked.flash, /has a task to answer/, asked.problem);
  const r = h.one('SELECT * FROM report_requests'); const page = `/care/reports/${r.id}`;
  assert.equal(h.one("SELECT assigned_to a FROM tasks WHERE title LIKE 'Answer head office%' AND done_at IS NULL").a, 'usr_manager');
  for (const who of ['owner', 'deputy', 'quality']) assert.throws(() => C.answerReport(U(who), r.id, { answer: 'x', names: 'no', checked: 'on', version: '1' }), /Only the registered manager/, who);
  for (const who of ['nurse', 'carer', 'admin', 'finance']) assert.throws(() => C.request(U(who), r.id), /Not found/, who);
  assert.throws(() => C.askReport(U('manager'), ASK), /Only head office asks/);
  const manager = await signIn(h.base, 'usr_manager');
  assert.match((await manager.fill(page, `${page}/answer`, { answer: 'Two.', names: 'no' })).problem, /tick the box/);
  const sent = await manager.fill(page, `${page}/answer`, { answer: 'Two falls, neither with an injury.', names: 'no', ai: 'on', checked: 'on' }); assert.equal(sent.flash, 'Sent to head office.', sent.problem);
  assert.match((await quality.open(page)).words, /Two falls, neither with an injury\..*An AI assistant helped/);
  assert.equal(h.one("SELECT count(*) n FROM tasks WHERE title LIKE 'Answer head office%' AND done_at IS NULL").n, 0);
  assert.throws(() => C.answerReport(U('manager'), r.id, { answer: 'Three.', names: 'no', checked: 'on', version: '2' }), /already closed/);
});
test('the manager can say no, and head office can take a question back', () => {
  const a = C.askReport(U('quality'), ASK); assert.throws(() => C.declineReport(U('manager'), a, { version: '1' }), /reason is needed/i);
  C.declineReport(U('manager'), a, { reason: 'This would point to one person. Ask for the quarter instead.', version: '1' }); assert.equal(h.one('SELECT status s FROM report_requests WHERE id = ?', a).s, 'declined');
  const b = C.askReport(U('quality'), ASK); assert.throws(() => C.withdrawReport(U('owner'), b, { version: '1' }), /person who asked/); C.withdrawReport(U('quality'), b, { version: '1' });
  assert.throws(() => C.askReport(U('quality'), { ...ASK, period_from: '2026-11-30', period_to: '2026-11-01' }), /before the first day/);
});
test('head office can never be given AI, and a new registered manager starts afresh', async () => {
  const ai = h.app.aiAccess;
  assert.throws(() => ai.allow(U('manager'), { user_id: 'usr_quality', level: 'read', reason: 'x', days: '5' }), /role may not use AI/);
  ai.allow(U('manager'), { user_id: 'usr_nurse', level: 'read', reason: 'Reviews', days: '5' }); assert.equal(ai.level(U('nurse')), 'read');
  assert.throws(() => C.namePost(U('manager'), { post: 'registered_manager', user_id: 'usr_deputy' }), /Only the owner/);
  assert.throws(() => C.namePost(U('owner'), { post: 'registered_manager', name: 'Someone' }), /needs an account/); assert.throws(() => C.namePost(U('owner'), { post: 'registered_manager', user_id: 'usr_nurse' }), /does not have a manager's account/);
  const owner = await signIn(h.base, 'usr_owner'); const done = await owner.fill('/care/safety', '/care/safety/posts', { post: 'registered_manager', user_id: 'usr_deputy' }); assert.equal(done.flash, 'Saved.', done.problem);
  assert.match((await owner.open('/care/safety')).words, /Test Care Ltd, which runs Test Home, is responsible/);
  assert.equal(ai.level(U('manager')), null); assert.equal(ai.level(U('nurse')), null, 'what the last manager allowed has stopped'); assert.equal(ai.level(U('deputy')), 'draft');
  assert.deepEqual(h.all("SELECT holder_name n, to_date IS NULL open FROM post_holders WHERE post = 'registered_manager' ORDER BY id DESC").map((x) => x.open).sort(), [0, 1]);
  C.namePost(U('owner'), { post: 'regional_manager', name: 'Ada Kerr' }); assert.equal(C.holder('regional_manager').holder_name, 'Ada Kerr');
  C.namePost(U('owner'), { post: 'registered_manager', user_id: 'usr_manager' });
});
test('the totals add up against a month worked by hand', () => {
  const at = (iso) => { h.t.now = Date.parse(iso); };
  at('2026-12-02T10:00:00Z'); const a = h.admit('Ada First', 1); at('2026-12-03T10:00:00Z'); const b = h.admit('Ben Second', 21);
  at('2026-12-07T10:00:00Z'); const v = (x) => h.one('SELECT resident_id r FROM v_care_admissions WHERE admission_id = ?', x.id).r;
  C.moveRoom(U('manager'), v(a), { room_asset_id: 'ast_2' }); C.addNote(U('nurse'), v(a), { text: 'Settled well.' });
  const c = h.enquire({ name: 'Cal Third' }); C.decline(U('manager'), c.id, { whose: 'home', reason: 'Needs more nursing than we give', version: String(h.ver('work_items', c.id)) });
  at('2026-12-12T10:00:00Z');
  const x = Object.fromEntries(C.totals(U('quality')).map((t) => [t.measure, t.value]));
  assert.deepEqual([x.rooms, x.living_here, x.moved_in, x.left, x.died, x.enquiries, x.home_said_no, x.daily_notes, x.bed_days], [6, 2, 2, 0, 0, 3, 1, 1, 19], 'a room move is not a move in; 10 days and 9 days');
  assert.ok(C.totals(U('quality')).every((t) => t.whole_month === 0 && t.region === 'North' && t.company === 'Test Care Ltd' && t.home_code === 'TEST-HOME'));
  at('2027-01-05T10:00:00Z'); assert.deepEqual([...new Set(C.totals(U('quality')).map((t) => `${t.month} ${t.whole_month}`))], ['2026-12 1', '2027-01 0']);
  // A home that changes region keeps its old region in the old months.
  h.app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => {
    tx.insert('org_units', { id: 'org_south', unit_kind: 'region', code: 'SOUTH', name: 'South' }); tx.insert('org_unit_parents', { org_unit_id: 'org_south', parent_id: 'org_co', from_date: '2027-01-03' });
    tx.update('org_unit_parents', { org_unit_id: 'org_home', from_date: '2026-11-01' }, { to_date: '2027-01-02' }); tx.insert('org_unit_parents', { org_unit_id: 'org_home', parent_id: 'org_south', from_date: '2027-01-03' });
  });
  assert.deepEqual([...new Set(C.totals(U('quality')).map((t) => `${t.month} ${t.region}`))], ['2026-12 North', '2027-01 South']);
});
test('a second home in the same record is refused at the start', async () => {
  const g = await smallHome();
  g.app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => tx.insert('org_units', { id: 'org_two', unit_kind: 'branch', code: 'TWO', name: 'Second Home' }));
  await g.app.close();
  try { const r = spawnSync(process.execPath, ['--no-warnings', join(PAUL, 'server', 'main.mjs'), g.dir, '--port', '0'], { encoding: 'utf8', timeout: 20_000 }); assert.notEqual(r.status, 0); assert.match(r.stderr, /more than one home/); } finally { rmSync(g.root, { recursive: true, force: true, maxRetries: 5 }); }
});
test('the file for head office holds no name, number or id, and several homes go into one', async () => {
  const s = await sampleHome({ workers: true, workspace: false }); const dir = mkdtempSync(join(tmpdir(), 'caredear-group-'));
  try {
    await s.app.projector.idle(); s.app.projector.run({ full: true });
    const text = readFileSync(join(s.ws, 'exports', 'group', 'home_totals.csv'), 'utf8');
    assert.doesNotMatch(text, /\b[a-z]{3}_[0-9A-Z]{20,}/); for (const r of s.all('SELECT full_name n FROM people')) assert.ok(!text.includes(r.n), r.n);
    const now = (m) => Number(new RegExp(`2026-12,${m},([\\d.]+)`).exec(text)[1]);
    assert.equal(now('living_here'), s.one("SELECT count(*) n FROM residents WHERE status IN ('resident', 'in_hospital')").n); assert.equal(now('rooms'), 50); assert.equal(now('reviews_late'), s.one("SELECT count(*) n FROM v_care_reviews_due WHERE due_on < '2026-12-12'").n);
    const write = (n, t) => { mkdirSync(join(dir, n), { recursive: true }); writeFileSync(join(dir, n, 'home_totals.csv'), t); return join(dir, n, 'home_totals.csv'); };
    const two = [write('a', text), write('b', text.replaceAll('PAULS-HOME', 'ELM-LODGE').replace(/^ELM-LODGE.*2026-12.*\r\n/gm, ''))];
    const r = joinTotals(two); assert.deepEqual([r.homes, r.problems, r.newest, r.behind], [['ELM-LODGE', 'PAULS-HOME'], [], '2026-12', ['ELM-LODGE']]); assert.equal(toCsv(r.rows).split('\r\n').length, r.rows.length + 2);
    assert.match(joinTotals([two[0], write('c', text)]).problems[0], /there twice/); assert.match(joinTotals([two[0], write('d', text.replaceAll('PAULS-HOME', 'X1').replaceAll('Care Ltd', 'Other Ltd'))]).problems[0], /different companies/);
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});
