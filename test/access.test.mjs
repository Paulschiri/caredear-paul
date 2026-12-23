// SPDX-License-Identifier: AGPL-3.0-or-later
// Every page, as every role, on Paul's Home: nothing breaks, and nobody reaches what their role or unit does not allow,
// even by typing the address.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signIn } from './browse.mjs';
import { sampleHome } from './sample-copy.mjs';

let h; const who = {};
before(async () => {
  h = await sampleHome();
  const by = (role, unit) => h.one(`SELECT u.id FROM users u ${unit ? 'JOIN team_members m ON m.user_id = u.id AND m.to_date IS NULL JOIN teams t ON t.id = m.team_id AND t.name = ?' : ''} WHERE u.role = ? AND u.status = 'active' ORDER BY u.id LIMIT 1`, ...(unit ? [unit] : []), role).id;
  Object.assign(who, { owner: by('owner'), manager: h.user('Fatima Iqbal'), deputy: h.user('Nadia Varghese'), nurse: by('nurse'), senior: by('senior', 'Oak'), carer: by('carer', 'Oak'), admin: by('admin'), finance: by('finance'), head_office: by('head_office') });
});
after(() => h?.close());

const EVERY = () => {
  const r = (n) => h.resident(n).resident_id; const ids = { oak: r('Kenneth Ashworth'), willow: r('Harold Bainbridge'), new: r('Hyacinth Campbell'), died: r('Edna Whitfield') };
  const residents = Object.values(ids).flatMap((id) => ['', '/notes', '/note', '/family', '/move', '/plan', '/assessments', '/review', '/consents'].map((x) => `/care/residents/${id}${x}`));
  const pick = (sql) => h.all(sql).map((x) => Object.values(x)[0]);
  return ['/care', '/care/reviews', '/care/admissions', '/care/admissions/new', '/care/agreements', '/care/reports', ...['dols', 'care', 'moves', 'beds', 'notify', 'safeguarding', 'falls', 'complaints'].map((k) => `/care/reports/home/${k}`), '/care/safety', '/care/incidents', '/care/incidents/new', ...pick('SELECT id FROM incidents').flatMap((x) => [`/care/incidents/${x}`, `/care/incidents/${x}/timeline`]), ...pick("SELECT id FROM stays WHERE end_reason = 'deceased'").map((x) => `/care/incidents/tell/${x}`), ...pick('SELECT id FROM report_requests').map((x) => `/care/reports/${x}`), ...residents, ...pick('SELECT id FROM teams').map((x) => `/care/units/${x}`), ...pick('SELECT admission_id FROM v_care_admissions').flatMap((x) => [`/care/admissions/${x}`, `/care/admissions/${x}/assess`, `/care/admissions/${x}/plans`]),
    ...pick("SELECT id FROM work_items WHERE pipeline = 'agreements' ORDER BY created_at DESC LIMIT 6").map((x) => `/care/agreements/${x}`), ...pick('SELECT id FROM care_plan_versions ORDER BY id DESC LIMIT 4').map((x) => `/care/versions/${x}`), ...pick('SELECT id FROM care_plans ORDER BY id LIMIT 3').map((x) => `/care/plans/${x}`), ...pick("SELECT id FROM files WHERE source = 'server'").map((x) => `/care/documents/${x}`), ...pick("SELECT id FROM care_entries WHERE kind = 'daily_note' ORDER BY id DESC LIMIT 3").map((x) => `/care/entries/${x}/correct`)];
};
const reached = {};
for (const role of ['owner', 'manager', 'deputy', 'nurse', 'senior', 'carer', 'admin', 'finance', 'head_office']) {
  test(`${role}: no page breaks, and every link on a page they can open leads somewhere`, async () => {
    const b = await signIn(h.base, who[role]); const seen = new Map(); reached[role] = seen;
    for (const p of EVERY()) seen.set(p, await b.open(p));
    const links = new Set([...seen.values()].filter((p) => p.status === 200).flatMap((p) => p.links).filter((l) => !seen.has(l) && !/^\/(static|signin)/.test(l)));
    for (const l of [...links].filter((x, i) => i % Math.ceil(links.size / 60) === 0)) { const p = await b.open(l); assert.equal(p.status, 200, `${role} is offered ${l} but gets ${p.status}`); }
    for (const [p, x] of seen) if (x.status === 200 && !p.includes('/documents/')) assert.match(x.words, /responsible for its safe use/, `${p} has no small print`);
  });
}
test('what each role can open is what the design says', () => {
  const r = (n) => `/care/residents/${h.resident(n).resident_id}`; const s = (role, p) => reached[role].get(p).status;
  const oak = r('Kenneth Ashworth'); const willow = r('Harold Bainbridge'); const fresh = r('Hyacinth Campbell'); const died = r('Edna Whitfield');
  const adm = `/care/admissions/${h.one("SELECT admission_id a FROM v_care_admissions WHERE full_name = 'Hyacinth Campbell'").a}`;
  for (const role of ['carer', 'senior']) { assert.equal(s(role, oak), 200); assert.equal(s(role, `${oak}/plan`), 200); for (const p of [willow, `${willow}/notes`, `${willow}/plan`, fresh, died, adm, '/care/admissions', '/care/agreements']) assert.equal(s(role, p), 404, `${role} ${p}`); }
  assert.equal(s('nurse', willow), 200); assert.equal(s('nurse', adm), 200); assert.equal(s('nurse', died), 200); assert.equal(s('nurse', '/care/agreements'), 404);
  assert.equal(s('admin', adm), 200); for (const p of [`${oak}/notes`, `${oak}/plan`, `${oak}/assessments`, '/care/reviews']) assert.equal(s('admin', p), 404, `admin ${p}`);
  assert.equal(s('finance', oak), 200); assert.equal(s('finance', '/care/agreements'), 200); for (const p of [`${oak}/notes`, `${oak}/plan`, `${oak}/family`, `${oak}/consents`, adm]) assert.equal(s('finance', p), 404, `finance ${p}`);
  assert.equal(s('manager', `${oak}/review`), 403); assert.equal(s('deputy', `${oak}/review`), 200);
});
test('incidents: staff see those of their own residents, and only managers and the owner open concerns and complaints', () => {
  const s = (role, i, end = '') => reached[role].get(`/care/incidents/${i.id}${end}`).status; const all = h.all('SELECT * FROM v_care_incidents');
  const concern = all.find((i) => i.kind === 'safeguarding'); const complaints = all.filter((i) => i.kind === 'complaint'); const oak = all.find((i) => i.kind === 'fall' && i.unit === 'Oak'); const rowan = all.find((i) => i.kind === 'fall' && i.unit === 'Rowan');
  for (const role of ['nurse', 'senior', 'carer', 'admin', 'finance', 'head_office']) { for (const i of [concern, ...complaints]) assert.equal(s(role, i), 404, role); for (const i of all) assert.ok([403, 404].includes(s(role, i, '/timeline')), role); assert.doesNotMatch([...reached[role].values()].filter((p) => p.status === 200).map((p) => p.words).join(' '), /MADE-UP-023|cardigan|council asked us to wait/, role); }
  for (const role of ['owner', 'manager', 'deputy']) for (const i of all) { assert.equal(s(role, i), 200); assert.equal(s(role, i, '/timeline'), 200); }
  for (const role of ['carer', 'senior']) assert.deepEqual([s(role, oak), s(role, rowan)], [200, 404], role); assert.equal(s('nurse', rowan), 200);
  for (const role of ['admin', 'finance']) assert.deepEqual([s(role, oak), reached[role].get('/care/incidents').status, reached[role].get('/care/incidents/new').status], [404, 404, 200], role);
  assert.equal(reached.head_office.get('/care/incidents/new').status, 404);
});
test('head office reaches the reports and nothing about a resident', () => {
  const open = [...reached.head_office.entries()].filter(([, p]) => p.status === 200).map(([p]) => p);
  assert.deepEqual(open.filter((p) => !p.startsWith('/care/reports')).sort(), ['/care', '/care/safety']);
  const words = open.map((p) => reached.head_office.get(p).words).join(' ');
  for (const r of h.all('SELECT full_name n FROM v_care_residents')) assert.ok(!words.includes(r.n), `${r.n} is named to head office`);
  for (const role of ['nurse', 'senior', 'carer', 'admin', 'finance']) assert.equal(reached[role].get('/care/reports').status, 404, role);
});
test('the words stay where they belong: no fees for carers and nurses, no care for the office and finance', () => {
  const words = (role) => [...reached[role].values()].filter((p) => p.status === 200).map((p) => p.words).join(' ');
  for (const role of ['carer', 'senior', 'nurse']) assert.doesNotMatch(words(role), /£\d/, `${role} sees a fee`);
  const kenneth = `/care/residents/${h.resident('Kenneth Ashworth').resident_id}`;
  for (const role of ['admin', 'finance']) { const w = reached[role].get(kenneth).words; assert.doesNotMatch(w, /Allergies|Washed and dressed|Monthly care review/, `${role} sees care`); }
  assert.doesNotMatch(reached.finance.get(kenneth).words, /1944|NHS number|07700/);
  const adm = `/care/admissions/${h.one("SELECT admission_id a FROM v_care_admissions WHERE full_name = 'Olwen Pritchard'").a}`;
  assert.match(reached.nurse.get(adm).words, /best interests meeting is needed/); assert.doesNotMatch(reached.admin.get(adm).words, /best interests meeting is needed|Hit out/);
});
test('a carer stays on the care pages: Paul\'s general pages are closed to them', async () => {
  const b = await signIn(h.base, who.carer);
  assert.equal((await b.open('/')).path, '/care');
  for (const p of ['/clients', '/pipeline', '/diary', '/files', '/admin/users', '/email']) assert.equal((await b.open(p)).status, 404, p);
  const c = h.resident('Kenneth Ashworth'); assert.equal((await b.open(`/clients/${c.client_id}`)).path, `/care/residents/${c.resident_id}`);
  assert.equal((await b.open(`/clients/${h.resident('Harold Bainbridge').client_id}`)).status, 404);
});
test('typing an address with a form is refused as well', async () => {
  const b = await signIn(h.base, who.carer); const w = h.resident('Harold Bainbridge').resident_id; const o = h.resident('Kenneth Ashworth').resident_id; const before = h.one('SELECT count(*) n FROM audit_log').n;
  assert.equal((await b.post(`/care/residents/${w}/note`, { text: 'x' })).status, 404);
  for (const [p, f] of [[`/care/residents/${o}/plan/write`, { area: 'falls', body: 'x', change_summary: 'y' }], [`/care/residents/${o}/move/leave`, { how: 'discharged', sure: 'on' }], [`/care/residents/${o}/consents`, { subject: 'photographs', decision: 'given', basis: 'resident' }]]) assert.match((await b.post(p, f)).problem ?? '', /role can look at this but not change it/, p);
  assert.equal(h.one('SELECT count(*) n FROM audit_log').n, before, 'nothing was written');
});

test('everyone can read who is responsible for safe use, and every page says it is the home', async () => {
  for (const r of ['carer', 'finance', 'manager']) { const b = await signIn(h.base, who[r]); const p = await b.open('/care/safety'); assert.match(p.words, /Paul's Home Care Ltd \(fictional\), which runs Paul's Home, is responsible for the safe use/, r); assert.match(p.words, /Fatima Iqbal/); assert.match(p.words, /Helen Marsh/); assert.match((await b.open('/care')).words, /Whoever puts this software to use must carefully assess/); }
});
