// SPDX-License-Identifier: AGPL-3.0-or-later
// Reads a CSV that Excel saved: rows as { column: text }. Commas or semicolons, quotes, and a first row of names.

import { readFileSync } from 'node:fs';

export function parseCsv(text, name = 'the file') {
  const t = text.replace(/^\uFEFF/, ''); const first = t.slice(0, t.search(/\r?\n|$/));
  const sep = first.includes(',') || !first.includes(';') ? ',' : ';';
  const rows = []; let row = []; let cell = ''; let quoted = false;
  const endRow = () => { row.push(cell); cell = ''; rows.push(row); row = []; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') endRow(); else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error(`${name}: a quote is opened and never closed.`);
  if (cell || row.length) endRow();
  const [head = [], ...body] = rows; const cols = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  // Empty rows are kept as empty, so that row numbers in messages match the ones in Excel.
  return { cols, rows: body.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? '']))) };
}

export function readCsv(path, needed) {
  const name = path.split(/[\\/]/).pop(); let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)); } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`There is no ${name} at ${path}.`);
    if (e.code === 'EBUSY') throw new Error(`${name} is open in another program. Close it and try again.`);
    throw new Error(`${name} is not saved as UTF-8. In Excel choose Save As, then "CSV UTF-8 (Comma delimited)".`);
  }
  const { cols, rows } = parseCsv(text, name);
  const missing = needed.filter((c) => !cols.includes(c));
  if (missing.length) throw new Error(`${name} has no column called ${missing.join(', ')}. The first row must hold the column names.`);
  while (rows.length && Object.values(rows.at(-1)).every((v) => !v.trim())) rows.pop();
  return rows;
}
