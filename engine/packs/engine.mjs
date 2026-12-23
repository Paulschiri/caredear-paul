// The vertical pack engine: loads a pack, checks JSON against its schemas, and turns events into obligations.
// Pure functions with no database access, so the server (phase 4) and the sample generator share them.
//
// An event is one of:
//   { type: 'check', kind, at, facts }               a check was recorded (facts: result, risk, time_limited, expires …)
//   { type: 'date', name, date, facts }              a dated fact became known (a tenancy start, a year end, a quarter end)
// Either may carry subject: 'person', 'site', 'asset', 'work_item' or 'client', matched against the rule's subject.
// obligationsFor(pack, event) returns [{ rule, kind, title, due, period }]; the caller adds the subject and writes the rows.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;

// dirs: folders with more packs, from modules. A module's pack cannot take the name of one that exists.
export function loadPack(key, dirs = []) {
  if (!/^[a-z][a-z0-9_-]*$/.test(String(key))) throw new Error(`pack ${key} is not a pack name`);
  const found = [HERE, ...dirs].map((d) => join(d, `${key}.json`)).filter((f) => existsSync(f));
  if (found.length !== 1) throw new Error(found.length ? `pack ${key} is in more than one place: ${found.join(', ')}` : `there is no pack ${key}`);
  const pack = JSON.parse(readFileSync(found[0], 'utf8'));
  const problems = checkPack(pack);
  if (problems.length) throw new Error(`pack ${key}: ${problems.join('; ')}`);
  return pack;
}

// A pack must be internally consistent: rules name known check kinds, met_by names known pipelines and stages.
export function checkPack(pack) {
  const out = [];
  for (const r of pack.retention ?? []) {
    if (!r.key || !r.when || !(r.inactive_months > 0) || !['erase', 'review'].includes(r.action)) out.push(`retention rule ${r.key ?? '?'}: key, when, inactive_months and action (erase or review)`);
  }
  for (const [k, p] of Object.entries(pack.pipelines ?? {})) {
    if (!Array.isArray(p.stages) || !p.stages.length) out.push(`pipeline ${k} has no stages`);
    if (!p.details_schema) out.push(`pipeline ${k} has no details_schema`);
    for (const lvl of Object.keys(p.service_levels ?? {})) if (!['urgent', 'high', 'normal', 'low'].includes(lvl)) out.push(`pipeline ${k}: priority ${lvl}`);
  }
  const keys = new Set();
  for (const r of pack.obligation_rules ?? []) {
    if (keys.has(r.key)) out.push(`rule ${r.key} twice`);
    keys.add(r.key);
    if (r.on?.check && !pack.check_kinds?.[r.on.check]) out.push(`rule ${r.key}: unknown check ${r.on.check}`);
    if (r.met_by?.check && !pack.check_kinds?.[r.met_by.check]) out.push(`rule ${r.key}: met by unknown check ${r.met_by.check}`);
    if (r.met_by?.pipeline) {
      const p = pack.pipelines?.[r.met_by.pipeline];
      if (!p) out.push(`rule ${r.key}: met by unknown pipeline ${r.met_by.pipeline}`);
      else if (!p.stages.includes(r.met_by.stage)) out.push(`rule ${r.key}: stage ${r.met_by.stage} not in ${r.met_by.pipeline}`);
    }
    if (!r.on?.check && !r.on?.date) out.push(`rule ${r.key}: on.check or on.date`);
    if (r.on?.date && !r.subject) out.push(`rule ${r.key}: a date rule needs a subject`);
    if (!r.met_by) out.push(`rule ${r.key}: no met_by`);
  }
  const names = new Set();
  for (const d of pack.client_dates ?? []) {
    if (!d.name || names.has(d.name)) out.push(`client date ${d.name ?? '?'}: a name, once`);
    names.add(d.name);
    if (!d.month_end === !d.month_day) out.push(`client date ${d.name}: month_end or month_day`);
    if (d.month_end && !(d.month_end.every > 0 && 12 % d.month_end.every === 0)) out.push(`client date ${d.name}: every must divide 12`);
    if (!(pack.obligation_rules ?? []).some((r) => r.on?.date === d.name)) out.push(`client date ${d.name}: no rule uses it`);
  }
  return out;
}

// ---------- JSON Schema (the subset packs use) ----------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
export function validate(schema, value, path = '$') {
  const errs = [];
  const t = typeOf(value);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) return [`${path}: ${t}, expected ${types.join(' or ')}`];
  }
  if (schema.enum && !schema.enum.some((e) => e === value)) errs.push(`${path}: ${JSON.stringify(value)} not one of ${schema.enum.join(', ')}`);
  if (t === 'string') {
    if (schema.format === 'date' && !DATE.test(value)) errs.push(`${path}: not a date (YYYY-MM-DD)`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: does not match ${schema.pattern}`);
    if (schema.minLength && value.length < schema.minLength) errs.push(`${path}: too short`);
  }
  if (t === 'integer' || t === 'number') {
    if (schema.minimum != null && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errs.push(`${path}: above ${schema.maximum}`);
  }
  if (t === 'array' && schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)));
  if (t === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) errs.push(`${path}.${k}: required`);
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties?.[k];
      if (sub) errs.push(...validate(sub, v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: not in the schema`);
    }
  }
  return errs;
}

// ---------- dates ----------
// Adds months and days; month_end keeps a month-end date at the month end (year end 30 June + 9 months = 31 March).
export function addPeriod(ms, { months = 0, days = 0, month_end = false } = {}) {
  const d = new Date(ms);
  let out;
  if (month_end) out = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0, d.getUTCHours(), d.getUTCMinutes());
  else {
    const day = d.getUTCDate();
    out = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes());
    const last = new Date(Date.UTC(new Date(out).getUTCFullYear(), new Date(out).getUTCMonth() + 1, 0)).getUTCDate();
    out += (Math.min(day, last) - 1) * DAY;
  }
  return out + days * DAY;
}
// The next given month-day strictly after ms, at noon UTC ("01-31" after 5 April 2025 is 31 January 2026).
export function nextMonthDay(ms, md) {
  const [m, d] = md.split('-').map(Number);
  const y = new Date(ms).getUTCFullYear();
  for (const yy of [y, y + 1]) { const t = Date.UTC(yy, m - 1, d, 12); if (t > ms) return t; }
  return Date.UTC(y + 1, m - 1, d, 12);
}
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// ---------- rules ----------
const matches = (when, facts = {}) => !when || Object.entries(when).every(([k, allowed]) => [].concat(allowed).includes(facts[k]));

export function dueFrom(rule, event) {
  const base = event.type === 'check' ? event.at : event.date;
  const d = rule.due;
  if (d.at === 'expires') return event.facts?.expires ?? null;
  if (d.next) return nextMonthDay(base, d.next);
  if (d.by) {
    const v = event.facts?.[d.by.fact];
    const p = d.by.values[v] ?? d.by.values.default;
    return p ? addPeriod(base, p) : null;
  }
  return addPeriod(base, d);
}

export function obligationsFor(pack, event) {
  const out = [];
  for (const rule of pack.obligation_rules ?? []) {
    if (event.type === 'check' ? rule.on.check !== event.kind : rule.on.date !== event.name) continue;
    // A date rule says what it is about; one date (a tenancy start) can make a check for each tenant and one for the deposit.
    const about = rule.subject ?? (event.type === 'check' ? pack.check_kinds[event.kind]?.subject : null);
    if (about && event.subject && about !== event.subject) continue;
    if (!matches(rule.when, event.facts)) continue;
    const due = dueFrom(rule, event);
    if (due == null) continue;
    const period = rule.period === 'event' && event.period ? event.period : isoDate(due);
    out.push({ rule, kind: rule.kind, title: rule.title, due, period });
  }
  return out;
}

// ---------- client calendar ----------
// A pack's client_dates say which dated facts follow from a client's details: a year end from year_end_month,
// VAT quarter ends from the stagger, a confirmation date, a tax year end for each person who files.
// Each falls at noon UTC, like the sample dates, so one date always gives one deadline and one period.
export function factsOf(client) {
  return { ...JSON.parse(client.metadata_json || '{}'), client_kind: client.client_kind, legal_form: client.legal_form ?? null };
}
const anyOf = (list, facts) => !list?.length || list.some((w) => matches(w, facts));
export function clientDates(pack, client, people, { from, to }) {
  const facts = factsOf(client);
  const out = [];
  for (const d of pack.client_dates ?? []) {
    if (!anyOf(d.for, facts)) continue;
    const times = [];
    for (let y = new Date(from).getUTCFullYear(); y <= new Date(to).getUTCFullYear(); y++) {
      if (d.month_end) {
        const start = Number(facts[d.month_end.month]);
        const every = d.month_end.every;
        if (!Number.isInteger(start) || start < 1 || start > 12) break;
        for (let m = 1; m <= 12; m++) if ((((m - start) % every) + every) % every === 0) times.push(Date.UTC(y, m, 0, 12));
      } else if (d.month_day) {
        const md = d.month_day.fixed ?? facts[d.month_day.from];
        if (!/^\d\d-\d\d$/.test(md ?? '')) break;
        const [mm, dd] = md.split('-').map(Number);
        times.push(Date.UTC(y, mm - 1, dd, 12));
      }
    }
    for (const t of times.filter((x) => x >= from && x <= to)) {
      const y = new Date(t).getUTCFullYear();
      const period = d.period === 'tax_year' ? `${y - 1}/${String(y).slice(2)}` : isoDate(t);
      const base = { type: 'date', name: d.name, date: t, period, facts, subject: d.subject ?? 'client' };
      if (d.subject === 'person') for (const p of people.filter((x) => !(d.except_roles ?? []).includes(x.role_title))) out.push({ ...base, person_id: p.person_id });
      else out.push(base);
    }
  }
  return out;
}

// When the reminder task should appear, and its title. Never before the obligation itself exists.
export function reminderFor(rule, due, madeAt) {
  if (!rule.task) return null;
  return { at: Math.max(madeAt, due - (rule.task.before_days ?? 14) * DAY), due: due - (rule.task.due_days_before ?? 0) * DAY, title: rule.task.title ?? rule.title, assign: rule.task.assign ?? 'client_owner' };
}

// Which open obligations a check or a finished piece of work meets.
export const metByCheck = (rule, kind) => rule.met_by?.check === kind;
export const metByWork = (rule, pipeline, stage) => rule.met_by?.pipeline === pipeline && rule.met_by?.stage === stage;
export const ruleByKey = (pack, key) => (pack.obligation_rules ?? []).find((r) => r.key === key);
