// SPDX-License-Identifier: AGPL-3.0-or-later
// Finds Paul and checks it is the exact version this module is built on (paul.json).
//   node tools/paul.mjs          say which Paul is used, and fail if it is not the pinned one
//   node tools/paul.mjs --pin    pin the Paul that is there now (after all checks pass against it)
// PAUL_DIR names another folder. PAUL_ANY=1 lets a developer work against a Paul that is not pinned.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PIN = join(ROOT, 'paul.json');
export const PAUL = resolve(ROOT, process.env.PAUL_DIR ?? '../paul');
export const fromPaul = (path) => import(pathToFileURL(join(PAUL, path)).href);

export function paulState() {
  if (!existsSync(join(PAUL, 'modules', 'index.mjs'))) return { problem: `No Paul with modules at ${PAUL}. Put the paul repo beside this one, or set PAUL_DIR.` };
  if (!existsSync(join(PAUL, '.git'))) return { noGit: true, problem: 'Paul was not fetched with git, so its version cannot be checked.' };
  const git = (...a) => execFileSync('git', ['-C', PAUL, ...a], { encoding: 'utf8' }).trim();
  const pin = existsSync(PIN) ? JSON.parse(readFileSync(PIN, 'utf8')) : {};
  const commit = git('rev-parse', 'HEAD');
  const changed = git('status', '--porcelain', '--untracked-files=no') !== '';
  const problem = commit !== pin.commit ? `Paul is at ${commit.slice(0, 8)}, but this module was built on ${String(pin.commit).slice(0, 8)}. To get that one: git -C "${PAUL}" checkout ${pin.commit}` : changed ? 'Paul has changes that are not committed.' : null;
  return { commit, changed, pin, problem };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = paulState();
  if (process.argv.includes('--pin')) {
    if (!s.commit || s.changed) { console.error(s.changed ? 'Paul has changes that are not committed: commit them first.' : s.problem); process.exit(1); }
    const { VERSION } = await fromPaul('tools/docs/content.mjs');
    writeFileSync(PIN, `${JSON.stringify({ version: VERSION, commit: s.commit }, null, 2)}\n`);
    console.log(`Pinned Paul ${VERSION} at ${s.commit}`);
  } else if (s.problem && process.env.PAUL_ANY !== '1') { console.error(`${s.problem}\nCheck out the pinned one, run "npm run pin" once the checks pass, or set PAUL_ANY=1.`); process.exit(1); }
  else console.log(s.problem ? `Not the pinned Paul: ${s.problem}` : `Paul ${s.pin.version} at ${s.commit.slice(0, 8)}`);
}
