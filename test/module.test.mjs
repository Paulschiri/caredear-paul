// SPDX-License-Identifier: AGPL-3.0-or-later
// The care module starts inside Paul, and each care role gets the kinds of information in the design's table.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { INFORMATION } from '../module/information.mjs';
import { smallHome } from './home.mjs';

let h;
before(async () => { h = await smallHome(); });
after(() => h.close());

test('Paul starts with the care module and knows its kinds of information', () => {
  assert.deepEqual(h.app.registry.modules.map((m) => m.key), ['care']);
  for (const k of Object.keys(INFORMATION)) assert.ok(k in h.app.registry.information);
});

test('each role sees only what the design allows', () => {
  const may = (role, how) => Object.keys(INFORMATION).filter((k) => h.U(role)[how](k)).join(' ');
  assert.equal(may('carer', 'maySee'), 'residents notes care consents incidents');
  assert.equal(may('carer', 'mayChange'), 'notes');
  assert.equal(may('nurse', 'maySee'), 'residents notes care admissions consents incidents');
  assert.equal(may('nurse', 'mayChange'), 'residents notes care consents incidents');
  assert.equal(may('senior', 'maySee'), 'residents notes care consents incidents');
  assert.equal(may('manager', 'mayChange'), 'residents notes admissions consents incidents complaints safeguarding agreements reports configuration');
  assert.equal(may('admin', 'maySee'), 'residents admissions consents agreements');
  assert.equal(may('finance', 'maySee'), 'residents agreements');
  assert.equal(may('finance', 'mayChange'), 'agreements');
  assert.equal(may('it', 'maySee'), 'configuration'); assert.equal(may('it', 'mayChange'), 'configuration');
  assert.equal(may('quality', 'maySee'), 'reports'); assert.equal(may('quality', 'mayChange'), 'reports');
});
