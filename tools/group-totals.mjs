#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Puts the monthly totals of several homes into one CSV, for head office's own reports (docs/ROLLOUT.md, part 2).
//   node tools/group-totals.mjs <out.csv> <folder>
// The folder holds one home_totals.csv from each home, under any names or in subfolders. Head office needs nothing else
// of Paul's to run this, and no resident's record goes in or comes out.

import { readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCsv } from './lib/csv.mjs';

const COLS = ['home_code', 'home', 'region', 'company', 'month', 'measure', 'value', 'whole_month'];
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function joinTotals(files) {
  const rows = []; const from = new Map(); const problems = [];
  for (const f of files) {
    const list = readCsv(f, COLS); const codes = [...new Set(list.map((r) => r.home_code))];
    if (codes.length !== 1 || !codes[0]) { problems.push(`${f}: this is not the file of one home.`); continue; }
    if (from.has(codes[0])) { problems.push(`${codes[0]} is there twice: ${from.get(codes[0])} and ${f}. Keep the newer one.`); continue; }
    if (list.some((r) => !/^\d{4}-\d\d$/.test(r.month) || !/^\d+(\.\d+)?$/.test(r.value))) { problems.push(`${f}: a month or a number is not as Paul wrote it. Use the file as it came.`); continue; }
    from.set(codes[0], f); rows.push(...list);
  }
  const companies = [...new Set(rows.map((r) => r.company))];
  if (companies.length > 1) problems.push(`These homes belong to different companies: ${companies.join(', ')}.`);
  // A home that has not sent its latest file would make the group look smaller than it is.
  const newest = rows.reduce((m, r) => (r.month > m ? r.month : m), ''); const behind = [...from.keys()].filter((c) => !rows.some((r) => r.home_code === c && r.month === newest));
  rows.sort((a, b) => a.home_code.localeCompare(b.home_code) || a.month.localeCompare(b.month));
  return { rows, problems, homes: [...from.keys()].sort(), newest, behind };
}
export const toCsv = (rows) => `\uFEFF${[COLS, ...rows.map((r) => COLS.map((c) => r[c]))].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [out, folder] = process.argv.slice(2);
  if (!folder) { console.error('Usage: node tools/group-totals.mjs <out.csv> <folder of home_totals files>'); process.exit(2); }
  const target = resolve(out);
  const files = readdirSync(resolve(folder), { recursive: true }).filter((f) => /\.csv$/i.test(f)).map((f) => join(resolve(folder), f)).filter((f) => f !== target).sort();
  if (!files.length) { console.error(`There are no CSV files in ${folder}.`); process.exit(1); }
  try {
    const r = joinTotals(files);
    if (r.problems.length) { console.error(`Nothing was written.\n${r.problems.map((p) => `  ${p}`).join('\n')}`); process.exit(1); }
    writeFileSync(target, toCsv(r.rows));
    console.log(`${r.homes.length} homes (${r.homes.join(', ')}), up to ${r.newest}. Written to ${target}`);
    if (r.behind.length) console.log(`No figures yet for ${r.newest} from: ${r.behind.join(', ')}. Ask for their latest file before comparing homes.`);
  } catch (e) { console.error(`Nothing was written. ${e.message}`); process.exit(1); }
}
