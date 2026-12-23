// SPDX-License-Identifier: AGPL-3.0-or-later
// The plain tables a report may read. This is all that whoever writes a report, or an AI that helps them, needs to know:
// no real record. The care record fills them (domain/own-reports.mjs), and so can files from another system
// (tools/report.mjs files). Nothing in this folder knows about the rest of Paul.
//
// Times are the home's own clock, as 2026-12-05 14:30. Days are 2026-12-05. Empty means not recorded.
// see: the kinds of information a reader must be allowed to see.

const REF = 'Joins the tables that are about the same resident. Never show it';
export const LAYOUT = {
  residents: { about: 'Everyone who lives in the home or has lived there', see: ['care'], cols: { ref: REF, name: 'Full name', status: 'resident, in_hospital, discharged or deceased', unit: 'Unit now', room: 'Room now', born_on: 'Day of birth', first_moved_in: 'Time' } },
  stays: { about: 'Who was in which room, and when. A move to another room is a new row', see: ['care'], cols: { ref: REF, room: '', unit: '', from_at: 'Time', to_at: 'Time, empty if still there', ended: 'room_move, discharged, deceased or end_of_respite' } },
  hospital: { about: 'Times in hospital', see: ['care'], cols: { ref: REF, left_at: 'Time', back_at: 'Time, empty if they have not come back' } },
  incidents: { about: 'Falls and other incidents. No safeguarding concerns and no complaints: those have their own tables', see: ['incidents', 'safeguarding'], cols: { number: 'What staff call it', ref: `${REF}. Empty if nobody was named`, kind: 'fall, injury, pressure_ulcer, medicine, missing, service or other', happened_at: 'Time', unit: 'The resident\'s unit now', place: '', harm: 'none, minor, serious, death or unknown', status: 'open or closed', closed_at: 'Time' } },
  concerns: { about: 'Safeguarding concerns', see: ['safeguarding'], cols: { number: 'What staff call it', ref: REF, happened_at: 'Time', status: 'open or closed', closed_at: 'Time' } },
  complaints: { about: 'Complaints', see: ['complaints', 'safeguarding'], cols: { number: 'What staff call it', received_at: 'Time', status: 'open or closed', closed_at: 'Time', outcome: 'upheld, partly_upheld or not_upheld' } },
  notes: { about: 'Daily notes: when, never the words. A corrected note is there once', see: ['notes'], cols: { ref: REF, written_for: 'The time the note is about', role: 'Role of who wrote it' } },
  reviews: { about: 'Care reviews done', see: ['care'], cols: { ref: REF, done_at: 'Time' } },
  reviews_due: { about: 'Reviews and renewals still to do', see: ['care'], cols: { ref: REF, title: '', due_on: 'Day' } },
  enquiries: { about: 'Enquiries and admissions, with no names', see: ['admissions'], cols: { enquired_at: 'Time', stage: 'enquiry, show_round, assessment, decision, pack, signed or moved_in', closed_at: 'Time', ended: 'moved_in, home_said_no or chose_not_to_come' } },
};
// Always there. A report asks these for the dates, so that the same dates give the same figures.
export const ALWAYS = {
  period: { about: 'One row: the dates the reader chose', cols: { from_day: 'First day', to_day: 'Last day', today: 'The day the report is made', record_from: 'The first whole day this record covers. Something missing before it is not a gap. Empty if not known' } },
  days: { about: 'One row for each day from from_day to to_day', cols: { day: 'Day' } },
};
