#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds samples/pauls-home: a made-up 50-bed care home on Paul with the care module.
// Usage: node tools/sample-home/make.mjs [outDir]
// The same code always makes the same home: the ids, the salts and the audit chain are all seeded.

import { reportEvents } from './reports.mjs';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fromPaul, ROOT } from '../paul.mjs';
import { ROLES } from '../../module/information.mjs';
import { admissionEvents } from './admissions.mjs';
import { answerKey, answersMarkdown } from './answers.mjs';
import { dayEvents } from './days.mjs';
import { emailOf, setUp } from './home.mjs';
import { addDays, atLocal, makeRng, makeUlid } from './lib.mjs';
import { GO_LIVE, MIGRATION_DAY, NOW_ISO, TODAY, buildResidents, buildRota, buildStaff } from './people.mjs';
import { simulate } from './records.mjs';

const SEED = 20261212;
const out = resolve(process.argv[2] || join(ROOT, 'samples', 'pauls-home'));
if (!/[\\/]samples[\\/]/.test(out)) throw new Error(`This only writes inside a samples folder, not ${out}`);
// Empty the folder rather than delete it: Windows refuses to remove a folder that a window has open.
try {
  // The database first: if it is in use, nothing else is touched.
  rmSync(join(out, 'server', 'crm.db'), { force: true });
  if (existsSync(out)) for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true });
} catch (e) {
  if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code)) throw e;
  console.error(`Paul's Home is in use (${e.path}). Stop "npm start" and close any files open from ${out}, then try again.`);
  process.exit(1);
}
const dir = join(out, 'server'); const workspace = join(out, 'workspace');
mkdirSync(dir, { recursive: true }); mkdirSync(workspace, { recursive: true });

const { openApp } = await fromPaul('server/app.mjs');
const { seedRandomForSamples } = await fromPaul('core/write.mjs');
const { verifyChain, verifyRecords, anchorDays } = await fromPaul('core/index.mjs');

const rng = makeRng(SEED); const ulid = makeUlid(makeRng(SEED + 1)); const salts = makeRng(SEED + 2);
seedRandomForSamples(() => Math.floor(salts.next() * 256));
const staff = buildStaff(rng, ulid); const residents = buildResidents(rng, ulid); const rota = buildRota(staff, MIGRATION_DAY, TODAY);
const devices = ['Oak tablet 1', 'Oak tablet 2', 'Willow tablet 1', 'Willow tablet 2', 'Rowan tablet 1', 'Rowan tablet 2', 'Willow nurse station PC', 'Office PC', 'Manager laptop', 'Kitchen tablet', 'Hub mini PC'].map((name, i) => ({ id: `dev_${i}`, name }));
const sim = simulate({ rng, ulid, residents, staff, rota, devices, settingsHash: '' });

const flow = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v));
const module = relative(dir, join(ROOT, 'module')).replaceAll('\\', '/');
writeFileSync(join(dir, 'config.yaml'), `# Paul's Home: a made-up care home. Nothing here is real.
business: { name: "Paul's Home", timezone: Europe/London }
pack: care
workspace: ../workspace
modules: ["${/^[a-z]:/i.test(module) ? module : module.startsWith('.') ? module : `./${module}`}"]

care:
  # Which team sees every resident, and who besides the nurses may approve plans (a manager who is a registered nurse).
  clinical_team: Nurses
  sign_off: ["${emailOf(staff.find((s) => s.role === 'deputy').name)}"]

# AI is off in a new home. It is on here to be tried on made-up people. Even so, only the registered manager may use it,
# and the people they allow by name.
ai: { enabled: true }

roles:
${Object.entries(ROLES).map(([r, caps]) => `  ${r}: { ${Object.entries(caps).map(([k, v]) => `${k}: ${flow(v)}`).join(', ')} }`).join('\n')}
`);

// ---------- the timeline ----------
const t = { now: atLocal(MIGRATION_DAY, 8, 0) };
const app = await openApp({ dir, clock: () => t.now, workers: false, log: () => {} });
app.db.exec('PRAGMA synchronous = OFF'); // a build that fails is simply run again
const { ids, notes } = setUp({ app, rng, staff, residents });
const C = app.domain.modules.care;
const one = (sql, ...p) => app.db.prepare(sql).get(...p);
const x = {
  one, kit: app.domain.kit, actions: app.domain.actions,
  res: (r) => ids.residents[r.id].id, client: (r) => ids.residents[r.id].client, room: (n) => ids.rooms[n], user: (k) => app.userContext(ids.users[k]),
  ver: (table, id) => one(`SELECT version FROM ${table} WHERE id = ?`, id).version,
  gp: (r) => one("SELECT id FROM contacts WHERE client_id = ? AND role_title LIKE 'GP%'", ids.residents[r.id].client).id,
};
const events = [...dayEvents({ sim, residents, staff }), ...admissionEvents({ staff, notes })];
for (let d = GO_LIVE; d <= TODAY; d = addDays(d, 1)) events.push({ ms: atLocal(d, 5, 0), rules: true });
// Whoever is responsible for IT switches AI on for records, and later for writing reports.
events.push({ ms: atLocal(GO_LIVE, 16, 0), who: 'it', run: (C, u) => { C.setAiUse(u, { use: 'records', state: 'on', reason: 'A trial for monthly reviews, agreed with the owner.' }); } });
reportEvents((day, h, m, who, fn) => events.push({ ms: atLocal(day, h, m), who: { 'Morgan Ellery': 'it' }[who] ?? staff.find((s) => s.name === who).account, run: (C, u) => { fn(C, u, x.ver); } }),
  { writer: 'Nadia Varghese', boss: 'Fatima Iqbal', start: '2026-12-01', counted: { 'falls-after-hospital': 'Arthur Penrose came back on 23 November and has not fallen since. The report agrees.', 'open-incidents': 'Found one: the pressure ulcer from 21 November. The report shows the same one.' } });
// The manager allows one nurse to use AI, for the monthly reviews. Nobody else has it.
events.push({ ms: atLocal(addDays(GO_LIVE, 1), 10, 0), who: staff.find((s) => s.role === 'manager').account, run: (_C, u) => app.aiAccess.allow(u, { user_id: one("SELECT id FROM users WHERE display_name = 'Daniel Lewis'").id, level: 'draft', reason: 'Drafting monthly reviews', days: '90' }) });
// Head office asks for two reports. The registered manager has answered one, and the other waits.
const manager = staff.find((s) => s.role === 'manager').account;
events.push({ ms: atLocal('2026-12-01', 9, 30), who: 'quality', run: (C, u) => { x.asked = C.askReport(u, { title: 'First month on the new record', question: 'How complete are the daily notes, and what do staff find hard?', purpose: 'Deciding whether other homes should follow', period_from: GO_LIVE, period_to: '2026-11-30', due_on: '2026-12-04' }); } });
events.push({ ms: atLocal('2026-12-03', 15, 0), who: manager, run: (C, u) => C.answerReport(u, x.asked, { answer: 'Every resident has notes for every day since we started.\n\nTwo things are hard: finding a quiet tablet at handover, and remembering to correct a note rather than write a second one. We have added both to the shift briefing.', names: 'no', checked: 'on', version: '1' }) });
events.push({ ms: atLocal('2026-12-10', 11, 0), who: 'quality', run: (C, u) => C.askReport(u, { title: 'Late reviews', question: 'How many monthly reviews are late, and what is the plan to catch up?', purpose: 'Quality meeting on 18 December', due_on: '2026-12-16' }) });
// The leaver's account closes at the end of her last day.
const leaver = staff.find((s) => s.status === 'left');
events.push({ ms: atLocal(leaver.left_date, 20, 30), who: staff.find((s) => s.role === 'manager').account, run: (_C, u) => x.kit.inTx(u, (tx) => {
  tx.update('users', ids.users[leaver.account], { status: 'left', archived_at: tx.at }, { version: x.ver('users', ids.users[leaver.account]) });
  tx.update('team_members', { team_id: ids.teams[leaver.unit], user_id: ids.users[leaver.account], from_date: leaver.start_date }, { to_date: leaver.left_date });
}) });
const NOW = Date.parse(NOW_ISO);
t.now = atLocal(MIGRATION_DAY, 18, 0); app.rules.run();
for (const e of events.map((v, i) => ({ ...v, i })).sort((a, b) => a.ms - b.ms || a.i - b.i)) {
  if (e.ms > NOW) continue;
  t.now = Math.max(t.now, e.ms);
  if (e.rules) { const r = app.rules.run(); if (r.error) throw new Error(r.error); continue; }
  try { e.run(C, x.user(e.who), x); } catch (err) { err.message = `${new Date(e.ms).toISOString()}, ${staff.find((s) => s.account === e.who)?.name ?? e.who}: ${err.message}`; throw err; }
}
t.now = NOW; app.rules.run(); anchorDays(app.db, { beforeDay: TODAY });

// ---------- check it, then write the copies ----------
const chain = verifyChain(app.db); const records = verifyRecords(app.db);
if (!chain.ok) throw new Error(`The audit chain does not verify: ${chain.problem}`);
if (!records.ok) throw new Error(`${records.count} records differ from the audit log`);
const answers = answerKey({ db: app.db, notes, residents });
const count = (sql) => one(sql).n;
const summary = {
  residents: count("SELECT count(*) n FROM residents WHERE status IN ('resident', 'in_hospital')"), notes: count("SELECT count(*) n FROM care_entries WHERE kind = 'daily_note'"),
  plans: count('SELECT count(*) n FROM v_care_plan_current'), plan_versions: count('SELECT count(*) n FROM care_plan_versions'), assessments: count('SELECT count(*) n FROM assessments'), checks: count('SELECT count(*) n FROM checks'),
  incidents: count('SELECT count(*) n FROM incidents'),
  open_deadlines: count("SELECT count(*) n FROM obligations WHERE status = 'open'"), open_tasks: count('SELECT count(*) n FROM tasks WHERE done_at IS NULL'), admissions: count("SELECT count(*) n FROM work_items WHERE pipeline = 'admissions'"),
  accounts: count('SELECT count(*) n FROM users'), audit_rows: chain.rows, audit_head: chain.head,
};
await app.close();
const copies = await openApp({ dir, clock: () => NOW, workers: true, projectorOptions: { debounceMs: 5 }, log: (m) => { if (/fail|error/i.test(m)) console.error(m); } });
await copies.projector.run({ full: true });
await copies.close();
// What an AI helper reads first: the rules, the list of views and the skills.
await (await fromPaul('tools/pack/build-pack.mjs')).buildPackFor(dir);
writeFileSync(join(out, 'answers.json'), `${JSON.stringify(answers, null, 2)}\n`);
writeFileSync(join(out, '..', 'pauls-home.answers.md'), answersMarkdown(answers));
console.log(JSON.stringify(summary, null, 2));
