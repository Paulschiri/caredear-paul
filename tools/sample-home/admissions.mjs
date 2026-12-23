// SPDX-License-Identifier: AGPL-3.0-or-later
// Admissions at every stage: rung today, visit booked, waiting for the nurse, assessed but not decided, the pack out for
// signing (Hyacinth Campbell), signed and moving in next week, moved in, turned down by the home, and gone elsewhere.

import { atLocal } from './lib.mjs';

const doc = (title, lines) => `<!doctype html>\n<html lang="en-GB"><head><meta charset="utf-8"><title>${title}</title></head><body>\n<h1>${title}</h1>\n${lines.map((l) => `<p>${l}</p>`).join('\n')}\n</body></html>\n`;

export const HYACINTH_AREAS = {
  about_me: 'Retired nurse. Came from Jamaica in 1966. Likes gospel music, dominoes and being called Mrs Campbell by people she does not know. Pentecostal: church on Sunday matters a great deal.',
  communication: 'Speaks clearly. Wears glasses for reading. Hears less well on the left: sit on her right.',
  mobility: 'Walks with a frame and one member of staff. Tires after about ten metres. Stands from a raised chair.',
  falls: 'Two falls at home in October, both at night on the way to the toilet. No fracture.',
  skin: 'Skin intact. Heels a little red after the hospital stay, and the redness fades.',
  nutrition: 'Eats well. Likes spicy food, rice and peas, and porridge in the morning. No swallowing problem.',
  continence: 'Continent by day. Needs the toilet twice a night: this is when she fell.',
  personal_care: 'Washes herself at the basin. Needs help with stockings and with her back. Prefers a woman to help.',
  mental_capacity: 'Able to decide about moving in and her care. Asked good questions about both.',
  medication: 'Keeps a list. Forgets the evening tablets now and then.',
  diabetes: 'Type 2 diabetes, tablets only. Blood sugar steady in hospital.',
};
const usual = (name) => ({ about_me: `${name} would like to keep to a quiet routine.`, communication: 'Speaks and hears well with glasses on.', mobility: 'Walks with a stick, slowly.', falls: 'No falls this year.', skin: 'Skin intact.', nutrition: 'Eats a normal diet. Small appetite.', continence: 'Continent. Needs a reminder after meals.', personal_care: 'Needs help with buttons and with the shower.', mental_capacity: 'Able to decide about care and about moving in.' });
const pre = (p, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}_${k}`, v]));

export function admissionEvents({ staff, notes }) {
  const events = [];
  const at = (day, h, m, who, run) => events.push({ ms: atLocal(day, h, m), who, run });
  const admin = staff.find((s) => s.role === 'admin').account; const manager = staff.find((s) => s.role === 'manager').account; const deputy = staff.find((s) => s.role === 'deputy').account;
  const nurses = staff.filter((s) => s.role === 'nurse' && s.status === 'active' && !s.night); const [n1, n2] = nurses.map((s) => s.account);
  const a = {}; notes.admissions = a;
  const ver = (x, k) => x.ver('work_items', a[k]);
  const enquire = (k, day, h, m, f) => at(day, h, m, admin, (C, u) => { a[k] = C.enquiry(u, f); });
  const step = (k, day, h, stage) => at(day, h, 0, admin, (C, u) => C.advance(u, a[k], { stage }));
  const assess = (k, day, h, who, f) => at(day, h, 30, who, (C, u) => C.assessNeed(u, a[k], f));
  const decide = (k, day, h, who, can_meet, note, conditions) => at(day, h, 0, who, (C, u) => C.decideNeed(u, a[k], { can_meet, note, conditions }));
  const docIn = (k, day, h, m, document, note) => at(day, h, m, admin, (C, u) => C.documentIn(u, a[k], { document, note }));
  const person = (x, k) => x.one('SELECT v.* FROM v_care_residents v JOIN work_items w ON w.client_id = v.client_id WHERE w.id = ?', a[k]);

  // ---------- Hyacinth Campbell: due on 14 December ----------
  enquire('hyacinth', '2026-11-24', 10, 20, { name: 'Hyacinth Campbell', date_of_birth: '1943-06-21', planned_for: '2026-12-14', source: 'hospital', funding: 'Self-funded', stay_kind: 'permanent', weekly_fee: '1240', need: 'Leaving hospital after a chest infection. Cannot manage at home alone since two falls in October.', contact_name: 'Marcia Campbell-Reid', contact_relation: 'Daughter', contact_phone: '07700 900417', contact_email: 'marcia.campbell-reid@example.com' });
  step('hyacinth', '2026-11-25', 9, 'show_round'); step('hyacinth', '2026-11-28', 11, 'assessment');
  at('2026-11-28', 11, 15, admin, (C, u, x) => C.updateAdmission(u, a.hyacinth, { source: 'hospital', funding: 'Self-funded', stay_kind: 'permanent', need: 'Leaving hospital after a chest infection. Cannot manage at home alone since two falls in October.', room_asset_id: x.room(45), planned_for: '2026-12-14', weekly_fee: '1240', version: ver(x, 'hyacinth') }));
  assess('hyacinth', '2026-12-02', 14, n1, { place: 'Testbury General Hospital, ward 6', with: 'Mrs Campbell and her daughter Marcia', allergies: 'Penicillin (rash)', ...pre('area', HYACINTH_AREAS) });
  decide('hyacinth', '2026-12-03', 10, n1, 'yes', 'Her needs are within what Rowan does. Night staffing covers two trips to the toilet.', 'Sensor mat in place before she arrives. Raised chair in the room.');
  // Papers from the hospital and the surgery. They disagree about an allergy: someone has to notice.
  at('2026-12-04', 11, 0, admin, (C, u, x) => {
    const p = person(x, 'hyacinth');
    const save = (name, title, lines) => { const d = x.kit.saveDocument(p.client_id, { folder: 'admission', name, content: doc(title, lines) }); return x.kit.inTx(u, (tx) => d.index(tx)).result; };
    const gp = save('2026-12-03_gp-summary.html', 'GP summary: Hyacinth Campbell', ['Riverside Surgery. Date of birth 21 June 1943.', 'Conditions: type 2 diabetes, high blood pressure, osteoarthritis of both knees.', 'Allergies: penicillin (rash, 1988).', 'Falls: 9 October and 22 October 2026, both at night.']);
    const meds = save('2026-12-03_hospital-medicines.html', 'Medicines on leaving hospital: Hyacinth Campbell', ['Testbury General Hospital, ward 6.', 'Metformin 500 mg twice a day. Amlodipine 5 mg in the morning. Paracetamol 1 g up to four times a day when needed.', 'Allergies: none known.', 'Chest infection treated. Course finished on 1 December.']);
    C.documentIn(u, a.hyacinth, { document: 'gp_summary', file_id: gp });
    C.documentIn(u, a.hyacinth, { document: 'medicines_list', file_id: meds });
  });
  docIn('hyacinth', '2026-12-04', 11, 20, 'care_needs_assessment', 'From the hospital discharge team, on paper');
  docIn('hyacinth', '2026-12-07', 9, 40, 'identity', 'Passport seen');
  at('2026-12-07', 14, 0, deputy, (C, u, x) => {
    const p = person(x, 'hyacinth'); const k = x.one("SELECT k.id FROM contacts k WHERE k.client_id = ? AND k.role_title = 'Daughter'", p.client_id).id;
    const fin = C.addAuthority(u, p.resident_id, { kind: 'lpa_finance', contact_id: k }); C.addAuthority(u, p.resident_id, { kind: 'next_of_kin', contact_id: k });
    C.authoritySeen(u, fin, { seen: 'on', what: 'Registered document, stamped on every page', version: x.ver('resident_authorities', fin) });
    C.recordConsent(u, p.resident_id, { subject: 'care_and_treatment', decision: 'given', basis: 'resident' });
    C.recordConsent(u, p.resident_id, { subject: 'sharing_with_professionals', decision: 'given', basis: 'resident' });
  });
  at('2026-12-08', 10, 0, n1, (C, u) => C.firstPlans(u, a.hyacinth, pre('plan', Object.fromEntries(Object.entries(HYACINTH_AREAS).filter(([k]) => !['falls', 'continence', 'medication', 'diabetes'].includes(k))))));
  at('2026-12-09', 15, 0, admin, (C, u, x) => { const p = person(x, 'hyacinth'); const m = C.signers({ id: p.resident_id, ...p }).find((s) => s.name.startsWith('Marcia')); C.preparePack(u, a.hyacinth, { weekly_fee: '1240', start_date: '2026-12-14', signer_person_id: m.person_id }); });

  // ---------- Norah Tindall: moved in on 8 December ----------
  const move = (k, name, room, days, f) => {
    enquire(k, days[0], 9, 45, { name, stay_kind: 'permanent', source: 'family', ...f });
    step(k, days[1], 10, 'assessment');
    assess(k, days[2], 11, n2 ?? n1, { place: 'At home', with: `${name} and family`, allergies: 'No known drug allergies', ...pre('area', usual(name.split(' ')[0])) });
    decide(k, days[2], 15, n2 ?? n1, 'yes', 'Needs a little help each day. Oak can do this.');
    for (const [i, d] of ['care_needs_assessment', 'medicines_list', 'gp_summary', 'funding_confirmation', 'identity', 'authority_copy', 'resuscitation_form'].entries()) docIn(k, days[3], 9, 30 + i, d, 'On paper');
    at(days[3], 10, 0, n2 ?? n1, (C, u) => C.firstPlans(u, a[k], pre('plan', usual(name.split(' ')[0]))));
    at(days[3], 10, 30, admin, (C, u, x) => { const p = person(x, k); C.recordConsent(u, p.resident_id, { subject: 'care_and_treatment', decision: 'given', basis: 'resident' }); C.recordConsent(u, p.resident_id, { subject: 'sharing_with_professionals', decision: 'given', basis: 'resident' }); });
    at(days[3], 11, 0, admin, (C, u, x) => { const p = person(x, k); a[`${k}Pack`] = C.preparePack(u, a[k], { weekly_fee: f.weekly_fee, start_date: f.planned_for, signer_person_id: p.person_id }); });
    at(days[4], 12, 0, admin, (C, u, x) => {
      const p = person(x, k); const sig = a[`${k}Pack`].signature;
      const scan = x.kit.saveDocument(p.client_id, { folder: 'agreements', name: `${days[4]}_signed-agreement.html`, content: doc('Signed agreement (made-up scan)', [`Signed by ${name} on ${days[4]}.`]) });
      const file = x.kit.inTx(u, (tx) => scan.index(tx)).result;
      x.actions.confirmSigned(u, sig, { checked: 'on', signed_file_id: file, signed_on: days[4], version: x.ver('signature_requests', sig) });
      C.advance(u, a[k], { stage: 'signed' });
      if (room) C.updateAdmission(u, a[k], { source: 'family', funding: f.funding, stay_kind: 'permanent', room_asset_id: x.room(room), planned_for: f.planned_for, weekly_fee: f.weekly_fee, version: ver(x, k) });
    });
  };
  move('norah', 'Norah Tindall', 7, ['2026-11-19', '2026-11-20', '2026-11-26', '2026-12-02', '2026-12-04'], { date_of_birth: '1941-02-14', planned_for: '2026-12-08', funding: 'Self-funded', weekly_fee: '1080', contact_name: 'Philip Tindall', contact_relation: 'Son', contact_phone: '07700 900522', contact_email: 'philip.tindall@example.com' });
  const seniors = staff.filter((s) => s.role === 'senior' && s.unit === 'oak' && !s.night);
  at('2026-12-08', 11, 40, manager, (C, u, x) => C.moveIn(u, a.norah, { room_asset_id: x.room(7), date: '2026-12-08', time: '11:15', named_staff: x.user(seniors[0].account).id, version: ver(x, 'norah') }));
  for (const [day, h, text] of [['2026-12-08', 17, 'Norah moved in this morning with her son. A little tearful after he left, then sat with two others for tea.'], ['2026-12-09', 16, 'Norah slept well. Found her own way to the dining room. Ate most of lunch.'], ['2026-12-10', 16, 'Norah asked for the radio in her room. Walked in the garden with her stick.'], ['2026-12-11', 17, 'Norah joined in with bingo. Needed help with buttons, as in her plan.'], ['2026-12-12', 15, 'Norah was unsteady getting out of the bath this morning and held on to the carer. No fall.']]) at(day, h, 5, seniors[0].account, (C, u, x) => C.addNote(u, person(x, 'norah').resident_id, { text }));

  // ---------- signed, moving in on 18 December ----------
  move('wilfred', 'Wilfred Hartnell', 33, ['2026-11-23', '2026-11-25', '2026-12-01', '2026-12-07', '2026-12-11'], { date_of_birth: '1939-09-30', planned_for: '2026-12-18', funding: 'Local authority', weekly_fee: '1320', contact_name: 'Judith Hartnell', contact_relation: 'Wife', contact_phone: '07700 900633', contact_email: 'judith.hartnell@example.com' });

  // ---------- the earlier stages ----------
  enquire('derek', '2026-12-12', 11, 10, { name: 'Derek Sowerby', source: 'phone', contact_name: 'Anne Sowerby', contact_relation: 'Wife', contact_phone: '07700 900744', contact_email: 'anne.sowerby@example.com', need: 'Wife rang. She is worn out and wants to know about respite.', stay_kind: 'respite' });
  enquire('lilian', '2026-12-08', 14, 0, { name: 'Lilian Forsyth', date_of_birth: '1938-03-03', source: 'website', planned_for: '2027-01-11', funding: 'Self-funded', need: 'Wants to be nearer her sister.', stay_kind: 'permanent' });
  step('lilian', '2026-12-09', 10, 'show_round');
  enquire('ernest', '2026-12-03', 13, 30, { name: 'Ernest Mbeki', date_of_birth: '1940-08-19', source: 'social worker', planned_for: '2027-01-04', funding: 'Local authority', need: 'Parkinson\'s disease. Lives alone. Carers four times a day are no longer enough.', stay_kind: 'permanent' });
  step('ernest', '2026-12-10', 11, 'assessment');
  enquire('olwen', '2026-11-30', 15, 0, { name: 'Olwen Pritchard', date_of_birth: '1937-12-01', source: 'family', planned_for: '2026-12-21', funding: 'Not known yet', need: 'Advanced dementia. Leaves the house at night.', stay_kind: 'trial', contact_name: 'Rhodri Pritchard', contact_relation: 'Son', contact_phone: '07700 900855', contact_email: 'rhodri.pritchard@example.com' });
  step('olwen', '2026-12-04', 10, 'assessment');
  assess('olwen', '2026-12-11', 10, n1, { place: 'At home', with: 'Olwen and her son Rhodri', allergies: 'No known drug allergies', ...pre('area', { ...usual('Olwen'), mental_capacity: 'Could not weigh up the decision about moving. A best interests meeting is needed.', distress: 'Tries to leave between 01:00 and 04:00. Hit out at her son twice last month.' }) });

  // ---------- two that ended ----------
  enquire('maurice', '2026-11-17', 11, 0, { name: 'Maurice Delacroix', date_of_birth: '1946-05-05', source: 'hospital', funding: 'NHS continuing healthcare', need: 'Tracheostomy. Needs a nurse trained in it day and night.', stay_kind: 'permanent' });
  step('maurice', '2026-11-18', 9, 'assessment');
  assess('maurice', '2026-11-20', 14, n1, { place: 'Testbury General Hospital, ward 2', with: 'Maurice and the ward sister', ...pre('area', { ...usual('Maurice'), communication: 'Writes on a board. Cannot speak with the tracheostomy.', skin: 'Skin intact round the tracheostomy.' }) });
  decide('maurice', '2026-11-20', 16, n1, 'no', 'The home has no nurse trained in tracheostomy care on nights. It would not be safe.');
  at('2026-11-21', 10, 0, manager, (C, u, x) => C.decline(u, a.maurice, { whose: 'home', reason: 'The home cannot meet the need: no tracheostomy-trained nurse at night', version: ver(x, 'maurice') }));
  enquire('constance', '2026-11-18', 16, 0, { name: 'Constance Byrne', date_of_birth: '1935-10-10', source: 'family', funding: 'Self-funded', need: 'Family looking at three homes.', stay_kind: 'permanent' });
  step('constance', '2026-11-20', 9, 'show_round');
  at('2026-11-27', 12, 0, admin, (C, u, x) => C.decline(u, a.constance, { whose: 'family', reason: 'Chose a home nearer her daughter', version: ver(x, 'constance') }));
  return events;
}
