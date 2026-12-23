// SPDX-License-Identifier: AGPL-3.0-or-later
// Fixed reports for the home: the same record always gives the same figures. Plain queries and dates, never AI
// (docs/CARE-DESIGN.md, "Fixed reports"). Each returns facts and tables, which the page and the CSV both use.

import { DAY, iso } from './base.mjs';
import { INCIDENT_REPORTS, incidentReports } from './fixed-incidents.mjs';

const LIVING = "('resident', 'in_hospital')";
const daysBetween = (a, z) => Math.round((Date.parse(z) - Date.parse(a)) / DAY); // two calendar dates

// see: every kind of information it holds. Someone who may not see all of it, or not every resident, does not get the
// report at all: half a report would look like a whole one.
export const FIXED = {
  dols: { title: 'Deprivation of liberty (DoLS) register', about: 'Who has an authorisation, when it runs out, and what was applied for.', see: ['care', 'consents'], often: 'Every week' },
  care: { title: 'Care plans and reviews', about: 'Late reviews, missing first plans, drafts, allergies, resuscitation, consent and authority.', see: ['care', 'consents'], often: 'Every week' },
  moves: { title: 'Deaths and moves', about: 'Who came, who left, who died, and who was in hospital.', see: ['care', 'consents', 'admissions'], often: 'Every month', period: true },
  beds: { title: 'Beds for the monthly national return', about: 'Beds, occupied and empty, with no names, for Capacity Tracker.', see: ['residents', 'admissions'], often: '8th to 14th of each month' },
  ...INCIDENT_REPORTS,
};

export function fixed(b, whole) {
  const { one, all, clock, NotFound, Refused, dateOf, localDate, localTime, care } = b;
  const may = (user, key) => Object.hasOwn(FIXED, key) && user.allClients && FIXED[key].see.every((k) => user.maySee(k));
  const fixedReports = (user) => Object.entries(FIXED).filter(([k]) => may(user, k)).map(([key, r]) => ({ key, ...r }));
  const dayOf = (at) => (at ? localDate(Date.parse(at)) : null);
  const ageOn = (dob, day) => (dob ? Number(day.slice(0, 4)) - Number(dob.slice(0, 4)) - (day.slice(5) < dob.slice(5) ? 1 : 0) : null);
  const byRoom = (a, z) => String(a.unit ?? '').localeCompare(String(z.unit ?? ''), 'en') || String(a.room ?? '').localeCompare(String(z.room ?? ''), 'en', { numeric: true }) || a.full_name.localeCompare(z.full_name, 'en');
  const sayDay = (d) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(d));
  const living = () => all(`SELECT * FROM v_care_residents WHERE status IN ${LIVING}`).map((r) => ({ ...r, unit: r.unit ?? 'No unit' })).sort(byRoom);
  // One row about one resident. The page makes the name a link; the file has the plain name.
  const row = (r, ...cells) => ({ resident_id: r.resident_id, cells: [r.full_name, r.room ?? '', r.unit ?? '', ...cells] });
  const WHO = ['Resident', 'Room', 'Unit'];

  // ---------- DoLS ----------
  const RENEW = 42; // the same days as the reminder in the care pack
  function dols(today) {
    const people = living(); const checks = all(`SELECT k.* FROM checks k WHERE k.kind IN ('dols', 'dols_application', 'dols_refused') AND NOT EXISTS (SELECT 1 FROM checks c WHERE c.corrects = k.id) ORDER BY k.done_at DESC, k.id DESC`);
    const groups = { out: [], soon: [], asked: [], ok: [], refused: [] }; let none = 0;
    for (const r of people) {
      const mine = checks.filter((k) => k.client_id === r.client_id);
      const got = mine.find((k) => k.kind === 'dols'); const no = mine.find((k) => k.kind === 'dols_refused'); const answered = [got, no].filter(Boolean).map((k) => k.done_at).sort().at(-1);
      const ask = mine.find((k) => k.kind === 'dols_application' && (!answered || k.done_at > answered)); const cqc = (k) => { const n = whole.notices('dols', k.id).find((x) => x.body === 'cqc'); return !n ? (k.done_at < (b.homeUnit()?.created_at ?? '') ? 'before this record' : 'not decided') : n.decision === 'told' ? `told ${sayDay(dayOf(n.told_at))}` : 'not needed'; };
      if (!got && !no && !ask) { none++; continue; }
      // Refused last, with nothing asked for since and no earlier authorisation still running.
      if (no && !ask && (!got || (no.done_at > got.done_at && !(got.expires_at && dayOf(got.expires_at) >= today)))) { groups.refused.push(row(r, dayOf(no.done_at), cqc(no))); continue; }
      if (!got) { groups.asked.push(row(r, dayOf(ask.done_at), daysBetween(dayOf(ask.done_at), today))); continue; }
      const ends = dayOf(got.expires_at); const left = ends ? daysBetween(today, ends) : null;
      const line = row(r, dayOf(got.done_at), ends ?? 'not recorded', left ?? '', ask ? dayOf(ask.done_at) : 'no', cqc(got));
      (left == null || left < 0 ? groups.out : left <= RENEW ? groups.soon : groups.ok).push(line);
    }
    for (const k of ['out', 'soon', 'ok']) groups[k].sort((a, z) => (a.cells[5] === '' ? -9999 : a.cells[5]) - (z.cells[5] === '' ? -9999 : z.cells[5]));
    groups.asked.sort((a, z) => z.cells[4] - a.cells[4]);
    const cols = [...WHO, 'Authorised on', 'Runs out on', 'Days left', 'Renewal applied for', 'CQC told'];
    return {
      facts: [['People living here', people.length], ['Authorisation in force', groups.soon.length + groups.ok.length], ['Run out, or no end date', groups.out.length], [`Runs out within ${RENEW} days`, groups.soon.length], ['Applied for, no answer recorded', groups.asked.length], ['Not authorised', groups.refused.length], ['Nothing recorded about DoLS', none]],
      tables: [
        { key: 'run-out', title: 'Run out, or no end date', cols, rows: groups.out },
        { key: 'soon', title: `Runs out within ${RENEW} days`, cols, rows: groups.soon },
        { key: 'applied', title: 'Applied for, no answer recorded', cols: [...WHO, 'Applied on', 'Days waiting'], rows: groups.asked },
        { key: 'refused', title: 'Not authorised', cols: [...WHO, 'Decided on', 'CQC told'], rows: groups.refused },
        { key: 'in-force', title: 'In force for longer', cols, rows: groups.ok },
      ],
      notes: ['Nothing recorded may be right: this report cannot say who should have an authorisation.', 'Conditions are kept only as a note on the consents page.'],
    };
  }

  // ---------- care plans and reviews ----------
  function careReport(today) {
    const people = living(); const who = new Map(people.map((r) => [r.resident_id, r])); const soon = localDate(clock() + 14 * DAY);
    const due = all('SELECT * FROM v_care_reviews_due ORDER BY due_on, title, ref').filter((d) => who.has(d.resident_id));
    const late = due.filter((d) => d.due_on < today); const next = due.filter((d) => d.due_on >= today && d.due_on <= soon);
    const have = new Set(all('SELECT resident_id, area FROM v_care_plan_current').map((p) => `${p.resident_id} ${p.area}`));
    const missing = people.map((r) => [r, care.first_plans.filter((a) => !have.has(`${r.resident_id} ${a}`))]).filter(([, m]) => m.length);
    const drafts = all("SELECT p.resident_id, p.area, v.written_at, u.display_name FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id JOIN users u ON u.id = v.written_by WHERE v.status = 'draft' ORDER BY v.written_at, v.id").filter((d) => who.has(d.resident_id));
    const consent = new Map(all("SELECT resident_id, decision, decided_at FROM v_care_consent_current WHERE subject = 'care_and_treatment'").map((c) => [c.resident_id, c]));
    const noConsent = people.filter((r) => consent.get(r.resident_id)?.decision !== 'given');
    const unseen = all("SELECT a.resident_id, a.kind, p.full_name FROM resident_authorities a JOIN people p ON p.id = a.person_id WHERE a.to_date IS NULL AND a.evidence_check_id IS NULL AND a.kind <> 'next_of_kin' ORDER BY a.kind, p.full_name").filter((a) => who.has(a.resident_id));
    const noAllergy = people.filter((r) => !r.allergies); const dnar = people.filter((r) => r.resuscitation === 'do_not_attempt'); const noDecision = people.filter((r) => r.resuscitation === 'not_recorded');
    const n = (rows, unit) => rows.filter((x) => (who.get(x.resident_id) ?? x).unit === unit).length; const units = [...new Set(people.map((r) => r.unit))];
    const people_late = new Set(late.map((d) => d.resident_id));
    return {
      facts: [['People living here', people.length], ['People with something late', people_late.size], ['Reviews and renewals late', late.length], ['Due in the next 14 days', next.length], ['People without all the first care plans', missing.length], ['Drafts waiting to be approved', drafts.length], ['Allergies not recorded', noAllergy.length], ['Decision not to attempt resuscitation', dnar.length], ['Resuscitation not recorded', noDecision.length], ['Consent to care not recorded as given', noConsent.length], ['Authority documents nobody has seen', unseen.length]],
      tables: [
        { key: 'units', title: 'By unit', cols: ['Unit', 'People', 'People with something late', 'Items late', 'Without all first plans', 'Drafts'], rows: units.map((u) => ({ cells: [u, n(people, u), people.filter((r) => r.unit === u && people_late.has(r.resident_id)).length, n(late, u), n(missing.map(([r]) => r), u), n(drafts, u)] })) },
        { key: 'late', title: 'Late', cols: [...WHO, 'What', 'Was due', 'Days late'], rows: late.map((d) => row(who.get(d.resident_id), d.title, d.due_on, daysBetween(d.due_on, today))) },
        { key: 'next', title: 'Due in the next 14 days', cols: [...WHO, 'What', 'Due'], rows: next.map((d) => row(who.get(d.resident_id), d.title, d.due_on)) },
        { key: 'plans', title: 'First care plans missing', cols: [...WHO, 'Missing'], rows: missing.map(([r, m]) => row(r, m.map((a) => care.areas[a]).join(', '))) },
        { key: 'drafts', title: 'Drafts waiting to be approved', cols: [...WHO, 'Area', 'Written on', 'By'], rows: drafts.map((d) => row(who.get(d.resident_id), care.areas[d.area] ?? d.area, dayOf(d.written_at), d.display_name)) },
        { key: 'allergies', title: 'Allergies not recorded', cols: WHO, rows: noAllergy.map((r) => row(r)) },
        { key: 'resuscitation', title: 'Decision not to attempt resuscitation', cols: WHO, rows: dnar.map((r) => row(r)) },
        { key: 'resuscitation-not-recorded', title: 'Resuscitation not recorded', cols: WHO, rows: noDecision.map((r) => row(r)) },
        { key: 'consent', title: 'Consent to care not recorded as given', cols: [...WHO, 'On record'], rows: noConsent.map((r) => row(r, consent.get(r.resident_id)?.decision ?? 'nothing')) },
        { key: 'authority', title: 'Authority documents nobody has seen', cols: [...WHO, 'Who', 'Authority'], rows: unseen.map((a) => row(who.get(a.resident_id), a.full_name, care.authorities[a.kind] ?? a.kind)) },
      ],
      notes: ['Read the resuscitation form itself before acting on it. This list is not the form.', 'It counts what is recorded and when. It cannot say whether a plan is good.'],
    };
  }

  // ---------- deaths and moves ----------
  function lastMonth(today) { const first = `${today.slice(0, 7)}-01`; const to = iso(Date.parse(first) - DAY).slice(0, 10); return { from: `${to.slice(0, 7)}-01`, to }; }
  function period(q, today) {
    if (!q.from && !q.to) return lastMonth(today);
    const from = dateOf(q.from, 'The first day'); const to = dateOf(q.to, 'The last day');
    if (!from || !to) throw new Refused('Give both the first day and the last day.');
    if (to < from) throw new Refused('The last day is before the first day.');
    if (to > today) throw new Refused('The last day cannot be in the future.');
    return { from, to };
  }
  // From the first moment of the first day to the end of the last, or now if that is sooner. The home's own clock.
  const span = ({ from, to }) => ({ a: iso(localTime(from, '00:00')), z: iso(Math.min(localTime(iso(Date.parse(to) + DAY).slice(0, 10), '00:00'), clock() + 1)) });
  function moves(today, { from, to }) {
    const { a, z } = span({ from, to });
    const inIt = (t) => t && t >= a && t < z;
    // A room move ends one stay and starts the next at the same moment, so it is neither coming nor going.
    const stays = all(`SELECT s.*, r.client_id, r.date_of_birth, p.full_name, x.label room, t.name unit,
        EXISTS (SELECT 1 FROM stays b WHERE b.resident_id = s.resident_id AND b.end_reason = 'room_move' AND b.to_at = s.from_at) moved_room
      FROM stays s JOIN residents r ON r.id = s.resident_id JOIN people p ON p.id = r.person_id JOIN assets x ON x.id = s.room_asset_id LEFT JOIN teams t ON t.id = x.details_json ->> 'unit_team_id' ORDER BY s.from_at, s.id`);
    const at = (t) => stays.filter((s) => s.from_at < t && (!s.to_at || s.to_at >= t)).length;
    const came = stays.filter((s) => inIt(s.from_at) && !s.moved_room); const gone = stays.filter((s) => inIt(s.to_at) && s.end_reason !== 'room_move').sort((x, y) => (x.to_at < y.to_at ? -1 : 1));
    const died = gone.filter((s) => s.end_reason === 'deceased'); const left = gone.filter((s) => s.end_reason !== 'deceased'); const rooms = stays.filter((s) => inIt(s.from_at) && s.moved_room);
    // The day this time of living here began, whichever rooms it was in.
    const began = (s) => { let x = s; while (x.moved_room) { const p = stays.find((y) => y.resident_id === x.resident_id && y.end_reason === 'room_move' && y.to_at === x.from_at); if (!p) break; x = p; } return dayOf(x.from_at); };
    const events = all(`SELECT resident_id, occurred_at, data_json ->> 'event' event, data_json ->> 'hospital' hospital FROM v_care_entries WHERE kind = 'movement' AND corrected_by IS NULL AND redacted_at IS NULL AND data_json ->> 'event' IN ('to_hospital', 'back_from_hospital') ORDER BY occurred_at, entry_id`);
    const awayAt = (id, t) => events.filter((e) => e.resident_id === id && e.occurred_at < t).at(-1)?.event === 'to_hospital';
    const liberty = (s) => !!one("SELECT 1 FROM checks k WHERE k.client_id = ? AND k.kind = 'dols' AND k.done_at <= ? AND k.expires_at >= ? AND NOT EXISTS (SELECT 1 FROM checks c WHERE c.corrects = k.id)", s.client_id, s.to_at, s.to_at);
    const told = (s) => { const n = whole.notices('death', s.id).find((x) => x.body === 'cqc'); return !n ? (s.to_at < (b.homeUnit()?.created_at ?? '') ? 'before this record' : 'not decided') : n.decision === 'told' ? `told ${sayDay(dayOf(n.told_at))}` : 'not needed'; };
    const trips = events.flatMap((e, i) => {
      if (e.event !== 'to_hospital') return [];
      const back = events.slice(i + 1).find((x) => x.resident_id === e.resident_id && x.event === 'back_from_hospital'); const stay = stays.find((s) => s.resident_id === e.resident_id && s.from_at <= e.occurred_at && (!s.to_at || s.to_at > e.occurred_at));
      const last = stays.find((s) => s.resident_id === e.resident_id && s.to_at && s.end_reason !== 'room_move' && s.to_at >= e.occurred_at) ?? null;
      const over = back && (!last || back.occurred_at <= last.to_at) ? back.occurred_at : last?.to_at ?? null;
      if (!stay || e.occurred_at >= z || (over && over < a)) return [];
      return [row(stay, dayOf(e.occurred_at), e.hospital ?? '', over && over < z ? (back?.occurred_at === over ? dayOf(over) : `left or died ${dayOf(over)}`) : 'still away at the end')];
    });
    const kinds = { permanent: 'Permanent', respite: 'Respite', trial: 'Trial' }; const why = { discharged: 'Left the home', end_of_respite: 'Respite ended' };
    const start = at(a); const finish = at(z);
    const start_of_record = dayOf(b.homeUnit()?.created_at);
    return {
      facts: [['Living here at the start', start], ['Moved in', came.length], ['Left', left.length], ['Died', died.length], ['Living here at the end', finish], ['Room moves', rooms.length], ['Times in hospital', trips.length]],
      problem: start + came.length - gone.length === finish ? null : 'These figures do not add up. Do not use them: ask whoever looks after Paul to check the record.',
      tables: [
        { key: 'deaths', title: 'Deaths', cols: [...WHO, 'Died on', 'Age', 'Moved in on', 'In hospital at the time', 'DoLS in force', 'CQC'], rows: died.map((s) => row(s, dayOf(s.to_at), ageOn(s.date_of_birth, dayOf(s.to_at)) ?? '', began(s), awayAt(s.resident_id, s.to_at) ? 'yes' : 'no', liberty(s) ? 'yes' : 'no', told(s))) },
        { key: 'moved-in', title: 'Moved in', cols: [...WHO, 'On', 'Kind of stay'], rows: came.map((s) => row(s, dayOf(s.from_at), kinds[s.stay_kind])) },
        { key: 'left', title: 'Left', cols: [...WHO, 'On', 'Why', 'Moved in on'], rows: left.map((s) => row(s, dayOf(s.to_at), why[s.end_reason] ?? s.end_reason, began(s))) },
        { key: 'room-moves', title: 'Room moves', cols: ['Resident', 'To room', 'Unit', 'On'], rows: rooms.map((s) => row(s, dayOf(s.from_at))) },
        { key: 'hospital', title: 'In hospital during this time', cols: [...WHO, 'Went on', 'Hospital', 'Back on'], rows: trips },
      ],
      notes: ['Write down what the CQC was told of each death on the Incidents page.', ...(start_of_record && from < start_of_record ? [`Paul's record of this home began on ${sayDay(start_of_record)}. Before that it knows only the people who were brought into it, so earlier moves and deaths may be missing.`] : [])],
    };
  }

  // ---------- beds ----------
  function beds() {
    const rooms = all('SELECT * FROM v_care_rooms'); const coming = new Set(all('SELECT room_asset_id FROM v_care_admissions WHERE closed_at IS NULL AND room_asset_id IS NOT NULL').map((x) => x.room_asset_id));
    const state = (r) => (r.resident_id ? (r.resident_status === 'in_hospital' ? 'away' : 'here') : r.out_of_use ? 'closed' : coming.has(r.room_asset_id) ? 'kept' : 'free');
    const count = (list) => { const c = { here: 0, away: 0, kept: 0, free: 0, closed: 0 }; for (const r of list) c[state(r)]++; return c; };
    const c = count(rooms); const line = (name, list) => { const x = count(list); return { cells: [name, list.length, x.here, x.away, x.kept, x.free, x.closed] }; };
    return {
      facts: [['Beds in the home', rooms.length], ['Occupied', c.here + c.away], ['… of these, the person is in hospital', c.away], ['Empty, kept for someone who is coming', c.kept], ['Empty and free', c.free], ['Empty and out of use', c.closed]],
      tables: [{ key: 'units', title: 'By unit', cols: ['Unit', 'Beds', 'Resident here', 'Resident in hospital', 'Kept for someone', 'Free', 'Out of use'], rows: [...new Set(rooms.map((r) => r.unit ?? 'No unit'))].sort().map((u) => line(u, rooms.filter((r) => (r.unit ?? 'No unit') === u))) }],
      notes: ['The national return must be checked from the 8th to the end of the 14th of each month, or the next working day if the 14th is a weekend or public holiday. Save it there even if nothing has changed.', 'A free bed counts as one you could admit to only if you have the staff: the manager decides that.', 'Paul does not hold visiting, staff absence or flu vaccination. Take those from your own records. Paul does not send anything to Capacity Tracker.'],
    };
  }

  const more = incidentReports(b, whole, { dayOf, daysBetween, sayDay, span });
  function fixedReport(user, key, q = {}) {
    if (!may(user, key)) throw new NotFound();
    const today = localDate(clock()); const p = FIXED[key].period ? period(q, today) : null;
    const made = { dols: () => dols(today), care: () => careReport(today), moves: () => moves(today, p), beds, ...Object.fromEntries(Object.keys(INCIDENT_REPORTS).map((k) => [k, () => more[k](today, p, user)])) }[key]();
    // The number of the last change in the record. The same number and dates give the same report.
    return { key, ...FIXED[key], period: p, today, made_at: iso(clock()), entry: one('SELECT max(seq) n FROM audit_log').n ?? 0, problem: null, ...made };
  }
  return { fixedReports, fixedReport, period };
}
