// The one write path into crm.db (WRITE_PATH in the architecture).
// Every change runs in a BEGIN IMMEDIATE transaction together with its audit row and any outbox row:
// all of them commit, or none do. Updates to versioned records name the version they change;
// a stale version is refused with a ConflictError and nothing is written.
// Role, client access and config checks belong to the server layer above this (phase 5).

import { randomBytes } from 'node:crypto';
import { tableInfo, isBusy } from './db.mjs';
import { auditHash, contentHash, lastAudit, GENESIS, NO_AUDIT } from './audit.mjs';

export class ConflictError extends Error {
  constructor(table, key, version, current) {
    super(current == null ? `${table} ${key} no longer exists` : `${table} ${key} is at version ${current}, not ${version}: someone else changed it`);
    this.code = 'conflict'; this.table = table; this.key = key; this.version = version; this.current = current;
  }
}
export class BusyError extends Error {
  constructor(cause) { super('crm.db is busy with another write; try again'); this.code = 'busy'; this.cause = cause; }
}

// Columns that say nothing about what changed, left out of changed_fields_json.
const QUIET = new Set(['id', 'created_at', 'updated_at', 'version']);

// Ids and salts come from the system's random source. A script that builds a sample may seed it, so that two builds
// are the same. Never call this in a server that holds real records: its salts could then be guessed.
let bytes = randomBytes;
export function seedRandomForSamples(byte) { bytes = byte ? (n) => Buffer.from(Array.from({ length: n }, () => byte())) : randomBytes; }

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function ulid(ms, rand = () => bytes(1)[0] / 256) {
  let t = '';
  for (let i = 0, n = ms; i < 10; i++) { t = CROCKFORD[n % 32] + t; n = Math.floor(n / 32); }
  let r = '';
  for (let i = 0; i < 16; i++) r += CROCKFORD[Math.floor(rand() * 32)];
  return t + r;
}

const iso = (ms) => new Date(ms).toISOString();
const sqlName = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad name ${s}`); return s; };

// clock() gives ms since 1970; newId(prefix, ms) makes ids for rows the core creates itself (outbox).
// newSalt() gives a record's 32-character salt (see content_salts).
// The sample firms pass a fixed clock and seeded ids and salts so every run is identical.
// onCommit(changes, at) runs after each COMMIT (the projection worker listens here); its errors never undo the change.
export function createWriter(db, { clock = () => Date.now(), newId = (p, ms) => `${p}_${ulid(ms)}`, newSalt = () => bytes(16).toString('hex'), onCommit = null } = {}) {
  const info = new Map();
  const stmts = new Map();
  const prep = (sql) => { let s = stmts.get(sql); if (!s) stmts.set(sql, (s = db.prepare(sql))); return s; };
  const t = (table) => tableInfo(db, table, info);
  const keyOf = (ti, row) => ti.pk.length ? ti.pk.map((c) => row[c]).join('/') : null;
  // The fingerprint of a row as it now is in the database, defaults included. A redaction takes a new salt,
  // so the fingerprints of the erased words stay on the chain but can no longer be matched with a guess.
  function fingerprint(table, ti, pkValues, action) {
    if (!ti.pk.length) return null;
    const id = pkValues.join('/');
    const row = prep(`SELECT * FROM ${table} WHERE ${ti.pk.map((c) => `${c} = ?`).join(' AND ')}`).get(...pkValues);
    let salt = action === 'redact' ? null : prep('SELECT salt FROM content_salts WHERE table_name = ? AND record_id = ?').get(table, id)?.salt;
    if (!salt) { salt = newSalt(); prep('INSERT OR REPLACE INTO content_salts (table_name, record_id, salt) VALUES (?, ?, ?)').run(table, id, salt); }
    return contentHash(salt, table, id, row);
  }
  let open = false;
  const listeners = onCommit ? [onCommit] : [];

  // fn(tx) runs inside one transaction; its return value is returned after COMMIT.
  // actor: { kind: 'user' | 'plugin' | 'system', id, assistedBy? (an ai_proposals id) }; at: optional fixed time.
  function transaction(actor, fn, { at = null } = {}) {
    if (open) throw new Error('transactions do not nest; pass tx down instead');
    if (!['user', 'plugin', 'system'].includes(actor?.kind) || !actor.id) throw new Error('every write needs an actor');
    try { db.exec('BEGIN IMMEDIATE'); } catch (e) { throw isBusy(e) ? new BusyError(e) : e; }
    open = true;
    try {
      // Checked at COMMIT, so one unit of work may insert a client and the site it names in either order.
      db.exec('PRAGMA defer_foreign_keys = ON');
      const last = lastAudit(db);
      let prev = last?.row_hash ?? GENESIS;
      // Audit time never goes backwards, even if the machine's clock does.
      let ms = at ?? clock();
      if (last && iso(ms) < last.at) ms = Date.parse(last.at);
      const stamp = iso(ms);
      const changes = [];

      const audit = (action, table, recordId, fields, content = null) => {
        const changed = JSON.stringify(fields);
        const h = auditHash(prev, stamp, actor.kind, actor.id, actor.assistedBy ?? null, action, table, recordId, changed, content);
        prep(`INSERT INTO audit_log (at, actor_kind, actor_id, assisted_by, action, table_name, record_id, changed_fields_json, content_hash, prev_hash, row_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(stamp, actor.kind, actor.id, actor.assistedBy ?? null, action, table, recordId, changed, content, prev, h);
        prev = h;
      };

      const tx = {
        at: stamp,
        ms,
        insert(table, row) {
          const ti = t(sqlName(table));
          const r = { ...row };
          if (ti.created) r.created_at ??= stamp;
          if (ti.updated) r.updated_at ??= stamp;
          if (ti.versioned) r.version ??= 1;
          const cols = Object.keys(r).filter((c) => r[c] !== undefined);
          for (const c of cols) if (!ti.names.has(c)) throw new Error(`${table} has no column ${c}`);
          prep(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => r[c]));
          // An INTEGER PRIMARY KEY left out is given by SQLite.
          if (ti.pk.length === 1 && r[ti.pk[0]] == null) r[ti.pk[0]] = prep('SELECT last_insert_rowid() n').get().n;
          const key = keyOf(ti, r);
          if (!NO_AUDIT.has(table)) audit('insert', table, key == null ? null : String(key), cols.filter((c) => !QUIET.has(c)), fingerprint(table, ti, ti.pk.map((c) => r[c]), 'insert'));
          changes.push({ table, key, action: 'insert' });
          return r;
        },
        // key: an id, or { col: value } for a composite key. version: required for versioned tables.
        // Returns the new version (or null for an unversioned table).
        update(table, key, fields, { version = null, action = 'update' } = {}) {
          const ti = t(sqlName(table));
          const where = typeof key === 'object' && key !== null ? key : { [ti.pk[0] ?? 'id']: key };
          const cols = Object.keys(fields);
          if (!cols.length) throw new Error('nothing to update');
          for (const c of [...cols, ...Object.keys(where)]) if (!ti.names.has(c)) throw new Error(`${table} has no column ${c}`);
          if (ti.pk.some((c) => cols.includes(c))) throw new Error(`${table}: a record's key never changes`);
          if (ti.versioned && version == null) throw new Error(`${table} is versioned: name the version you are changing`);
          let sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}`;
          if (ti.versioned) sql += ', version = version + 1';
          if (ti.updated && !cols.includes('updated_at')) sql += `, updated_at = '${stamp}'`;
          const wc = Object.keys(where);
          sql += ` WHERE ${wc.map((c) => `${c} = ?`).join(' AND ')}${ti.versioned ? ' AND version = ?' : ''}`;
          // The row's own key, whatever columns it was named by.
          const pkValues = ti.pk.length ? Object.values(prep(`SELECT ${ti.pk.join(', ')} FROM ${table} WHERE ${wc.map((c) => `${c} = ?`).join(' AND ')}`).get(...wc.map((c) => where[c])) ?? {}) : [];
          const res = prep(sql).run(...cols.map((c) => fields[c]), ...wc.map((c) => where[c]), ...(ti.versioned ? [version] : []));
          const recordId = pkValues.length ? pkValues.join('/') : String(Object.values(where).join('/'));
          if (res.changes === 0) {
            const cur = ti.versioned ? prep(`SELECT version FROM ${table} WHERE ${wc.map((c) => `${c} = ?`).join(' AND ')}`).get(...wc.map((c) => where[c])) : null;
            if (ti.versioned) throw new ConflictError(table, recordId, version, cur?.version ?? null);
            throw new Error(`${table} ${recordId} not found`);
          }
          if (res.changes > 1) throw new Error(`update of ${table} ${recordId} matched ${res.changes} rows`);
          if (!NO_AUDIT.has(table)) audit(action, table, recordId, cols, fingerprint(table, ti, pkValues, action));
          changes.push({ table, key: recordId, action });
          return ti.versioned ? version + 1 : null;
        },
        archive(table, id, version) {
          return tx.update(table, id, { archived_at: stamp }, { version, action: 'archive' });
        },
        // Work for an outside service, saved with the change. Its id is the idempotency key.
        outbox({ plugin, action, payload, recordTable = null, recordId = null, nextAttemptAt = null }) {
          return tx.insert('plugin_outbox', {
            id: newId('obx', ms), plugin, action, payload_json: JSON.stringify(payload),
            record_table: recordTable, record_id: recordId, next_attempt_at: nextAttemptAt ?? stamp,
          }).id;
        },
        // Something done that changes no row but must be on the record (an export, a sign-in, a settings change).
        note(action, table = null, recordId = null, fields = []) { audit(action, table, recordId, fields); },
      };

      const result = fn(tx);
      if (result && typeof result.then === 'function') throw new Error('the transaction function must be synchronous');
      db.exec('COMMIT');
      open = false;
      for (const f of listeners) { try { f(changes, stamp); } catch (e) { console.error('after-commit listener failed:', e.message); } }
      return { result, at: stamp, changes };
    } catch (e) {
      if (open) { try { db.exec('ROLLBACK'); } catch { /* already rolled back by SQLite */ } open = false; }
      throw isBusy(e) ? new BusyError(e) : e;
    }
  }

  return { transaction, db, onCommit: (f) => { listeners.push(f); return () => listeners.splice(listeners.indexOf(f), 1); } };
}
