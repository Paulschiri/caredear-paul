#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Says whether a home can sign online, and with whose account. It sends nothing and changes nothing.
//   node tools/signing-check.mjs <home folder>
// The key is read from the environment variable PAUL_ESIGN_API_KEY, and is never shown.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fromPaul } from './paul.mjs';

const home = process.argv[2]; const config = home && ['server/config.yaml', 'config.yaml'].map((f) => join(resolve(home), f)).find((f) => existsSync(f));
if (!config) { console.error(home ? `There is no home at ${resolve(home)}.` : 'Usage: node tools/signing-check.mjs <home folder>'); process.exit(2); }
const { loadConfig } = await fromPaul('server/config.mjs'); const { checkSigning } = await fromPaul('server/plugins/esign.mjs');
const r = await checkSigning(loadConfig(config));
console[r.ok ? 'log' : 'error'](r.ok ? r.says : `Not connected. ${r.says}\nSigning on paper still works.`);
process.exitCode = r.ok ? 0 : 1;
