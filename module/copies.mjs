// SPDX-License-Identifier: AGPL-3.0-or-later
// CSV copies and the printed handover sheet, written by Paul's own worker into the shared folder.
//   exports/office/   for the manager, office and finance. No clinical facts: file permissions are set on folders.
//   exports/group/    monthly totals for head office, with no names and no ids of people.
//   exports/care/     health records, for the manager and nurses. A home can turn these off (config.yaml copies).
//   exports/care/handover/<unit>.md   to print, for when the system or the power is down.

import { readFileSync } from 'node:fs';
import { totalsSql } from './domain/group.mjs';

const PACK = JSON.parse(readFileSync(new URL('./packs/care.json', import.meta.url), 'utf8')).care;
const LIVING = "('resident', 'in_hospital')";
// Excel turns a cell of digits into a number and drops the first nought, so both kinds of number keep a space.
const NHS = "substr(nhs_number, 1, 3) || ' ' || substr(nhs_number, 4, 3) || ' ' || substr(nhs_number, 7)";
const PHONE = (c) => `CASE WHEN length(${c}) > 6 AND ${c} NOT GLOB '*[^0-9]*' THEN substr(${c}, 1, 5) || ' ' || substr(${c}, 6) ELSE ${c} END`;
// No long text in a CSV: the words are cut, and the id finds the whole of it on screen.
const SHORT = (c) => `CASE WHEN length(${c}) > 200 THEN substr(replace(replace(${c}, char(13), ''), char(10), ' '), 1, 200) || '…' ELSE replace(replace(${c}, char(13), ''), char(10), ' ') END`;

const FAMILY = `SELECT v.resident_id, v.full_name resident, v.room, v.unit, p.full_name name, k.role_title, ${PHONE('coalesce(k.phone, p.phone)')} phone, coalesce(k.email, p.email) email, k.is_primary, k.id contact_id
  FROM contacts k JOIN people p ON p.id = k.person_id JOIN v_care_residents v ON v.client_id = k.client_id
  WHERE k.person_id <> v.person_id AND k.ended_at IS NULL AND k.archived_at IS NULL AND p.erased_at IS NULL`;

export const exports = [
  { name: 'office/admissions.csv', info: 'admissions', cols: ['admission_id', 'full_name', 'stage', 'planned_for', 'room', 'stay_kind', 'source', 'papers_missing', 'enquired_at', 'closed_at', 'ended'],
    // Why the person needs care, and why anyone was turned down, stay on screen.
    sql: `SELECT a.admission_id, a.full_name, a.stage, substr(a.planned_for, 1, 10) planned_for, a.room, a.stay_kind, a.source, (SELECT count(*) FROM v_care_missing_documents m WHERE m.admission_id = a.admission_id) papers_missing,
      a.created_at enquired_at, a.closed_at, CASE a.outcome WHEN 'won' THEN 'moved in' WHEN 'cancelled' THEN 'home said no' WHEN 'lost' THEN 'chose not to come' END ended FROM v_care_admissions a ORDER BY a.admission_id` },
  { name: 'office/occupancy.csv', info: 'residents', cols: ['home', 'unit', 'room', 'state', 'resident', 'since'],
    sql: `SELECT home, unit, room, CASE WHEN out_of_use THEN 'out of use' WHEN resident_id IS NULL THEN 'empty' WHEN resident_status = 'in_hospital' THEN 'kept, resident away' ELSE 'taken' END state, resident, substr(since, 1, 10) since FROM v_care_rooms ORDER BY home, unit, length(room), room` },
  { name: 'office/documents_missing.csv', info: 'admissions', cols: ['admission_id', 'full_name', 'planned_for', 'document'],
    sql: `SELECT admission_id, full_name, substr(planned_for, 1, 10) planned_for, CASE document ${Object.entries(PACK.documents).map(([k, d]) => `WHEN '${k}' THEN '${d.title.replace(/'/g, "''")}'`).join(' ')} ELSE document END document FROM v_care_missing_documents ORDER BY admission_id, document` },
  { name: 'office/agreements.csv', info: 'agreements', cols: ['agreement_id', 'full_name', 'room', 'stage', 'weekly_fee_minor', 'funding', 'start_date', 'end_date'],
    sql: `SELECT w.id agreement_id, v.full_name, v.room, w.stage, w.value_minor weekly_fee_minor, w.details_json ->> 'funding' funding, w.details_json ->> 'start_date' start_date, w.details_json ->> 'end_date' end_date
      FROM work_items w JOIN v_care_residents v ON v.client_id = w.client_id WHERE w.pipeline = 'agreements' ORDER BY w.id` },
  { name: 'office/contacts.csv', info: 'admissions', cols: ['contact_id', 'resident', 'name', 'role_title', 'phone', 'email', 'is_primary'], sql: `${FAMILY} ORDER BY k.id` },

  { name: 'group/home_totals.csv', info: 'reports', cols: ['home_code', 'home', 'region', 'company', 'month', 'measure', 'value', 'whole_month'], sql: ({ from }) => totalsSql(from) },

  { name: 'care/residents.csv', info: 'care', cols: ['resident_id', 'full_name', 'preferred_name', 'status', 'unit', 'room', 'date_of_birth', 'nhs_number', 'allergies', 'resuscitation', 'moved_in'],
    sql: `SELECT resident_id, full_name, preferred_name, status, unit, room, date_of_birth, ${NHS} nhs_number, allergies, resuscitation, substr(first_moved_in, 1, 10) moved_in FROM v_care_residents ORDER BY resident_id` },
  { name: 'care/care_entries.csv', info: 'notes', cols: ['entry_id', 'resident_id', 'resident', 'kind', 'occurred_at', 'recorded_by', 'role', 'note', 'corrects', 'correction_reason', 'corrected_by'],
    parts: (db) => db.prepare('SELECT DISTINCT substr(occurred_at, 1, 7) m FROM care_entries ORDER BY 1').all().map((r) => r.m),
    sql: ({ part }) => `SELECT e.entry_id, e.resident_id, v.full_name resident, e.kind, e.occurred_at, e.recorded_by_name recorded_by, e.recorded_by_role role, ${SHORT('e.note_text')} note, e.corrects, e.correction_reason, e.corrected_by
      FROM v_care_entries e JOIN v_care_residents v ON v.resident_id = e.resident_id WHERE substr(e.occurred_at, 1, 7) = '${/^\d{4}-\d\d$/.test(part) ? part : ''}' AND e.redacted_at IS NULL ORDER BY e.entry_id` },
  { name: 'care/care_plans_current.csv', info: 'care', cols: ['version_id', 'resident_id', 'resident', 'area', 'version_no', 'plan', 'approved_by', 'approved_at', 'review_due'],
    sql: `SELECT c.version_id, c.resident_id, v.full_name resident, c.area, c.version_no, ${SHORT('c.body_md')} plan, c.approved_by_name approved_by, c.approved_at, c.review_due FROM v_care_plan_current c JOIN v_care_residents v ON v.resident_id = c.resident_id ORDER BY c.version_id` },
  { name: 'care/assessments.csv', info: 'care', cols: ['assessment_id', 'resident_id', 'resident', 'tool', 'score', 'band', 'assessed_at', 'assessed_by', 'review_due', 'corrects'],
    sql: `SELECT a.id assessment_id, a.resident_id, v.full_name resident, a.tool, a.score, a.band, a.assessed_at, u.display_name assessed_by, a.review_due, a.corrects FROM assessments a JOIN v_care_residents v ON v.resident_id = a.resident_id JOIN users u ON u.id = a.assessed_by WHERE a.redacted_at IS NULL ORDER BY a.id` },
  { name: 'care/reviews_due.csv', info: 'care', cols: ['due_on', 'resident', 'unit', 'title', 'source', 'ref'],
    sql: `SELECT d.due_on, v.full_name resident, v.unit, d.title, d.source, d.ref FROM v_care_reviews_due d JOIN v_care_residents v ON v.resident_id = d.resident_id ORDER BY d.due_on, v.full_name, d.ref` },
  { name: 'care/family_contacts.csv', info: 'care', cols: ['contact_id', 'resident', 'unit', 'room', 'name', 'role_title', 'phone', 'email', 'is_primary'], sql: `${FAMILY} AND v.status IN ${LIVING} ORDER BY k.id` },
];

// What the next shift needs when no screen works: who is here, what could hurt them, how to help, and the last day.
const HANDOVER_AREAS = ['mobility', 'falls', 'skin', 'nutrition', 'continence', 'medication', 'distress', 'diabetes'];
const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const quote = (t) => String(t ?? '').replace(/\r/g, '').split('\n').map((l) => `> ${l}`).join('\n');
const inner = (t) => String(t).replace(/\r/g, '').replace(/^#{1,6}\s*(.+)$/gm, '**$1**').trim();

function handover(db, now) {
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const since = new Date(now - 86_400_000).toISOString();
  return all("SELECT DISTINCT unit_team_id id, unit FROM v_care_rooms WHERE unit_team_id IS NOT NULL ORDER BY unit").map((u) => {
    const people = all(`SELECT v.*, a.id sort FROM v_care_residents v JOIN assets a ON a.id = v.room_asset_id WHERE v.unit_team_id = ? AND v.status IN ${LIVING}`, u.id).sort((a, b) => a.room.localeCompare(b.room, 'en', { numeric: true }));
    const warn = (r) => (r.resuscitation === 'do_not_attempt' ? 'DO NOT ATTEMPT RESUSCITATION: see the form' : r.resuscitation === 'attempt' ? 'Attempt resuscitation' : 'Resuscitation: not recorded');
    const body = [
      `**${people.length} people.** Health records: keep it with you, and shred it after the shift. What is written on paper while Paul is down goes into Paul afterwards.`, '',
      '| Room | Name | Allergies | Resuscitation |', '| --- | --- | --- | --- |',
      ...people.map((r) => `| ${r.room} | ${r.full_name}${r.status === 'in_hospital' ? ' (IN HOSPITAL)' : ''} | ${(r.allergies ?? 'NOT ASKED YET').replace(/[|\n]/g, ' ')} | ${{ do_not_attempt: '**DO NOT ATTEMPT**, see the form', attempt: 'Attempt' }[r.resuscitation] ?? 'Not recorded'} |`), '',
      ...people.flatMap((r) => {
        const plans = new Map(all('SELECT area, body_md FROM v_care_plan_current WHERE resident_id = ?', r.resident_id).map((p) => [p.area, p.body_md]));
        const notes = all('SELECT * FROM v_care_entries WHERE resident_id = ? AND occurred_at > ? AND corrected_by IS NULL AND redacted_at IS NULL ORDER BY occurred_at, entry_id', r.resident_id, since);
        return [`## ${r.room}: ${r.full_name}${r.preferred_name !== r.full_name ? ` (likes "${r.preferred_name}")` : ''}`, '', `Allergies: ${r.allergies ?? 'NOT ASKED YET'}. ${warn(r)}.`, '',
          ...HANDOVER_AREAS.filter((a) => plans.has(a)).flatMap((a) => [`### ${PACK.areas[a]}`, '', inner(plans.get(a)), '']),
          '### The last 24 hours', '', ...(notes.length ? notes.flatMap((n) => [`${day.format(new Date(n.occurred_at))}, ${n.recorded_by_name}:`, '', quote(n.note_text ?? PACK.entry_kinds?.[n.kind] ?? n.kind), '']) : ['Nothing written.', ''])];
      }),
    ].join('\n');
    return { name: `${u.unit.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, rows: people.length, text: `# ${u.unit}: handover\n\nMade ${day.format(new Date(now))}.\n\n${body}`, compare: body };
  });
}
export const documents = [{ folder: 'care/handover', info: 'care', files: handover }];

// Paul's general copies would put names beside review dates and DoLS in an open folder. The office copies replace them.
export const holdBack = {
  exports: ['clients.csv', 'contacts.csv', 'sites.csv', 'assets.csv', 'pipeline_active.csv', 'care_queue.csv', 'diary.csv', 'tasks_due.csv', 'obligations_due.csv'],
  deadlines: ['care_review', 'consent_review', 'dols'],
};
