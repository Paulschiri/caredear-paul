// Opening crm.db. Every connection gets the same pragmas, because SQLite does not store them in the file.
// Runtime: node:sqlite (built into Node 22+), so Paul installs with no native build step (D43).

import { DatabaseSync } from 'node:sqlite';

// Must match PRAGMAS in schema/model.mjs; the core tests check that they do.
export const PRAGMAS = [
  ['journal_mode', 'WAL'],
  ['synchronous', 'NORMAL'],
  ['busy_timeout', '5000'],
  ['foreign_keys', 'ON'],
  ['temp_store', 'MEMORY'],
];

export function openDb(path, { readOnly = false, busyTimeoutMs = null } = {}) {
  const db = new DatabaseSync(path, { readOnly });
  for (const [k, v] of PRAGMAS) {
    if (readOnly && k === 'journal_mode') continue;
    db.exec(`PRAGMA ${k} = ${k === 'busy_timeout' && busyTimeoutMs != null ? busyTimeoutMs : v}`);
  }
  return db;
}

// What the core needs to know about a table, read from the database itself rather than from the model,
// so the library works on any crm.db whatever release built it.
export function tableInfo(db, table, cache) {
  if (cache?.has(table)) return cache.get(table);
  const cols = db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all();
  if (!cols.length) throw new Error(`no table ${table}`);
  const names = new Set(cols.map((c) => c.name));
  const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
  const info = {
    table, names, pk,
    versioned: names.has('version'),
    created: names.has('created_at'),
    updated: names.has('updated_at'),
  };
  cache?.set(table, info);
  return info;
}

export const isBusy = (e) => e?.errcode === 5 || /database is locked/i.test(e?.message ?? '');
