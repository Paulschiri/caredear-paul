#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Sets up a home from four files, and keeps its people up to date (docs/ROLLOUT.md).
//   node tools/home.mjs new       <lists folder> <home folder>     make the home: units, rooms, people
//   node tools/home.mjs people    <lists folder> <home folder>     add or change people, and which units they work in
//   node tools/home.mjs residents <lists folder> <home folder>     bring in the residents who already live there
//   --check       read the lists and say what is wrong, and write nothing
//   --practice    (new) accounts work at once, for a trial with made-up people
// Stop Paul first. Lists folder: home.yaml, rooms.csv, people.csv, residents.csv. An example is in tools/new-home.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROLES } from '../module/information.mjs';
import { readCsv } from './lib/csv.mjs';
import { ROOT, fromPaul } from './paul.mjs';

const flow = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v));
export const rolesYaml = () => ['roles:', ...Object.entries(ROLES).map(([r, caps]) => `  ${r}: { ${Object.entries(caps).map(([k, v]) => `${k}: ${flow(v)}`).join(', ')} }`)].join('\n');
const quoted = (v) => JSON.stringify(String(v ?? ''));

function configFor(plan, dir, practice) {
  const m = relative(dir, join(ROOT, 'module')).replaceAll('\\', '/');
  const signOff = [].concat(plan.sign_off ?? []);
  return `# ${plan.home?.name ?? 'A care home'}. Made by tools/home.mjs. Restart Paul after a change here.
business: { name: ${quoted(plan.home?.name)}, timezone: Europe/London }
pack: care
workspace: ../workspace
modules: [${quoted(/^[a-z]:/i.test(m) || m.startsWith('.') ? m : `./${m}`)}]

# Who signs in, and how (docs/ROLLOUT.md, step 5). Take away the # and fill it in.
# sign_in: { issuer: "https://login.example.com", client_id: "paul", redirect: "https://paul.example.com/auth/callback" }

care:
  # The team that sees every resident, and who besides the nurses may approve care plans (a manager who is a nurse, say).
  clinical_team: Nurses
  sign_off: [${signOff.map(quoted).join(', ')}]

${practice ? '# A practice home signs on paper only, so nothing made up can be sent to anyone.' : `# Agreements are signed on paper until there is a key, then by email with eSignKit (docs/SETUP.md, Sign online).
plugins: { esign: { adapter: esignkit } }`}

# AI is off. Turning it on lets the registered manager use it, and name other people one at a time (docs/SETUP.md).
# ai: { enabled: true }

${rolesYaml()}
`;
}

const COLS = { rooms: ['unit', 'room'], people: ['name', 'email', 'role', 'units'], residents: ['name', 'date_of_birth', 'room', 'moved_in', 'allergies'] };

export async function run(command, lists, home, { check = false, practice = false, clock = () => Date.now() } = {}) {
  if (!['new', 'people', 'residents'].includes(command)) throw new Error(`"${command}" is not a command. Use new, people or residents.`);
  const { openApp } = await fromPaul('server/app.mjs'); const { loadConfig } = await fromPaul('server/config.mjs');
  const read = (n) => readCsv(join(lists, `${n}.csv`), COLS[n]);
  const server = join(home, 'server'); const isNew = command === 'new';
  if (isNew && existsSync(home) && readdirSync(home).length) throw new Error(`${home} is not empty. A new home needs a folder of its own.`);
  if (!isNew && !existsSync(join(server, 'crm.db'))) throw new Error(`There is no home at ${home}.`);
  // A trial of a new home is built in a temporary folder and thrown away. Anything else is tried and then rolled back.
  const trial = isNew && check ? mkdtempSync(join(tmpdir(), 'caredear-try-')) : null;
  const dir = trial ? join(trial, 'server') : server;
  try {
    if (isNew) {
      const plan = loadConfig(join(lists, 'home.yaml')); const rooms = read('rooms'); const people = read('people');
      mkdirSync(dir, { recursive: true }); mkdirSync(join(dir, '..', 'workspace'), { recursive: true });
      writeFileSync(join(dir, 'config.yaml'), configFor(plan, dir, practice));
      try { return await withHome(openApp, dir, clock, (care, writer) => care.setup(writer).newHome(plan, rooms, people, { practice })); } catch (e) {
        // Leaves nothing half made: only what was made here a moment ago.
        for (const f of ['config.yaml', 'crm.db', 'crm.db-wal', 'crm.db-shm']) rmSync(join(dir, f), { force: true });
        for (const d of [dir, join(dir, '..', 'workspace'), join(dir, '..')]) try { rmdirSync(d); } catch { /* not empty: leave it */ }
        throw e;
      }
    }
    return await withHome(openApp, dir, clock, (care, writer) => care.setup(writer, { check })[command](read(command)));
  } finally { if (trial) rmSync(trial, { recursive: true, force: true, maxRetries: 5 }); }
}
async function withHome(openApp, dir, clock, fn) {
  const app = await openApp({ dir, clock, workers: false, log: () => {} });
  try { return fn(app.domain.modules.care, app.writer); } finally { await app.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // PowerShell takes the "--" out of "npm run home -- … --check", and npm then keeps the option for itself. Without this
  // a check would write.
  const kept = ['check', 'practice'].filter((k) => process.env[`npm_config_${k}`]).map((k) => `--${k}`);
  const args = process.argv.slice(2); const flags = [...new Set([...args.filter((a) => a.startsWith('--')), ...kept])]; const [command, lists, home] = args.filter((a) => !a.startsWith('--'));
  const odd = flags.filter((f) => !['--check', '--practice'].includes(f));
  if (!lists || !home || odd.length) { console.error(`${odd.length ? `${odd[0]} is not an option.\n` : ''}Usage: node tools/home.mjs new|people|residents <lists folder> <home folder> [--check] [--practice]`); process.exit(2); }
  try {
    const check = flags.includes('--check');
    const r = await run(command, resolve(lists), resolve(home), { check, practice: flags.includes('--practice') });
    console.log(check ? 'The lists are fine. Nothing was written.' : 'Done.');
    if (command === 'new') console.log(`${r.home}: ${r.units} units, ${r.rooms} rooms, ${r.people} people.`);
    if (command === 'residents') console.log(`${r.residents} residents.`);
    if (command === 'people') console.log([`New: ${r.added.join(', ') || 'nobody'}`, `Changed: ${r.changed.join(', ') || 'nobody'}`, `The same: ${r.same}`, r.missing.length ? `Not in the list, and left as they are: ${r.missing.join(', ')}. If someone has left, switch their account off under "People who sign in".` : ''].filter(Boolean).join('\n'));
  } catch (e) {
    if (e.problems) { console.error(`Nothing was written. Put these right and try again:\n${e.problems.map((p) => `  ${p}`).join('\n')}`); process.exit(1); }
    console.error(`Nothing was written. ${e.message}`); process.exit(1);
  }
}
