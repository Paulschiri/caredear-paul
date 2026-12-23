// The poller (P6): reads each plugin's events after its cursor, stores each once, then processes each once.
// Polling first, because a server behind a router cannot receive webhooks.
// 1. Store: each event in its own transaction, inserted into plugin_inbox (unique per plugin and event id, so an
//    event read twice is stored once) with the cursor moved past it, so a crash re-reads at most one event.
// 2. Process: each unprocessed inbox row in its own transaction, through the plugin's apply(), which returns the
//    result kept on the row. A row that throws keeps processed_at empty and is tried again next time.
// A poll that finds nothing writes nothing; a failed poll records its error on the cursor row once.

import { ulid } from '../core/index.mjs';

export function createPoller({ db, writer, plugins, clock, log = () => {} }) {
  const ready = () => Object.values(plugins).filter((p) => p?.ready && p.poll);
  let running = null;
  const status = new Map();

  async function pollOne(p) {
    const actor = p.actor ?? { kind: 'plugin', id: `plg_${p.key}` };
    const cur = db.prepare('SELECT * FROM plugin_cursors WHERE plugin = ?').get(p.key);
    let cursor = cur?.cursor ?? null; let stored = 0; let seen = 0; let error = null;
    try {
      for (let page = 0; page < 20; page++) {
        const r = await p.poll(cursor);
        for (const ev of r.events) {
          seen++;
          writer.transaction(actor, (tx) => {
            if (!db.prepare('SELECT 1 FROM plugin_inbox WHERE plugin = ? AND external_event_id = ?').get(p.key, ev.id)) {
              tx.insert('plugin_inbox', { id: `ibx_${ulid(tx.ms)}`, plugin: p.key, external_event_id: ev.id, event_type: ev.type, payload_json: JSON.stringify(ev), received_at: tx.at });
              stored++;
            }
            const fields = { cursor: ev.id, polled_at: tx.at, last_error: null };
            if (db.prepare('SELECT 1 FROM plugin_cursors WHERE plugin = ?').get(p.key)) tx.update('plugin_cursors', p.key, fields); else tx.insert('plugin_cursors', { plugin: p.key, ...fields });
          });
          cursor = ev.id;
        }
        if (!r.more || !r.events.length) break;
      }
      if (!seen && cur?.last_error) writer.transaction(actor, (tx) => tx.update('plugin_cursors', p.key, { last_error: null }));
    } catch (e) {
      error = String(e.message).slice(0, 500);
      if (cur?.last_error !== error) writer.transaction(actor, (tx) => (cur ? tx.update('plugin_cursors', p.key, { last_error: error }) : tx.insert('plugin_cursors', { plugin: p.key, cursor: null, polled_at: null, last_error: error })));
      log(`${p.key} poll failed: ${error}`);
    }
    const processed = await processInbox(p);
    status.set(p.key, { at: new Date(clock()).toISOString(), seen, stored, processed, error });
    return { seen, stored, processed };
  }

  async function processInbox(p) {
    const actor = p.actor ?? { kind: 'plugin', id: `plg_${p.key}` };
    let n = 0;
    for (const row of db.prepare('SELECT * FROM plugin_inbox WHERE plugin = ? AND processed_at IS NULL ORDER BY rowid LIMIT 500').all(p.key)) {
      const ev = JSON.parse(row.payload_json);
      try {
        const prep = p.prepareEvent ? await p.prepareEvent(ev, row.id) : null;
        writer.transaction(actor, (tx) => {
          const result = p.apply(tx, ev, prep);
          tx.update('plugin_inbox', row.id, { processed_at: tx.at, result: String(result).slice(0, 500) });
        });
        n++;
      } catch (e) { log(`${p.key} event ${row.external_event_id} not processed: ${e.message}`); }
    }
    return n;
  }

  async function runOnce() {
    if (running) return running;
    running = (async () => { const out = {}; for (const p of ready()) out[p.key] = await pollOne(p); return out; })().finally(() => { running = null; });
    return running;
  }
  return { runOnce, idle: () => (running ?? Promise.resolve()).catch(() => {}), status: (key) => status.get(key) ?? null };
}
