// SPDX-License-Identifier: AGPL-3.0-or-later
// What happens in the two smaller homes. All made up. Between them they hold what one home cannot show: a manager who is
// behind with reviews, a home with no nurses, one person who moves from one home to the other, and an unanswered question.

import { reportEvents } from '../sample-home/reports.mjs';

const no = (C, x, id, u, why) => C.decideSafeguarding(u, id, { safeguarding: 'no', why, version: x.ver('incidents', id) });
const close = (C, x, id, u, learned) => C.closeIncident(u, id, { outcome: 'done', learned, version: x.ver('incidents', id) });
const AREAS = ['about_me', 'communication', 'mobility', 'falls', 'skin', 'nutrition', 'continence', 'personal_care', 'mental_capacity'];
const each = (prefix, words) => Object.fromEntries(AREAS.map((a) => [`${prefix}_${a}`, words[a] ?? 'As in the plan from Little Quay House. Read through with her.']));

export const STORIES = {
  'penny-larch': {
    seed: 20261109, starts: '2026-11-09', owner: 'Helen Ainsworth', deputy: 'Marged Selwyn', approvers: ['Ottoline Drury', 'Kwabena Asher', 'Marged Selwyn'],
    posts: { nominated_individual: 'Helen Ainsworth', quality_lead: 'Imogen Hartley', regional_manager: 'Rowena Sharpe' },
    carers: { Garden: ['Bryony Tolland', 'Mateus Quill'], Terrace: ['Yusra Fenwick', 'Callan Overy'] },
    events({ at, C, x }) {
      const boss = 'Tobias Renwick'; const id = (n) => x.R(n).resident_id;
      reportEvents((d, h, m, who, fn) => at(d, h, m, who, (u) => fn(C, u, x.ver)), { writer: 'Marged Selwyn', boss, start: '2026-12-01', counted: { 'falls-after-hospital': 'Went through the three falls. None of them had been in hospital.', 'open-incidents': 'One is open, from 5 December, so it is not late yet. The report agrees.', 'days-without-notes': 'Looked at four residents for the first week of December. No gaps, and the report shows none.' } });
      // Percy falls three times, and only the third time does anyone ask why.
      const falls = [];
      for (const [i, [day, h, m, harm, words]] of [['2026-11-17', 5, 40, 'none', 'Found sitting by the bed. Said he was looking for his slippers.'], ['2026-11-24', 4, 55, 'minor', 'Found by the wardrobe. A graze on the elbow.'], ['2026-12-05', 5, 20, 'minor', 'Found in the doorway of his room. A bruise on the hip.']].entries()) {
        at(day, h, m + 15, 'Kwabena Asher', (u) => { falls[i] = C.reportIncident(u, { kind: 'fall', resident_id: id('Percival Stoat'), harm, place: 'bedroom', what_happened: words, done_at_once: 'Checked before moving. Helped up by two staff.', seen: 'no', head: 'no', date: day, time: `${String(h).padStart(2, '0')}:${m}` }).id; C.tell(u, 'incident', falls[i], { body: 'family', decision: 'told', told_who: 'Ann, his wife' }); });
        at(day, 11, 0, boss, (u) => no(C, x, falls[i], u, 'Checks were done on time.'));
        if (i < 2) at(day, 11, 10, boss, (u) => close(C, x, falls[i], u, 'Slippers left within reach.'));
      }
      at('2026-12-07', 14, 0, 'Marged Selwyn', (u) => C.addToIncident(u, falls[2], { text: 'All three falls were before six in the morning. He gets up for the toilet. Asked the night staff to go in at five.' }));
      // Someone dies, and the CQC is told the next day.
      at('2026-11-26', 6, 10, 'Ottoline Drury', (u) => C.leave(u, id('Edith Farrow'), { how: 'deceased', version: x.ver('residents', id('Edith Farrow')) }));
      at('2026-11-27', 9, 30, boss, (u) => C.tell(u, 'death', x.one("SELECT id FROM stays WHERE end_reason = 'deceased'").id, { body: 'cqc', decision: 'told', reference: 'MADE-UP-0301' }));
      // The council does not authorise a DoLS application.
      at('2026-11-20', 10, 0, boss, (u) => C.recordDols(u, id('Clarence Obi'), { step: 'applied' })); at('2026-12-08', 15, 0, boss, (u) => { C.recordDols(u, id('Clarence Obi'), { step: 'refused', note: 'The council found that he can decide for himself.' }); });
      // A concern, open, and known only to the managers.
      let worry; at('2026-12-02', 16, 20, 'Bryony Tolland', (u) => { worry = C.reportIncident(u, { kind: 'safeguarding', resident_id: id('Hilda Crosswell'), harm: 'none', what_happened: 'Hilda said that forty pounds has gone from her drawer. She remembers putting it there on Sunday.' }).id; });
      at('2026-12-03', 9, 0, boss, (u) => { C.tell(u, 'incident', worry, { body: 'council', decision: 'told', reference: 'MADE-UP-0302' }); C.tell(u, 'incident', worry, { body: 'family', decision: 'told', told_who: 'Neil, her nephew' }); });
      // One enquiry goes elsewhere. The other is Cerys Hallam, who moves here from Little Quay House to be near her sister.
      let lost; at('2026-11-18', 10, 0, 'Philippa Snell', (u) => { lost = C.enquiry(u, { name: 'Leonard Speight', source: 'phone', stay_kind: 'permanent' }); }); at('2026-11-30', 10, 0, 'Philippa Snell', (u) => C.decline(u, lost, { whose: 'family', reason: 'Decided to stay at home with carers', version: x.ver('work_items', lost) }));
      let a; at('2026-11-24', 11, 0, 'Philippa Snell', (u) => { a = C.enquiry(u, { name: 'Cerys Hallam', date_of_birth: '1942-09-17', source: 'family', stay_kind: 'permanent', funding: 'Self-funded', weekly_fee: '1050', planned_for: '2026-12-04', need: 'Lives at Little Quay House. Wants to be near her sister.', contact_name: 'Dilys Hallam', contact_relation: 'sister', contact_phone: '07700 900400' }); });
      at('2026-11-30', 14, 0, 'Ottoline Drury', (u) => { C.assessNeed(u, a, { place: 'Little Quay House', with: 'Cerys and the deputy manager there', allergies: 'Penicillin', ...each('area', {}) }); C.decideNeed(u, a, { can_meet: 'yes', note: 'Her needs are within what Garden does.' }); });
      at('2026-12-02', 11, 0, 'Ottoline Drury', (u) => C.firstPlans(u, a, each('plan', { about_me: 'Cerys grew up on a farm and likes to be outdoors. Her sister visits on Fridays.' })));
      at('2026-12-04', 14, 0, boss, (u) => C.moveIn(u, a, { room_asset_id: x.room(10), without_reason: 'The papers come from Little Quay House with her.', version: x.ver('work_items', a) }));
      // The first reviews fell due on 7 December. Eleven are done; the rest are late.
      const DONE = ['Mabel Entwistle', 'Cyril Dunmore', 'Ivy Pendleton', 'Norman Askew', 'Florence Tibbs', 'Horace Lillee', 'Gwendoline Rusk', 'Percival Stoat', 'Muriel Hanrahan', 'Clarence Obi', 'Bernard Quigley'];
      DONE.forEach((n, i) => at(i < 6 ? '2026-12-06' : '2026-12-07', 13, 5 + i * 4, i % 2 ? 'Kwabena Asher' : 'Ottoline Drury', (u) => C.review(u, id(n), { read: 'on', summary: 'Notes read beside the plans. No change needed.' })));
      let q; at('2026-12-01', 10, 0, 'Imogen Hartley', (u) => { q = C.askReport(u, { title: 'Falls in November', question: 'How many falls were there in each unit in November, and how many led to an injury?', purpose: 'Comparing the three homes', period_from: '2026-11-01', period_to: '2026-11-30', due_on: '2026-12-08' }); });
      at('2026-12-07', 16, 0, boss, (u) => C.answerReport(u, q, { answer: 'Terrace: two falls, one with a graze. Garden: none.\n\nBoth were early in the morning.', names: 'no', checked: 'on', version: x.ver('report_requests', q) }));
      at('2026-12-09', 9, 0, 'Rowena Sharpe', (u) => C.askReport(u, { title: 'Reviews that are late', question: 'How many first reviews are late, and when will they be done?', purpose: 'Regional meeting on 17 December', due_on: '2026-12-16' }));
    },
  },
  'little-quay': {
    seed: 20261116, starts: '2026-11-16', owner: 'Helen Ainsworth', deputy: 'Ieuan Prosser', approvers: ['Ieuan Prosser', 'Delphine Oakes'],
    posts: { nominated_individual: 'Helen Ainsworth', quality_lead: 'Imogen Hartley', regional_manager: 'Callum Frayne' },
    missed: { 'Wallace Tremaine': ['2026-12-06'] }, // nobody wrote a note for him that Sunday
    carers: { Harbour: ['Nerys Coltman', 'Dominic Yeo'], Lantern: ['Aoife Garland', 'Tunde Mallinson'] },
    events({ at, C, x }) {
      const boss = 'Delphine Oakes'; const id = (n) => x.R(n).resident_id;
      reportEvents((d, h, m, who, fn) => at(d, h, m, who, (u) => fn(C, u, x.ver)), { writer: 'Ieuan Prosser', boss, start: '2026-12-01', counted: { 'falls-after-hospital': 'Sidney Cope came back on 3 December and fell on the 4th. The other fall was not after hospital. The report agrees.', 'open-incidents': 'One is open, from 25 November: fourteen days today, so not counted until tomorrow. The report agrees.', 'days-without-notes': 'Found the missing note for Wallace on 6 December. The report shows it and nothing else.' } });
      // A medicine error that nobody has decided about for more than two weeks.
      at('2026-11-25', 21, 10, 'Zofia Brandt', (u) => { C.reportIncident(u, { kind: 'medicine', resident_id: id('Desmond Achebe'), harm: 'none', place: 'bedroom', what_happened: 'The evening tablets were still in the pot at nine. He had been asleep at six and nobody went back.', done_at_once: 'Rang 111. Told to leave them out tonight and give the morning ones as usual.' }); });
      let slip; let fall; at('2026-11-28', 15, 40, 'Lamar Pettifer', (u) => { fall = C.reportIncident(u, { kind: 'fall', resident_id: id('Olive Merrin'), harm: 'none', place: 'garden', what_happened: 'Caught her foot on the step and sat down on the grass. I was beside her.', seen: 'yes', head: 'no' }).id; C.tell(u, 'incident', fall, { body: 'family', decision: 'told', told_who: 'Paul, her son' }); });
      at('2026-11-30', 10, 0, boss, (u) => { no(C, x, fall, u, 'A member of staff was with her.'); close(C, x, fall, u, 'White paint on the edge of the step.'); });
      // Sid goes to hospital and comes back. The home has no nurse, so the task to check his plans goes to the manager.
      at('2026-12-01', 11, 0, 'Zofia Brandt', (u) => C.toHospital(u, id('Sidney Cope'), { reason: 'Chest pain', hospital: 'Samplemouth General Hospital', version: x.ver('residents', id('Sidney Cope')) }));
      at('2026-12-03', 15, 0, 'Lamar Pettifer', (u) => C.backFromHospital(u, id('Sidney Cope'), { note: 'Indigestion. No change to his medicines.', version: x.ver('residents', id('Sidney Cope')) }));
      // The next evening he falls, which only the report about falls after hospital puts together.
      at('2026-12-04', 21, 40, 'Lamar Pettifer', (u) => { slip = C.reportIncident(u, { kind: 'fall', resident_id: id('Sidney Cope'), harm: 'none', place: 'bedroom', what_happened: 'Slid off the edge of the bed while taking off his socks.', done_at_once: 'Checked him over and helped him up.', seen: 'no', head: 'no', date: '2026-12-04', time: '21:20' }).id; C.tell(u, 'incident', slip, { body: 'family', decision: 'told', told_who: 'Lyn, his wife' }); });
      at('2026-12-05', 10, 0, boss, (u) => { no(C, x, slip, u, 'He was checked an hour before.'); close(C, x, slip, u, 'A chair by the bed for dressing.'); });
      // Cerys Hallam leaves for Penny Larch House on the morning she moves in there.
      at('2026-12-04', 10, 30, boss, (u) => C.leave(u, id('Cerys Hallam'), { how: 'discharged', note: 'Moved to Penny Larch House to be near her sister.', version: x.ver('residents', id('Cerys Hallam')) }));
      let q; at('2026-12-01', 10, 20, 'Imogen Hartley', (u) => { q = C.askReport(u, { title: 'Falls in November', question: 'How many falls were there in each unit in November, and how many led to an injury?', purpose: 'Comparing the three homes', period_from: '2026-11-01', period_to: '2026-11-30', due_on: '2026-12-08' }); });
      at('2026-12-04', 9, 0, boss, (u) => C.declineReport(u, q, { reason: 'There was one fall. In a home this small, saying which unit would point to one person. It did not lead to an injury.', version: x.ver('report_requests', q) }));
    },
  },
};
