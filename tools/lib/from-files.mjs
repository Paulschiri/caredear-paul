// SPDX-License-Identifier: AGPL-3.0-or-later
// Fills the plain tables a report reads from CSV files that another system saved. map.json says which file and column
// is which. Nothing is guessed: a value or a date it does not know stops it, because a quiet gap would look like a zero.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAYOUT } from '../../module/reporting/layout.mjs';
import { readCsv } from './csv.mjs';

const head = (h) => h.trim().toLowerCase().replace(/\s+/g, '_'); // as readCsv names them
const IS_TIME = /_at$|_for$|^first_moved_in$/; const IS_DAY = /_on$/;
// Day first, as in Britain, or 2026-12-05. Seconds are dropped.
function when(v, day) {
  const m = /^(?:(\d{4})-(\d\d)-(\d\d)|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:[ T](\d{1,2}):(\d\d)(?::\d\d)?)?$/.exec(v); if (!m) return null;
  const two = (x) => String(x).padStart(2, '0'); const d = m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${two(m[5])}-${two(m[4])}`;
  if (Number.isNaN(Date.parse(d)) || new Date(Date.parse(d)).toISOString().slice(0, 10) !== d || Number(m[7] ?? 0) > 23 || Number(m[8] ?? 0) > 59) return null;
  return day ? d : m[7] ? `${d} ${two(m[7])}:${m[8]}` : null;
}
export function fromFiles(def, folder) {
  const mapFile = join(folder, 'map.json'); const map = existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, 'utf8')) : null; const bad = []; const out = {};
  for (const t of def.uses) {
    const m = map ? map[t] : { file: `${t}.csv`, columns: Object.fromEntries(Object.keys(LAYOUT[t].cols).map((c) => [c, c])) };
    if (!m) { bad.push(`map.json does not say where ${t} comes from.`); continue; }
    for (const c of Object.keys(m.columns)) if (!Object.hasOwn(LAYOUT[t].cols, c)) bad.push(`map.json: ${t} has no column ${c}.`);
    // Only what is mapped can be asked for.
    const words = JSON.stringify([def.facts, def.tables]); for (const c of Object.keys(LAYOUT[t].cols)) if (!m.columns[c] && new RegExp(`\\b${c}\\b`).test(words)) bad.push(`The report may need ${t}.${c}, and map.json does not say where it is.`);
    out[t] = readCsv(join(folder, m.file), Object.values(m.columns).map(head)).map((r, i) => Object.fromEntries(Object.entries(m.columns).map(([c, from]) => {
      const v = r[head(from)].trim(); const at = `${m.file} row ${i + 2}, ${from}`; if (!v) return [c, null];
      if (IS_TIME.test(c) || IS_DAY.test(c)) { const d = when(v, IS_DAY.test(c)); if (!d) bad.push(`${at}: "${v}" is not a ${IS_DAY.test(c) ? 'date' : 'date with a time'}.`); return [c, d]; }
      if (m.values?.[c]) { if (!Object.hasOwn(m.values[c], v)) bad.push(`${at}: map.json does not say what "${v}" means.`); return [c, m.values[c][v] ?? null]; }
      return [c, c === 'number' && /^\d{1,9}$/.test(v) ? Number(v) : v];
    })));
  }
  if (bad.length) throw new Error([...new Set(bad)].slice(0, 20).join('\n'));
  return out;
}
