// SPDX-License-Identifier: AGPL-3.0-or-later
// The made-up homes take three reports from reports/: one manager hands them in, the person responsible for IT checks
// that they are safe to run, and the registered manager counts by hand and puts them into use.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../paul.mjs';

const WHY = { 'falls-after-hospital': 'We think people are unsteady in the first days back.', 'open-incidents': 'Some incidents wait too long for a decision.', 'days-without-notes': 'To see whether every resident has a note every day.' };
export const IT = 'Morgan Ellery';
// at(day, hour, minute, who, fn(C, user, version)): the same as clicking through the pages.
export function reportEvents(at, { writer, boss, counted, start }) {
  at(start, 9, 20, IT, (C, u) => { C.setAiUse(u, { use: 'reports', state: 'on', reason: 'It sees only the table names and made-up cases.' }); });
  Object.keys(WHY).forEach((key, i) => {
    let id;
    at('2026-12-08', 10, i * 5, writer, (C, u) => { id = C.submitReport(u, { definition: readFileSync(join(ROOT, 'reports', `${key}.json`), 'utf8'), why: WHY[key], ai: 'on', made_up: 'on' }); });
    at('2026-12-08', 15, i * 10, IT, (C, u, version) => C.approveSafe(u, id, { checked: 'on', note: 'Read-only, and it reads only the tables it needs.', version: version('report_versions', id) }));
    if (counted[key]) at('2026-12-09', 11, i * 10, boss, (C, u, version) => C.approveFigures(u, id, { checked: 'on', counted: counted[key], version: version('report_versions', id) }));
  });
}
