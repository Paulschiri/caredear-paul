// File helpers shared by the projection worker and the reconciler.

import { mkdirSync, openSync, writeSync, fsyncSync, closeSync, renameSync, unlinkSync, readdirSync, statSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';

// Windows refuses to replace, delete or read a file another program holds open without sharing
// (Excel keeps a CSV it has open locked against writing): EBUSY, EPERM or EACCES.
export const isLocked = (e) => ['EBUSY', 'EPERM', 'EACCES'].includes(e?.code);

export const realFs = { renameSync, unlinkSync };

// Write to <file>.tmp, flush it to disk, then rename over the old file, so nobody ever sees half a file.
// If the old file is locked the rename fails, the .tmp is removed and the old file is left as it was.
export function replaceFile(target, data, fsx = realFs) {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  const fd = openSync(tmp, 'w');
  try { writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data); fsyncSync(fd); } finally { closeSync(fd); }
  try { fsx.renameSync(tmp, target); } catch (e) { try { fsx.unlinkSync(tmp); } catch { /* best effort */ } throw e; }
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function hashFile(path) {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('error', fail).on('data', (c) => h.update(c)).on('end', () => ok(h.digest('hex')));
  });
}

// Every file under root, as paths relative to base with forward slashes, plus size and modified time.
export function walk(root, base = root, skip = () => false) {
  const out = [];
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return out; throw e; }
  for (const e of entries) {
    const abs = join(root, e.name);
    const rel = relative(base, abs).replace(/\\/g, '/');
    if (skip(rel, e)) continue;
    if (e.isDirectory()) out.push(...walk(abs, base, skip));
    else if (e.isFile()) {
      // Rounded: Linux gives a time set to a whole millisecond back a hair under it.
      try { const st = statSync(abs); out.push({ rel, abs, size: st.size, mtimeMs: Math.round(st.mtimeMs) }); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
  }
  return out;
}

// "10m", "30s", "2h" or a number of milliseconds.
export function duration(v, dflt) {
  if (v == null || v === '') return dflt;
  if (typeof v === 'number') return v;
  const m = /^(\d+)\s*(ms|s|m|h)$/.exec(String(v).trim());
  if (!m) throw new Error(`${v} is not a duration such as 30s, 10m or 2h`);
  return Number(m[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[m[2]];
}
