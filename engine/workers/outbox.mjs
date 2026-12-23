// The outbox worker (P5): carries out plugin_outbox rows through their plugin.
// Each row is claimed in a transaction (in_flight, with a lease until next_attempt_at), checked again by its plugin
// in that same transaction (a refusal cancels it, with the reason), and only then sent, outside any transaction.
// The outbox id goes to the service as the idempotency key, so a row tried again after a crash or a timeout is
// never carried out twice. Accepted: the plugin records what it did in the transaction that marks the row done.
// Retry: tried again after 1, 5, 30 minutes, 2 and 6 hours; after the fifth attempt it is dead. Refused by the
// service: dead at once. Dead and cancelled rows show on the Email screen (and, from phase 9, the daily email).

const BACKOFF = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
export const MAX_ATTEMPTS = BACKOFF.length;
const LEASE = 600_000;
const iso = (ms) => new Date(ms).toISOString();

export function createOutboxWorker({ db, writer, plugins, clock, log = () => {} }) {
  const ready = () => Object.values(plugins).filter((p) => p?.ready);
  let running = null;

  // Rows whose time has come: new, waiting to be tried again, or in flight past their lease (the worker stopped).
  function due(now) {
    const keys = ready().map((p) => p.key);
    if (!keys.length) return [];
    return db.prepare(`SELECT * FROM plugin_outbox WHERE plugin IN (${keys.map(() => '?').join(', ')})
      AND status IN ('pending', 'failed', 'in_flight') AND coalesce(next_attempt_at, '') <= ? ORDER BY next_attempt_at, rowid LIMIT 25`).all(...keys, iso(now));
  }

  async function carryOut(row) {
    const p = plugins[row.plugin];
    const actor = p.actor ?? { kind: 'plugin', id: `plg_${p.key}` };
    // Claim and check in one transaction: a second worker, or a bounce recorded a moment ago, is seen here.
    const claimed = writer.transaction(actor, (tx) => {
      const cur = db.prepare('SELECT status, attempts, next_attempt_at FROM plugin_outbox WHERE id = ?').get(row.id);
      if (!['pending', 'failed', 'in_flight'].includes(cur.status) || (cur.next_attempt_at ?? '') > tx.at) return null;
      const no = p.check(row);
      if (no) { tx.update('plugin_outbox', row.id, { status: 'cancelled', last_error: `Cancelled: ${no}`, done_at: tx.at, next_attempt_at: null }); return { cancelled: no }; }
      tx.update('plugin_outbox', row.id, { status: 'in_flight', attempts: cur.attempts + 1, next_attempt_at: iso(tx.ms + LEASE) });
      return { attempts: cur.attempts + 1 };
    }).result;
    if (!claimed) return 'skipped';
    if (claimed.cancelled) return 'cancelled';
    let r;
    try { r = await p.perform(row); } catch (e) { r = { status: 'retry', error: e.message }; }
    if (r.status === 'accepted') {
      const extra = p.prepare ? p.prepare(row, r) : null;
      writer.transaction({ ...actor, ...(JSON.parse(row.payload_json).assisted_by ? { assistedBy: JSON.parse(row.payload_json).assisted_by } : {}) }, (tx) => {
        tx.update('plugin_outbox', row.id, { status: 'done', done_at: tx.at, last_error: null, next_attempt_at: null });
        p.record(tx, row, r, extra);
      });
      return 'done';
    }
    const dead = r.status === 'failed' || claimed.attempts >= MAX_ATTEMPTS;
    writer.transaction(actor, (tx) => tx.update('plugin_outbox', row.id, dead
      ? { status: 'dead', last_error: String(r.error ?? 'failed').slice(0, 500), next_attempt_at: null }
      : { status: 'failed', last_error: String(r.error ?? 'failed').slice(0, 500), next_attempt_at: iso(tx.ms + BACKOFF[claimed.attempts - 1]) }));
    if (dead) log(`outbox ${row.id} is dead: ${r.error}`);
    return dead ? 'dead' : 'retry';
  }

  // One pass over everything due. Runs one at a time; a second call while one runs waits for it.
  async function runOnce() {
    if (running) return running;
    running = (async () => {
      const out = { done: 0, retry: 0, dead: 0, cancelled: 0, skipped: 0 };
      for (const row of due(clock())) out[await carryOut(row)]++;
      return out;
    })().finally(() => { running = null; });
    return running;
  }
  return { runOnce, idle: () => (running ?? Promise.resolve()).catch(() => {}), due: () => due(clock()) };
}
