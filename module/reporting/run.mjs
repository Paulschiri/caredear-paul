// SPDX-License-Identifier: AGPL-3.0-or-later
// A report is a small file: what it means in plain words, the questions it asks of the plain tables, and made-up cases
// with the right answers. It is never code that can change anything (docs/REPORTS.md).

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALWAYS, LAYOUT } from './layout.mjs';

const CHILD = fileURLToPath(new URL('./child.mjs', import.meta.url));
export const SECONDS = 5;
const KEY = /^[a-z][a-z0-9-]{2,39}$/; const DAY = /^\d{4}-\d\d-\d\d$/; const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d$/;
const text = (v) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join('\n') : typeof v === 'string' ? v : '').trim().replace(/;\s*$/, '');
const list = (v) => (Array.isArray(v) ? v : []);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export class ReportProblem extends Error {}

const TOP = ['key', 'title', 'about', 'meaning', 'often', 'uses', 'facts', 'tables', 'notes', 'cases'];

// Everything wrong with the file itself, in words. An empty list means it can be run.
export function problems(def) {
  const bad = [];
  if (!isObject(def)) return ['The report is not in the right form: see docs/REPORTS.md.'];
  for (const k of Object.keys(def)) if (!TOP.includes(k)) bad.push(`"${k}" is not a part of a report.`);
  if (!KEY.test(def.key ?? '')) bad.push('key has to be a short name in small letters, such as falls-after-hospital.');
  for (const [k, most] of [['title', 80], ['about', 200], ['meaning', 2000]]) if (typeof def[k] !== 'string' || !def[k].trim()) bad.push(`${k} is missing.`); else if (def[k].length > most) bad.push(`${k} is longer than ${most} characters.`);
  const uses = list(def.uses); if (!uses.length) bad.push('uses has to name at least one table.');
  for (const t of uses) if (!Object.hasOwn(LAYOUT, t)) bad.push(`There is no table called ${t}. There are: ${Object.keys(LAYOUT).join(', ')}.`);
  if (new Set(uses).size < uses.length) bad.push('uses names a table twice.');
  const facts = list(def.facts); const tables = list(def.tables);
  if (!facts.length) bad.push('facts has to hold at least one number.');
  const sqlOk = (sql, what, ordered) => {
    const s = text(sql); if (!s) { bad.push(`${what} has no sql.`); return; }
    if (s.length > 10_000) bad.push(`${what}: the sql is too long.`);
    if (!/^(select|with)\b/i.test(s)) bad.push(`${what}: the sql has to start with SELECT or WITH.`);
    // The same record and dates must always give the same figures.
    if (/\brandom(blob)?\s*\(|\bcurrent_(date|time|timestamp)\b|'now'|\b(date|time|datetime|julianday|strftime|unixepoch)\s*\(\s*\)/i.test(s)) bad.push(`${what}: it may not use the clock or chance. Take the dates from the period table.`);
    if (ordered && !/\border\s+by\b/i.test(s)) bad.push(`${what}: it needs ORDER BY, so that the rows always come in the same order.`);
  };
  for (const [i, f] of facts.entries()) { if (typeof f?.label !== 'string' || !f.label.trim()) bad.push(`Number ${i + 1} has no label.`); sqlOk(f?.sql, f?.label ?? `Number ${i + 1}`, false); }
  for (const [i, t] of tables.entries()) {
    const what = t?.title ?? `List ${i + 1}`;
    if (!KEY.test(t?.key ?? '')) bad.push(`${what} needs a key in small letters.`);
    if (typeof t?.title !== 'string' || !t.title.trim()) bad.push(`${what} has no title.`);
    if (!list(t?.cols).length || !list(t?.cols).every((c) => typeof c === 'string' && c.trim())) bad.push(`${what} needs the names of its columns.`);
    sqlOk(t?.sql, what, true);
  }
  for (const [what, names] of [['Two numbers have the same label.', facts.map((f) => f?.label)], ['Two lists have the same key.', tables.map((t) => t?.key)]]) if (new Set(names).size < names.length) bad.push(what);
  if (list(def.notes).some((n) => typeof n !== 'string')) bad.push('notes has to be a list of sentences.');
  const cases = list(def.cases); if (cases.length < 2) bad.push('cases has to hold at least two made-up cases with the right answers.');
  for (const [i, c] of cases.entries()) {
    const what = `Case ${i + 1}${c?.name ? ` (${c.name})` : ''}`;
    if (!c?.name) bad.push(`${what} has no name: say what it checks.`);
    if (![c?.from, c?.to, c?.today].every((d) => DAY.test(d ?? '')) || c.to < c.from || c.today < c.to) bad.push(`${what} needs from, to and today, in order.`);
    if (c?.record_from != null && !DAY.test(c.record_from)) bad.push(`${what}: record_from is not a day.`);
    for (const [t, rows] of Object.entries(c?.rows ?? {})) {
      if (!uses.includes(t) || !Object.hasOwn(LAYOUT, t)) { bad.push(`${what} has rows for ${t}, which the report does not use.`); continue; }
      for (const r of list(rows)) for (const [k, v] of Object.entries(r ?? {})) {
        if (!Object.hasOwn(LAYOUT[t].cols, k)) bad.push(`${what}: ${t} has no column ${k}.`);
        else if (v != null && /_at$|_for$|^first_moved_in$/.test(k) && !TIME.test(v)) bad.push(`${what}: ${t}.${k} "${v}" is not a time such as 2026-12-05 14:30.`);
      }
    }
    for (const f of facts) if (f?.label && !Object.hasOwn(c?.expect?.facts ?? {}, f.label)) bad.push(`${what} does not say what "${f.label}" should be.`);
    for (const t of tables) if (t?.key && !Array.isArray(c?.expect?.tables?.[t.key])) bad.push(`${what} does not say what the list ${t.key} should hold.`);
  }
  if (cases.length && facts.length && cases.every((c) => Object.values(c?.expect?.facts ?? {}).every((v) => !v))) bad.push('Every case expects nothing. At least one has to find something.');
  return [...new Set(bad)];
}

const plus = (day, n) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
// rows: { table: [{ column: value }] } for the tables in `uses`. period: { from, to, today, record_from }.
export function run(def, rows, { from, to, today, record_from = null }) {
  const days = []; for (let d = from; d <= to; d = plus(d, 1)) days.push({ day: d });
  const tables = { period: { cols: Object.keys(ALWAYS.period.cols), rows: [{ from_day: from, to_day: to, today, record_from }] }, days: { cols: ['day'], rows: days } };
  for (const t of def.uses) tables[t] = { cols: Object.keys(LAYOUT[t].cols), rows: rows[t] ?? [] };
  const job = { tables, facts: def.facts.map((f) => ({ label: f.label, sql: text(f.sql) })), lists: list(def.tables).map((t) => ({ title: t.title, width: t.cols.length, sql: text(t.sql) })) };
  // The child gets nothing of Paul's: no folder, no settings, no keys.
  const r = spawnSync(process.execPath, ['--no-warnings', CHILD], { input: JSON.stringify(job), encoding: 'utf8', timeout: SECONDS * 1000, killSignal: 'SIGKILL', maxBuffer: 50_000_000, windowsHide: true, env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {} });
  if (r.error?.code === 'ETIMEDOUT') throw new ReportProblem(`The report took longer than ${SECONDS} seconds and was stopped.`);
  if (r.error || r.status !== 0) throw new ReportProblem('The report stopped before it was finished.');
  const out = JSON.parse(r.stdout);
  if (out.error) throw new ReportProblem(`The report does not work. ${out.error}.`);
  return { facts: def.facts.map((f, i) => [f.label, out.facts[i] ?? 0]), tables: list(def.tables).map((t, i) => ({ key: t.key, title: t.title, cols: t.cols, rows: out.lists[i].map((cells) => ({ cells: cells.map((c) => c ?? '') })) })) };
}

// Each made-up case, with what came out beside what should have.
export function runCases(def) {
  return def.cases.map((c) => {
    const wrong = [];
    try {
      const r = run(def, c.rows ?? {}, c);
      for (const [label, n] of r.facts) if (n !== c.expect.facts[label]) wrong.push(`"${label}" should be ${c.expect.facts[label]} but came out as ${n}`);
      for (const t of r.tables) { const got = JSON.stringify(t.rows.map((x) => x.cells)); const want = JSON.stringify(c.expect.tables[t.key]); if (got !== want) wrong.push(`"${t.title}" should hold ${want} but holds ${got}`); }
    } catch (e) { if (!(e instanceof ReportProblem)) throw e; wrong.push(e.message); }
    return { name: c.name, ok: !wrong.length, wrong };
  });
}
export const parse = (words) => { try { return JSON.parse(words); } catch (e) { throw new ReportProblem(`The report cannot be read: ${e.message}.`); } };
export const needs = (def) => [...new Set(def.uses.flatMap((t) => LAYOUT[t].see))];
