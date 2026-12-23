// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs one report in a process of its own, over a copy in memory that holds only the tables the report names. The record
// itself is not here to be reached or changed, and a query that never ends is killed with the process.

import { DatabaseSync } from 'node:sqlite';

const MOST = 2000;
const { tables, facts, lists } = JSON.parse(await new Promise((ok) => { let s = ''; process.stdin.setEncoding('utf8').on('data', (c) => { s += c; }).on('end', () => ok(s)); }));
let out; let at = '';
try {
  const box = new DatabaseSync(':memory:');
  for (const [name, { cols, rows }] of Object.entries(tables)) {
    box.exec(`CREATE TABLE "${name}" (${cols.map((c) => `"${c}"`).join(', ')})`);
    const put = box.prepare(`INSERT INTO "${name}" VALUES (${cols.map(() => '?').join(', ')})`);
    box.exec('BEGIN'); for (const r of rows) put.run(...cols.map((c) => r[c] ?? null)); box.exec('COMMIT');
  }
  box.exec('PRAGMA query_only = ON');
  // As a sub-select, only one SELECT can run. Columns are taken by place, so two may have the same name.
  const ask = (sql, width) => { const names = Array.from({ length: width }, (_, i) => `c${i}`); return box.prepare(`WITH answer(${names.join(', ')}) AS (${sql}\n) SELECT * FROM answer LIMIT ${MOST + 1}`).all().map((r) => names.map((c) => r[c])); };
  out = { facts: [], lists: [] };
  for (const f of facts) { at = f.label; const r = ask(f.sql, 1); if (r.length !== 1) throw new Error('it has to give one number'); out.facts.push(r[0][0]); }
  for (const l of lists) { at = l.title; const r = ask(l.sql, l.width); if (r.length > MOST) throw new Error(`it gives more than ${MOST} rows: choose fewer days`); out.lists.push(r); }
} catch (e) { out = { error: `${at ? `"${at}": ` : ''}${e.message}` }; }
process.stdout.write(JSON.stringify(out));
