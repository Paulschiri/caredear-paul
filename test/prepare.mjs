// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs before the tests (npm's "pretest"): builds Paul's Home once if it isn't there yet. The test files run side by
// side, and on a new download each of them would otherwise build it at the same time, in the same folder.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'samples', 'pauls-home', 'server', 'crm.db'))) {
  execFileSync(process.execPath, ['--no-warnings', join(root, 'tools', 'sample-home', 'make.mjs')], { stdio: 'inherit' });
}
