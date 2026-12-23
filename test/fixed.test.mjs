// SPDX-License-Identifier: AGPL-3.0-or-later
// The fixed reports, against figures worked out by hand, and who may open them.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { signIn } from './browse.mjs';
import { smallHome } from './home.mjs';
import { sampleHome } from './sample-copy.mjs';

let h; let U; let C; let ada; let ben; let cal;
const at = (iso) => { h.t.now = Date.parse(iso); };
const report = (key, q, who = 'manager') => C.fixedReport(U(who), key, q);
const facts = (r) => Object.fromEntries(r.facts);
const rows = (r, key) => r.tables.find((t) => t.key === key).rows.map((x) => x.cells);
const ver = (id) => String(h.ver('residents', id));
before(async () => {
  h = await smallHome({ serve: true }); ({ U, C } = h); // AI is off in this home
  at('2026-12-02T10:00:00Z'); ada = h.admit('Ada First', 1).resident;
  at('2026-12-03T10:00:00Z'); ben = h.admit('Ben Second', 21).resident;
  at('2026-12-04T10:00:00Z'); cal = h.admit('Cal Third', 2).resident;
});
after(() => h?.close());

test('DoLS: each person is in one group, by the last authorisation and what was applied for after it', () => {
  at('2026-12-10T10:00:00Z'); const step = (id, f) => C.recordDols(U('manager'), id, f);
  step(ada, { step: 'applied', date: '2026-12-05' });
  step(ben, { step: 'authorised', expires_on: '2027-02-01', date: '2026-12-08' });
  let r = report('dols'); let x = facts(r);
  assert.deepEqual([x['People living here'], x['Authorisation in force'], x['Applied for, no answer recorded'], x['Nothing recorded about DoLS']], [3, 1, 1, 1]);
  assert.deepEqual(rows(r, 'applied'), [['Ada First', 'Room 1', 'Oak', '2026-12-05', 5]]);
  assert.deepEqual(rows(r, 'in-force'), [['Ben Second', 'Room 21', 'Willow', '2026-12-08', '2027-02-01', 53, 'no', 'not decided']]);
  at('2026-12-21T10:00:00Z'); assert.equal(rows(report('dols'), 'soon')[0][5], 42, 'from 42 days before, as the reminder does');
  at('2027-02-01T20:00:00Z'); assert.equal(rows(report('dols'), 'soon')[0][5], 0, 'the last day still counts');
  step(ben, { step: 'applied' });
  at('2027-02-02T10:00:00Z'); r = report('dols'); x = facts(r);
  assert.deepEqual(rows(r, 'run-out')[0].slice(4), ['2027-02-01', -1, '2027-02-01', 'not decided'], 'applying does not renew it'); assert.equal(x['Authorisation in force'], 0);
  step(ben, { step: 'authorised', expires_on: '2027-08-01' }); assert.equal(rows(report('dols'), 'in-force')[0][6], 'no', 'the old application is settled');
  // A refusal is an answer: it leaves "applied for", and asking again brings the person back.
  step(ada, { step: 'refused' }); r = report('dols'); assert.deepEqual([rows(r, 'applied').length, rows(r, 'refused')], [0, [['Ada First', 'Room 1', 'Oak', '2027-02-02', 'not decided']]]);
  at('2027-02-03T10:00:00Z'); step(ada, { step: 'applied' }); r = report('dols'); assert.deepEqual([rows(r, 'applied').map((c) => c[0]), rows(r, 'refused')], [['Ada First'], []]);
  // A refused renewal does not end an authorisation that is still running.
  step(ben, { step: 'refused' }); assert.equal(rows(report('dols'), 'in-force')[0][0], 'Ben Second');
});

test('care: late, missing and not recorded are counted for people who live here', () => {
  at('2026-12-10T12:00:00Z'); let r = report('care'); let x = facts(r);
  assert.deepEqual([x['People living here'], x['Reviews and renewals late'], x['People without all the first care plans'], x['Allergies not recorded'], x['Resuscitation not recorded'], x['Consent to care not recorded as given']], [3, 0, 0, 0, 3, 3]);
  C.recordConsent(U('manager'), ada, { subject: 'care_and_treatment', decision: 'given', basis: 'resident' }); C.recordConsent(U('manager'), ben, { subject: 'care_and_treatment', decision: 'refused', basis: 'resident' });
  r = report('care'); assert.deepEqual(rows(r, 'consent').map((c) => [c[0], c[3]]), [['Cal Third', 'nothing'], ['Ben Second', 'refused']]);
  at('2026-12-31T12:00:00Z'); h.app.rules.run(); r = report('care'); x = facts(r);
  const late = rows(r, 'late').filter((c) => /review/i.test(c[3])); assert.deepEqual(late.map((c) => [c[0], c[4], c[5]]), [['Ada First', '2026-12-30', 1]], 'due 28 days after moving in');
  assert.equal(x['People with something late'], new Set(rows(r, 'late').map((c) => c[0])).size);
  const units = rows(r, 'units'); assert.equal(units.reduce((n, u) => n + u[1], 0), 3); assert.equal(units.reduce((n, u) => n + u[3], 0), x['Reviews and renewals late']);
});

test('moves: a room move is not a move in, and the start, the comings and the goings give the end', async () => {
  at('2027-01-08T10:00:00Z'); C.moveRoom(U('manager'), ada, { room_asset_id: 'ast_3' });
  at('2027-01-10T10:00:00Z'); C.toHospital(U('manager'), ben, { reason: 'Chest infection', hospital: 'Testbury General', version: ver(ben) });
  at('2027-01-12T10:00:00Z'); C.leave(U('manager'), ben, { how: 'deceased', version: ver(ben) });
  at('2027-01-31T23:30:00Z'); C.leave(U('manager'), cal, { how: 'discharged', version: ver(cal) });
  at('2027-02-03T10:00:00Z');
  const dec = report('moves', { from: '2026-11-15', to: '2026-12-31' }); assert.deepEqual(dec.facts.map((f) => f[1]), [0, 3, 0, 0, 3, 0, 0]); assert.match(dec.notes.join(' '), /began on/);
  const jan = report('moves'); assert.deepEqual([jan.period, jan.problem], [{ from: '2027-01-01', to: '2027-01-31' }, null], 'last month unless asked');
  assert.deepEqual(jan.facts.map((f) => f[1]), [3, 0, 1, 1, 1, 1, 1]);
  assert.deepEqual(rows(jan, 'deaths'), [['Ben Second', 'Room 21', 'Willow', '2027-01-12', 83, '2026-12-03', 'yes', 'yes', 'not decided']]);
  assert.deepEqual(rows(jan, 'left'), [['Cal Third', 'Room 2', 'Oak', '2027-01-31', 'Left the home', '2026-12-04']]);
  assert.deepEqual(rows(jan, 'hospital')[0].slice(3), ['2027-01-10', 'Testbury General', 'left or died 2027-01-12']);
  assert.deepEqual(report('moves', { from: '2027-01-11', to: '2027-01-11' }).facts.map((f) => f[1]), [3, 0, 0, 0, 3, 0, 1], 'in hospital all that day');
  assert.deepEqual(rows(report('moves', { from: '2027-01-11', to: '2027-01-11' }), 'hospital')[0][5], 'still away at the end');
  for (const [q, why] of [[{ from: '2027-01-05' }, /both/], [{ from: '2027-01-05', to: '2027-01-01' }, /before the first/], [{ from: '2027-01-05', to: '2027-03-01' }, /future/], [{ from: 'x', to: 'y' }, /not a date/]]) assert.throws(() => report('moves', q), why);
  // Summer time: a move at half past midnight in July belongs to July.
  at('2027-06-30T23:30:00Z'); C.leave(U('manager'), ada, { how: 'discharged', version: ver(ada) }); at('2027-07-02T10:00:00Z');
  assert.equal(facts(report('moves', { from: '2027-06-01', to: '2027-06-30' })).Left, 0); assert.equal(facts(report('moves', { from: '2027-07-01', to: '2027-07-01' })).Left, 1);
});

test('who may open them, by page and by file', async () => {
  const g = await sampleHome();
  try {
    const by = (role) => g.one("SELECT id FROM users WHERE role = ? AND status = 'active' AND ends_at IS NULL ORDER BY id LIMIT 1", role).id;
    const every = 'dols care moves beds notify safeguarding falls complaints'; const may = { owner: every, manager: every, nurse: '', senior: '', carer: '', admin: 'beds', finance: '', head_office: '' };
    for (const [role, list] of Object.entries(may)) {
      const b = await signIn(g.base, by(role)); const got = [];
      for (const [k, t] of [['dols', 'in-force'], ['care', 'late'], ['moves', 'deaths'], ['beds', 'units'], ['notify', 'cqc'], ['safeguarding', 'concerns'], ['falls', 'units'], ['complaints', 'complaints']]) {
        const page = await b.open(`/care/reports/home/${k}`); const file = await b.open(`/care/reports/home/${k}/file?table=${t}`); assert.equal(page.status, file.status, `${role} ${k}`); if (page.status === 200) got.push(k);
      }
      assert.equal(got.join(' '), list, role);
    }
    const m = await signIn(g.base, by('manager'));
    const page = await m.open('/care/reports/home/moves?from=2026-12-01&to=2026-12-12'); assert.match(page.words, /Edna Whitfield.*Norah Tindall.*no AI/);
    const link = page.links.find((l) => /table=deaths/.test(l)); assert.match((await m.open(link)).html, /^\ufeff?Resident,Room,Unit,Died on,.*\r\nEdna Whitfield,Room 24,Willow,2026-12-02,94,2024-02-12,no,yes,told 3 December 2026\r\n$/, 'the file covers the dates on the page');
    assert.equal((await m.open('/care/reports/home/dols/file?table=nothing')).status, 404);
    assert.equal((await m.open('/care/reports/home/moves?from=2026-12-01&to=2099-01-01')).status, 403);
    // The same record gives the same report, and making one changes nothing.
    const u = g.app.userContext(by('manager')); for (const k of every.split(' ')) assert.deepEqual(g.C.fixedReport(u, k), g.C.fixedReport(u, k));
    assert.doesNotMatch(JSON.stringify(g.C.fixedReport(u, 'beds').tables), /res_/, 'no person in the bed figures');
    // They agree with head office's totals, which are worked out another way.
    const total = (k) => g.C.totals(u).find((t) => t.month === '2026-12' && t.measure === k).value; const x = facts(g.C.fixedReport(u, 'moves', { from: '2026-12-01', to: '2026-12-12' }));
    assert.deepEqual([x['Moved in'], x.Died, x.Left, x['Living here at the end']], ['moved_in', 'died', 'left', 'living_here'].map(total));
    const bedsNow = facts(g.C.fixedReport(u, 'beds')); assert.deepEqual([bedsNow['Beds in the home'], bedsNow.Occupied, bedsNow['Empty, kept for someone who is coming'], bedsNow['Empty and free']], [50, 47, 2, 1]);
    assert.equal(facts(g.C.fixedReport(u, 'care'))['Reviews and renewals late'], total('reviews_late'));
    const hurt = facts(g.C.fixedReport(u, 'falls', { from: '2026-12-01', to: '2026-12-12' })); assert.deepEqual([hurt.Falls, hurt['Pressure ulcers and skin damage']], ['falls', 'pressure_ulcers'].map(total));
  } finally { await g.close(); }
});

test('a home with nobody in it gives noughts, and the code reaches for no AI', async () => {
  const e = await smallHome(); try { for (const k of ['dols', 'care', 'moves', 'beds']) { const r = e.C.fixedReport(e.U('owner'), k); assert.equal(r.problem, null); assert.equal(r.facts.find(([n]) => /living here|Occupied/i.test(n))[1], 0); } } finally { await e.close(); }
  for (const f of ['fixed', 'fixed-incidents', 'incidents']) assert.doesNotMatch(readFileSync(new URL(`../module/domain/${f}.mjs`, import.meta.url), 'utf8'), /proposals|v_ai_|import .*(ai|drafts)/, f);
});
