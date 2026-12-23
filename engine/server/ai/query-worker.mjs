// Runs one AI query in its own process, so it can be killed at the time limit: SQLite cannot be
// interrupted from JavaScript in Node 22, and a stopped thread would keep running inside SQLite.
// 1. Opens crm.db read-only and reads the person's allowed clients.
// 2. Copies the rows of the views the query names, cut down to those clients, into an in-memory database.
// 3. Closes crm.db, makes the in-memory database query-only, and runs the query wrapped as a sub-select,
//    so only a single SELECT can run. Base tables, other clients' rows and crm.db itself are not there to reach.

import { DatabaseSync } from 'node:sqlite';

process.once('message', (job) => { process.send(run(job), () => process.exit(0)); });

// filters: view name -> how it is cut down to one person (server/ai/views.mjs). A view not in it does not exist here.
function run({ dbPath, userId, everyone, sql, filters, maxRows }) {
const t0 = Date.now();
try {
  const src = new DatabaseSync(dbPath, { readOnly: true });
  src.exec('PRAGMA busy_timeout = 2000');
  const allowed = src.prepare('SELECT client_id FROM v_user_clients WHERE user_id = ?').all(userId).map((r) => r.client_id);
  const A = `(${allowed.map((id) => `'${id.replace(/'/g, "''")}'`).join(',') || "''"})`;
  const named = [...new Set((sql.match(/\bv_ai_[a-z0-9_]+\b/gi) ?? []).map((n) => n.toLowerCase()))].filter((n) => Object.hasOwn(filters, n));
  const box = new DatabaseSync(':memory:');
  let copied = 0;
  for (const name of named) {
    const q = filters[name].replaceAll('$A', A).replaceAll('$U', `'${userId.replace(/'/g, "''")}'`).replaceAll('$EVERYONE', everyone ? '1' : '0');
    const rows = src.prepare(q).all();
    // Each filter keeps its view's columns, in order.
    const cols = src.prepare('SELECT name FROM pragma_table_info(?)').all(name).map((r) => r.name);
    box.exec(`CREATE TABLE "${name}" (${cols.map((c) => `"${c}"`).join(', ')})`);
    const ins = box.prepare(`INSERT INTO "${name}" VALUES (${cols.map(() => '?').join(', ')})`);
    box.exec('BEGIN');
    for (const r of rows) ins.run(...cols.map((c) => r[c]));
    box.exec('COMMIT');
    copied += rows.length;
  }
  src.close();
  box.exec('PRAGMA query_only = ON');
  const body = sql.trim().replace(/;\s*$/, '');
  const rows = box.prepare(`SELECT * FROM (${body}) LIMIT ${maxRows + 1}`).all();
  return { ok: true, rows: rows.slice(0, maxRows), truncated: rows.length > maxRows, views: named, copied, ms: Date.now() - t0 };
} catch (e) {
  return { ok: false, error: e.message, ms: Date.now() - t0 };
}
}
