// SPDX-License-Identifier: AGPL-3.0-or-later
// Who answers for the safe use of this software in this home. Everyone who signs in may read it (docs/SAFETY.md).

export function safetyScreens(ui) {
  const { html, link, render, manager, officer, home } = ui;
  const named = (name) => name ?? html`<b class="problem">Not named yet</b>`;
  function safety(ctx) {
    return render(ctx, { title: 'Who is responsible', nav: '/care', body: html`<p class="crumbs">${link('/care', 'Residents')} ›</p><h1>Who is responsible</h1>
<p><b>${home} is responsible for the safe use of this software.</b> It chose to use it, and it decides how. That covers the clinical risks, how it is set up, who has access, the training, the backups, and what staff do when it is down.</p>
<dl><dt>Registered manager</dt><dd>${named(manager())}</dd><dt>Clinical safety officer</dt><dd>${named(officer())}</dd></dl>
<p>The software is open source and comes as it is, without warranty. The people who publish the code do not run it, check it or watch over it in any home, and have not approved it for care. It gives no clinical advice.</p>
<h2>If something looks wrong</h2>
<p>Trust the resident and your training, not the screen. Tell the person in charge of the shift now, and the clinical safety officer after that.</p>` });
  }
  return { get: [['/care/safety', safety]] };
}
