// SPDX-License-Identifier: AGPL-3.0-or-later
import { createBase } from './base.mjs';
import { residents } from './residents.mjs';
import { plans } from './plans.mjs';
import { drafts } from './drafts.mjs';
import { documents } from './documents.mjs';
import { admissions } from './admissions.mjs';

export { guards } from './admissions.mjs';
export function createCare(kit) {
  const b = createBase(kit);
  const p = plans(b);
  const care = { care: b.care, settings: b.settings, maySignOff: b.maySignOff, needSignOff: b.needSignOff, room: b.room, shiftAt: b.shiftAt, needSee: b.needSee, fileBytes: b.fileBytes, ...residents(b), ...p, ...admissions(b, documents(b), p) };
  return Object.assign(care, drafts(b, care));
}
