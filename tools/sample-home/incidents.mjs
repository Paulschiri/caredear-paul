// SPDX-License-Identifier: AGPL-3.0-or-later
// The incidents of the four weeks: reported by whoever was there, looked at by the manager the next morning, and closed.
// Everything here is made up. Why a body was or was not told is part of the story, not advice.

import { addDays, atLocal } from './lib.mjs';

const hm = (iso) => ({ date: iso.slice(0, 10), time: iso.slice(11, 16) });
const KIND = { fall: 'fall', skin: 'pressure_ulcer', behaviour: 'other', medication: 'medicine', safeguarding: 'safeguarding', environment: 'other' };
const HARM = { 'no harm': 'none', 'low harm': 'minor', 'moderate harm': 'serious' };
const NOTE = { fall: 'Fall', skin: 'Skin damage', behaviour: 'Distress', medication: 'Medicine late' };

export function incidentEvents({ sim, residents, staff }) {
  const events = []; const at = (ms, who, run) => events.push({ ms, who, run });
  const byId = new Map(residents.map((r) => [r.id, r])); const story = (k) => residents.find((r) => r.scenario === k);
  const manager = staff.find((s) => s.role === 'manager').account; const office = staff.find((s) => s.role === 'admin').account;
  // A named story has its own ending. The rest are plain: the family was told, and nobody else needed to be.
  const STORY = {
    S2_FALL_HOSPITAL: {
      bodies: { cqc: ['told', 'Sent as a serious injury.', 'MADE-UP-0192'], council: ['not_needed', 'Hourly checks were done on time and the plan was followed.'], hse: ['not_needed', 'Nothing about the room or equipment caused it.'] },
      later: ['2026-11-23', 'Back from hospital with five stitches. Scan clear. Sensor mat by the bed from tonight.'], end: ['2026-11-30', 'Could not say how he fell. Sensor mat added, falls plan rewritten, night checks kept at every hour.'],
    },
    S4_PRESSURE_ULCER: { bodies: { council: ['told', 'Pressure ulcer reporting form.', 'MADE-UP-0207'], cqc: ['not_needed', 'Category 2, being treated here.'] }, end: null },
  };
  for (const e of sim.entries) {
    if (e.schema.split('@')[0] !== 'incident') continue;
    const d = e.data; const r = byId.get(e.resident) ?? null; const ms = sim.meta.get(e.id).recMs; const who = e.author.sub; const worry = d.type === 'safeguarding';
    let id; const plan = STORY[r?.scenario] ?? {}; const next = addDays(e.occurred_at.slice(0, 10), 1);
    at(ms, who, (C, u, x) => {
      id = C.reportIncident(u, {
        kind: KIND[d.type], resident_id: r ? x.res(r) : null, harm: HARM[d.severity], place: d.location, what_happened: `${d.description}${d.injury === 'No injury' ? ' No injury seen.' : ` ${d.injury}.`}`, done_at_once: `${d.actions.join('. ')}.`, ...hm(e.occurred_at),
        ...(d.type === 'fall' ? { seen: /staff saw|Stood up/.test(d.description) ? 'yes' : 'no', head: /head|eyebrow/i.test(`${d.injury} ${d.description}`) ? 'yes' : /Neuro/.test(d.actions.join()) ? 'unknown' : 'no' } : {}),
        ...(d.type === 'skin' ? { category: '2', body_site: 'sacrum', began: 'here' } : {}),
      }).id;
      if (NOTE[d.type]) C.addNote(u, x.res(r), { text: `${NOTE[d.type]}, ${d.location}. ${d.type === 'skin' ? `${d.description} ` : ''}${d.injury}. ${d.actions.join('. ')}.`, ...hm(e.occurred_at) });
      // Only what was seen on the body. The worry itself stays out of the daily notes.
      if (worry) C.addNote(u, x.res(r), { text: 'Bruise about 4 cm across on the inside of the left forearm, seen during morning care. Body map done.', ...hm(e.occurred_at) });
      if (r && !worry && u.mayChange('incidents')) C.tell(u, 'incident', id, { body: 'family', decision: 'told', told_who: 'the first contact, by phone', ...hm(e.recorded_at) });
    });
    if (worry) {
      at(ms + 3 * 3600e3, manager, (C, u) => {
        C.tell(u, 'incident', id, { body: 'council', decision: 'told', told_who: 'the duty worker', reference: 'MADE-UP-0231' }); C.tell(u, 'incident', id, { body: 'cqc', decision: 'told', reference: 'MADE-UP-0232' });
        C.addToIncident(u, id, { text: 'Spoke to the night carer and the evening carer. Both wrote down what they saw. Family not told yet: the council asked us to wait until they have rung back.' });
      });
      continue;
    }
    at(atLocal(next, 10, 0), manager, (C, u, x) => {
      C.decideSafeguarding(u, id, { safeguarding: 'no', why: d.type === 'fall' ? 'Read the notes and the falls plan. The plan was followed.' : 'Read the notes. No sign that anyone was harmed or neglected by someone else.', version: x.ver('incidents', id) });
      for (const body of C.undecided(C.incident(u, id))) { const [decision, reason, reference] = plan.bodies?.[body] ?? (['family', 'gp'].includes(body) ? ['told', null, null] : ['not_needed', 'Nobody was harmed.', null]); C.tell(u, 'incident', id, { body, decision, reason, reference }); }
    });
    if (plan.later) at(atLocal(plan.later[0], 17, 0), manager, (C, u) => C.addToIncident(u, id, { text: plan.later[1] }));
    const end = plan.end === null ? null : plan.end ?? [addDays(next, 3), d.type === 'fall' ? 'Falls risk scored again and the plan checked. No pattern found.' : 'Talked through at handover. No change needed to the plan.'];
    if (end) at(atLocal(end[0], 11, 0), manager, (C, u, x) => C.closeIncident(u, id, { outcome: 'done', learned: end[1], version: x.ver('incidents', id) }));
  }

  // Two complaints, written down in the office. One is settled.
  let first;
  at(atLocal('2026-11-24', 14, 20), office, (C, u, x) => { first = C.reportIncident(u, { kind: 'complaint', resident_id: x.res(story('S3_WEIGHT_LOSS')), from_whom: 'Her daughter, by phone', what_happened: 'Says two cardigans have not come back from the laundry, and that she asked about them twice.', date: '2026-11-24', time: '14:00' }).id; });
  at(atLocal('2026-11-25', 9, 40), manager, (C, u, x) => C.decideSafeguarding(u, first, { safeguarding: 'no', why: 'Lost clothes, not taken.', version: x.ver('incidents', first) }));
  at(atLocal('2026-12-01', 16, 0), manager, (C, u, x) => C.closeIncident(u, first, { outcome: 'upheld', learned: 'One cardigan was found in Rowan and the other was replaced. Name labels are now checked when someone moves in.', version: x.ver('incidents', first) }));
  at(atLocal('2026-12-10', 11, 30), office, (C, u) => { C.reportIncident(u, { kind: 'complaint', from_whom: 'A visitor, by email', what_happened: 'Waited fifteen minutes at the front door on Sunday afternoon before anyone came.', date: '2026-12-10', time: '11:00' }); });

  // The CQC is told of a death the next morning.
  at(atLocal('2026-12-03', 9, 15), manager, (C, u, x) => C.tell(u, 'death', x.one("SELECT id FROM stays WHERE resident_id = ? AND end_reason = 'deceased'", x.res(story('S1_END_OF_LIFE'))).id, { body: 'cqc', decision: 'told', reference: 'MADE-UP-0215' }));
  return events;
}
