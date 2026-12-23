// SPDX-License-Identifier: AGPL-3.0-or-later
// Setting up a new home the way docs/ROLLOUT.md says, from the example lists, and then a day's work in it.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { run } from '../tools/home.mjs';
import { parseCsv } from '../tools/lib/csv.mjs';
import { ROOT, fromPaul } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';

const { openApp } = await fromPaul('server/app.mjs'); const { verifyChain, verifyRecords } = await fromPaul('core/index.mjs');
const EXAMPLE = join(ROOT, 'tools', 'new-home');
let root; let lists; let n = 0;
const clock = () => Date.parse('2026-12-14T09:00:00Z');
before(() => { root = mkdtempSync(join(tmpdir(), 'caredear-setup-')); });
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const folder = (changes = {}) => { const d = join(root, `lists-${++n}`); cpSync(EXAMPLE, d, { recursive: true }); for (const [f, fn] of Object.entries(changes)) writeFileSync(join(d, f), fn(readFileSync(join(d, f), 'utf8').replace(/\r\n/g, '\n'))); return d; };
const problems = async (...a) => { try { await run(...a); } catch (e) { return e.problems?.join('\n') ?? e.message; } assert.fail('nothing was refused'); };

test('a new home is made from the lists, and the first day works', async () => {
  lists = folder(); const home = join(root, 'elm');
  assert.equal((await run('new', lists, home, { check: true, clock })).written, undefined); assert.ok(!existsSync(home), 'a check writes nothing');
  assert.deepEqual(await run('new', lists, home, { practice: true, clock }), { home: 'Elm Lodge', units: 2, rooms: 9, people: 11 });
  assert.deepEqual(await run('residents', lists, home, { check: true, clock }), { residents: 3 }); assert.deepEqual(await run('residents', lists, home, { clock }), { residents: 3 });
  const app = await openApp({ dir: join(home, 'server'), clock, devSignIn: true, workers: true, projectorOptions: { debounceMs: 5 }, log: () => {} });
  const srv = createServer((q, r) => app.handle(q, r)); await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${srv.address().port}`;
  const one = (s, ...p) => app.db.prepare(s).get(...p); const user = (name) => one('SELECT id FROM users WHERE display_name = ?', name).id;
  try {
    const hana = await signIn(base, user('Hana Birkett')); const first = await hana.open('/care');
    assert.match(first.words, /Wilfred Stannard/); assert.match(first.words, /Agnes Trevelyan/); assert.doesNotMatch(first.words, /Bertram Oakes/, 'another unit');
    const wilf = one("SELECT * FROM v_care_residents WHERE full_name = 'Wilfred Stannard'"); assert.deepEqual([wilf.date_of_birth, wilf.resuscitation, wilf.room, wilf.first_moved_in.slice(0, 10)], ['1939-02-14', 'do_not_attempt', 'Room 1', '2024-06-03']);
    assert.equal((await hana.fill(`/care/residents/${wilf.resident_id}/note`, `/care/residents/${wilf.resident_id}/note`, { text: 'Enjoyed breakfast.' })).flash, 'Note saved.');
    const ruth = await signIn(base, user('Ruth Calloway')); assert.doesNotMatch((await ruth.open('/care')).words, /has not named/); assert.match((await ruth.open('/care/safety')).words, /Ruth Calloway.*Idris Penhallow, registered nurse/);
    app.rules.run(); assert.equal(one("SELECT count(*) n FROM obligations WHERE kind = 'care_review' AND status = 'open'").n, 3, 'the first reviews are due');
    const tess = await signIn(base, user('Tess Holloway')); assert.match((await tess.open('/care')).words, /Example Care Group Ltd › North › Elm Lodge/);
    await app.projector.idle(); app.projector.run({ full: true }); assert.match(readFileSync(join(home, 'workspace', 'exports', 'group', 'home_totals.csv'), 'utf8'), /ELM-LODGE,Elm Lodge,North,Example Care Group Ltd,2026-12,living_here,3,0/);
    assert.ok(verifyChain(app.db).ok); assert.ok(verifyRecords(app.db).ok);
  } finally { srv.close(); srv.closeAllConnections(); await app.close(); }
});
test('for a real home, nobody can sign in until their own first sign-in', async () => {
  const home = join(root, 'real'); await run('new', folder(), home, { clock });
  const app = await openApp({ dir: join(home, 'server'), clock, workers: false, log: () => {} });
  try { assert.deepEqual(app.db.prepare('SELECT DISTINCT status s FROM users').all().map((x) => x.s), ['invited']); assert.equal(app.domain.modules.care.holder('registered_manager'), null, 'named, but not counted yet'); assert.doesNotMatch(readFileSync(join(home, 'server', 'config.yaml'), 'utf8'), /^ai:/m); } finally { await app.close(); }
});
test('the list of people can be changed and read again', async () => {
  const home = join(root, 'elm');
  const next = folder({ 'people.csv': (t) => t.replace(/^Leo Ashdown.*$/m, 'Leo Ashdown,leo.ashdown@example.com,senior,First floor,').replace(/^Gus Merriman.*\n/m, '') + 'Iris Penn,iris.penn@example.com,nurse,,31/01/2027\n' });
  const r = await run('people', next, home, { clock }); assert.deepEqual([r.added, r.changed, r.missing], [['Iris Penn'], ['Leo Ashdown'], ['Gus Merriman']]);
  assert.match(await problems('people', folder({ 'people.csv': (t) => t.replace('ruth.calloway@example.com,manager', 'ruth.calloway@example.com,admin') }), home, { clock }), /Ruth Calloway is the registered manager/);
});
test('mistakes in the lists are all told at once, by row, and nothing is written', async () => {
  const bad = folder({ 'people.csv': (t) => t.replace('hana.birkett@example.com,carer,Ground floor', 'leo.ashdown@example.com,carer,Attic').replace('sade.wilmot@example.com,nurse', 'sade,doctor'), 'rooms.csv': (t) => t.replace('First floor,8', 'First floor,7'), 'home.yaml': (t) => t.replace('ruth.calloway@example.com', 'sade.wilmot@example.com') });
  const p = await problems('new', bad, join(root, 'bad'), { clock });
  for (const x of [/people\.csv row 7: there is no unit called Attic/, /people\.csv row 5: "sade" is not an email/, /people\.csv row 5: "doctor" is not a role/, /leo\.ashdown@example\.com is there twice/, /rooms\.csv row 10: Room 7 is there twice/, /registered_manager has to be the email/]) assert.match(p, x);
  assert.ok(!existsSync(join(root, 'bad'))); assert.match(await problems('new', folder(), join(root, 'elm'), { clock }), /not empty/);
  const home = join(root, 'elm'); const q = await problems('residents', folder({ 'residents.csv': (t) => t.split('\n')[0] + '\nNew Person,,31/02/1940,123 456 7890,,maybe,1,2027-01-01,,Kin,,7700900611,\r\n' }), home, { clock });
  for (const x of [/date of birth "31\/02\/1940"/, /NHS number is not valid/, /write the allergies/, /do_not_resuscitate/, /Room 1 is already taken/, /moved in "2027-01-01"/, /say who Kin is/, /lost its first 0/]) assert.match(q, x);
});
test('files as Excel saves them can be read', () => {
  assert.deepEqual(parseCsv('\uFEFFName;Room No\r\n"Smith; Ann";"2 ""A"""\r\n').rows, [{ name: 'Smith; Ann', room_no: '2 "A"' }]);
  assert.throws(() => parseCsv('a,b\n"x,1'), /never closed/);
});
test('a check stays a check when npm keeps the option for itself, as it does in PowerShell', () => {
  const home = join(root, 'swallowed');
  const r = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'home.mjs'), 'new', EXAMPLE, home], { encoding: 'utf8', env: { ...process.env, npm_config_check: 'true' }, timeout: 30_000 });
  assert.match(r.stdout, /Nothing was written/, r.stderr); assert.ok(!existsSync(home));
});
