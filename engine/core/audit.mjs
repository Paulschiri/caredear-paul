// The audit chain: hashing, verifying and daily anchors.
// row_hash = SHA-256 over the previous hash and the canonical row, so changing, removing or reordering
// any row breaks every hash after it. The daily anchor (each day's last hash, emailed to the owner)
// is the copy outside the machine that a rewritten chain cannot match.

import { createHash } from 'node:crypto';

export const GENESIS = `sha256:${'0'.repeat(64)}`;

export const auditHash = (prev, at, kind, actorId, assistedBy, action, table, recordId, changed, content = null) =>
  `sha256:${createHash('sha256').update([prev, at, kind, actorId, assistedBy ?? '', action, table ?? '', recordId ?? '', changed, content ?? ''].join('|')).digest('hex')}`;

// The fingerprint of a whole row: SHA-256 over its salt, table, key and every column that holds a value, by name.
// Empty columns are left out, so a migration that adds a nullable column changes no fingerprint. A migration that
// changes what existing rows say must do it through the writer, or the check below reports those rows.
export function contentHash(salt, table, recordId, row) {
  const cols = Object.keys(row).filter((c) => row[c] != null).sort().map((c) => [c, row[c]]);
  return `sha256:${createHash('sha256').update(JSON.stringify([salt, table, recordId, cols])).digest('hex')}`;
}

export const lastAudit = (db) => db.prepare('SELECT seq, at, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1').get() ?? null;

// Re-hashes the chain. From an anchor, only the rows after it are hashed, starting from the anchor's
// head hash, which is how the nightly check stays quick on a big log.
// Returns { ok, rows, head, problem } where problem names the first bad row.
export function verifyChain(db, { fromAnchor = null } = {}) {
  let prev = GENESIS;
  let after = 0;
  if (fromAnchor) {
    const a = db.prepare('SELECT last_seq, head_hash FROM daily_anchors WHERE day = ?').get(fromAnchor);
    if (!a) return { ok: false, rows: 0, head: null, problem: `no anchor for ${fromAnchor}` };
    const row = db.prepare('SELECT row_hash FROM audit_log WHERE seq = ?').get(a.last_seq);
    if (!row || row.row_hash !== a.head_hash) return { ok: false, rows: 0, head: null, problem: `anchor ${fromAnchor} does not match row ${a.last_seq}` };
    prev = a.head_hash;
    after = a.last_seq;
  }
  let rows = 0;
  let expectSeq = after + 1;
  let lastAt = '';
  // Read in pages: steady memory on a big log (node:sqlite's iterate() is not reliable in Node 22.13).
  const page = db.prepare('SELECT * FROM audit_log WHERE seq > ? ORDER BY seq LIMIT 5000');
  for (let batch = page.all(after); batch.length; batch = page.all(batch[batch.length - 1].seq)) for (const r of batch) {
    if (r.seq !== expectSeq) return { ok: false, rows, head: prev, problem: `row ${expectSeq} is missing` };
    if (r.prev_hash !== prev) return { ok: false, rows, head: prev, problem: `row ${r.seq} does not follow row ${r.seq - 1}` };
    const h = auditHash(prev, r.at, r.actor_kind, r.actor_id, r.assisted_by, r.action, r.table_name, r.record_id, r.changed_fields_json, r.content_hash);
    if (h !== r.row_hash) return { ok: false, rows, head: prev, problem: `row ${r.seq} was changed after it was written` };
    if (r.at < lastAt) return { ok: false, rows, head: prev, problem: `row ${r.seq} is earlier than the row before it` };
    prev = h; lastAt = r.at; rows++; expectSeq++;
  }
  if (!fromAnchor) {
    const bad = db.prepare('SELECT d.day FROM daily_anchors d LEFT JOIN audit_log a ON a.seq = d.last_seq WHERE a.row_hash IS NOT d.head_hash ORDER BY d.day LIMIT 1').get();
    if (bad) return { ok: false, rows, head: prev, problem: `anchor ${bad.day} does not match the chain` };
  }
  return { ok: true, rows, head: prev, problem: null };
}

// Tables with no audit row of their own: the logs, their anchors and salts, and the migrations list.
export const NO_AUDIT = new Set(['audit_log', 'ai_query_log', 'daily_anchors', 'schema_migrations', 'content_salts']);
// Rows made by a database trigger from an audited change, or relayed and pruned by a worker.
const DERIVED = ['work_item_history', 'change_events'];

// Compares every record with its latest fingerprint on the audit log. verifyChain shows the log was not altered;
// this shows the records still say what the log saw. Run both: together they find a change made straight to the file.
// derived: tables a module fills by trigger. Returns { ok, rows, count, problems } (the first 50 problems, count for all).
export function verifyRecords(db, { derived = [] } = {}) {
  const skip = new Set([...NO_AUDIT, ...DERIVED, ...derived]);
  const problems = []; let count = 0; let rows = 0;
  const bad = (table, id, what) => { count++; if (problems.length < 50) problems.push({ table, id, what }); };
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name).filter((n) => !skip.has(n));
  // SQLite takes the other columns from the row that holds max(seq).
  const latest = db.prepare('SELECT record_id, content_hash, max(seq) FROM audit_log WHERE table_name = ? AND content_hash IS NOT NULL GROUP BY record_id');
  const salts = db.prepare('SELECT record_id, salt FROM content_salts WHERE table_name = ?');
  for (const table of tables) {
    const pk = db.prepare('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk').all(table).map((c) => c.name);
    if (!pk.length) { bad(table, null, 'the table has no key, so its rows cannot be checked'); continue; }
    const want = new Map(latest.all(table).map((r) => [r.record_id, r.content_hash]));
    const saltOf = new Map(salts.all(table).map((r) => [r.record_id, r.salt]));
    const page = db.prepare(`SELECT rowid AS _rowid, * FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT 5000`);
    for (let batch = page.all(-1); batch.length; batch = page.all(batch[batch.length - 1]._rowid)) for (const { _rowid, ...r } of batch) {
      const id = pk.map((c) => r[c]).join('/');
      rows++;
      const h = want.get(id);
      want.delete(id);
      if (!h) bad(table, id, 'is not on the audit log: it was added straight to the file');
      else if (!saltOf.has(id) || contentHash(saltOf.get(id), table, id, r) !== h) bad(table, id, 'was changed straight in the file: it no longer says what the audit log recorded');
    }
    for (const id of want.keys()) bad(table, id, 'was deleted straight from the file');
  }
  return { ok: count === 0, rows, count, problems };
}

// Writes an anchor for every finished day before `beforeDay` (YYYY-MM-DD) that has audit rows and no anchor yet.
// emailedAt(day) gives when the owner's email went; in the server that is when the mail was accepted.
export function anchorDays(db, { beforeDay, emailedTo = null, backupFile = (d) => `backups/crm-${d}.db`, emailedAt = () => null }) {
  const days = db.prepare(`SELECT substr(at, 1, 10) day, max(seq) last_seq FROM audit_log
    WHERE substr(at, 1, 10) < ? AND substr(at, 1, 10) NOT IN (SELECT day FROM daily_anchors) GROUP BY 1 ORDER BY 1`).all(beforeDay);
  const head = db.prepare('SELECT row_hash FROM audit_log WHERE seq = ?');
  const ins = db.prepare('INSERT INTO daily_anchors (day, last_seq, head_hash, backup_file, emailed_to, emailed_at) VALUES (?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { day, last_seq } of days) ins.run(day, last_seq, head.get(last_seq).row_hash, backupFile(day), emailedTo, emailedAt(day));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return days.length;
}
