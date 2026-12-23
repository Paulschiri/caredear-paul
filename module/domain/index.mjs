// SPDX-License-Identifier: AGPL-3.0-or-later
import { createBase } from './base.mjs';
import { residents } from './residents.mjs';
import { plans } from './plans.mjs';
import { drafts } from './drafts.mjs';
import { documents } from './documents.mjs';
import { admissions } from './admissions.mjs';
import { group } from './group.mjs';
import { fixed } from './fixed.mjs';
import { ownReports } from './own-reports.mjs';
import { incidents } from './incidents.mjs';
import { setup } from './setup.mjs';

export { guards } from './admissions.mjs';
export function createCare(kit) {
  const b = createBase(kit);
  const p = plans(b);
  const care = { care: b.care, settings: b.settings, maySignOff: b.maySignOff, needSignOff: b.needSignOff, room: b.room, shiftAt: b.shiftAt, needSee: b.needSee, fileBytes: b.fileBytes, ...residents(b), ...p, ...admissions(b, documents(b), p), ...group(b) };
  Object.assign(care, incidents(b, care)); Object.assign(care, fixed(b, care)); Object.assign(care, ownReports(b, care));
  // For tools/home.mjs only: it needs Paul's writer, which no screen or AI tool is given.
  care.setup = (writer, options) => setup(b, care, writer, options);
  return Object.assign(care, drafts(b, care));
}
