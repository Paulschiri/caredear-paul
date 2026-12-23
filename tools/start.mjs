#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// npm start: opens Paul's Home, the made-up care home, on this computer. Builds it the first time.
// The clock starts at the sample's own "now" (12 December 2026, 15:30), so its day makes sense.
//   npm start                  http://localhost:8090
//   npm start -- --port 9000   another port
//   npm start -- --fresh       throw away changes and build it again
//   npm run group              all three homes of the made-up group, each its own Paul, from port 8101

import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PAUL, ROOT, paulState } from './paul.mjs';

const args = process.argv.slice(2);
// PowerShell takes the "--" out of "npm start -- --fresh", and npm then keeps the option for itself.
const has = (k) => args.includes(`--${k}`) || process.env[`npm_config_${k}`] === 'true';
if (Number(process.versions.node.split('.')[0]) < 22) { console.error(`Paul needs Node.js 22 or newer. This is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }
const state = paulState();
if (!state.commit && !state.noGit) { console.error(state.problem); process.exit(1); }
if (state.problem) console.warn(`Note: ${state.problem} Trying it anyway.`);

const group = args.includes('--group');
const PAULS = { slug: 'pauls-home', name: "Paul's Home", region: 'North', manager: 'Fatima Iqbal', make: ['sample-home/make.mjs'], built: 'answers.json' };
const HOMES = group ? [PAULS, ...[['penny-larch', 'Penny Larch House', 'North', 'Tobias Renwick'], ['little-quay', 'Little Quay House', 'South', 'Delphine Oakes']].map(([slug, name, region, manager]) => ({ slug, name, region, manager, make: ['sample-group/make.mjs', slug], built: 'workspace/exports/group/home_totals.csv' }))] : [PAULS];
const folder = (h) => join(ROOT, 'samples', h.slug);
for (const h of HOMES) {
  if (!has('fresh') && existsSync(join(folder(h), h.built))) continue;
  console.log(`Building ${h.name} (about ${h === PAULS ? 'ten' : 'three'} seconds)…`);
  const [script, ...rest] = h.make;
  const r = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'tools', script), ...rest], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const typed = args.includes('--port') ? args[args.indexOf('--port') + 1] : args.find((a) => /^\d{2,5}$/.test(a));
const first = Number(typed ?? (group ? 8101 : 8090));
// Browsers share sign-ins between ports of one address, so each home of the group gets an address of its own.
// Everything ending in .localhost is this computer.
const url = (h, i) => `http://${group ? `${h.slug}.` : ''}localhost:${first + i}`;
if (group) {
  // As if each home had sent its file to head office.
  const received = join(ROOT, 'samples', 'head-office', 'received'); rmSync(received, { recursive: true, force: true });
  for (const h of HOMES) { mkdirSync(join(received, h.slug), { recursive: true }); copyFileSync(join(folder(h), 'workspace', 'exports', 'group', 'home_totals.csv'), join(received, h.slug, 'home_totals.csv')); }
  const joined = join(ROOT, 'samples', 'head-office', 'all-homes.csv');
  const r = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'group-totals.mjs'), joined, received], { stdio: ['ignore', 'ignore', 'inherit'] }); if (r.status !== 0) process.exit(r.status ?? 1);
  console.log(`\nThree homes of one company: made-up people, not for real residents. Each has its own Paul.\n\n${HOMES.map((h, i) => `  ${h.name.padEnd(18)} ${h.region}   ${url(h, i).padEnd(36)} manager: ${h.manager}`).join('\n')}\n\nHead office is Imogen Hartley, in all three. Rowena Sharpe looks after North, Callum Frayne after South.\nThe joined monthly totals: ${joined}\nStop with Ctrl+C.\n`);
} else console.log(`\nPaul's Home: made-up people, not for real residents.\nOpen ${url(PAULS, 0)} and pick who to be. Good first choices:\n  Fatima Iqbal    the manager\n  Daniel Lewis    a nurse\n  Jake Okafor     the office\nStop with Ctrl+C.\n`);
const children = HOMES.map((h, i) => spawn(process.execPath, ['--no-warnings', join(PAUL, 'server', 'main.mjs'), join(folder(h), 'server'), '--dev-sign-in', '--port', String(first + i), '--now', '2026-12-12T15:30:00Z'], { stdio: 'inherit' }));
const stop = (s) => { for (const c of children) if (c.exitCode === null) c.kill(s); };
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => stop(s));
// One that stops, stops them all: a home that did not start should not go unnoticed.
for (const c of children) c.on('exit', (code) => { stop('SIGTERM'); process.exitCode ||= code ?? 0; });
