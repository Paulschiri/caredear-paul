// SPDX-License-Identifier: AGPL-3.0-or-later
// Incidents, safeguarding concerns and complaints: report, follow up, who was told, close, and the full timeline.

export function incidentScreens(ui) {
  const { html, table, link, f, render, C, form, fold, area, when, badge, day, clock, NotFound } = ui;
  const P = C.care.incidents; const opts = (o) => Object.entries(o); const pick = ui.select;
  const title = (i) => `Incident ${i.number}: ${P.kinds[i.kind]}`;
  const radio = (name, v, choices, required = false) => choices.map(([k, l], n) => html`<label class="check"><input type="radio" name="${name}" value="${k}" ${v === k ? 'checked' : ''} ${required && n === 0 ? 'required' : ''}> ${l}</label>`);
  const flags = (i) => html`${i.safeguarding ? badge('safeguarding', 'late') : ''} ${i.status === 'open' ? badge('open') : badge({ error: 'entered by mistake', done: 'closed', upheld: 'upheld', partly_upheld: 'partly upheld', not_upheld: 'not upheld' }[i.outcome], 'closed')}`;

  function list(ctx) {
    const u = ctx.user; const seesAny = ['incidents', 'complaints', 'safeguarding'].some((k) => u.maySee(k)); if (!seesAny) throw new NotFound();
    const since = new Date(clock() - 90 * 86_400_000).toISOString(); const wait = C.waiting(u);
    const open = C.incidents(u, "status = 'open'"); const closed = C.incidents(u, "status = 'closed' AND closed_at > ?", since);
    const rows = (x) => table(['What', 'Who', 'When', ''], x.map((i) => [link(`/care/incidents/${i.id}`, title(i)), html`${i.full_name ?? 'nobody named'} <span class="muted">${i.unit ?? ''}</span>`, f.when(i.occurred_at), flags(i)]), 'None.', { keep: true });
    return render(ctx, { title: 'Incidents', nav: '/care/incidents', body: html`<h1>Incidents</h1><p><a class="button" href="/care/incidents/new">Report something</a></p>
${C.isLead(u) ? html`<section><h2>Waiting for you to decide</h2>${table(['What', 'Who', 'When', 'To decide'], wait.map((w) => [link(w.subject === 'incident' ? `/care/incidents/${w.id}` : `/care/incidents/tell/${w.id}`, w.what), w.full_name ?? 'nobody named', day(w.at), [...(w.look ? ['Is it a safeguarding concern?'] : []), ...w.bodies.map((k) => P.bodies[k])].join(', ')]), 'Nothing.', { keep: true })}<p class="muted">${link('/care/reports/home/notify', 'The notifications log')}</p></section>` : ''}
<section><h2>Open</h2>${rows(open)}</section><section><h2>Closed in the last 90 days</h2>${rows(closed)}</section>
${C.isLead(u) ? '' : html`<p class="muted">Safeguarding concerns and complaints go to the manager. They are not in this list.</p>`}` });
  }

  function report(ctx) {
    const u = ctx.user; if (!C.mayReport(u)) throw new NotFound();
    const here = '/care/incidents/new'; const people = C.visible(u).filter((r) => r.status !== 'prospective').sort((a, b) => a.full_name.localeCompare(b.full_name));
    return render(ctx, { title: 'Report something', nav: u.maySee('incidents') ? '/care/incidents' : '/care', body: html`<h1>Report something</h1>
<p class="problem">If someone is in danger or badly hurt, ring 999 first. Fill this in afterwards.</p>
<p>If your worry is about a manager here, do not use this form: every manager can read it. Ring the council's safeguarding team or the CQC yourself. You do not need anyone's permission.</p>
<section class="big">${form(ctx, here, here, (v) => { const kind = v.kind ?? ctx.query.get('kind') ?? ''; const who = v.resident_id ?? ctx.query.get('resident') ?? ''; return html`<label>What kind ${pick('kind', opts(P.kinds), kind, { blank: 'Choose', required: true })}</label>
<label>Which resident ${pick('resident_id', people.map((r) => [r.resident_id, `${r.full_name}${r.room ? `, ${r.room}` : ''}`]), who, { blank: 'Nobody in particular' })}</label>
<label>What happened ${area('what_happened', v.what_happened, 5)}</label><p class="muted">What you saw and heard, in order. Say who told you what. Leave out guesses.</p>
<label>What was done at once ${area('done_at_once', v.done_at_once, 2, false)}</label>
<div class="inline"><label>Where <input name="place" value="${v.place ?? ''}" placeholder="bedroom, garden"></label><label>How badly hurt ${pick('harm', opts(P.harm), v.harm, { blank: 'Choose' })}</label></div>${when(v)}
<label>Who else was there <input name="others" value="${v.others ?? ''}"></label>
${fold('If it was a fall', html`<fieldset><legend>Did anyone see it?</legend>${radio('seen', v.seen, [['yes', 'Yes'], ['no', 'No, they were found']])}</fieldset><fieldset><legend>Did they hit their head?</legend>${radio('head', v.head, [['yes', 'Yes'], ['no', 'No'], ['unknown', 'Not known']])}</fieldset>`, kind === 'fall' || !!v.seen)}
${fold('If it is a pressure ulcer or skin damage', html`<label>Category ${pick('category', opts(P.ulcer_categories), v.category, { blank: 'Choose' })}</label><label>Where on the body <input name="body_site" value="${v.body_site ?? ''}"></label><fieldset><legend>Where did it begin?</legend>${radio('began', v.began, [['here', 'Here'], ['before', 'Before they came, or in hospital'], ['unknown', 'Not known']])}</fieldset>`, kind === 'pressure_ulcer')}
${fold('If it is a complaint', html`<label>Who complained <input name="from_whom" value="${v.from_whom ?? ''}" placeholder="name, and who they are"></label>`, kind === 'complaint')}
<label class="check"><input type="checkbox" name="worried" ${v.worried ? 'checked' : ''}> I am worried that someone was harmed, neglected or abused</label>`; }, { button: 'Send to the manager' })}
<p class="muted">What you send cannot be changed: add to it later. If you tick the last box, or it is a complaint, only managers and the owner can open it afterwards. Do not repeat a safeguarding worry in the daily notes.</p></section>` });
  }

  const told = (n) => html`<b>${P.bodies[n.body] ?? n.body}</b>: ${n.decision === 'told' ? html`told ${f.when(n.told_at)}${n.told_who ? `, spoke to ${n.told_who}` : ''}${n.reference ? `, reference ${n.reference}` : ''}${n.reason ? `. ${n.reason}` : ''}` : html`need not be told. ${n.reason}`} <span class="muted">${n.recorded_by_name}</span>`;
  const tellForm = (ctx, action, here, bodies, lead) => form(ctx, action, here, (v) => html`<label>Who ${pick('body', bodies.map((k) => [k, P.bodies[k]]), v.body ?? '', { blank: bodies.length > 1 ? 'Choose' : null, required: true })}</label>
<fieldset><legend>Were they told?</legend>${radio('decision', v.decision, [['told', 'Yes, they were told'], ...(lead ? [['not_needed', 'They need not be told']] : [])], true)}</fieldset>
<div class="inline"><label>Who you spoke to <input name="told_who" value="${v.told_who ?? ''}"></label><label>Their reference <input name="reference" value="${v.reference ?? ''}"></label></div>${when(v)}
<label>Why not, or a note ${area('reason', v.reason, 2, false)}</label>`, { button: 'Write it down' });

  function one(ctx, id) {
    const u = ctx.user; const i = C.incident(u, id); const here = `/care/incidents/${id}`; const lead = C.isLead(u); const open = i.status === 'open'; const x = JSON.parse(i.facts_json);
    const may = u.mayChange(i.safeguarding ? 'safeguarding' : i.kind === 'complaint' ? 'complaints' : 'incidents'); const left = C.undecided(i); const said = C.notices('incident', id);
    const bodies = lead ? [...left, ...Object.keys(P.bodies).filter((k) => !left.includes(k))] : P.staff_may_tell;
    const facts = [['Who', i.resident_id ? link(`/care/residents/${i.resident_id}`, i.full_name) : 'Nobody named'], ['Where', [i.place, i.room, i.unit].filter(Boolean).join(', ') || 'not given'], ['Harm', i.harm ? P.harm[i.harm] : 'not given'], ['Seen by someone', x.seen], ['Hit their head', x.hit_head === 'unknown' ? 'not known' : x.hit_head], ['Category', x.category && P.ulcer_categories[x.category]], ['On the body', x.where], ['Began', x.began && { here: 'here', before: 'before they came, or in hospital', unknown: 'not known' }[x.began]], ['Complaint from', x.from], ['Others there', i.others], ['Reported by', `${i.reported_by_name}, ${f.when(i.created_at)}`]].filter(([, v]) => v);
    return render(ctx, { title: title(i), nav: '/care/incidents', body: html`<p class="crumbs">${link('/care/incidents', 'Incidents')} ›</p><h1>${title(i)}</h1><p>${f.when(i.occurred_at)} ${flags(i)}</p>
${lead && i.safeguarding == null && i.outcome !== 'error' ? html`<section><h2>First: is this a safeguarding concern?</h2>${form(ctx, `${here}/safeguarding`, here, (v) => html`${radio('safeguarding', v.safeguarding, [['yes', 'Yes, or it might be'], ['no', 'No']], true)}<label>Why ${area('why', v.why, 2)}</label>`, { version: i.version, name: 'first', button: 'Decide' })}<p class="muted">If yes, only managers and the owner can open it from now on. It cannot be changed back.</p></section>` : ''}
${open && left.length ? html`<p class="problem">Still to decide: ${left.map((k) => P.bodies[k]).join(', ')}.</p>` : ''}
<section><h2>What was reported</h2><p>${i.what_happened}</p>${i.done_at_once ? html`<p><b>Done at once:</b> ${i.done_at_once}</p>` : ''}<dl class="facts">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></section>
<section><h2>Since then</h2>${C.incidentEntries(id).map((e) => html`<div class="entry"><span class="muted">${f.when(e.occurred_at)} · ${e.recorded_by_name}</span><p>${e.body}</p></div>`)}
${may ? fold('Add what you found or did', form(ctx, `${here}/add`, here, (v) => html`<label>What you found or did ${area('text', v.text, 3)}</label>${open ? html`<label>The harm now ${pick('harm', opts(P.harm), v.harm ?? '', { blank: 'As before' })}</label>` : ''}${when(v)}`, { version: i.version, button: 'Add' })) : ''}</section>
<section><h2>Who was told</h2>${said.map((n) => html`<p>${told(n)}</p>`)}${said.length ? '' : html`<p class="empty">Nobody yet.</p>`}${may && i.outcome !== 'error' ? fold('Write down who was told', tellForm(ctx, `${here}/tell`, here, bodies, lead), left.length > 0 && lead) : ''}<p class="muted">Paul sends nothing. Tell them in the usual way, then write it down here.</p></section>
${may && open && i.safeguarding === 0 ? html`<section>${fold('It is a safeguarding concern after all', form(ctx, `${here}/safeguarding`, here, (v) => html`<input type="hidden" name="safeguarding" value="yes"><label>Why ${area('why', v.why, 2)}</label>`, { version: i.version, name: 'raise', button: 'Make it a safeguarding concern' }))}</section>` : ''}
${open && lead ? html`<section><h2>Close it</h2>${form(ctx, `${here}/close`, here, (v) => html`${radio('outcome', v.outcome, [...(i.kind === 'complaint' ? [['upheld', 'Upheld'], ['partly_upheld', 'Partly upheld'], ['not_upheld', 'Not upheld']] : [['done', 'Dealt with']]), ...(i.safeguarding ? [] : [['error', 'It was entered by mistake']])], true)}<label>What was found, and what changes now ${area('learned', v.learned, 3)}</label>`, { version: i.version, button: 'Close' })}</section>` : ''}
${!open ? html`<section><h2>How it ended</h2><p>${i.learned}</p></section>` : ''}
${lead ? html`<p>${link(`${here}/timeline`, 'Full timeline, to print')}</p>` : ''}` });
  }

  function timeline(ctx, id) {
    const u = ctx.user; const p = C.incidentPack(u, id, { from: ctx.query.get('from'), to: ctx.query.get('to') }); const i = p.i; const here = `/care/incidents/${id}`;
    return render(ctx, { title: `Timeline: ${title(i)}`, nav: '/care/incidents', body: html`<p class="crumbs">${link('/care/incidents', 'Incidents')} › ${link(here, title(i))} ›</p><h1>${title(i)}: full timeline</h1>
<p><b>${ui.home}</b>${i.full_name ? html` · ${i.full_name}` : ''} · ${f.when(i.occurred_at)} ${flags(i)}</p>
<form method="get" action="${here}/timeline" class="inline no-print"><label>Daily notes from <input type="date" name="from" value="${p.from}" required></label><label>To <input type="date" name="to" value="${p.to}" required></label><button>Show</button></form>
${p.undecided.length ? html`<p class="problem">Not decided yet: ${p.undecided.map((k) => P.bodies[k]).join(', ')}.</p>` : ''}
${p.lines.map((l) => html`<div class="entry"><span class="muted">${f.when(l.at)} · ${l.what} · ${l.by}${Math.abs(Date.parse(l.written) - Date.parse(l.at)) > 3_600_000 ? ` · written ${f.when(l.written)}` : ''} · ${l.ref}</span><p>${l.words}</p></div>`)}
<p class="muted">Made ${f.when(p.made_at)} by ${u.name}, from the record up to change ${p.entry}. Copied word for word, no AI. Not in it: calls and visits, care plans, papers in the folder, and notes about other residents. It holds health records and may name other people: check it before it leaves the home.</p>` });
  }

  function tellPage(ctx, id) {
    const e = C.noticeEvent(ctx.user, id); const here = `/care/incidents/tell/${id}`; const said = C.noticeHistory(e.subject, id);
    return render(ctx, { title: e.what, nav: '/care/incidents', body: html`<p class="crumbs">${link('/care/incidents', 'Incidents')} ›</p><h1>${e.what}: ${link(`/care/residents/${e.resident_id}`, e.full_name)}</h1><p>${f.when(e.at)}</p>
<section><h2>Who was told</h2>${said.map((n) => html`<p>${told(n)}</p>`)}${said.length ? '' : html`<p class="empty">Nobody yet.</p>`}${tellForm(ctx, here, here, ['cqc', 'council', 'police', 'other'], true)}<p class="muted">Paul sends nothing. Tell them in the usual way, then write it down here.</p></section>` });
  }

  return {
    get: [['/care/incidents', list], ['/care/incidents/new', report], ['/care/incidents/:id', one], ['/care/incidents/:id/timeline', timeline], ['/care/incidents/tell/:id', tellPage]],
    post: [
      ['/care/incidents/new', (u, g) => { const r = C.reportIncident(u, g); try { C.incident(u, r.id); return `/care/incidents/${r.id}`; } catch (e) { if (e instanceof NotFound) return '/care'; throw e; } }, 'Sent to the manager.'],
      ['/care/incidents/:id/add', (u, g, id) => C.addToIncident(u, id, g), 'Added.'],
      ['/care/incidents/:id/safeguarding', (u, g, id) => { C.decideSafeguarding(u, id, g); if (!u.maySee('safeguarding')) return '/care/incidents'; }, 'Decided.'],
      ['/care/incidents/:id/tell', (u, g, id) => { C.tell(u, 'incident', id, g); }, 'Written down.'],
      ['/care/incidents/tell/:id', (u, g, id) => { C.tell(u, C.noticeEvent(u, id).subject, id, g); }, 'Written down.'],
      ['/care/incidents/:id/close', (u, g, id) => C.closeIncident(u, id, g), 'Closed.'],
    ],
  };
}
