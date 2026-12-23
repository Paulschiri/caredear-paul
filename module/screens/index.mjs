// SPDX-License-Identifier: AGPL-3.0-or-later
import { createUi } from './ui.mjs';
import { residentScreens } from './residents.mjs';
import { planScreens } from './plans.mjs';
import { admissionScreens } from './admissions.mjs';
import { safetyScreens } from './safety.mjs';

export function screens(kit) {
  const ui = createUi({ ...kit, needSee: kit.domain.needSee });
  const people = residentScreens(ui); const plans = planScreens(ui, people); const moves = admissionScreens(ui, people); const safety = safetyScreens(ui);
  const { html, link, one } = ui;
  const residentOf = (clientId) => one('SELECT id FROM residents WHERE client_id = ?', clientId)?.id;
  return {
    home: '/care',
    nav: [{ href: '/care', label: 'Residents', info: 'residents' }, { href: '/care/reviews', label: 'Reviews', info: 'care' }, { href: '/care/admissions', label: 'Admissions', info: 'admissions' }, { href: '/care/agreements', label: 'Agreements', info: 'agreements' }],
    clientPage: (user, clientId) => { const id = residentOf(clientId); return id ? `/care/residents/${id}` : null; },
    clientSection: (ctx, c) => { const id = ctx.user.maySee('residents') && residentOf(c.id); return id ? html`<section><h2>Care</h2><p>${link(`/care/residents/${id}`, 'Open the care record')}</p></section>` : ''; },
    workSection: (ctx, w) => (['admissions', 'agreements'].includes(w.pipeline) && ctx.user.maySee(w.pipeline) ? html`<section><h2>Care</h2><p>${link(`/care/${w.pipeline}/${w.id}`, `Open it on the ${w.pipeline} page`)}, where each step is taken.</p></section>` : ''),
    get: [...people.get, ...plans.get, ...moves.get, ...safety.get],
    post: [...people.post, ...plans.post, ...moves.post],
  };
}
