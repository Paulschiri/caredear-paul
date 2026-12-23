// The reconciler (P7): keeps the files index in crm.db true to the client folders.
// Staff save straight into workspace/clients/<folder>/; this job finds what they added, changed, moved or deleted.
//  - A file is hashed only when it is new or its size or time differs from the index.
//  - A new path whose content matches an indexed file that is no longer at its own path is a move:
//    the same row is updated, so checks and interactions that point at it keep their link.
//  - An indexed file that is not on disk any more is marked missing; it becomes present again if it comes back.
//  - A file another program holds locked is left for the next run.
//  - Generated files (_profile.md, exports/), Office lock files (~$…) and temporary files are ignored.
// Disk is read and hashed first, outside any transaction; the changes are then written in one transaction
// by the system actor sys_reconciler. A run that finds nothing writes nothing.

import { join } from 'node:path';
import { walk, hashFile, isLocked } from './fsutil.mjs';
import { ulid } from '../core/index.mjs';

export const ACTOR = { kind: 'system', id: 'sys_reconciler' };
const KIND_BY_FOLDER = { agreements: 'agreement', comms: 'comms', deliverables: 'deliverable' };

export function ignored(rel) {
  const parts = rel.split('/');
  const name = parts.at(-1);
  if (parts.length === 3 && name === '_profile.md') return true;          // clients/<folder>/_profile.md
  if (parts.length >= 3 && parts[2] === 'exports') return true;            // clients/<folder>/exports/ (generated)
  return name.startsWith('~$') || name.startsWith('.~lock.') || /\.(tmp|crdownload|partial)$/i.test(name) || /^(Thumbs\.db|desktop\.ini|\.DS_Store)$/i.test(name);
}

const iso = (ms) => new Date(ms).toISOString();

export async function reconcile({ db, writer, workspace, clock = () => Date.now() }) {
  const report = { scanned: 0, hashed: 0, added: [], changed: [], moved: [], missing: [], restored: [], busy: [], unknown: [], touched: 0 };
  const onDisk = walk(join(workspace, 'clients'), workspace, (rel) => ignored(rel));
  report.scanned = onDisk.length;
  const folders = new Map(db.prepare('SELECT folder_name, id FROM clients').all().map((r) => [r.folder_name, r.id]));
  const index = db.prepare('SELECT id, client_id, rel_path, sha256, size_bytes, modified_at, status FROM files').all();
  const byPath = new Map(index.map((f) => [f.rel_path, f]));
  const diskPaths = new Set(onDisk.map((f) => f.rel));

  const work = [];
  for (const f of onDisk) {
    const folder = f.rel.split('/')[1];
    const clientId = f.rel.split('/').length >= 3 ? folders.get(folder) : undefined;
    if (!clientId) { report.unknown.push(f.rel); continue; }
    const row = byPath.get(f.rel);
    const modified = iso(f.mtimeMs);
    if (row && row.status === 'present' && row.size_bytes === f.size && row.modified_at === modified) continue;
    let hash;
    try { hash = `sha256:${await hashFile(f.abs)}`; report.hashed++; } catch (e) {
      if (isLocked(e)) { report.busy.push(f.rel); continue; }
      if (e.code === 'ENOENT') continue; // gone while we looked; the next run will see it
      throw e;
    }
    work.push({ ...f, clientId, row, hash, modified });
  }

  // Indexed files no longer at their path: candidates for a move, otherwise missing.
  const away = index.filter((r) => !diskPaths.has(r.rel_path) && r.status !== 'moved');
  const awayByHash = new Map();
  for (const r of away) { if (!awayByHash.has(r.sha256)) awayByHash.set(r.sha256, []); awayByHash.get(r.sha256).push(r); }

  const now = iso(clock());
  const plan = [];
  for (const w of work) {
    if (w.row) {
      if (w.row.sha256 === w.hash) {
        if (w.row.status !== 'present') { plan.push(['update', w.row.id, { status: 'present', modified_at: w.modified, last_seen_at: now }]); report.restored.push(w.rel); }
        else { plan.push(['update', w.row.id, { modified_at: w.modified }]); report.touched++; }
      } else {
        plan.push(['update', w.row.id, { sha256: w.hash, size_bytes: w.size, modified_at: w.modified, status: 'present', last_seen_at: now }]);
        report.changed.push(w.rel);
      }
      continue;
    }
    const was = awayByHash.get(w.hash)?.shift();
    if (was) {
      plan.push(['update', was.id, { rel_path: w.rel, client_id: w.clientId, kind: w.rel.split('/')[2] === was.rel_path.split('/')[2] ? was.kind : kindOf(w.rel), status: 'present', modified_at: w.modified, last_seen_at: now }]);
      report.moved.push(`${was.rel_path} -> ${w.rel}`);
      was.movedTo = w.rel;
      continue;
    }
    plan.push(['insert', null, { client_id: w.clientId, rel_path: w.rel, kind: kindOf(w.rel), sha256: w.hash, size_bytes: w.size, modified_at: w.modified, source: 'staff_drop', status: 'present', first_seen_at: now, last_seen_at: now }]);
    report.added.push(w.rel);
  }
  for (const r of away) {
    if (r.movedTo || r.status !== 'present') continue;
    plan.push(['update', r.id, { status: 'missing' }]);
    report.missing.push(r.rel_path);
  }

  if (plan.length) {
    writer.transaction(ACTOR, (tx) => {
      for (const [op, id, fields] of plan) {
        if (op === 'insert') tx.insert('files', { id: `fil_${ulid(tx.ms)}`, ...fields });
        else tx.update('files', id, fields);
      }
    });
  }
  report.at = now;
  return report;
}

function kindOf(rel) {
  const parts = rel.split('/');
  return parts.length > 3 ? KIND_BY_FOLDER[parts[2]] ?? 'other' : 'other';
}
