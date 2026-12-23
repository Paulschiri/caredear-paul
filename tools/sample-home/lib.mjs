// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared helpers for the Paul's Home sample generator.
// No dependencies: Node 20+ only. Everything is deterministic from SEED.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// ---------- deterministic randomness ----------
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    float: (lo, hi, dp = 1) => Number((lo + next() * (hi - lo)).toFixed(dp)),
    shuffle: (arr) => {
      const a2 = [...arr];
      for (let i = a2.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a2[i], a2[j]] = [a2[j], a2[i]];
      }
      return a2;
    },
    weighted: (pairs) => {
      // pairs: [[value, weight], ...]
      const total = pairs.reduce((s, [, w]) => s + w, 0);
      let x = next() * total;
      for (const [v, w] of pairs) {
        if ((x -= w) < 0) return v;
      }
      return pairs[pairs.length - 1][0];
    },
  };
  return r;
}

// ---------- ULIDs with type prefixes ----------
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function makeUlid(rng) {
  return (ms) => {
    let t = Math.floor(ms);
    let time = '';
    for (let i = 0; i < 10; i++) {
      time = B32[t % 32] + time;
      t = Math.floor(t / 32);
    }
    let rand = '';
    for (let i = 0; i < 16; i++) rand += B32[Math.floor(rng.next() * 32)];
    return time + rand;
  };
}

// ---------- canonical JSON (RFC 8785 JCS for our value types) ----------
// Our entries hold only strings, integers, decimals that JS prints exactly,
// booleans, null, arrays and objects, so ES JSON.stringify of primitives plus
// sorted keys (UTF-16 code unit order) is the JCS form.
export function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}
export const sha256 = (s) => 'sha256:' + createHash('sha256').update(s, 'utf8').digest('hex');
export const sha256Bytes = (b) => 'sha256:' + createHash('sha256').update(b).digest('hex');

// ---------- time (Europe/London) ----------
function lastSunday(year, month /* 0-based */) {
  const d = new Date(Date.UTC(year, month + 1, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d;
}
export function londonOffsetMinutes(ms) {
  const y = new Date(ms).getUTCFullYear();
  const start = lastSunday(y, 2).getTime() + 3600e3; // 01:00 UTC last Sun March
  const end = lastSunday(y, 9).getTime() + 3600e3; // 01:00 UTC last Sun October
  return ms >= start && ms < end ? 60 : 0;
}
const pad = (n, w = 2) => String(n).padStart(w, '0');
/** ISO 8601 with the London offset, e.g. 2026-12-12T14:00:00+00:00 */
export function isoLocal(ms) {
  const off = londonOffsetMinutes(ms);
  const d = new Date(ms + off * 60e3);
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}
export const isoUtc = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
/** London local date YYYY-MM-DD */
export function localDate(ms) {
  return isoLocal(ms).slice(0, 10);
}
export function localTime(ms) {
  return isoLocal(ms).slice(11, 16);
}
/** ms for a London local wall-clock time */
export function atLocal(dateStr, hh, mm = 0) {
  const guess = Date.parse(`${dateStr}T${pad(hh)}:${pad(mm)}:00Z`);
  return guess - londonOffsetMinutes(guess) * 60e3;
}
export const DAY = 86400e3;
export function addDays(dateStr, n) {
  return new Date(Date.parse(dateStr + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY);
}
export function ageOn(dob, dateStr) {
  let age = Number(dateStr.slice(0, 4)) - Number(dob.slice(0, 4));
  if (dateStr.slice(5) < dob.slice(5)) age--;
  return age;
}

// ---------- text helpers ----------
export function slugify(s) {
  return s
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// ---------- CSV (UTF-8 BOM, RFC 4180) ----------
export function csv(header, rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]|^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [header.map(cell).join(',')];
  for (const r of rows) lines.push(header.map((h) => cell(r[h])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ---------- YAML (small writer, enough for settings) ----------
export function yaml(v, indent = 0) {
  const sp = '  '.repeat(indent);
  const scalar = (x) => {
    if (x === null) return 'null';
    if (typeof x === 'number' || typeof x === 'boolean') return String(x);
    const s = String(x);
    if (s === '' || /^[\s]|[\s]$|[:#\[\]{},&*!|>'"%@`]|^(yes|no|true|false|null|on|off|\d[\d.-]*)$/i.test(s))
      return JSON.stringify(s);
    return s;
  };
  if (Array.isArray(v)) {
    if (v.length === 0) return ' []';
    return v
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const inner = yaml(item, indent + 1).replace(/^\n/, '');
          return '\n' + sp + '- ' + inner.trimStart();
        }
        return '\n' + sp + '- ' + scalar(item);
      })
      .join('');
  }
  if (v !== null && typeof v === 'object') {
    return Object.entries(v)
      .map(([k, x]) => {
        if (x !== null && typeof x === 'object') {
          if (Array.isArray(x) && x.length === 0) return '\n' + sp + k + ': []';
          if (!Array.isArray(x) && Object.keys(x).length === 0) return '\n' + sp + k + ': {}';
          return '\n' + sp + k + ':' + yaml(x, indent + 1);
        }
        return '\n' + sp + k + ': ' + scalar(x);
      })
      .join('');
  }
  return ' ' + scalar(v);
}
export const toYaml = (v, comment = '') => (comment ? comment + '\n' : '') + yaml(v).replace(/^\n/, '') + '\n';

// ---------- file output ----------
export function makeWriter(root) {
  const files = [];
  const write = (rel, content) => {
    const full = root + '/' + rel;
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    files.push(rel);
  };
  return { write, files };
}

// ---------- fictional identifiers ----------
/** NHS-style numbers starting 999: valid check digit, never issued (test range). */
export function testNhsNumber(rng) {
  for (;;) {
    const digits = [9, 9, 9];
    for (let i = 0; i < 6; i++) digits.push(rng.int(0, 9));
    const sum = digits.reduce((s, d, i) => s + d * (10 - i), 0);
    let check = 11 - (sum % 11);
    if (check === 11) check = 0;
    if (check === 10) continue;
    digits.push(check);
    const s = digits.join('');
    return `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`;
  }
}
/** Ofcom drama numbers: 01632 960000–960999 and 07700 900000–900999 */
export const dramaLandline = (rng) => `01632 960${String(rng.int(0, 999)).padStart(3, '0')}`;
export const dramaMobile = (rng) => `07700 900${String(rng.int(0, 999)).padStart(3, '0')}`;

/** Minimal single-page text PDF (Helvetica), enough for "attach, don't parse" tests. */
export function simplePdf(title, lines) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  let y = 800;
  let stream = `BT /F1 14 Tf 40 ${y} Td (${esc(title)}) Tj ET\n`;
  y -= 24;
  for (const l of lines) {
    stream += `BT /F1 9 Tf 40 ${y} Td (${esc(l)}) Tj ET\n`;
    y -= 13;
    if (y < 40) break;
  }
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += String(off).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
