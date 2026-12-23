// SPDX-License-Identifier: AGPL-3.0-or-later
// Pieces every care screen uses. Pages are made on the server, like Paul's, and need no JavaScript.

import { markdown } from '../domain/documents.mjs';

export function createUi(kit) {
  const { config, one, html, raw, link, f, csrfField, back, typed, render, domain, clock, select } = kit;
  const day = (d) => (d ? f.date(`${String(d).slice(0, 10)}T12:00:00Z`) : '');
  const age = (dob) => { if (!dob) return null; const t = f.day(clock()); return Number(t.slice(0, 4)) - Number(dob.slice(0, 4)) - (t.slice(5) < dob.slice(5) ? 1 : 0); };
  // A form with everything Paul needs on it: the check that it came from this page, where to go back to, and what
  // was typed if it was refused. body(v) gets those typed values.
  const form = (ctx, action, here, body, { name = action, cls = 'stack', version = null, button = 'Save' } = {}) => {
    const v = typed(ctx, name);
    return html`<form method="post" action="${action}" class="${cls}">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="form" value="${name}">${version != null ? html`<input type="hidden" name="version" value="${version}">` : ''}${body(v)}${button ? html`<button>${button}</button>` : ''}</form>`;
  };
  const fold = (title, body, open = false) => html`<details${open ? raw(' open') : ''}><summary>${title}</summary>${body}</details>`;
  const area = (name, v, rows = 4, required = true) => html`<textarea name="${name}" rows="${rows}" ${required ? raw('required') : ''}>${v ?? ''}</textarea>`;
  const when = (v = {}) => html`<div class="inline"><label>Day <input type="date" name="date" value="${v.date ?? f.day(clock())}"></label><label>Time <input type="time" name="time" value="${v.time ?? ''}"></label><span class="muted">Leave the time empty for now.</span></div>`;
  const plan = (text) => html`<div class="plan-text">${raw(markdown(text))}</div>`;
  const badge = (text, kind = '') => html`<span class="badge ${kind}">${text}</span>`;
  const due = (d) => { const t = f.day(clock()); return html`${day(d)}${d < t ? html` ${badge('late', 'late')}` : ''}`; };
  // Who this is, at the top of every page about a resident: a name, a room, and the two facts that must not be missed.
  function who(ctx, r, trail = null) {
    const u = ctx.user;
    return html`<p class="crumbs">${link('/care', 'Residents')} ›${trail ? html` ${link(`/care/residents/${r.id}`, r.full_name)} ›` : ''}</p>
<h1>${trail ?? r.full_name}</h1>
<p class="row"><b>${trail ? r.full_name : html`Likes to be called ${r.preferred_name}`}</b> ${r.room ? html`<span>${r.room}, ${r.unit}</span>` : ''} ${(u.maySee('notes') || u.maySee('admissions')) && age(r.date_of_birth) != null ? html`<span>${age(r.date_of_birth)} years old</span>` : ''}
${r.status === 'in_hospital' ? badge('in hospital', 'late') : r.status === 'resident' ? '' : badge({ prospective: 'not moved in', discharged: 'left the home', deceased: 'died' }[r.status], 'closed')}</p>
${u.maySee('notes') || u.maySee('care') ? html`<p class="${r.allergies && !/^no known/i.test(r.allergies) ? 'problem' : 'muted'}">Allergies: ${r.allergies ?? 'not recorded'}</p>${r.resuscitation === 'do_not_attempt' ? html`<p class="care-note">There is a decision not to attempt resuscitation. Read the form before acting on it.</p>` : ''}` : ''}`;
  }
  const options = (o) => Object.entries(o);
  // Two texts side by side as one list of lines: what went, what came, what stayed.
  function compare(before, after) {
    const a = before.split('\n'); const b = after.split('\n');
    const n = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) n[i][j] = a[i] === b[j] ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
    const out = []; let i = 0; let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { out.push(['', a[i]]); i++; j++; } else if (j >= b.length || (i < a.length && n[i + 1][j] >= n[i][j + 1])) { out.push(['gone', a[i++]]); } else out.push(['added', b[j++]]);
    }
    return html`<div class="plan">${out.map(([k, t]) => html`<div class="${k}">${k === 'gone' ? 'Before: ' : k === 'added' ? 'Now: ' : ''}${t || raw('&nbsp;')}</div>`)}</div>`;
  }
  // The two people a home names in config.yaml, under care:. A registered manager counts only if they sign in here.
  const manager = () => one("SELECT display_name name FROM users WHERE lower(email) = lower(?) AND status = 'active'", String(domain.settings.registered_manager ?? ''))?.name ?? null;
  const officer = () => { const s = domain.settings.safety_officer; return typeof s === 'string' && s.trim() ? s.trim() : null; };
  const notNamed = () => [manager() ? null : 'registered manager', officer() ? null : 'clinical safety officer'].filter(Boolean);
  return { ...kit, manager, officer, notNamed, home: config.business?.name ?? 'This home', C: domain, day, age, form, fold, area, when, plan, badge, due, who, options, compare, select };
}
