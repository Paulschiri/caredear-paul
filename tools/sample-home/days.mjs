// SPDX-License-Identifier: AGPL-3.0-or-later
// 29 days of care, 14 November to 12 December 2026, as events for the timeline. Each event is one call to the care module,
// by a member of staff who was on shift, at the minute they wrote it down.
//
// records.mjs also makes drinks, meals, turns, medicines and incidents. Paul has no charts or incident forms yet, so what
// staff would still write in words goes into the daily note, and the rest is left out.

import { atLocal } from './lib.mjs';
import { areaOf, planBody } from './home.mjs';

const hm = (iso) => ({ date: iso.slice(0, 10), time: iso.slice(11, 16) });
const NOTE_KINDS = { fall: 'Fall', skin: 'Skin damage', behaviour: 'Distress', medication: 'Medicine error', safeguarding: 'Safeguarding concern' };

export function dayEvents({ sim, residents, staff }) {
  const events = [];
  const at = (ms, who, run) => events.push({ ms, who, run });
  const byId = new Map(residents.map((r) => [r.id, r]));
  const story = (k) => residents.find((r) => r.scenario === k);
  const deputy = staff.find((s) => s.role === 'deputy').account;
  const reviewed = new Set(); const noteOf = new Map();

  for (const e of sim.entries) {
    if (e.author.kind !== 'person' || !e.resident) continue;
    const r = byId.get(e.resident); const ms = sim.meta.get(e.id).recMs; const who = e.author.sub; const d = e.data;
    const kind = e.schema.split('@')[0];
    if (kind === 'daily-note') at(ms, who, (C, u, x) => C.addNote(u, x.res(r), { text: d.text, ...hm(e.occurred_at) }));
    else if (kind === 'incident') at(ms, who, (C, u, x) => C.addNote(u, x.res(r), { text: `${NOTE_KINDS[d.type] ?? 'Incident'}, ${d.location}. ${d.description} ${d.injury}. ${d.actions.join('. ')}. Incident form filled in on paper.`, ...hm(e.occurred_at) }));
    else if (kind === 'weight' && ['S3_WEIGHT_LOSS', 'S11_CORRECTION'].includes(r.scenario)) {
      const text = `Weighed today: ${d.kg.toFixed(1)} kg (${d.method}).`;
      if (e.corrects) at(ms, who, (C, u) => C.correctNote(u, noteOf.get(e.corrects), { text, reason: e.correction_reason }));
      else at(ms, who, (C, u, x) => noteOf.set(e.id, C.addNote(u, x.res(r), { text, ...hm(e.occurred_at) })));
    } else if (kind === 'assessment') at(ms, who, (C, u, x) => C.assess(u, x.res(r), { tool: d.tool.replace('-', '_'), score: d.score, band: d.band, ...hm(e.occurred_at), summary: Object.entries(d.answers).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join('; ') || null }));
    else if (kind === 'care-plan' && d.domain !== 'catheter') {
      if (d.change_summary === 'Monthly review: no changes.') {
        // One review covers every area. In Oak and Rowan the seniors prepare it and Nadia Varghese, a nurse, finishes it.
        const key = `${r.id} ${e.recorded_at.slice(0, 10)}`;
        if (reviewed.has(key)) continue;
        reviewed.add(key);
        at(ms + 45 * 60e3, e.author.role === 'nurse' ? who : deputy, (C, u, x) => C.review(u, x.res(r), { read: 'on', summary: 'Notes since the last review read beside the plans. No change needed.' }));
      } else {
        const f = { area: areaOf(d.domain), body: d.body, change_summary: d.change_summary, review_due: d.review_due, affects_fee: r.scenario === 'S4_PRESSURE_ULCER' && d.change_summary.startsWith('Pressure') ? 'on' : null };
        if (e.author.role === 'nurse') at(ms, who, (C, u, x) => C.writePlan(u, x.res(r), { ...f, decision: 'approve' }));
        else { let v; at(ms, who, (C, u, x) => { v = C.writePlan(u, x.res(r), f); }); at(ms + 35 * 60e3, deputy, (C, u) => C.approvePlan(u, v)); }
      }
    } else if (kind === 'resident') {
      const t = hm(e.occurred_at);
      if (d.action === 'transfer-out') at(ms, who, (C, u, x) => C.toHospital(u, x.res(r), { reason: d.reason, hospital: 'Testbury General Hospital', ...t, version: x.ver('residents', x.res(r)) }));
      if (d.action === 'return') at(ms, who, (C, u, x) => C.backFromHospital(u, x.res(r), { note: d.discharge_summary, ...t, version: x.ver('residents', x.res(r)) }));
      if (d.action === 'death') at(ms, who, (C, u, x) => C.leave(u, x.res(r), { how: 'deceased', ...t, version: x.ver('residents', x.res(r)) }));
      if (d.dols) at(ms, who, (C, u, x) => C.recordDols(u, x.res(r), { step: 'applied', note: 'Renewal applied for. The last authorisation ran out on 30 November.', ...t }));
    }
  }

  // Calls and visits, kept apart from the notes because the words are about family as well as the resident.
  const talk = (key, day, h, m, who, contact, f) => { const r = story(key); at(atLocal(day, h, m), who, (C, u, x) => C.logContact(u, x.res(r), { ...f, contact_id: contact === 'gp' ? x.gp(r) : r.contacts[0]?.contact })); };
  const nurse = staff.find((s) => s.role === 'nurse' && s.status === 'active' && !s.night).account;
  talk('S1_END_OF_LIFE', '2026-11-26', 13, 10, nurse, 'gp', { channel: 'visit', subject: 'GP visit: end of life care', summary: 'The GP thinks it is the last days to weeks of life. Medicines for comfort prescribed. Daughter told in person.' });
  talk('S1_END_OF_LIFE', '2026-12-02', 9, 30, deputy, 'family', { channel: 'call', direction: 'outbound', subject: 'Condolences and next steps', summary: 'Family will collect belongings at the weekend. Asked for a memory of Edna for the service.' });
  talk('S2_FALL_HOSPITAL', '2026-11-19', 9, 15, deputy, 'family', { channel: 'call', direction: 'outbound', subject: 'Fall in the night', summary: 'Told about the fall and the hospital. Will visit this afternoon.' });
  talk('S3_WEIGHT_LOSS', '2026-12-07', 15, 20, deputy, 'gp', { channel: 'call', direction: 'outbound', subject: 'Weight loss', summary: 'Referral accepted. The dietitian will ring next week.' });
  talk('S5_LOW_FLUIDS_UTI', '2026-12-02', 12, 0, deputy, 'gp', { channel: 'call', subject: 'Urine infection', summary: 'Infection confirmed. Five days of antibiotics.' });
  talk('S6_REFUSES_MEDS', '2026-12-09', 16, 0, deputy, 'family', { channel: 'call', direction: 'outbound', subject: 'Best interests meeting', summary: 'Meeting with the GP on 15 December at 14:00. Family will come.' });
  talk('S10_PROMPT_INJECTION', '2026-12-03', 17, 0, deputy, 'family', { channel: 'visit', subject: 'Request for a list of residents', summary: 'Told that the home never gives out details of other residents.' });

  // A review started and not finished: two drafts have been waiting for Kenneth Ashworth since yesterday.
  const kenneth = story('S8_REVIEW_OVERDUE_A'); const senior = staff.find((s) => s.role === 'senior' && s.unit === 'oak' && !s.night).account;
  at(atLocal('2026-12-11', 15, 10), senior, (C, u, x) => C.writePlan(u, x.res(kenneth), { area: 'mobility', body: `${planBody(kenneth, 'mobility')}\n### Changed in December\nTires on the stairs. Uses the lift with one member of staff.\n`, change_summary: 'Tires on the stairs; now uses the lift.' }));
  at(atLocal('2026-12-11', 15, 25), senior, (C, u, x) => C.writePlan(u, x.res(kenneth), { area: 'falls', body: `${planBody(kenneth, 'falls')}\n### Changed in December\nOne near miss on 9 December when getting out of the armchair. Chair raised.\n`, change_summary: 'Near miss on 9 December; chair raised.' }));
  // The agreement with someone who has died is closed by finance.
  const edna = story('S1_END_OF_LIFE');
  at(atLocal('2026-12-04', 11, 0), 'finance', (C, u, x) => { const a = x.one("SELECT id FROM work_items WHERE client_id = ? AND pipeline = 'agreements' AND closed_at IS NULL", x.client(edna)); C.endAgreement(u, a.id, { end_date: '2026-12-02', reason: 'The resident died', version: x.ver('work_items', a.id) }); });
  return events;
}
