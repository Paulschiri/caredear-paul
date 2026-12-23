#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// npm start: opens Paul's Home, the made-up care home, on this computer. Builds it the first time.
// The clock starts at the sample's own "now" (12 December 2026, 15:30), so its day makes sense.
//   npm start                  http://localhost:8090
//   npm start -- --port 9000   another port
//   npm start -- --fresh       throw away changes and build it again

import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PAUL, ROOT, paulState } from './paul.mjs';

const args = process.argv.slice(2);
if (Number(process.versions.node.split('.')[0]) < 22) { console.error(`Paul needs Node.js 22 or newer. This is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }
const state = paulState();
if (!state.commit && !state.noGit) { console.error(state.problem); process.exit(1); }
if (state.problem) console.warn(`Note: ${state.problem} Trying it anyway.`);
const home = join(ROOT, 'samples', 'pauls-home');
if (args.includes('--fresh') || !existsSync(join(home, 'answers.json'))) {
  console.log('Building Paul\'s Home (about ten seconds)…');
  const r = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'sample-home', 'make.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '8090';
console.log(`\nPaul's Home: made-up people, not for real residents.\nOpen http://localhost:${port} and pick who to be. Good first choices:\n  Fatima Iqbal    the manager\n  Daniel Lewis    a nurse\n  Jake Okafor     the office\nStop with Ctrl+C.\n`);
const child = spawn(process.execPath, ['--no-warnings', join(PAUL, 'server', 'main.mjs'), join(home, 'server'), '--dev-sign-in', '--port', port, '--now', '2026-12-12T15:30:00Z'], { stdio: 'inherit' });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
child.on('exit', (c) => process.exit(c ?? 0));
