// run_query (P3): one SELECT over the v_ai_* views, for one person, logged whether it ran or was refused.

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AI_VIEWS, FILTERS } from './views.mjs';

const WORKER = fileURLToPath(new URL('./query-worker.mjs', import.meta.url));
export const LIMITS = { maxRows: 500, timeoutMs: 5_000, maxChars: 10_000 };

const PAUL_VIEWS = AI_VIEWS.map((v) => ({ ...v, filter: FILTERS[v.name] }));

// Refusals the AI can act on: it is told what it may use instead.
function precheck(sql, views) {
  const s = String(sql ?? '').trim();
  if (!s) return 'The query is empty.';
  if (s.length > LIMITS.maxChars) return `The query is longer than ${LIMITS.maxChars} characters.`;
  if (!/^(select|with)\b/i.test(s)) return 'Only a single SELECT (or WITH … SELECT) is allowed; Paul\'s AI tools read, and changes go through propose.';
  if (!/\bv_ai_[a-z0-9_]+\b/i.test(s)) return `Query the v_ai_* views; base tables are not available. Views: ${views.map((v) => v.name).join(', ')}.`;
  return null;
}

// views: the views this person may query (the caller has left out kinds of information they may not see).
export function runQuery({ dbPath, user, sql, views = PAUL_VIEWS, limits = LIMITS }) {
  const refused = precheck(sql, views);
  if (refused) return Promise.resolve({ ok: false, refused, ms: 0 });
  return new Promise((resolve) => {
    const w = fork(WORKER, [], { execArgv: ['--no-warnings'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    w.send({ dbPath, userId: user.id, everyone: !!user.seesEveryone, sql: String(sql), filters: Object.fromEntries(views.map((v) => [v.name, v.filter])), maxRows: limits.maxRows });
    let done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => { w.kill('SIGKILL'); finish({ ok: false, refused: `The query took longer than ${limits.timeoutMs / 1000} s and was stopped. Narrow it (filter by client, date or stage).`, ms: limits.timeoutMs }); }, limits.timeoutMs);
    w.on('message', (m) => {
      if (m.ok) finish(m);
      else {
        const hint = /no such table: (\w+)/.exec(m.error);
        finish({ ok: false, refused: hint ? `${hint[1]} is not available to AI tools. Views: ${views.map((v) => v.name).join(', ')}.` : `SQLite: ${m.error}`, ms: m.ms });
      }
    });
    w.on('error', (e) => finish({ ok: false, refused: `The query failed: ${e.message}`, ms: 0 }));
    w.on('exit', () => finish({ ok: false, refused: 'The query stopped unexpectedly.', ms: 0 }));
  });
}

// Every query is logged: who, what, how many rows, how long, and why it was refused.
export function logQuery(writer, user, tool, text, r) {
  writer.transaction({ kind: 'user', id: user.id }, (tx) => tx.insert('ai_query_log', { at: tx.at,
    user_id: user.id, tool, query_text: String(text).slice(0, 20_000), row_count: r.ok ? r.rows?.length ?? r.count ?? 0 : null, duration_ms: Math.round(r.ms ?? 0), refused_reason: r.ok ? null : r.refused,
  }));
}
