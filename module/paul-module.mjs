// SPDX-License-Identifier: AGPL-3.0-or-later
// The care module for Paul (contract: docs/MODULES.md in the paul repo).
// It imports nothing from Paul: everything it needs is handed to it.

import { fileURLToPath } from 'node:url';
import { createCare, guards } from './domain/index.mjs';
import { actions } from './ai/actions.mjs';
import { context, skills } from './ai/skills.mjs';
import { documents, exports, holdBack } from './copies.mjs';
import { aiDecider } from './domain/own-reports.mjs';
import { INFORMATION } from './information.mjs';
import * as model from './model.mjs';
import { screens } from './screens/index.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default {
  api: 1,
  key: 'care',
  title: 'Care',
  model: { ENTITIES: model.ENTITIES, INDEXES: model.INDEXES, TRIGGERS: model.TRIGGERS, VIEWS: model.VIEWS },
  migrations: here('./migrations'),
  packs: here('./packs'),
  information: INFORMATION,
  exports,
  documents,
  holdBack,
  aiOptIn: true,
  // No role brings AI. Two people hold the keys: whoever is responsible for IT says what it may be used for, and the
  // home's registered manager says who may use it on residents' records. Without either, nobody can.
  aiManager: { title: 'registered manager', holder: aiDecider },
  actions,
  skills,
  context,
  domain: createCare,
  guards,
  screens,
  notice: 'Whoever puts this software to use must carefully assess their own requirements and local regulations, and is responsible for its safe use.',
};
