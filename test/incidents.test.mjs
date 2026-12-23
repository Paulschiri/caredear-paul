// SPDX-License-Identifier: AGPL-3.0-or-later
// Incidents, safeguarding concerns and complaints: who may do what, what cannot be changed or skipped, and what AI never sees.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fromPaul } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { smallHome } from './home.mjs';

const { verifyRecords } = await fromPaul('core/index.mjs');
let h; let U; let C; let ada; let ben;
const at = (iso) => { h.t.now = Date.parse(iso); };
const inc = (id) => h.one('SELECT * FROM v_care_incidents WHERE id = ?', id); const v = (id) => String(h.ver('incidents', id));
const fall = (f = {}) => ({ kind: 'fall', resident_id: ada, harm: 'none', what_happened: 'Slid off the chair.', place: 'lounge', seen: 'yes', head: 'no', ...f });
const task = (n) => h.all('SELECT * FROM tasks WHERE title LIKE ? AND done_at IS NULL', `Incident ${n}:%`);
const no = (id) => C.decideSafeguarding(U('manager'), id, { safeguarding: 'no', why: 'Plan was followed.', version: v(id) });
before(async () => {
  h = await smallHome({ serve: true }); ({ U, C } = h);
  at('2026-12-02T10:00:00Z'); ada = h.admit('Ada First', 1).resident; ben = h.admit('Ben Second', 21).resident; at('2026-12-10T10:00:00Z');
});
after(() => h?.close());

test('a carer reports a fall: the manager gets a task, and the daily record says no more than that it happened', () => {
  const { id, number } = C.reportIncident(U('carer'), fall());
  assert.equal(number, 1); assert.equal(inc(id).unit, 'Oak'); assert.equal(inc(id).safeguarding, null);
  assert.deepEqual(task(1).map((t) => [t.assigned_to, t.client_id, t.due_at]), [['usr_manager', null, '2026-12-11T17:00:00.000Z']]); assert.doesNotMatch(task(1)[0].title, /Ada|Fall|chair/);
  const e = h.one("SELECT * FROM v_care_entries WHERE resident_id = ? AND kind = 'incident'", ada); assert.equal(e.note_text, 'Fall. No harm seen. See incident 1.');
  assert.throws(() => C.addToIncident(U('carer'), id, { text: 'x' }), /not add to it/); assert.throws(() => C.incident(U('carer2'), id), /Not found/, 'another unit');
  C.addToIncident(U('senior'), id, { text: 'Walking as usual at tea.' }); assert.equal(C.incidentEntries(id).length, 1);
});
test('what is missing is asked for, and the time must make sense', () => {
  for (const [f, why] of [[{ kind: 'zebra' }, /what kind/], [{ harm: '' }, /how badly/], [{ seen: '' }, /whether anyone saw/], [{ what_happened: ' ' }, /What happened/], [{ date: '2027-01-01' }, /not come yet/], [{ date: '2026-08-01' }, /90 days/]]) assert.throws(() => C.reportIncident(U('senior'), fall(f)), why);
  assert.throws(() => C.reportIncident(U('senior'), { kind: 'pressure_ulcer', harm: 'minor', resident_id: ada, what_happened: 'Red skin', category: '2', body_site: 'heel' }), /began here/);
  assert.throws(() => C.reportIncident(U('senior'), { kind: 'complaint', what_happened: 'Cold soup' }), /Who complained/);
  assert.throws(() => C.reportIncident(U('carer'), fall({ resident_id: ben })), /Not found/); assert.throws(() => C.reportIncident(U('quality'), fall()), /Not found/);
});
test('it cannot be closed until everything is decided, and staff do not decide it', () => {
  const { id, number } = C.reportIncident(U('senior'), fall({ harm: 'serious' })); assert.equal(task(number)[0].due_at, '2026-12-10T17:00:00.000Z', 'today when it is serious');
  assert.deepEqual(C.bodiesFor(inc(id)), ['family', 'council', 'cqc', 'hse']);
  const close = (who = 'manager', f = {}) => C.closeIncident(U(who), id, { outcome: 'done', learned: 'Chair swapped.', version: v(id), ...f });
  assert.throws(() => close('nurse'), /Only a manager/); assert.throws(() => close(), /safeguarding concern/);
  assert.throws(() => C.decideSafeguarding(U('senior'), id, { safeguarding: 'no', why: 'x', version: v(id) }), /Only a manager/); no(id); assert.throws(() => close(), /Family.*Council.*CQC/);
  C.tell(U('senior'), 'incident', id, { body: 'family', decision: 'told' }); assert.throws(() => C.tell(U('senior'), 'incident', id, { body: 'cqc', decision: 'told' }), /Only a manager/); assert.throws(() => C.tell(U('senior'), 'incident', id, { body: 'gp', decision: 'not_needed', reason: 'x' }), /Only a manager/);
  assert.throws(() => C.tell(U('manager'), 'incident', id, { body: 'cqc', decision: 'not_needed' }), /Why/); assert.throws(() => C.tell(U('manager'), 'incident', id, { body: 'cqc', decision: 'told', date: '2026-12-09' }), /before it happened/);
  for (const body of ['council', 'hse']) C.tell(U('manager'), 'incident', id, { body, decision: 'not_needed', reason: 'Not this time.' }); assert.equal(task(number).length, 1);
  C.tell(U('manager'), 'incident', id, { body: 'cqc', decision: 'told', reference: 'R1' }); assert.equal(task(number).length, 0, 'the task ends with the last decision');
  close(); assert.throws(() => close(), /already closed/); assert.throws(() => C.addToIncident(U('manager'), id, { text: 'x', harm: 'death', version: v(id) }), /closed/); C.addToIncident(U('manager'), id, { text: 'A late note.' });
});
test('a changed decision is a new row, and the last one counts', () => {
  const { id } = C.reportIncident(U('senior'), { kind: 'missing', resident_id: ada, harm: 'none', what_happened: 'Found in the garden after ten minutes.' });
  C.tell(U('manager'), 'incident', id, { body: 'cqc', decision: 'not_needed', reason: 'Ten minutes, in the garden.' }); at('2026-12-10T11:00:00Z'); C.tell(U('manager'), 'incident', id, { body: 'cqc', decision: 'told' });
  assert.deepEqual([C.notices('incident', id).map((n) => n.decision), C.noticeHistory('incident', id).length], [['told'], 2]);
});
test('a worry goes out of sight of the one who reported it, and is never taken back', async () => {
  const b = await signIn(h.base, 'usr_carer'); const n = h.one("SELECT count(*) n FROM care_entries WHERE kind = 'incident'").n;
  const p = await b.fill(`/care/incidents/new?resident=${ada}`, '/care/incidents/new', { kind: 'injury', harm: 'minor', what_happened: 'Finger marks on her arm.', worried: 'on' });
  assert.equal(p.path, '/care'); assert.match(p.words, /Sent to the manager/);
  const i = h.one('SELECT * FROM incidents ORDER BY number DESC LIMIT 1'); assert.equal(i.safeguarding, 1); assert.equal(i.resident_id, ada); assert.equal(h.one("SELECT count(*) n FROM care_entries WHERE kind = 'incident'").n, n, 'nothing in the daily record');
  assert.equal((await b.open(`/care/incidents/${i.id}`)).status, 404); assert.throws(() => C.incident(U('nurse'), i.id), /Not found/);
  assert.throws(() => C.decideSafeguarding(U('manager'), i.id, { safeguarding: 'no', why: 'x', version: v(i.id) }), /stays one/); assert.throws(() => C.closeIncident(U('manager'), i.id, { outcome: 'error', learned: 'x', version: v(i.id) }), /not a mistake/);
  assert.deepEqual(C.undecided(inc(i.id)), ['family', 'council', 'cqc', 'police']);
});
test('a senior can turn a settled fall into a concern: they lose sight of it and the manager is asked again', async () => {
  const { id, number } = C.reportIncident(U('senior'), fall()); no(id); C.tell(U('senior'), 'incident', id, { body: 'family', decision: 'told' }); assert.equal(task(number).length, 0);
  const b = await signIn(h.base, 'usr_senior'); const p = await b.fill(`/care/incidents/${id}`, `/care/incidents/${id}/safeguarding`, { why: 'She says she was pushed.' }, { name: 'raise' });
  assert.equal(p.path, '/care/incidents'); assert.equal((await b.open(`/care/incidents/${id}`)).status, 404); assert.equal(task(number).length, 1);
});
test('the database itself keeps the first report, the decisions and the numbers', () => {
  const { id } = C.reportIncident(U('senior'), fall()); const bad = (sql) => assert.throws(() => h.db.exec(sql), /./, sql); const s = h.one('SELECT id FROM incidents WHERE safeguarding = 1').id;
  bad(`UPDATE incidents SET what_happened = 'x' WHERE id = '${id}'`); bad(`UPDATE incidents SET occurred_at = '2026-01-01' WHERE id = '${id}'`); bad(`UPDATE incidents SET safeguarding = 0 WHERE id = '${s}'`); bad(`UPDATE incidents SET safeguarding = NULL WHERE id = '${s}'`);
  bad(`DELETE FROM incidents WHERE id = '${id}'`); bad('DELETE FROM incident_entries'); bad("UPDATE incident_entries SET body = 'x'"); bad('DELETE FROM care_notices'); bad("UPDATE care_notices SET decision = 'told'");
  assert.ok(verifyRecords(h.db).ok);
});
test('the AI view holds only what a manager has looked at and found not to be a concern', async () => {
  const seen = () => h.all('SELECT incident_id FROM v_ai_care_incidents').map((x) => x.incident_id);
  const { id } = C.reportIncident(U('senior'), fall()); assert.ok(!seen().includes(id), 'not looked at yet'); no(id); assert.ok(seen().includes(id)); C.decideSafeguarding(U('manager'), id, { safeguarding: 'yes', why: 'New facts.', version: v(id) }); assert.ok(!seen().includes(id));
  const c = C.reportIncident(U('admin'), { kind: 'complaint', resident_id: ada, from_whom: 'Her son', what_happened: 'Cold soup.' }).id; no(c); assert.ok(!seen().includes(c));
  const m = C.reportIncident(U('senior'), fall()).id; no(m); C.closeIncident(U('manager'), m, { outcome: 'error', learned: 'Entered twice.', version: v(m) }); assert.ok(!seen().includes(m));
  // No other view for AI reaches these tables, and no draft can write to them.
  const used = h.all("SELECT name, sql FROM sqlite_schema WHERE type = 'view' AND name LIKE 'v_ai_%'").filter((x) => /incidents|incident_entries|care_notices/.test(x.sql)).map((x) => x.name); assert.deepEqual(used, ['v_ai_care_incidents']);
  assert.ok(!h.app.proposals || !JSON.stringify(Object.keys(h.app.proposals.actions ?? {})).match(/incident|safeguard|notice|complaint/));
});
test('a death and a DoLS answer wait for a decision about the CQC; the timeline copies the words', async () => {
  C.recordDols(U('manager'), ben, { step: 'authorised', expires_on: '2027-06-01' }); at('2026-12-11T10:00:00Z'); C.leave(U('manager'), ben, { how: 'deceased', version: String(h.ver('residents', ben)) });
  const wait = C.waiting(U('manager')).filter((w) => w.subject !== 'incident'); assert.deepEqual(wait.map((w) => w.what), ['DoLS authorised', 'Death']); assert.deepEqual(C.waiting(U('nurse')), []);
  const b = await signIn(h.base, 'usr_manager'); const here = `/care/incidents/tell/${wait[1].id}`; await b.fill(here, here, { body: 'cqc', decision: 'told', reference: 'D-1' }); assert.deepEqual(C.waiting(U('manager')).filter((w) => w.subject === 'death'), []);
  const moves = C.fixedReport(U('manager'), 'moves', { from: '2026-12-11', to: '2026-12-11' }); assert.equal(moves.tables.find((t) => t.key === 'deaths').rows[0].cells.at(-1), 'told 11 December 2026');
  C.addNote(U('carer'), ada, { text: 'Ate all her lunch.' }); const i = h.one("SELECT id FROM incidents WHERE kind = 'injury'").id; const page = await b.open(`/care/incidents/${i}/timeline`);
  for (const w of [/Finger marks on her arm\./, /Ate all her lunch\./, /no AI/, /Not decided yet/]) assert.match(page.words, w); assert.equal((await b.open(`/care/incidents/${i}/timeline?from=2026-12-12&to=2026-12-01`)).status, 403);
  assert.throws(() => C.incidentPack(U('nurse'), h.one("SELECT id FROM incidents WHERE kind = 'fall' AND safeguarding IS 0").id), /Only a manager/);
});
test('the reports count what was reported, by hand', async () => {
  const g = await smallHome(); try {
    g.t.now = Date.parse('2026-12-02T00:00:00Z'); const a = g.admit('Ada First', 1).resident; const D = g.C; const u = g.U('manager'); const add = (f, who = 'manager') => D.reportIncident(g.U(who), f).id; const ver = (id) => String(g.ver('incidents', id));
    g.t.now = Date.parse('2026-12-12T00:00:00Z'); const f = (date, time, x = {}) => ({ kind: 'fall', resident_id: a, harm: 'none', what_happened: 'Fell.', seen: 'no', head: 'no', date, time, ...x });
    add(f('2026-12-03', '05:59')); add(f('2026-12-04', '06:00', { harm: 'serious', seen: 'yes' })); add(f('2026-12-05', '23:30', { resident_id: '' })); const wrong = add(f('2026-12-05', '12:00')); D.closeIncident(u, wrong, { outcome: 'error', learned: 'Twice.', version: ver(wrong) });
    add({ kind: 'pressure_ulcer', resident_id: a, harm: 'minor', what_happened: 'Sore heel.', category: '1', body_site: 'heel', began: 'before', date: '2026-12-06', time: '09:00' });
    const c = add({ kind: 'complaint', from_whom: 'A son', what_happened: 'Noise.', date: '2026-12-07', time: '09:00' }); D.decideSafeguarding(u, c, { safeguarding: 'no', why: 'Noise.', version: ver(c) }); D.closeIncident(u, c, { outcome: 'not_upheld', learned: 'Roadworks.', version: ver(c) });
    const s = add({ kind: 'safeguarding', resident_id: a, harm: 'minor', what_happened: 'A bruise.', date: '2026-12-08', time: '09:00' }); D.tell(u, 'incident', s, { body: 'council', decision: 'told', reference: 'X', date: '2026-12-09' });
    const get = (k) => { const r = D.fixedReport(u, k, { from: '2026-12-01', to: '2026-12-11' }); assert.equal(r.problem, null); return { f: r.facts.map((x) => x[1]), t: (key) => r.tables.find((t) => t.key === key).rows.map((x) => x.cells) }; };
    const falls = get('falls'); assert.deepEqual(falls.f, [3, 200, 1, 2, 0, 1, 0, 1, 1], 'two resident falls in ten days lived here is 200 in 1,000'); assert.deepEqual(falls.t('times').map((x) => x[1]), [1, 1, 0, 1]); assert.deepEqual(falls.t('units'), [['Not a resident', 1, 0, 0, 0], ['Oak', 2, 0, 1, 1], ['Willow', 0, 0, 0, 0]]);
    assert.deepEqual(falls.t('again').map((x) => [x[0], x[2], x[3]]), [['Ada First', 2, '2026-12-04']]);
    const comp = get('complaints'); assert.deepEqual(comp.f, [1, 0, 0, 1, 0, 5]); assert.deepEqual(comp.t('complaints')[0].slice(4), ['A son', 'not upheld', 5, 'Roadworks.']);
    const safe = get('safeguarding'); assert.deepEqual(safe.f, [1, 1, 0, 0, 0, 1]); assert.deepEqual(safe.t('concerns')[0].slice(6, 10), ['told 9 December 2026', 'not decided', 'not decided', 'open']);
    const log = get('notify'); assert.deepEqual(log.f.slice(1), [0, 0, 3, 1]); assert.ok(log.t('cqc').every((x) => x[3] === 'NOT DECIDED')); assert.equal(log.f[0], 5, 'what was settled or a mistake does not wait');
    assert.equal(D.fixedReports(g.U('nurse')).length, 0);
  } finally { await g.close(); }
});
