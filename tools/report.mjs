#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// For whoever writes reports, with or without AI. Nothing here opens a real record (docs/REPORTS.md).
//   node tools/report.mjs brief                          everything an AI needs to know to write one, with no real data
//   node tools/report.mjs try reports/open-incidents.json    its made-up cases, then the made-up homes
//   node tools/report.mjs files <report.json> <folder> --from 2026-11-01 --to 2026-11-30 [--record-from 2026-11-04]
//                                                        a trial over CSV files from another system, without Paul

import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALWAYS, LAYOUT } from '../module/reporting/layout.mjs';
import { parse, problems, run, runCases } from '../module/reporting/run.mjs';
import { fromFiles } from './lib/from-files.mjs';
import { fromPaul, ROOT } from './paul.mjs';

const args = process.argv.slice(2); const [command, file, folder] = args; const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const usage = () => { console.error('Usage: node tools/report.mjs brief | try <report.json> | files <report.json> <folder> --from <day> --to <day>'); process.exit(2); };
const show = (r) => { for (const [l, n] of r.facts) console.log(`  ${String(n).padStart(6)}  ${l}`); for (const t of r.tables) { console.log(`\n  ${t.title}\n  ${t.cols.join(' | ')}`); for (const x of t.rows) console.log(`  ${x.cells.join(' | ')}`); if (!t.rows.length) console.log('  None.'); } };
const load = () => { const def = parse(readFileSync(file, 'utf8')); const bad = problems(def); if (bad.length) { console.error(bad.join('\n')); process.exit(1); } const cases = runCases(def); for (const c of cases) console.log(`${c.ok ? 'Right' : 'WRONG'}  ${c.name}${c.ok ? '' : `\n       ${c.wrong.join('\n       ')}`}`); if (cases.some((c) => !c.ok)) process.exit(1); return def; };

export function brief() {
  const table = ([name, t]) => `${name}: ${t.about}\n${Object.entries(t.cols).map(([c, m]) => `  ${c}${m ? `: ${m}` : ''}`).join('\n')}`;
  return `Write a report for a care home as one JSON file. You will never be given a real record, and you do not need one.

The file has: key, title, about, meaning, often, uses, facts, tables, notes, cases.
- key, here and for each list: 3 to 40 small letters, numbers and hyphens, starting with a letter. No underscores.
- title up to 80 characters, about up to 200, meaning up to 2000. notes is a list of sentences.
- meaning: the rules in plain words, so that a manager can say whether they are right. Settle every doubtful case here.
- uses: the tables it reads. Name only those it needs.
- facts: numbers, each { label, sql }. The sql gives one row with one number.
- tables: lists, each { key, title, cols, sql }. The sql gives the columns in that order, and ends with ORDER BY.
- cases: at least two made-up cases, each { name, from, to, today, record_from (may be left out), rows, expect: { facts, tables } }. Work out the right
  answers from the meaning, not from the sql. In a case, today is the same day as to, or later. Times are 2026-12-05 14:30.
  At least one case has to find something. Include what should NOT count, and the exact edge of any limit.
- The sql is SQLite, one SELECT. It may not use the clock or chance: take dates from the period table.
- If the need cannot be met from these tables, say so. Do not guess.

Always there:
${Object.entries(ALWAYS).map(table).join('\n')}

Name in uses:
${Object.entries(LAYOUT).map(table).join('\n')}

An example:
${readFileSync(join(ROOT, 'reports', 'open-incidents.json'), 'utf8')}`;
}
async function tryIt() {
  const def = load(); const { openApp } = await fromPaul('server/app.mjs'); const now = Date.parse('2026-12-12T15:30:00Z');
  for (const slug of ['pauls-home', 'penny-larch', 'little-quay']) {
    const from = join(ROOT, 'samples', slug, 'server'); if (!existsSync(join(from, 'crm.db'))) { console.log(`\n${slug}: not built. Run npm run group once.`); continue; }
    const dir = mkdtempSync(join(tmpdir(), 'caredear-try-')); let app;
    try {
      for (const f of ['crm.db', 'crm.db-wal']) if (existsSync(join(from, f))) copyFileSync(join(from, f), join(dir, f));
      writeFileSync(join(dir, 'config.yaml'), readFileSync(join(from, 'config.yaml'), 'utf8').replace(/^modules:.*$/m, `modules: ["${join(ROOT, 'module').replaceAll('\\', '/')}"]`));
      app = await openApp({ dir, clock: () => now, workers: false, log: () => {} });
      console.log(`\n${slug}, 14 November to 12 December 2026`); show(run(def, app.domain.modules.care.reportRows(def), { from: '2026-11-14', to: '2026-12-12', today: '2026-12-12', record_from: app.domain.modules.care.recordFrom() }));
    } finally { await app?.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
function files() {
  const def = load(); const from = flag('--from'); const to = flag('--to'); if (!folder || ![from, to].every((d) => /^\d{4}-\d\d-\d\d$/.test(d ?? '')) || to < from) usage();
  console.log(`\n${def.title}, ${from} to ${to}. TRIAL: nobody has approved these figures.`); show(run(def, fromFiles(def, folder), { from, to, today: flag('--today') ?? to, record_from: flag('--record-from') }));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) try { if (command === 'brief') console.log(brief()); else if (command === 'try' && file) await tryIt(); else if (command === 'files' && file) files(); else usage(); } catch (e) { console.error(e.message); process.exit(1); }
