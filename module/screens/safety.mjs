// SPDX-License-Identifier: AGPL-3.0-or-later
// Who answers for the safe use of this software in this home. Everyone who signs in may read it (docs/SAFETY.md).

export function safetyScreens(ui) {
  const { html, table, link, render, form, fold, select, all, day, manager, officer, nameOf, home, C } = ui;
  const named = (name) => name ?? html`<b class="problem">Not named yet</b>`;
  function safety(ctx) {
    const u = ctx.user; const here = '/care/safety'; const company = C.organisation().provider?.name; const posts = C.holders();
    return render(ctx, { title: 'Who is responsible', nav: '/care', body: html`<p class="crumbs">${link('/care', u.maySee('residents') ? 'Residents' : u.maySee('reports') ? 'Reports' : 'Reports and AI set-up')} ›</p><h1>Who is responsible</h1>
<p><b>${company ? html`${company}, which runs ${home}, is` : html`${home} is`} responsible for the safe use of this software.</b> It chose to use it, and it decides how. That covers the clinical risks, how it is set up, who has access, the training, the backups, and what staff do when it is down.</p>
${posts.length ? table(['Post', 'Who', 'Since'], posts.map((p) => [p.title, p.held ? html`${nameOf(p.held)}${p.account && p.held.status !== 'active' ? html` <span class="problem">has not signed in yet</span>` : ''}` : p.at === 'branch' ? named(null) : html`<span class="muted">Nobody</span>`, p.held ? day(p.held.from_date) : ''])) : html`<dl><dt>Registered manager</dt><dd>${named(manager())}</dd><dt>Clinical safety officer</dt><dd>${named(officer())}</dd></dl>`}
<p>The software is open source and comes as it is, without warranty. The people who publish the code do not run it, check it or watch over it in any home, and have not approved it for care. It gives no clinical advice.</p>
<h2>If something looks wrong</h2>
<p>Trust the resident and your training, not the screen. Tell the person in charge of the shift now, and the clinical safety officer after that.</p>
${posts.length && u.manageUsers ? fold('Change who holds a post', html`${form(ctx, '/care/safety/posts', here, (v) => html`<label>Post ${select('post', posts.map((p) => [p.key, p.title]), v.post, { blank: 'Choose', required: true })}</label>
<label>Someone with an account here ${select('user_id', all("SELECT id, display_name FROM users WHERE status IN ('active', 'invited') AND archived_at IS NULL ORDER BY display_name").map((x) => [x.id, x.display_name]), v.user_id, { blank: 'No' })}</label>
<div class="inline"><label>Or their name <input name="name" value="${v.name ?? ''}"></label><label>Their title <input name="title" placeholder="registered nurse" value="${v.title ?? ''}"></label></div>`)}<p class="muted">The one before ends today and stays in the history. A new registered manager starts with nobody else allowed to use AI.</p>`) : ''}` });
  }
  return { get: [['/care/safety', safety]], post: [['/care/safety/posts', (u, g) => { C.namePost(u, g); }, 'Saved.']] };
}
