// SPDX-License-Identifier: AGPL-3.0-or-later
// Reports: what head office asked for, what the registered manager answered, and the month's totals with no names.

const STATE = { asked: 'waiting', answered: 'answered', declined: 'declined', withdrawn: 'taken back' };

export function reportScreens(ui) {
  const { html, table, link, render, C, form, fold, area, plan, badge, day } = ui;
  const about = (r) => (r.period_from || r.period_to ? `${r.period_from ? day(r.period_from) : 'the start'} to ${r.period_to ? day(r.period_to) : 'now'}` : 'Not given');

  function list(ctx) {
    const u = ctx.user; const here = '/care/reports'; const rows = C.requests(u); const totals = C.totals(u);
    const months = [...new Set(totals.map((t) => t.month))].reverse().slice(0, 6);
    const at = (m, k) => totals.find((t) => t.month === m && t.measure === k)?.value ?? '';
    const part = (m) => totals.some((t) => t.month === m && !t.whole_month);
    const o = C.organisation();
    return render(ctx, { title: 'Reports', nav: here, body: html`<h1>Reports</h1>
<p class="muted">${[o.provider?.name, o.region?.name, o.branch?.name].filter(Boolean).join(' › ')}</p>
<p>Head office does not open residents' records. It asks the registered manager, who decides what to send.</p>
<section><h2>Asked for</h2>${table(['Report', 'Asked by', 'Needed by', ''], rows.map((r) => [link(`/care/reports/${r.id}`, r.title), r.asked_by, day(r.due_on), badge(STATE[r.status], r.status === 'asked' ? '' : 'closed')]), 'Nothing has been asked for.')}
${C.mayAsk(u) ? fold('Ask for a report', form(ctx, here, here, (v) => html`<label>Title <input name="title" value="${v.title ?? ''}" maxlength="120" required></label>
<label>What you need to know ${area('question', v.question, 4)}</label><label>What it is for ${area('purpose', v.purpose, 2)}</label>
<div class="inline"><label>From <input type="date" name="period_from" value="${v.period_from ?? ''}"></label><label>To <input type="date" name="period_to" value="${v.period_to ?? ''}"></label><label>Needed by <input type="date" name="due_on" value="${v.due_on ?? ''}" required></label></div>
<p class="muted">Ask for numbers where numbers will do. Do not put anyone's name in the question.</p>`, { button: 'Ask the registered manager' })) : ''}</section>
<section><h2>Totals by month</h2>${months.length ? html`${table(['', ...months.map((m) => `${m}${part(m) ? ' *' : ''}`)], Object.entries(C.MEASURES).map(([k, l]) => [l, ...months.map((m) => at(m, k))]))}<p class="muted">* Part of a month. There are no names here, but a small number can still point to one person: take care who sees it.</p>` : html`<p class="empty">The home is not set up yet.</p>`}</section>` });
  }

  function one(ctx, id) {
    const u = ctx.user; const r = C.request(u, id); const here = `/care/reports/${id}`; const waiting = r.status === 'asked';
    return render(ctx, { title: r.title, nav: '/care/reports', body: html`<p class="crumbs">${link('/care/reports', 'Reports')} ›</p><h1>${r.title}</h1><p>${badge(STATE[r.status], waiting ? '' : 'closed')}</p>
<section><h2>What was asked</h2>${plan(r.question)}<dl><dt>What it is for</dt><dd>${r.purpose}</dd><dt>Asked by</dt><dd>${r.asked_by}, ${day(r.created_at)}</dd><dt>Covers</dt><dd>${about(r)}</dd><dt>Needed by</dt><dd>${day(r.due_on)}</dd></dl></section>
${waiting ? '' : html`<section><h2>${r.status === 'answered' ? 'The report' : r.status === 'declined' ? 'Why it was declined' : 'Taken back'}</h2>${r.answer_md ? plan(r.answer_md) : ''}<p class="muted">${r.closed_by_name}, ${day(r.closed_at)}${r.names_people ? '. Someone could be recognised from this: share it only with people who need it.' : ''}</p></section>`}
${waiting && C.isManager(u) ? html`<section><h2>Your answer</h2>${form(ctx, `${here}/answer`, here, (v) => html`<label>The report ${area('answer', v.answer, 12)}</label>
<fieldset><legend>Could anyone be recognised from it?</legend><label class="check"><input type="radio" name="names" value="no" required ${v.names === 'no' ? 'checked' : ''}> No, only numbers and general words</label><label class="check"><input type="radio" name="names" value="yes" ${v.names === 'yes' ? 'checked' : ''}> Yes, and the reason above needs it</label></fieldset>
<label class="check"><input type="checkbox" name="ai" ${v.ai ? 'checked' : ''}> An AI assistant helped to write it</label><label class="check"><input type="checkbox" name="checked" required> I have checked it against the record</label>`, { version: r.version, button: 'Send to head office' })}
<p class="muted">Once sent, it cannot be changed.</p>${fold('Decline', form(ctx, `${here}/decline`, here, (v) => html`<label>Why ${area('reason', v.reason, 2)}</label>`, { version: r.version, button: 'Decline' }))}</section>` : ''}
${waiting && r.requested_by === u.id ? form(ctx, `${here}/withdraw`, here, () => '', { version: r.version, button: 'Take it back' }) : ''}` });
  }

  return {
    list,
    get: [['/care/reports', list], ['/care/reports/:id', one]],
    post: [
      ['/care/reports', (u, g) => `/care/reports/${C.askReport(u, g)}`, 'Asked. The registered manager has a task to answer.'],
      ['/care/reports/:id/answer', (u, g, id) => C.answerReport(u, id, g), 'Sent to head office.'],
      ['/care/reports/:id/decline', (u, g, id) => C.declineReport(u, id, g), 'Declined.'],
      ['/care/reports/:id/withdraw', (u, g, id) => C.withdrawReport(u, id, g), 'Taken back.'],
    ],
  };
}
