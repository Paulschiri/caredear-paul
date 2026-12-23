// The projection worker: read copies of crm.db for people and their tools.
//   workspace/exports/*.csv and _manifest.json   business-wide CSVs, UTF-8 with BOM, sorted by id
//   workspace/clients/<folder>/_profile.md       a generated summary of each client, never edited
// After a commit it waits (debounce 5 s, at most 15 s), then rebuilds what the new audit rows touched.
// Every file is written to .tmp and renamed over the old one. Windows refuses the rename while Excel
// has the file open: the old file stays, the manifest marks it stale, and the worker retries with
// backoff for up to 30 minutes, then again after the next change or the nightly rebuild.
// The worker keeps no state of its own: it starts with a full rebuild and remembers the audit seq in memory.

import { readFileSync, readdirSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { ENTITIES } from '../schema/model.mjs';
import { replaceFile, isLocked, sha256, realFs } from './fsutil.mjs';

const pounds = (m) => (m == null ? null : (m / 100).toFixed(2));

// The business-wide exports. Columns are stable; a *_minor money column gets a pounds column before it.
export const EXPORTS = [
  { name: 'clients.csv', sql: 'SELECT * FROM v_ai_client_360 ORDER BY client_id',
    cols: ['client_id', 'name', 'client_kind', 'relationship', 'lifecycle_stage', 'owner', 'main_address', 'folder_name', 'people', 'open_work_items', 'open_deal_value_minor', 'last_interaction_at', 'next_task_due_at', 'next_appointment_at', 'next_obligation_due_at'] },
  { name: 'contacts.csv', sql: `SELECT k.id contact_id, k.client_id, c.name client, k.person_id, p.full_name, k.role_title, coalesce(k.email, p.email) email, coalesce(k.phone, p.phone) phone, k.subscriber_type, p.suppressed
    FROM contacts k JOIN people p ON p.id = k.person_id JOIN clients c ON c.id = k.client_id WHERE p.erased_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL ORDER BY k.id`,
    cols: ['contact_id', 'client_id', 'client', 'person_id', 'full_name', 'role_title', 'email', 'phone', 'subscriber_type', 'suppressed'] },
  { name: 'sites.csv', sql: 'SELECT * FROM v_ai_sites ORDER BY site_id', cols: ['site_id', 'site_kind', 'label', 'line1', 'town', 'postcode', 'clients', 'assets', 'open_work_items'] },
  { name: 'assets.csv', sql: 'SELECT * FROM v_ai_assets ORDER BY asset_id', cols: ['asset_id', 'asset_kind', 'label', 'make_model', 'serial_no', 'installed_on', 'line1', 'town', 'postcode', 'owner_client'] },
  { name: 'pipeline_active.csv', sql: 'SELECT * FROM v_ai_active_pipeline ORDER BY work_item_id',
    cols: ['work_item_id', 'client_id', 'client', 'item_type', 'pipeline', 'stage', 'title', 'site', 'value_minor', 'probability', 'due_at', 'assigned_to', 'team'] },
  { name: 'care_queue.csv', sql: 'SELECT * FROM v_ai_service_levels WHERE closed_at IS NULL ORDER BY work_item_id',
    cols: ['work_item_id', 'client_id', 'client', 'pipeline', 'title', 'priority', 'logged_at', 'respond_by', 'responded_at', 'resolve_by', 'response_missed', 'fix_missed'] },
  { name: 'diary.csv', sql: ($) => `SELECT * FROM v_ai_diary WHERE status = 'booked' AND starts_at >= '${$.from}' ORDER BY appointment_id, user_id`,
    cols: ['appointment_id', 'starts_at', 'ends_at', 'kind', 'staff', 'staff_role', 'team', 'client', 'contact', 'address', 'work_item', 'other_parties'] },
  { name: 'tasks_due.csv', sql: `SELECT t.id task_id, t.client_id, c.name client, t.title, t.due_at, u.display_name assigned_to FROM tasks t
    LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN users u ON u.id = t.assigned_to WHERE t.done_at IS NULL ORDER BY t.id`,
    cols: ['task_id', 'client_id', 'client', 'title', 'due_at', 'assigned_to'] },
  { name: 'obligations_due.csv', sql: 'SELECT * FROM v_ai_obligations_due ORDER BY obligation_id',
    cols: ['obligation_id', 'kind', 'title', 'period', 'due_at', 'client_id', 'client', 'site', 'asset', 'person', 'assigned_to'] },
];

// CSV with a BOM so Excel reads UTF-8; CRLF line ends; a formula-looking value is prefixed with ' so Excel shows it as text.
export function csv(head, rows) {
  const cell = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function renderExport(db, spec, now) {
  const sql = typeof spec.sql === 'function' ? spec.sql({ from: new Date(now).toISOString(), part: spec.part ?? null }) : spec.sql;
  const rows = db.prepare(sql).all();
  const head = spec.cols.flatMap((c) => (c.endsWith('_minor') ? [c.slice(0, -6), c] : [c]));
  const body = rows.map((r) => spec.cols.flatMap((c) => (c.endsWith('_minor') ? [pounds(r[c]), r[c]] : [r[c]])));
  return { text: csv(head, body), rows: rows.length };
}

// ---------- _profile.md ----------
function profileQueries(db, quiet = []) {
  const q = (sql) => db.prepare(sql);
  return {
    client: q(`SELECT o.*, v.owner, v.main_address, v.last_interaction_at, v.next_task_due_at, m.name merged_into FROM clients o
      LEFT JOIN v_ai_client_360 v ON v.client_id = o.id LEFT JOIN clients m ON m.id = o.merged_into_id WHERE o.id = ?`),
    contacts: q(`SELECT p.full_name, k.role_title, s.line1 site, p.suppressed FROM contacts k JOIN people p ON p.id = k.person_id LEFT JOIN sites s ON s.id = k.site_id
      WHERE k.client_id = ? AND p.erased_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL ORDER BY k.is_primary DESC, k.id`),
    places: q(`SELECT s.line1, s.town, s.postcode, cs.role, (SELECT group_concat(coalesce(a.label || ' ', '') || a.asset_kind || coalesce(' (' || a.make_model || ')', ''), '; ') FROM assets a WHERE a.site_id = s.id) assets
      FROM client_sites cs JOIN sites s ON s.id = cs.site_id WHERE cs.client_id = ? AND cs.to_date IS NULL ORDER BY s.line1`),
    work: q('SELECT title, pipeline, stage, value_minor, due_at FROM work_items WHERE client_id = ? AND closed_at IS NULL ORDER BY id'),
    // A sensitive note says only that it exists, as in the AI views.
    recent: q(`SELECT i.occurred_at, i.channel, CASE WHEN i.sensitive THEN '[sensitive note]' ELSE i.subject END subject, CASE WHEN i.client_id = $id THEN NULL ELSE c.name END on_record
      FROM interactions i JOIN clients c ON c.id = i.client_id
      WHERE i.client_id = $id OR i.id IN (SELECT interaction_id FROM interaction_parties WHERE client_id = $id) ORDER BY i.occurred_at DESC, i.id DESC LIMIT 5`),
    booked: q(`SELECT starts_at, kind, team staff, address, CASE WHEN client_id = $id THEN NULL ELSE client END on_record FROM v_ai_diary
      WHERE status = 'booked' AND staff_role = 'lead' AND starts_at >= $now AND (client_id = $id OR appointment_id IN (SELECT appointment_id FROM appointment_parties WHERE client_id = $id)) ORDER BY starts_at LIMIT 5`),
    due: q(`SELECT title, due_at FROM v_ai_obligations_due WHERE client_id = ? AND kind NOT IN (${quiet.map((k) => `'${String(k).replace(/'/g, "''")}'`).join(', ')}) ORDER BY due_at LIMIT 5`),
  };
}

const money = (m) => `£${(m / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;

// The body is everything below the header; it is compared with the file on disk so unchanged profiles are not rewritten.
export function profileBody(Q, id, now) {
  const o = Q.client.get(id);
  if (!o) return null;
  const places = Q.places.all(id);
  const booked = Q.booked.all({ id, now: new Date(now).toISOString() });
  const due = Q.due.all(id);
  return [
    `# ${o.name}`, '',
    ...(o.merged_into ? [`Merged into ${o.merged_into}. Look there for current details.`, ''] : []),
    `- Stage: ${o.lifecycle_stage}${o.archived_at ? ' (archived)' : ''}`, `- Account owner: ${o.owner ?? '—'}`,
    `- Kind: ${o.client_kind}${o.legal_form ? ` (${o.legal_form.replace('_', ' ')})` : ''}`,
    ...(o.main_address ? [`- Address: ${o.main_address}`] : []), ...(o.company_number ? [`- Company number: ${o.company_number}`] : []),
    `- Last contact: ${o.last_interaction_at?.slice(0, 10) ?? '—'}; next task due: ${o.next_task_due_at?.slice(0, 10) ?? '—'}`, '',
    '## People', '', ...Q.contacts.all(id).map((c) => `- ${c.full_name}${c.role_title ? `, ${c.role_title}` : ''}${c.site ? ` at ${c.site}` : ''}${c.suppressed ? ' (do not email)' : ''}`), '',
    ...(places.length ? ['## Places', '', ...places.map((s) => `- ${s.line1}, ${s.town}${s.postcode ? ` ${s.postcode}` : ''} (${s.role})${s.assets ? `: ${s.assets}` : ''}`), ''] : []),
    '## Open work', '', ...Q.work.all(id).map((w) => `- ${w.title}: ${w.pipeline} / ${w.stage}${w.value_minor ? `, ${money(w.value_minor)}` : ''}${w.due_at ? `, due ${w.due_at.slice(0, 10)}` : ''}`), '',
    ...(due.length ? ['## Deadlines', '', ...due.map((d) => `- ${d.due_at.slice(0, 10)} ${d.title}`), ''] : []),
    ...(booked.length ? ['## Booked', '', ...booked.map((a) => `- ${a.starts_at.slice(0, 16).replace('T', ' ')} ${a.kind}${a.staff ? ` with ${a.staff}` : ''}${a.address ? ` at ${a.address}` : ''}${a.on_record ? ` (on ${a.on_record})` : ''}`), ''] : []),
    '## Recent', '', ...Q.recent.all({ id }).map((i) => `- ${i.occurred_at.slice(0, 10)} ${i.channel}: ${i.subject ?? ''}${i.on_record ? ` (on ${i.on_record})` : ''}`), '',
  ].join('\n');
}
const header = (id, now, seq) => ['---', `generated_at: ${new Date(now).toISOString()}`, `audit_seq: ${seq}`, `client_id: ${id}`, 'do_not_edit: true  # write in notes.md instead', '---', ''].join('\n');
const bodyOf = (text) => text.replace(/^---\n[\s\S]*?\n---\n\n?/, '');

// ---------- which clients a change touches ----------
const PREFIX = Object.fromEntries(ENTITIES.filter((e) => e.prefix && e.table).map((e) => [e.prefix, e.table]));
// A change to these can show in many profiles (a person's name, a user's name): rebuild every profile.
const EVERYWHERE = new Set(['users', 'teams', 'team_members', 'merges']);

function touchedClients(db, rows, tableOf = PREFIX) {
  const ids = new Set();
  const colsOf = new Map();
  const hasClientId = (t) => { if (!colsOf.has(t)) colsOf.set(t, db.prepare('SELECT name FROM pragma_table_info(?)').all(t).some((c) => c.name === 'client_id')); return colsOf.get(t); };
  const add = (list) => { for (const r of list) if (r.client_id) ids.add(r.client_id); };
  for (const { table_name: table, record_id: rid } of rows) {
    if (!table || !rid) continue;
    if (EVERYWHERE.has(table)) return null;
    for (const part of String(rid).split('/')) {
      const p = part.split('_')[0];
      if (p === 'cli') { ids.add(part); continue; }
      const t = tableOf[p];
      if (!t) continue;
      if (t === 'people') add(db.prepare('SELECT client_id FROM contacts WHERE person_id = ?').all(part));
      else if (t === 'sites') add(db.prepare('SELECT client_id FROM client_sites WHERE site_id = ?').all(part));
      else if (t === 'assets') add(db.prepare('SELECT cs.client_id FROM assets a JOIN client_sites cs ON cs.site_id = a.site_id WHERE a.id = ?').all(part));
      else if (hasClientId(t)) add(db.prepare(`SELECT client_id FROM ${t} WHERE id = ?`).all(part));
      if (t === 'interactions') add(db.prepare('SELECT client_id FROM interaction_parties WHERE interaction_id = ?').all(part));
      if (t === 'appointments') add(db.prepare('SELECT client_id FROM appointment_parties WHERE appointment_id = ?').all(part));
      if (t === 'work_items') add(db.prepare('SELECT client_id FROM appointment_parties WHERE appointment_id IN (SELECT id FROM appointments WHERE work_item_id = ?)').all(part));
    }
  }
  return ids;
}

// ---------- the worker ----------
export function createProjector({
  db, workspace, clock = () => Date.now(), fsx = realFs,
  debounceMs = 5_000, maxWaitMs = 15_000, retryMs = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000], giveUpMs = 30 * 60_000,
  exports: allSpecs = EXPORTS, tables = {}, log = () => {}, // specs and tables: a module's too (modules/index.mjs)
  documents = [], off = new Set(), quietDeadlines = [], // quietDeadlines: kinds left out of the client summaries // a module's generated sheets, and folders of copies this firm does not want
}) {
  const wanted = (name) => !name.includes('/') || !off.has(name.split('/')[0]);
  // An export in parts (a file a month) becomes one spec for each part.
  const specsNow = () => allSpecs.filter((x) => wanted(x.name)).flatMap((x) => (x.parts ? x.parts(db).map((part) => ({ ...x, part, name: `${x.name.slice(0, -4)}_${part}.csv` })) : [x]));
  const exportsDir = join(workspace, 'exports');
  const manifestPath = join(exportsDir, '_manifest.json');
  const Q = profileQueries(db, quietDeadlines);
  const tableOf = { ...PREFIX, ...tables };
  let seq = null;                // the audit position the read copies are built from (null: not built yet)
  let manifest = loadManifest();
  const pendingProfiles = new Map(); // client id -> first failure time
  let timer = null; let firstNotify = null; let retryTimer = null; let retries = 0; let running = false; let stopped = false;
  const waiters = [];

  function loadManifest() {
    try { const m = JSON.parse(readFileSync(manifestPath, 'utf8')); m.files ??= {}; return m; } catch { return { files: {} }; }
  }
  const head = () => db.prepare('SELECT coalesce(max(seq), 0) n FROM audit_log').get().n;

  const writeExport = (spec, now, at) => writeCopy(spec.name, renderExport(db, spec, now), now, at);
  // compare: the text without anything that changes on every run (a time of printing), so an unchanged sheet is left alone.
  function writeCopy(name, { text, rows, compare = text }, now, at) {
    const spec = { name };
    const hash = sha256(compare);
    const prev = manifest.files[spec.name];
    const path = join(exportsDir, spec.name);
    // Unchanged content is not rewritten: a file someone has open is only touched when it must be.
    if (prev && prev.sha256 === hash && existsSync(path)) {
      manifest.files[spec.name] = { ...prev, audit_seq: at, stale: false, stale_since: null, last_error: null };
      return 'same';
    }
    try {
      replaceFile(path, text, fsx);
      manifest.files[spec.name] = { rows, sha256: hash, generated_at: new Date(now).toISOString(), audit_seq: at, stale: false, stale_since: null, last_error: null };
      return 'written';
    } catch (e) {
      if (!isLocked(e)) throw e;
      // The old file and its manifest entry stay as they were: the banner can say how old it is.
      manifest.files[spec.name] = { ...(prev ?? { rows: null, sha256: null, generated_at: null }), stale: true, stale_since: prev?.stale_since ?? new Date(now).toISOString(), wanted_seq: at, last_error: `${e.code}: someone has the file open` };
      return 'locked';
    }
  }

  // Copies Paul made that should no longer be there: a folder turned off, a part or a sheet that has gone.
  function removeOld(keep) {
    const waiting = [];
    for (const name of Object.keys(manifest.files)) {
      if (keep.has(name)) continue;
      try { unlinkSync(join(exportsDir, name)); } catch (e) { if (isLocked(e)) { waiting.push(name); continue; } if (e.code !== 'ENOENT') throw e; }
      delete manifest.files[name];
    }
    return waiting;
  }

  function writeProfile(id, now, at) {
    const body = profileBody(Q, id, now);
    if (body == null) return 'gone';
    const folder = db.prepare('SELECT folder_name FROM clients WHERE id = ?').get(id).folder_name;
    const dir = join(workspace, 'clients', folder);
    const path = join(dir, '_profile.md');
    let old = null;
    try { old = readFileSync(path, 'utf8'); } catch { /* new client */ }
    if (old != null && bodyOf(old) === body) return 'same';
    if (old == null) for (const sub of ['agreements', 'comms', 'deliverables']) mkdirSync(join(dir, sub), { recursive: true });
    try { replaceFile(path, header(id, now, at) + body, fsx); pendingProfiles.delete(id); return 'written'; } catch (e) {
      if (!isLocked(e)) throw e;
      if (!pendingProfiles.has(id)) pendingProfiles.set(id, now);
      return 'locked';
    }
  }

  function saveManifest(now, at) {
    manifest = { generated_at: new Date(now).toISOString(), audit_seq: at, files: manifest.files };
    try { replaceFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', fsx); } catch (e) { if (!isLocked(e)) throw e; }
  }

  // Build everything, or only what changed since the last run. Synchronous: it only reads crm.db.
  function run({ full = false } = {}) {
    const now = clock();
    const at = head();
    const report = { at, profiles: { written: 0, same: 0, locked: 0, gone: 0 }, exports: {}, stale: [] };
    const staleBefore = Object.values(manifest.files).some((f) => f.stale);
    if (!full && seq != null && at === seq && !pendingProfiles.size && !staleBefore) return { ...report, nothing: true };
    const clients = full || seq == null ? null : touchedClients(db, db.prepare('SELECT table_name, record_id FROM audit_log WHERE seq > ?').all(seq), tableOf);
    const ids = clients == null ? db.prepare('SELECT id FROM clients ORDER BY id').all().map((r) => r.id) : [...new Set([...clients, ...pendingProfiles.keys()])].sort();
    for (const id of ids) { const r = writeProfile(id, now, at); report.profiles[r]++; }
    const keep = new Set();
    for (const spec of specsNow()) { keep.add(spec.name); report.exports[spec.name] = writeExport(spec, now, at); }
    for (const d of documents.filter((x) => wanted(`${x.folder}/`))) for (const x of d.files(db, now)) { const name = `${d.folder}/${x.name}`; keep.add(name); report.exports[name] = writeCopy(name, { rows: null, ...x }, now, at); }
    const notRemoved = removeOld(keep);
    saveManifest(now, at);
    seq = at;
    report.stale = Object.entries(manifest.files).filter(([, f]) => f.stale).map(([n]) => n);
    report.stale.push(...notRemoved.map((n) => `${n} (to be removed)`));
    if (pendingProfiles.size) report.stale.push(...[...pendingProfiles.keys()].map((id) => `profile ${id}`));
    return report;
  }

  function settle() { if (!timer && !retryTimer && !running) while (waiters.length) waiters.shift()(); }

  function tick() {
    timer = null; firstNotify = null;
    if (stopped) return;
    running = true;
    let report;
    try { report = run(); } catch (e) { log(`projection failed: ${e.message}`); } finally { running = false; }
    if (report && !report.nothing) log(`projections at audit ${report.at}: ${report.profiles.written} profiles written${report.stale.length ? `; waiting on ${report.stale.join(', ')}` : ''}`);
    clearTimeout(retryTimer); retryTimer = null;
    if (report?.stale.length) {
      // Someone has a file open. Retry with backoff for up to giveUpMs; after that wait for the next change.
      const since = Math.min(clock(), ...Object.values(manifest.files).filter((f) => f.stale).map((f) => Date.parse(f.stale_since)), ...pendingProfiles.values());
      if (clock() - since < giveUpMs) {
        const wait = retryMs[Math.min(retries, retryMs.length - 1)];
        retries++;
        retryTimer = setTimeout(() => { retryTimer = null; tick(); }, wait);
      }
    } else retries = 0;
    settle();
  }

  return {
    run,
    // Called after every commit. The refresh waits for a quiet moment, but never longer than maxWaitMs.
    notify() {
      if (stopped) return;
      const now = Date.now();
      firstNotify ??= now;
      clearTimeout(timer);
      timer = setTimeout(tick, Math.max(0, Math.min(debounceMs, firstNotify + maxWaitMs - now)));
    },
    // Resolves once nothing is scheduled (for tests and a clean shutdown).
    idle: () => new Promise((ok) => { waiters.push(ok); settle(); }),
    retryNow() { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; tick(); } },
    status() {
      const now = clock();
      // behind_min: how long a stale copy has been out of date (since the first refresh it missed).
      const files = Object.entries(manifest.files).map(([name, f]) => ({ name, ...f, behind_min: f.stale && f.stale_since ? Math.floor((now - Date.parse(f.stale_since)) / 60_000) : 0 }));
      return { audit_seq: seq, files, stale: files.filter((f) => f.stale), profilesWaiting: pendingProfiles.size, retrying: !!retryTimer };
    },
    stop() { stopped = true; clearTimeout(timer); clearTimeout(retryTimer); timer = retryTimer = null; settle(); },
  };
}
