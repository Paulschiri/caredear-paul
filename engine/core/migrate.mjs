// The migrations runner. Migrations are numbered files (001_init.sql, 002_….sql) shipped with a release.
// Each runs in its own transaction with its schema_migrations row and a 'migration' audit row.
// A migration that was changed after it ran, a missing number, or a database newer than the release is refused.
// Paul's migrations run first; a module's (modules/index.mjs) follow with their own numbering.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditHash, lastAudit, GENESIS } from './audit.mjs';

export class MigrationError extends Error { constructor(m) { super(m); this.code = 'migration'; } }

export const checksum = (sql) => `sha256:${createHash('sha256').update(sql).digest('hex')}`;

export function readMigrations(dir) {
  const list = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => {
    const m = /^(\d{3})_([a-z0-9_]+)\.sql$/.exec(f);
    if (!m) throw new MigrationError(`${f} is not named NNN_name.sql`);
    const sql = readFileSync(join(dir, f), 'utf8');
    return { version: Number(m[1]), name: `${m[1]}_${m[2]}`, sql, checksum: checksum(sql) };
  });
  list.forEach((m, i) => { if (m.version !== i + 1) throw new MigrationError(`migration ${String(i + 1).padStart(3, '0')} is missing`); });
  return list;
}

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

// What is in the database now: each object's kind, name, table and SQL.
const objects = (db) => new Map(db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all().map((o) => [`${o.type} ${o.name}`, o]));

// A module's migration may add, change or drop only what belongs to that module: its own tables and views, and
// indexes and triggers on its own tables. Paul's tables and another module's are left exactly as they were.
function checkOwn(src, before, after) {
  const mine = (o) => (o.type === 'table' ? src.tables.includes(o.name) : o.type === 'view' ? src.views.includes(o.name) : src.tables.includes(o.tbl_name));
  for (const [k, o] of new Map([...before, ...after])) {
    if (before.get(k)?.sql === after.get(k)?.sql && before.has(k) === after.has(k)) continue;
    if (!mine(o)) throw new Error(`the ${src.module} module may not ${!before.has(k) ? 'add' : !after.has(k) ? 'drop' : 'change'} ${k}, which is not in its model`);
    if (o.type === 'table' && after.has(k) && !/\bSTRICT\s*$/i.test(after.get(k).sql)) throw new Error(`table ${o.name} must be STRICT`);
  }
}

// sources: Paul's migrations folder, or a list [{ module: 'paul', dir }, { module, dir, tables, views }, …], Paul first.
// Each source keeps its own unbroken numbering. Returns the migrations applied now (a module's as module/name).
// at: fixed time (ms) for deterministic builds; actor id for the audit row.
export function migrate(db, sources, { at = null, clock = () => Date.now(), actorId = 'sys_migrate' } = {}) {
  const list = typeof sources === 'string' ? [{ module: 'paul', dir: sources }] : sources;
  if (list[0]?.module !== 'paul') throw new MigrationError("Paul's own migrations come first");
  const plan = list.map((s) => ({ tables: [], views: [], ...s, all: s.dir ? readMigrations(s.dir) : [] }));
  const done = hasTable(db, 'schema_migrations') ? db.prepare('SELECT module, version, name, checksum FROM schema_migrations ORDER BY module, version').all() : [];
  // Everything is checked before anything runs.
  for (const d of done) {
    const src = plan.find((s) => s.module === d.module);
    if (!src) throw new MigrationError(`crm.db holds the ${d.module} module's records, but config.yaml does not name that module`);
    const what = d.module === 'paul' ? d.name : `${d.module}/${d.name}`;
    const m = src.all[d.version - 1];
    if (!m) throw new MigrationError(`crm.db has migration ${what}, which this release does not know: install the newer release`);
    if (m.checksum !== d.checksum) throw new MigrationError(`migration ${what} was changed after it ran`);
  }
  const applied = [];
  for (const src of plan) for (const m of src.all.slice(done.filter((d) => d.module === src.module).length)) {
    const what = src.module === 'paul' ? m.name : `${src.module}/${m.name}`;
    db.exec('BEGIN IMMEDIATE');
    try {
      const before = src.module === 'paul' ? null : objects(db);
      db.exec(m.sql);
      if (before) checkOwn(src, before, objects(db));
      const stamp = new Date(at ?? clock()).toISOString();
      db.prepare('INSERT INTO schema_migrations (module, version, name, checksum, applied_at) VALUES (?, ?, ?, ?, ?)').run(src.module, m.version, m.name, m.checksum, stamp);
      if (hasTable(db, 'audit_log')) {
        const last = lastAudit(db);
        const prev = last?.row_hash ?? GENESIS;
        const changed = JSON.stringify(['name', 'checksum']);
        const s = last && stamp < last.at ? last.at : stamp;
        const id = `${src.module}/${m.version}`;
        db.prepare(`INSERT INTO audit_log (at, actor_kind, actor_id, assisted_by, action, table_name, record_id, changed_fields_json, prev_hash, row_hash)
          VALUES (?, 'system', ?, NULL, 'migration', 'schema_migrations', ?, ?, ?, ?)`)
          .run(s, actorId, id, changed, prev, auditHash(prev, s, 'system', actorId, null, 'migration', 'schema_migrations', id, changed));
      }
      db.exec('COMMIT');
      applied.push(what);
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* nothing open */ }
      throw e instanceof MigrationError ? e : new MigrationError(`migration ${what} failed and was rolled back: ${e.message}`);
    }
  }
  return applied;
}
