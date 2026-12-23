// SPDX-License-Identifier: AGPL-3.0-or-later
import { createUi } from './ui.mjs';
import { residentScreens } from './residents.mjs';
import { planScreens } from './plans.mjs';
import { admissionScreens } from './admissions.mjs';
import { reportScreens } from './reports.mjs';
import { incidentScreens } from './incidents.mjs';
import { configurationScreens } from './configuration.mjs';
import { safetyScreens } from './safety.mjs';

export function screens(kit) {
  const ui = createUi({ ...kit, needSee: kit.domain.needSee });
  const people = residentScreens(ui); const plans = planScreens(ui, people); const moves = admissionScreens(ui, people); const safety = safetyScreens(ui); const reports = reportScreens(ui); const incidents = incidentScreens(ui); const set = configurationScreens(ui);
  // Head office and whoever is responsible for IT have no residents to show, so their first page is another.
  const first = (fn) => (ctx) => (!ctx.user.maySee('residents') && ctx.user.maySee('reports') ? reports.list(ctx) : !ctx.user.maySee('residents') && ctx.user.maySee('configuration') ? set.list(ctx) : fn(ctx));
  const { html, link, one } = ui;
  const residentOf = (clientId) => one('SELECT id FROM residents WHERE client_id = ?', clientId)?.id;
  return {
    home: '/care',
    nav: [{ href: '/care', label: 'Residents', info: 'residents' }, { href: '/care/reviews', label: 'Reviews', info: 'care' }, { href: '/care/incidents', label: 'Incidents', info: 'incidents' }, { href: '/care/admissions', label: 'Admissions', info: 'admissions' }, { href: '/care/agreements', label: 'Agreements', info: 'agreements' }, { href: '/care/reports', label: 'Reports', info: 'reports' }, { href: '/care/configuration', label: 'Set-up', info: 'configuration' }],
    clientPage: (user, clientId) => { const id = residentOf(clientId); return id ? `/care/residents/${id}` : null; },
    clientSection: (ctx, c) => { const id = ctx.user.maySee('residents') && residentOf(c.id); return id ? html`<section><h2>Care</h2><p>${link(`/care/residents/${id}`, 'Open the care record')}</p></section>` : ''; },
    workSection: (ctx, w) => (['admissions', 'agreements'].includes(w.pipeline) && ctx.user.maySee(w.pipeline) ? html`<section><h2>Care</h2><p>${link(`/care/${w.pipeline}/${w.id}`, `Open it on the ${w.pipeline} page`)}, where each step is taken.</p></section>` : ''),
    get: [...people.get.map(([p, fn]) => [p, p === '/care' ? first(fn) : fn]), ...plans.get, ...moves.get, ...reports.get, ...incidents.get, ...set.get, ...safety.get],
    post: [...people.post, ...plans.post, ...moves.post, ...reports.post, ...incidents.post, ...set.post, ...safety.post],
  };
}
