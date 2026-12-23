// SPDX-License-Identifier: AGPL-3.0-or-later
// How this home's reports and AI are set up (docs/REPORTS.md).
// Reports the home or its group made for itself: someone writes one, often with AI and only ever from made-up cases. Then
// two other people approve it: whoever is responsible for IT, that it is safe to run, and after that the registered
// manager, that its figures are right. The same goes for every change. Nothing runs over the real record before the first
// approval, and nobody else sees it before the second. The table refuses anything less (model.mjs).
// What AI may be used for is the IT lead's decision; who may use it on residents' records stays the registered manager's.

import { DAY, iso } from './base.mjs';
import { itLead, registeredManager } from './group.mjs';
import { LAYOUT } from '../reporting/layout.mjs';
import { needs, parse, problems, ReportProblem, run, runCases } from '../reporting/run.mjs';

export const AI_USES = {
  records: { title: 'Asking about residents\' records', about: 'For people the registered manager allows by name. Their questions and what they read go to the AI company.' },
  reports: { title: 'Writing reports from made-up cases', about: 'No resident\'s information goes to the AI. Two people still approve each report.' },
};
const aiUse = (one, use) => one('SELECT * FROM ai_use_decisions WHERE use = ? ORDER BY decided_at DESC, rowid DESC LIMIT 1', use);
// For Paul (aiManager): the registered manager decides who, but only while the IT lead has this use switched on.
export const aiDecider = (one) => (itLead(one) && aiUse(one, 'records')?.is_on ? registeredManager(one) : null);

export function ownReports(b, care) {
  const { one, all, inTx, clock, needSee, needChange, need, opt, newId, localDate, Refused, NotFound } = b;
  const refuse = (fn) => { try { return fn(); } catch (e) { if (e instanceof ReportProblem) throw new Refused(e.message); throw e; } };
  const lead = () => care.holder('it_lead'); const boss = () => care.holder('registered_manager');
  const isLead = (u) => lead()?.user_id === u.id;
  const NAMES = `SELECT v.*, w.display_name writer, s.display_name safe_name, f.display_name figures_name, c.display_name closed_name FROM report_versions v JOIN users w ON w.id = v.written_by LEFT JOIN users s ON s.id = v.safe_by LEFT JOIN users f ON f.id = v.figures_by LEFT JOIN users c ON c.id = v.closed_by`;
  const full = (r) => ({ ...r, def: JSON.parse(r.definition_json) });
  const reportVersions = (user) => { needSee(user, 'configuration'); return all(`${NAMES} ORDER BY v.status <> 'submitted', v.report_key, v.version_no DESC`).map(full); };
  function reportVersion(user, id) { needSee(user, 'configuration'); const r = one(`${NAMES} WHERE v.id = ?`, id); if (!r) throw new NotFound(); return full(r); }
  const before = (r) => { const p = one("SELECT * FROM report_versions WHERE report_key = ? AND version_no < ? AND status IN ('approved', 'replaced', 'retired') ORDER BY version_no DESC LIMIT 1", r.report_key, r.version_no); return p ? full(p) : null; };

  // ---------- who approves what ----------
  // Three people at least: nobody approves what they wrote, and nobody gives both approvals. Where the usual person wrote
  // it, the owner stands in for the IT lead, and the owner or another manager for the registered manager.
  const seesAll = (u, def) => u.allClients && needs(def).every((k) => u.maySee(k));
  const mayCheckSafe = (u, r) => u.id !== r.written_by && (isLead(u) || (r.written_by === lead()?.user_id && u.role === 'owner'));
  const mayCheckFigures = (u, r) => u.id !== r.written_by && u.id !== r.safe_by && seesAll(u, r.def) && (care.isManager(u) || ([r.written_by, r.safe_by].includes(boss()?.user_id) && ['owner', 'manager'].includes(u.role)));
  const step = (u, r) => (r.status !== 'submitted' ? null : !r.safe_at ? (mayCheckSafe(u, r) ? 'safe' : null) : mayCheckFigures(u, r) ? 'figures' : null);
  const open = (user, id) => { const r = reportVersion(user, id); if (r.status !== 'submitted') throw new Refused('That is already decided.'); return r; };

  const title = (r, what) => `${what} (${r.report_key}, version ${r.version_no})`;
  const TASK = ['Check that the report is safe to run', 'Check the figures of the report'];
  const taskFor = (tx, r, n, who) => tx.insert('tasks', { id: newId('tsk'), title: title(r, TASK[n]), due_at: iso(tx.ms + 7 * DAY), assigned_to: who });
  const closeTasks = (tx, user, r) => { for (const t of TASK) for (const x of all('SELECT id, version FROM tasks WHERE client_id IS NULL AND done_at IS NULL AND title = ?', title(r, t))) tx.update('tasks', x.id, { done_at: tx.at, done_by: user.id }, { version: x.version }); };
  const ownerId = (...not) => one(`SELECT id FROM users WHERE role = 'owner' AND status = 'active' AND archived_at IS NULL AND id NOT IN (${not.map(() => '?').join(', ')}) ORDER BY created_at, id LIMIT 1`, ...not)?.id ?? null;
  const managerId = (...not) => one(`SELECT id FROM users WHERE role IN ('owner', 'manager') AND status = 'active' AND archived_at IS NULL AND id NOT IN (${not.map(() => '?').join(', ')}) ORDER BY role = 'manager', created_at, id LIMIT 1`, ...not)?.id ?? null;

  function submitReport(user, f) {
    needChange(user, 'configuration');
    if (!lead()) throw new Refused('Name the person responsible for IT first. They approve every report before it runs.');
    if (!boss()) throw new Refused('Name the registered manager first. They check the figures.');
    if (f.ai === 'on' && !aiUse(one, 'reports')?.is_on) throw new Refused('The person responsible for IT has not switched on AI for writing reports.');
    if (f.made_up !== 'on') throw new Refused('Check that the cases hold only made-up people, then tick the box.');
    const def = refuse(() => parse(need(f.definition, 'The report'))); const bad = problems(def);
    if (bad.length) throw new Refused(bad.slice(0, 5).join(' '));
    const wrong = refuse(() => runCases(def)).filter((c) => !c.ok);
    if (wrong.length) throw new Refused(`It gets its own made-up cases wrong. ${wrong.map((c) => `${c.name}: ${c.wrong.join('; ')}.`).join(' ')}`);
    const last = one('SELECT * FROM report_versions WHERE report_key = ? ORDER BY version_no DESC LIMIT 1', def.key);
    if (last?.status === 'submitted') throw new Refused('A version of this report is already waiting. Decide on that one first, or take it back.');
    const json = JSON.stringify(def); if (last?.status === 'approved' && last.definition_json === json) throw new Refused('Nothing in it has changed.');
    if (user.id === lead().user_id && !ownerId(user.id)) throw new Refused('The person responsible for IT wrote this, so the owner has to check it, and there is no other owner.');
    const r = { id: newId('rpv'), report_key: def.key, version_no: (last?.version_no ?? 0) + 1, title: def.title, definition_json: json, why: need(f.why, 'Why it is needed, or what changed'), ai_helped: f.ai === 'on' ? 1 : 0, written_by: user.id };
    return inTx(user, (tx) => { tx.insert('report_versions', r); taskFor(tx, r, 0, user.id === lead().user_id ? ownerId(user.id) : lead().user_id); return r.id; }).result;
  }
  function approveSafe(user, id, f) {
    const r = open(user, id); if (r.safe_at) throw new Refused('That is already checked.');
    if (!mayCheckSafe(user, r)) throw new Refused(user.id === r.written_by ? 'You wrote this, so someone else has to check it.' : 'Only the person responsible for IT checks this.');
    if (f.checked !== 'on') throw new Refused('Read what the report does, then tick the box.');
    const next = ![r.written_by, user.id].includes(boss()?.user_id) ? boss()?.user_id : managerId(r.written_by, user.id);
    if (!next) throw new Refused('There is nobody left to check the figures: that needs a third person.');
    inTx(user, (tx) => { tx.update('report_versions', id, { safe_by: user.id, safe_at: tx.at, safe_note: opt(f.note) }, { version: b.version(f.version) }); closeTasks(tx, user, r); taskFor(tx, r, 1, next); });
  }
  function approveFigures(user, id, f) {
    const r = open(user, id); if (!r.safe_at) throw new Refused('The person responsible for IT has to check it first.');
    if (!mayCheckFigures(user, r)) throw new Refused(user.id === r.written_by ? 'You wrote this, so someone else has to check it.' : user.id === r.safe_by ? 'You gave the first approval, so someone else has to give the second.' : 'Only the registered manager checks the figures.');
    if (f.checked !== 'on') throw new Refused('Count some of it by hand, then tick the box.');
    const note = need(f.counted, 'What you counted by hand, and what you found');
    inTx(user, (tx) => {
      const old = one("SELECT * FROM report_versions WHERE report_key = ? AND status = 'approved'", r.report_key);
      if (old) tx.update('report_versions', old.id, { status: 'replaced', closed_by: user.id, closed_at: tx.at }, { version: old.version });
      tx.update('report_versions', id, { status: 'approved', figures_by: user.id, figures_at: tx.at, figures_note: note }, { version: b.version(f.version) });
      closeTasks(tx, user, r);
    });
  }
  const shut = (user, r, status, f) => inTx(user, (tx) => { tx.update('report_versions', r.id, { status, closed_by: user.id, closed_at: tx.at, closed_why: need(f.reason, 'The reason') }, { version: b.version(f.version) }); closeTasks(tx, user, r); });
  // Saying no takes one person, and so does stopping a report that looks wrong.
  function turnDown(user, id, f) { const r = open(user, id); if (r.written_by !== user.id && !step(user, r)) throw new Refused('Only whoever wrote it, or whoever checks it now, can turn it down.'); shut(user, r, 'turned_down', f); }
  const mayRetire = (user) => isLead(user) || care.isManager(user) || user.role === 'owner';
  function retireReport(user, id, f) { const r = reportVersion(user, id); if (r.status !== 'approved') throw new Refused('Only a report in use can be stopped.'); if (!mayRetire(user)) throw new Refused('Only the registered manager, the owner or the person responsible for IT stops a report.'); shut(user, r, 'retired', f); }

  // ---------- running one ----------
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: b.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const time = (t) => (t ? local.format(new Date(t)) : null);
  const SOURCE = {
    residents: () => all("SELECT * FROM v_care_residents WHERE status <> 'prospective' ORDER BY resident_id").map((r) => ({ ref: r.resident_id, name: r.full_name, status: r.status, unit: r.unit, room: r.room, born_on: r.date_of_birth, first_moved_in: time(r.first_moved_in) })),
    stays: () => all("SELECT s.*, a.label room, t.name unit FROM stays s JOIN assets a ON a.id = s.room_asset_id LEFT JOIN teams t ON t.id = a.details_json ->> 'unit_team_id' ORDER BY s.from_at, s.id").map((s) => ({ ref: s.resident_id, room: s.room, unit: s.unit, from_at: time(s.from_at), to_at: time(s.to_at), ended: s.end_reason })),
    hospital: () => {
      const out = []; const away = new Map();
      for (const e of all("SELECT resident_id ref, occurred_at t, data_json ->> 'event' event FROM v_care_entries WHERE kind = 'movement' AND corrected_by IS NULL AND redacted_at IS NULL AND data_json ->> 'event' IN ('to_hospital', 'back_from_hospital') ORDER BY occurred_at, entry_id")) {
        if (e.event === 'to_hospital') { const x = { ref: e.ref, left_at: time(e.t), back_at: null }; out.push(x); away.set(e.ref, x); } else if (away.has(e.ref)) { away.get(e.ref).back_at = time(e.t); away.delete(e.ref); }
      }
      return out;
    },
    incidents: () => all("SELECT i.*, v.unit FROM incidents i LEFT JOIN v_care_residents v ON v.resident_id = i.resident_id WHERE i.kind NOT IN ('safeguarding', 'complaint') AND i.outcome IS NOT 'error' ORDER BY i.number").map((i) => ({ number: i.number, ref: i.resident_id, kind: i.kind, happened_at: time(i.occurred_at), unit: i.unit, place: i.place, harm: i.harm, status: i.status, closed_at: time(i.closed_at) })),
    concerns: () => all("SELECT * FROM incidents WHERE (kind = 'safeguarding' OR safeguarding = 1) AND outcome IS NOT 'error' ORDER BY number").map((i) => ({ number: i.number, ref: i.resident_id, happened_at: time(i.occurred_at), status: i.status, closed_at: time(i.closed_at) })),
    complaints: () => all("SELECT * FROM incidents WHERE kind = 'complaint' AND outcome IS NOT 'error' ORDER BY number").map((i) => ({ number: i.number, received_at: time(i.occurred_at), status: i.status, closed_at: time(i.closed_at), outcome: i.outcome })),
    notes: () => all("SELECT resident_id, occurred_at, recorded_by_role FROM v_care_entries WHERE kind = 'daily_note' AND corrected_by IS NULL ORDER BY occurred_at, entry_id").map((e) => ({ ref: e.resident_id, written_for: time(e.occurred_at), role: e.recorded_by_role })),
    reviews: () => all("SELECT r.id ref, k.done_at FROM checks k JOIN residents r ON r.client_id = k.client_id WHERE k.kind = 'care_review' AND NOT EXISTS (SELECT 1 FROM checks c WHERE c.corrects = k.id) ORDER BY k.done_at, k.id").map((k) => ({ ref: k.ref, done_at: time(k.done_at) })),
    reviews_due: () => all('SELECT resident_id ref, title, due_on FROM v_care_reviews_due ORDER BY due_on, resident_id, title'),
    enquiries: () => all('SELECT * FROM v_care_admissions ORDER BY created_at, admission_id').map((a) => ({ enquired_at: time(a.created_at), stage: a.stage, closed_at: time(a.closed_at), ended: { won: 'moved_in', cancelled: 'home_said_no', lost: 'chose_not_to_come' }[a.outcome] ?? null })),
  };
  const rowsFor = (def) => Object.fromEntries(def.uses.map((t) => [t, SOURCE[t]()]));
  // The first whole day on this record: the one after the home was set up.
  const recordFrom = () => { const at = b.homeUnit()?.created_at; return at ? iso(Date.parse(localDate(Date.parse(at))) + DAY).slice(0, 10) : null; };
  function make(r, q) {
    const today = localDate(clock()); const p = care.period(q, today);
    const out = refuse(() => run(r.def, rowsFor(r.def), { ...p, today, record_from: recordFrom() }));
    return { key: r.report_key, title: r.def.title, about: r.def.about, period: p, today, made_at: iso(clock()), entry: one('SELECT max(seq) n FROM audit_log').n ?? 0, problem: null, notes: [r.def.meaning, ...(r.def.notes ?? [])], names: r.def.uses.includes('residents'), ...out };
  }
  const reportsInUse = (user) => all(`${NAMES} WHERE v.status = 'approved' ORDER BY v.title, v.id`).map(full).filter((r) => seesAll(user, r.def));
  function ownReport(user, id, q = {}) { const r = reportsInUse(user).find((x) => x.id === id); if (!r) throw new NotFound(); return { ...make(r, q), version: r }; }
  // The home's real figures, for the person who checks them, once the report is known to be safe to run.
  function tryReport(user, id, q = {}) { const r = reportVersion(user, id); if (step(user, r) !== 'figures') throw new NotFound(); return { ...make(r, q), version: r }; }

  // ---------- what AI may be used for ----------
  const aiUses = () => Object.entries(AI_USES).map(([key, u]) => { const d = aiUse(one, key); return { key, ...u, on: !!d?.is_on && !!lead(), decision: d ? { ...d, name: one('SELECT display_name n FROM users WHERE id = ?', d.decided_by).n } : null }; });
  function setAiUse(user, f) {
    needChange(user, 'configuration');
    if (!isLead(user)) throw new Refused('Only the person responsible for IT decides what AI may be used for.');
    const use = b.key(AI_USES, f.use, 'what AI would be used for'); if (!['on', 'off'].includes(f.state)) throw new Refused('Choose on or off.');
    if (!!aiUse(one, use)?.is_on === (f.state === 'on')) throw new Refused(`That is already ${f.state}.`);
    inTx(user, (tx) => tx.insert('ai_use_decisions', { id: newId('aiu'), use, is_on: f.state === 'on' ? 1 : 0, reason: need(f.reason, 'The reason'), decided_by: user.id, decided_at: tx.at }));
  }
  return { LAYOUT, isLead, reportVersions, reportVersion, reportBefore: before, reportStep: step, mayRetire, submitReport, approveSafe, approveFigures, turnDown, retireReport, reportsInUse, ownReport, tryReport, aiUses, setAiUse, reportRows: rowsFor, recordFrom };
}
