#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds the two smaller homes of the made-up group, each with its own Paul: samples/penny-larch and samples/little-quay.
// Usage: node tools/sample-group/make.mjs <penny-larch|little-quay> [outDir]
// They are set up from lists with tools/home.mjs, exactly as docs/ROLLOUT.md tells a real home, and then lived in through
// the same functions the screens use. The same code always makes the same homes.

import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { run } from '../home.mjs';
import { readCsv } from '../lib/csv.mjs';
import { fromPaul, ROOT } from '../paul.mjs';
import { addDays, atLocal, makeRng } from '../sample-home/lib.mjs';
import { STORIES } from './stories.mjs';

const slug = process.argv[2]; const story = STORIES[slug];
if (!story) { console.error(`Usage: node tools/sample-group/make.mjs <${Object.keys(STORIES).join('|')}> [outDir]`); process.exit(2); }
const out = resolve(process.argv[3] || join(ROOT, 'samples', slug));
if (!/[\\/]samples[\\/]/.test(out)) throw new Error(`This only writes inside a samples folder, not ${out}`);
if (existsSync(out)) for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true, maxRetries: 3 });

const { openApp } = await fromPaul('server/app.mjs'); const { seedRandomForSamples } = await fromPaul('core/write.mjs');
const { verifyChain, verifyRecords, anchorDays } = await fromPaul('core/index.mjs');
const rng = makeRng(story.seed); seedRandomForSamples(() => rng.int(0, 255));
const NOW = Date.parse('2026-12-12T15:30:00Z'); const TODAY = '2026-12-12';
const lists = join(ROOT, 'tools', 'sample-group', slug); const t = { now: atLocal(story.starts, 9, 0) }; const clock = () => t.now;

await run('new', lists, out, { practice: true, clock }); t.now += 3600e3; await run('residents', lists, out, { clock });

const dir = join(out, 'server'); const app = await openApp({ dir, clock, workers: false, log: () => {} });
app.db.exec('PRAGMA synchronous = OFF'); // a build that fails is simply run again
const C = app.domain.modules.care; const one = (sql, ...p) => app.db.prepare(sql).get(...p); const all = (sql, ...p) => app.db.prepare(sql).all(...p);
const x = {
  one, all,
  U: (name) => { const u = one('SELECT id FROM users WHERE display_name = ?', name); if (!u) throw new Error(`no account for ${name}`); return app.userContext(u.id); },
  R: (name) => one('SELECT * FROM v_care_residents WHERE full_name = ?', name),
  room: (n) => one('SELECT room_asset_id id FROM v_care_rooms WHERE room = ?', `Room ${n}`).id,
  ver: (table, id) => String(one(`SELECT version FROM ${table} WHERE id = ?`, id).version),
};
const events = []; const at = (day, h, m, who, fn) => events.push({ ms: atLocal(day, h) + m * 60e3, who, fn });

// ---------- the first days: posts, plans and consents ----------
const residents = readCsv(join(lists, 'residents.csv'), ['name', 'preferred_name']); const day2 = addDays(story.starts, 1);
at(story.starts, 15, 0, story.owner, (u) => { for (const [post, name] of Object.entries(story.posts)) C.namePost(u, { post, user_id: x.U(name).id }); });
residents.forEach((r, i) => {
  const who = r.preferred_name || r.name.split(' ')[0]; const byWhom = story.approvers[i % story.approvers.length];
  const plans = { about_me: `${who} likes to be asked, not told, and has the radio on in the morning.`, communication: `Speaks clearly. ${i % 3 ? 'Wears glasses to read.' : 'Hears better on the right.'}`, mobility: i % 2 ? 'Walks with a stick.' : 'Walks with a frame and one member of staff.', falls: i % 4 ? 'Low risk. Shoes on before standing.' : 'High risk. Checked every two hours at night.', skin: 'Skin intact. Creams after washing.', nutrition: 'Eats most meals. Weighed each month.', continence: 'Asked after meals.', personal_care: 'Washes at the basin with a little help.', mental_capacity: i % 5 ? 'Able to decide about daily care.' : 'Needs help to weigh up bigger decisions.' };
  Object.entries(plans).forEach(([area, body], k) => at(addDays(day2, i % 3), 10 + Math.floor(i / 6), (i % 6) * 9 + (k % 9), byWhom, (u) => C.writePlan(u, x.R(r.name).resident_id, { area, body, change_summary: 'Written from the paper plan, read through with the resident.', decision: 'approve' })));
  at(addDays(day2, 3), 14, i, story.deputy, (u) => { for (const subject of ['care_and_treatment', 'sharing_with_professionals', 'sharing_with_family']) C.recordConsent(u, x.R(r.name).resident_id, { subject, decision: 'given', basis: 'resident' }); });
});

// ---------- every day: one note for each resident ----------
const SAY = [(n) => `${n} slept well and ate most of breakfast.`, (n) => `${n} sat in the lounge after lunch and did part of the crossword.`, (n) => `${n} had a wash and chose a blue jumper.`, (n) => `${n} was a little quiet today. Drank well.`, (n) => `${n} had a visitor and was cheerful at tea.`, (n) => `${n} walked to the garden door and back with a carer.`, (n) => `${n} did not want pudding. Everything else as usual.`];
const units = Object.keys(story.carers);
for (let d = day2; d <= TODAY; d = addDays(d, 1)) {
  events.push({ ms: atLocal(d, 5, 0), rules: true });
  for (const unit of units) at(d, 14, units.indexOf(unit) * 20, story.carers[unit][Number(d.slice(8)) % story.carers[unit].length], (u) => {
    for (const r of all("SELECT * FROM v_care_residents WHERE status = 'resident' AND unit = ? ORDER BY room_asset_id", unit)) if (!story.missed?.[r.full_name]?.includes(d)) C.addNote(u, r.resident_id, { text: rng.pick(SAY)(r.preferred_name) });
  });
}
story.events({ at, C, x });

for (const e of events.map((v, i) => ({ ...v, i })).sort((a, b) => a.ms - b.ms || a.i - b.i)) {
  if (e.ms > NOW) continue;
  t.now = Math.max(t.now, e.ms);
  if (e.rules) { const r = app.rules.run(); if (r.error) throw new Error(r.error); continue; }
  try { e.fn(x.U(e.who)); } catch (err) { err.message = `${slug}, ${new Date(e.ms).toISOString()}, ${e.who}: ${err.message}`; throw err; }
}
t.now = NOW; app.rules.run(); anchorDays(app.db, { beforeDay: TODAY });
if (!verifyChain(app.db).ok || !verifyRecords(app.db).ok) throw new Error('The record does not verify');
const n = (sql) => one(sql).n;
const summary = { home: slug, residents: n("SELECT count(*) n FROM residents WHERE status IN ('resident', 'in_hospital')"), notes: n("SELECT count(*) n FROM care_entries WHERE kind = 'daily_note'"), incidents: n('SELECT count(*) n FROM incidents'), accounts: n('SELECT count(*) n FROM users') };
await app.close();
const copies = await openApp({ dir, clock, workers: true, projectorOptions: { debounceMs: 5 }, log: (m) => { if (/fail|error/i.test(m)) console.error(m); } });
await copies.projector.run({ full: true }); await copies.close();
console.log(JSON.stringify(summary));
