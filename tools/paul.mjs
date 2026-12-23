// SPDX-License-Identifier: AGPL-3.0-or-later
// Paul, the general engine, is in engine/: an exact copy of the parts of it that a care home needs. Do not change it here.
// engine/engine.json has each file's fingerprint, so a changed or missing file is noticed.
//   node tools/paul.mjs                  say which Paul this is, and fail if the copy is not as it came
//   node tools/paul.mjs --copy <folder>  for the maintainer: take a new copy from Paul's own project (default ../paul)
// PAUL_DIR names another folder, to try a Paul that has not been copied yet.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'engine'); const LIST = join(ENGINE, 'engine.json');
export const PAUL = resolve(ROOT, process.env.PAUL_DIR ?? 'engine');
export const fromPaul = (path) => import(pathToFileURL(join(PAUL, path)).href);

// What is copied: the program, and the few parts of its tests that ours use. Not its own documents, samples or trades.
const WANTED = [/^core\/[^/]+$/, /^server\/(?!test\/)/, /^server\/test\/helpers\.mjs$/, /^workers\/[^/]+$/, /^modules\/index\.mjs$/, /^modules\/test\/fixture\//, /^packs\/engine\.mjs$/,
  /^schema\/(build\.mjs|model\.mjs|schema\.sql|migrations\/.+)$/, /^tools\/(pack|fakesign)\//, /^tools\/(verify|lib\/time)\.mjs$/, /^docs\/(MODULES|DATA-MODEL)\.md$/];
const print = (s) => createHash('sha256').update(s.replaceAll('\r\n', '\n')).digest('hex');
const filesIn = (dir, at = '') => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));

export function paulState() {
  if (!existsSync(join(PAUL, 'modules', 'index.mjs'))) return { missing: true, problem: `There is no Paul in ${PAUL}. Fetch this project again.` };
  if (PAUL !== resolve(ENGINE)) return { other: true, problem: `This uses the Paul in ${PAUL}, not the copy in engine/.` };
  const { version, files } = JSON.parse(readFileSync(LIST, 'utf8')); const there = filesIn(ENGINE).filter((f) => !['engine.json', 'README.md'].includes(f));
  const wrong = [...Object.keys(files).filter((f) => !there.includes(f) || print(readFileSync(join(ENGINE, f), 'utf8')) !== files[f]), ...there.filter((f) => !Object.hasOwn(files, f))];
  return { version, wrong, problem: wrong.length ? `These files in engine/ are not as they came: ${wrong.slice(0, 5).join(', ')}${wrong.length > 5 ? ` and ${wrong.length - 5} more` : ''}.` : null };
}

async function copy(from) {
  const git = (...a) => execFileSync('git', ['-C', from, ...a], { encoding: 'utf8', maxBuffer: 50_000_000 });
  if (git('status', '--porcelain').trim()) { console.error('Paul has changes that are not committed: commit them first.'); process.exit(1); }
  const list = git('ls-files').split('\n').filter((f) => WANTED.some((w) => w.test(f))); const files = {};
  // Everything a copied file imports has to be copied too.
  const lost = list.filter((f) => f.endsWith('.mjs')).flatMap((f) => [...git('show', `HEAD:${f}`).matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+)'/g)].map((m) => posix.join(posix.dirname(f), m[1])).filter((x) => !list.includes(x)).map((x) => `${f} needs ${x}`));
  if (lost.length) { console.error(`Not copied. Add these to WANTED:\n${[...new Set(lost)].join('\n')}`); process.exit(1); }
  for (const d of readdirSync(ENGINE, { withFileTypes: true })) if (d.isDirectory()) rmSync(join(ENGINE, d.name), { recursive: true });
  for (const f of list) { const s = git('show', `HEAD:${f}`); mkdirSync(dirname(join(ENGINE, f)), { recursive: true }); writeFileSync(join(ENGINE, f), s); files[f] = print(s); }
  const { VERSION } = await import(pathToFileURL(join(from, 'tools/pack/skills.mjs')).href);
  writeFileSync(LIST, `${JSON.stringify({ version: VERSION, commit: git('rev-parse', 'HEAD').trim(), files }, null, 1)}\n`);
  console.log(`Copied Paul ${VERSION}: ${list.length} files. Now rebuild the samples and run the checks.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--copy');
  if (at > 0) await copy(resolve(ROOT, process.argv[at + 1] ?? '../paul'));
  else { const s = paulState(); if (s.problem && !s.other) { console.error(s.problem); process.exit(1); } console.log(s.problem ?? `Paul ${s.version}, as it came`); }
}
