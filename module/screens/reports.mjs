// SPDX-License-Identifier: AGPL-3.0-or-later
// Reports: the home's own fixed reports, what head office asked for, what the registered manager answered, and the month's totals with no names.

import { FIXED } from '../domain/fixed.mjs';

const STATE = { asked: 'waiting', answered: 'answered', declined: 'declined', withdrawn: 'taken back' };

export function reportScreens(ui) {
  const { html, table, link, render, C, form, fold, area, plan, badge, day, f, home } = ui;
  const about = (r) => (r.period_from || r.period_to ? `${r.period_from ? day(r.period_from) : 'the start'} to ${r.period_to ? day(r.period_to) : 'now'}` : 'Not given');

  function list(ctx) {
    const u = ctx.user; const here = '/care/reports'; const rows = C.requests(u); const totals = C.totals(u); const own = C.reportsInUse(u);
    const months = [...new Set(totals.map((t) => t.month))].reverse().slice(0, 6);
    const at = (m, k) => totals.find((t) => t.month === m && t.measure === k)?.value ?? '';
    const part = (m) => totals.some((t) => t.month === m && !t.whole_month);
    const o = C.organisation();
    return render(ctx, { title: 'Reports', nav: here, body: html`<h1>Reports</h1>
<p class="muted">${[o.provider?.name, o.region?.name, o.branch?.name].filter(Boolean).join(' › ')}</p>
<p>Head office does not open residents' records. It asks the registered manager, who decides what to send.</p>
${C.fixedReports(u).length ? html`<section><h2>Fixed reports</h2>${table(['Report', 'What it shows', 'How often'], C.fixedReports(u).map((x) => [link(`${here}/home/${x.key}`, x.title), x.about, x.often]))}<p class="muted">The same record always gives the same figures. No AI is used.</p></section>` : ''}
${own.length ? html`<section><h2>The home's own reports</h2>${table(['Report', 'What it shows', 'How often'], own.map((r) => [link(`${here}/own/${r.id}`, r.title), r.def.about, r.def.often ?? '']))}<p class="muted">Each was approved by two people who did not write it. ${link('/care/configuration', 'Add or change one')}</p></section>` : ''}
<section><h2>Asked for by head office</h2>${table(['Report', 'Asked by', 'Needed by', ''], rows.map((r) => [link(`/care/reports/${r.id}`, r.title), r.asked_by, day(r.due_on), badge(STATE[r.status], r.status === 'asked' ? '' : 'closed')]), 'Nothing has been asked for.')}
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

  // ---------- the home's own fixed reports ----------
  const cell = (c) => (/^\d{4}-\d\d-\d\d$/.test(c) ? day(c) : String(c));
  const asked = (ctx) => ({ from: ctx.query.get('from') || null, to: ctx.query.get('to') || null });
  function fixed(key) {
    return (ctx) => show(ctx, C.fixedReport(ctx.user, key, asked(ctx)), `/care/reports/home/${key}`);
  }
  const own = (ctx, id) => show(ctx, C.ownReport(ctx.user, id, asked(ctx)), `/care/reports/own/${id}`);
  const trial = (ctx, id) => show(ctx, C.tryReport(ctx.user, id, asked(ctx)), `/care/configuration/${id}/try`, { trial: `/care/configuration/${id}` });
  function show(ctx, r, here, { trial = null } = {}) {
      const u = ctx.user; const p = r.period; const v = r.version;
      const file = (t) => `${here}/file?table=${t}${p ? `&from=${p.from}&to=${p.to}` : ''}`;
      return render(ctx, { title: r.title, nav: trial ? '/care/configuration' : u.maySee('reports') ? '/care/reports' : '/care/admissions', body: html`<p class="crumbs">${trial ? link(trial, `Check ${r.title}`) : u.maySee('reports') ? link('/care/reports', 'Reports') : link('/care/admissions', 'Admissions')} ›</p><h1>${r.title}</h1>
${trial ? html`<p class="problem">Not approved yet. These are this home's real figures, for you to check. Do not use them for anything else.</p>` : ''}<p><b>${home}</b>${p ? html`, ${day(p.from)} to ${day(p.to)}` : ''}</p>
${p ? html`<form method="get" action="${here}" class="inline no-print"><label>From <input type="date" name="from" value="${p.from}" required></label><label>To <input type="date" name="to" value="${p.to}" required></label><button>Show</button></form>` : ''}
${r.problem ? html`<p class="problem">${r.problem}</p>` : ''}
<section>${table(['', 'Number'], r.facts, '', { keep: true })}</section>
${r.tables.map((t) => html`<section><h2>${t.title}</h2>${table(t.cols, t.rows.map((x) => x.cells.map((c, i) => (i === 0 && (x.href || x.resident_id) ? link(x.href ?? `/care/residents/${x.resident_id}`, c) : cell(c)))), 'None.', { keep: true })}${t.rows.length && !trial ? html`<p class="no-print">${link(file(t.key), 'Download for Excel')}</p>` : ''}</section>`)}
${r.notes.map((n) => html`<p class="muted">${n}</p>`)}
<p class="muted">Made ${f.when(r.made_at)} by ${u.name}, from the record up to change ${r.entry}. Fixed rules, no AI.${v ? ` The rules are version ${v.version_no}, by ${v.writer}${v.ai_helped ? ' with help from an AI assistant that saw only made-up cases' : ''}${v.figures_name ? `, approved by ${v.safe_name} and ${v.figures_name}` : ''}.` : ''} To print it, use your browser's Print.${r.names || r.tables.some((t) => t.rows.some((x) => x.resident_id || x.href)) ? ' It names residents: keep it safe, and shred it when you are done.' : ''}</p>` });
  }
  const file = (key) => (ctx) => save(ctx, C.fixedReport(ctx.user, key, asked(ctx)), key);
  const ownFile = (ctx, id) => { const r = C.ownReport(ctx.user, id, asked(ctx)); return save(ctx, r, r.key); };
  function save(ctx, r, key) {
    const t = r.tables.find((x) => x.key === ctx.query.get('table')); if (!t) throw new ui.NotFound();
    return { csv: `${key}_${t.key}_${r.period ? `${r.period.from}_to_${r.period.to}` : r.today}.csv`, head: t.cols, rows: t.rows.map((x) => x.cells) };
  }

  return {
    list,
    get: [['/care/reports', list], ['/care/reports/:id', one], ['/care/reports/own/:id', own], ['/care/reports/own/:id/file', ownFile], ['/care/configuration/:id/try', trial], ...Object.keys(FIXED).flatMap((k) => [[`/care/reports/home/${k}`, fixed(k)], [`/care/reports/home/${k}/file`, file(k)]])],
    post: [
      ['/care/reports', (u, g) => `/care/reports/${C.askReport(u, g)}`, 'Asked. The registered manager has a task to answer.'],
      ['/care/reports/:id/answer', (u, g, id) => C.answerReport(u, id, g), 'Sent to head office.'],
      ['/care/reports/:id/decline', (u, g, id) => C.declineReport(u, id, g), 'Declined.'],
      ['/care/reports/:id/withdraw', (u, g, id) => C.withdrawReport(u, id, g), 'Taken back.'],
    ],
  };
}
