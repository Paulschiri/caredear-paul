// SPDX-License-Identifier: AGPL-3.0-or-later
// The kinds of information in a care home, and who sees each by default (docs/CARE-DESIGN.md, "Who sees what").
// A kind says what a role may see across the residents that person can already see. It never widens which residents.

export const INFORMATION = {
  residents: 'Who lives here: name, room, dates',
  notes: 'Daily care notes',
  care: 'Care plans and assessments',
  admissions: 'Enquiries, visits and admission decisions',
  consents: 'Consents and who has legal authority',
  agreements: 'Resident agreements and fees',
  reports: 'Reports head office asks for, and monthly totals with no names',
};

const all = Object.keys(INFORMATION);
// Paul's config.yaml roles for a care home.
// general: false keeps a role to the care screens: the general client, work, diary and file screens hold more than it may see.
// sign_off: may approve care plans and decide whether the home can meet a need. A manager who is a registered nurse gets it
// by name, under care: sign_off in config.yaml.
// A nurse sees admissions but does not change them: the assessment and the decision need the care right and sign_off instead.
export const ROLES = {
  owner: { users: true, see_sensitive: true, ask_reports: true, see: all, change: all },
  manager: { see_sensitive: true, see: all, change: ['residents', 'notes', 'admissions', 'consents', 'agreements', 'reports'] },
  nurse: { clients: 'granted', general: false, sign_off: true, see: ['residents', 'notes', 'care', 'admissions', 'consents'], change: ['residents', 'notes', 'care', 'consents'] },
  senior: { clients: 'granted', general: false, see: ['residents', 'notes', 'care', 'consents'], change: ['residents', 'notes', 'care'] },
  carer: { clients: 'granted', general: false, see: ['residents', 'notes', 'care', 'consents'], change: ['notes'] },
  admin: { see: ['residents', 'admissions', 'consents', 'agreements'], change: ['admissions', 'consents', 'agreements'] },
  finance: { general: false, see: ['residents', 'agreements'], change: ['agreements'] },
  // Head office and regional managers: no resident, no record, no AI. They ask for reports and see totals.
  head_office: { clients: 'granted', general: false, ai: false, ask_reports: true, see: ['reports'], change: ['reports'] },
};
