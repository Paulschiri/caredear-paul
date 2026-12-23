// SPDX-License-Identifier: AGPL-3.0-or-later
// A running copy of Paul's Home for a test, with a clock the test moves. Built on first use.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromPaul, ROOT } from '../tools/paul.mjs';

const { openApp } = await fromPaul('server/app.mjs');
export const NOW = Date.parse('2026-12-12T15:30:00Z');

export async function sampleHome({ config = (x) => x, workers = false, workspace = true } = {}) {
  const from = join(ROOT, 'samples', 'pauls-home');
  if (!existsSync(join(from, 'server', 'crm.db'))) execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'tools', 'sample-home', 'make.mjs')]);
  const root = mkdtempSync(join(tmpdir(), 'caredear-home-')); const dir = join(root, 'server'); mkdirSync(dir);
  cpSync(join(from, 'server', 'crm.db'), join(dir, 'crm.db'));
  writeFileSync(join(dir, 'config.yaml'), config(readFileSync(join(from, 'server', 'config.yaml'), 'utf8').replace(/modules: \[.*\]/, `modules: ["${join(ROOT, 'module').replaceAll('\\', '/')}"]`)));
  if (workspace) cpSync(join(from, 'workspace'), join(root, 'workspace'), { recursive: true, preserveTimestamps: true });
  const t = { now: NOW };
  const app = await openApp({ dir, clock: () => t.now, devSignIn: true, workers, projectorOptions: { debounceMs: 5 }, log: () => {} });
  const srv = createServer((q, r) => app.handle(q, r)); await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const one = (s, ...p) => app.db.prepare(s).get(...p); const all = (s, ...p) => app.db.prepare(s).all(...p);
  return {
    root, dir, app, t, one, all, base: `http://127.0.0.1:${srv.address().port}`, ws: join(root, 'workspace'), C: app.domain.modules.care,
    user: (name) => one('SELECT id FROM users WHERE display_name = ?', name).id,
    resident: (name) => one('SELECT * FROM v_care_residents WHERE full_name = ?', name),
    ver: (table, id) => one(`SELECT version FROM ${table} WHERE id = ?`, id).version,
    async close() { srv.close(); srv.closeAllConnections(); await app.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); },
  };
}
