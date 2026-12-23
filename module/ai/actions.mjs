// SPDX-License-Identifier: AGPL-3.0-or-later
// What an AI may draft for a care home. Each is checked by the server when it is proposed, shown to a person beside
// its sources, and runs only when that person approves it, as that person. There is no action to write a daily note,
// record a consent, decide whether the home can meet a need, or move someone in: those are for people only.

import { readFileSync } from 'node:fs';

const PACK = JSON.parse(readFileSync(new URL('../packs/care.json', import.meta.url), 'utf8')).care;
const S = (about, required = false, more = {}) => ({ type: 'string', about, required, ...more });
const RESIDENT = S('The resident (resident_id in the care views)', true);
const target = { table: 'residents', id: 'resident_id', versioned: false, load: (C, user, id) => C.resident(user, id, { write: true }) };
const POINTS = 'One point on each line. End every line with the id of the record it comes from in square brackets, such as [cen_…]. Paul looks each one up and refuses a line without a real source';

export const actions = {
  'care.review_summary': {
    label: 'Monthly review', info: 'care', target,
    about: 'Draft what the monthly care review found, from the notes, assessments and plans since the last review. Approving it finishes the review, so only someone with sign-off can.',
    fields: { resident_id: RESIDENT, summary: S(`${POINTS}: what went well, what changed, what needs attention`, true, { long: true }), read: S('I have read the notes since the last review and the plans in force. They are right as they now stand.', false, { reviewer: true }) },
    normalise: (p, one, C, user) => { C.draftReview(user, p); return p; },
    mayApprove: (C, user) => C.needSignOff(user),
    notes: (C, p) => C.sourceNotes(p.resident_id, p.summary),
    line: (p) => `Review found: ${p.summary.split('\n')[0].replace(/\s*\[[^\]]*\]/g, '').slice(0, 100)}`,
    run: (C, user, p) => C.finishDraftReview(user, p),
  },
  'care.plan_change': {
    label: 'Care plan change', info: 'care', target,
    about: 'Draft a new version of one area of a resident\'s care plan. Give the whole plan, not only the change. If the person approving has sign-off it comes into force; if not it waits as a draft.',
    fields: {
      resident_id: RESIDENT, area: { type: 'string', enum: Object.keys(PACK.areas), about: 'The area of care', required: true },
      base_version_no: S('The version_no you read in v_ai_care_plans; 0 if there is no plan for this area', true),
      body: S('The whole new plan in markdown, keeping what still holds. No ids in it', true, { long: true }), change_summary: S('What changed and why, in one line', true),
      because: S(`Why. ${POINTS}`, true, { long: true }), review_due: S('YYYY-MM-DD, if it should be looked at before the monthly review'),
      read: S('I have compared this plan with the one in force, and it is right for this person.', false, { reviewer: true }),
    },
    normalise: (p, one, C, user) => { C.draftPlan(user, p); return p; },
    now: (C, user, p) => C.planBefore(user, p),
    notes: (C, p) => C.sourceNotes(p.resident_id, p.because),
    line: (p) => `${PACK.areas[p.area]}: ${p.change_summary}`,
    run: (C, user, p) => C.saveDraftPlan(user, p),
  },
  'care.admission_pack': {
    label: 'Admission pack', info: 'admissions', target,
    about: 'Ask for the admission pack: agreement, consent form, checklist and welcome letter, from the home\'s templates. Paul takes the fee from the admission. A nurse must already have recorded that the home can meet the need.',
    fields: { resident_id: RESIDENT, start_date: S('The day they move in, YYYY-MM-DD', true), signer_person_id: S('Who signs: the resident\'s own person_id, or an attorney or deputy for property and money whose document was seen. If you do not know it, propose without a guess: Paul answers with the choices', true) },
    normalise: (p, one, C, user) => { C.draftPack(user, p); return p; },
    notes: (C, p) => C.packNotes(p),
    line: (p) => `Starts ${p.start_date}`,
    run: (C, user, p) => C.makeDraftPack(user, p),
  },
  'care.missing_papers': {
    label: 'Letter about missing papers', info: 'admissions', target,
    about: 'Draft a letter that asks for the admission papers still to come. Paul adds the list of papers itself and saves the letter for a person to send.',
    fields: { resident_id: RESIDENT, contact_id: S('Who it goes to (v_ai_care_contacts.contact_id)'), message: S('One short, kind paragraph. Say nothing about health', true, { long: true }), due_date: S('Send it by, YYYY-MM-DD', true) },
    normalise: (p, one, C, user) => { C.draftChase(user, p); return p; },
    notes: (C, p) => C.chaseNotes(p),
    line: (p) => `Send by ${p.due_date}`,
    run: (C, user, p) => C.chaseLetter(user, C.draftChase(user, p).id, p),
  },
};
