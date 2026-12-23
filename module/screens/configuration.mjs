// SPDX-License-Identifier: AGPL-3.0-or-later
// How reports and AI are set up: who has approved which report, what waits, and what AI may be used for.
// The person responsible for IT works here and sees no resident: only what a report does and its made-up cases.

const STATE = { submitted: 'waiting', approved: 'in use', replaced: 'replaced', turned_down: 'turned down', retired: 'stopped' };

export function configurationScreens(ui) {
  const { html, table, link, render, C, form, fold, area, select, badge, day, f, compare, nameOf } = ui;
  const HERE = '/care/configuration';
  const said = (r) => (r.status === 'submitted' ? (r.safe_at ? 'waiting for the figures to be checked' : 'waiting for the IT check') : STATE[r.status]);
  const sqlOf = (x) => (Array.isArray(x) ? x.join('\n') : x);
  // One line for each part, so that two versions can be set side by side.
  const inWords = (d) => [`Title: ${d.title}`, `What it shows: ${d.about}`, `What counts: ${d.meaning}`, `Reads: ${d.uses.join(', ')}`, ...d.facts.flatMap((x) => [`Number: ${x.label}`, ...sqlOf(x.sql).split('\n')]), ...(d.tables ?? []).flatMap((x) => [`List: ${x.title} (${x.cols.join(', ')})`, ...sqlOf(x.sql).split('\n')]), ...(d.notes ?? []).map((n) => `Note: ${n}`), ...d.cases.map((c) => `Case: ${c.name} ${JSON.stringify(c)}`)].join('\n');

  function list(ctx) {
    const u = ctx.user; const rows = C.reportVersions(u); const lead = C.holder('it_lead');
    return render(ctx, { title: 'Reports and AI set-up', nav: HERE, body: html`<h1>Reports and AI set-up</h1>
<p>Responsible for IT: <b>${lead ? nameOf(lead) : 'nobody yet'}</b>. ${lead ? '' : html`Until the owner ${link('/care/safety', 'names someone')}, AI is off and no new report can be approved.`}</p>
<section><h2>The home's own reports</h2>${table(['Report', 'Version', 'Written by', ''], rows.map((r) => [link(`${HERE}/${r.id}`, r.title), r.version_no, `${r.writer}, ${day(r.created_at)}`, badge(said(r), r.status === 'submitted' ? 'late' : r.status === 'approved' ? '' : 'closed')]), 'None yet.')}
<p class="muted">Every new report and every change is approved by two people who did not write it: first that it is safe to run, then that its figures are right.</p>
${u.mayChange('configuration') ? fold('Add or change a report', form(ctx, HERE, HERE, (v) => html`<label>The report, as a file made with tools/report.mjs ${area('definition', v.definition, 14)}</label><label>Why it is needed, or what changed ${area('why', v.why, 2)}</label>
<label class="check"><input type="checkbox" name="ai" ${v.ai ? 'checked' : ''}> An AI assistant helped to write it</label><label class="check"><input type="checkbox" name="made_up" required> Every person in its cases is made up</label>`, { button: 'Check it and ask for approval' })) : ''}</section>
<section><h2>What AI may be used for</h2>${table(['Use', '', 'Decided'], C.aiUses().map((x) => [html`<b>${x.title}</b><br><span class="muted">${x.about}</span>`, badge(x.on ? 'on' : 'off', x.on ? '' : 'closed'), x.decision ? html`${x.decision.name}, ${day(x.decision.decided_at)}<br><span class="muted">${x.decision.reason}</span>` : 'Never switched on']))}
${C.isLead(u) ? fold('Switch one on or off', form(ctx, `${HERE}/ai`, HERE, (v) => html`<label>Use ${select('use', C.aiUses().map((x) => [x.key, x.title]), v.use, { blank: 'Choose', required: true })}</label><label>Set it to ${select('state', [['on', 'On'], ['off', 'Off']], v.state, { blank: 'Choose', required: true })}</label><label>Why ${area('reason', v.reason, 2)}</label>`)) : ''}
<p class="muted">Who may use AI on residents' records is decided by the registered manager, person by person.</p></section>` });
  }

  function version(ctx, id) {
    const u = ctx.user; const r = C.reportVersion(u, id); const d = r.def; const here = `${HERE}/${id}`; const step = C.reportStep(u, r); const old = C.reportBefore(r);
    const no = fold('Turn it down', form(ctx, `${here}/no`, here, (v) => html`<label>Why ${area('reason', v.reason, 2)}</label>`, { version: r.version, button: 'Turn it down' }));
    return render(ctx, { title: r.title, nav: HERE, body: html`<p class="crumbs">${link(HERE, 'Reports and AI set-up')} ›</p><h1>${r.title}</h1><p>${badge(said(r), r.status === 'approved' ? '' : r.status === 'submitted' ? 'late' : 'closed')} Version ${r.version_no}</p>
<section><h2>Who has checked it</h2><dl><dt>Written by</dt><dd>${r.writer}, ${f.when(r.created_at)}${r.ai_helped ? ', with help from an AI assistant' : ''}</dd><dt>Why</dt><dd>${r.why}</dd>
<dt>Safe to run</dt><dd>${r.safe_at ? html`${r.safe_name}, ${f.when(r.safe_at)}${r.safe_note ? html`. ${r.safe_note}` : ''}` : 'Not yet'}</dd><dt>Figures right</dt><dd>${r.figures_at ? html`${r.figures_name}, ${f.when(r.figures_at)}. ${r.figures_note}` : 'Not yet'}</dd>
${r.closed_at ? html`<dt>${STATE[r.status]}</dt><dd>${r.closed_name}, ${f.when(r.closed_at)}${r.closed_why ? html`. ${r.closed_why}` : ''}</dd>` : ''}</dl></section>
<section><h2>What it shows</h2><p>${d.about}</p><p><b>What counts:</b> ${d.meaning}</p></section>
<section><h2>What it reads</h2>${table(['Table', 'What it holds'], d.uses.map((t) => [t, C.LAYOUT[t].about]))}<p class="muted">It gets a copy of these and nothing else. It cannot change the record, open a file or send anything.</p></section>
<section><h2>Its made-up cases</h2>${table(['Case', 'Result'], d.cases.map((c) => [c.name, 'right']))}<p class="muted">Paul ran them when it was handed in. A report that gets one wrong cannot be handed in.</p></section>
${old ? html`<section><h2>What changed since version ${old.version_no}</h2><div class="scroll">${compare(inWords(old.def), inWords(d))}</div></section>` : ''}
${fold('Exactly what it does', html`<div class="scroll"><pre>${inWords(d)}</pre></div>`, step === 'safe')}
${step === 'safe' ? html`<section><h2>Is it safe to run?</h2><p>Check that it reads only what it needs, that the cases cover what could go wrong, and that no real person is in them.</p>${form(ctx, `${here}/safe`, here, (v) => html`<label>Note ${area('note', v.note, 2, false)}</label><label class="check"><input type="checkbox" name="checked" required> I have read what it does</label>`, { version: r.version, button: 'It is safe to run' })}${no}</section>` : ''}
${step === 'figures' ? html`<section><h2>Are the figures right?</h2><p>${link(`${here}/try`, 'See it with this home\'s figures')}, then count some of it by hand.</p>${form(ctx, `${here}/figures`, here, (v) => html`<label>What you counted by hand, and what you found ${area('counted', v.counted, 3)}</label><label class="check"><input type="checkbox" name="checked" required> The report agrees with what I counted</label>`, { version: r.version, button: 'Put it into use' })}${no}</section>` : ''}
${r.status === 'submitted' && !step ? html`<p class="muted">${r.written_by === u.id ? 'You wrote this, so two other people check it.' : 'It waits for someone else.'}</p>${r.written_by === u.id ? no : ''}` : ''}
${r.status === 'approved' && C.mayRetire(u) ? fold('Stop using it', form(ctx, `${here}/stop`, here, (v) => html`<label>Why ${area('reason', v.reason, 2)}</label>`, { version: r.version, button: 'Stop using it' })) : ''}` });
  }
  return {
    list,
    get: [[HERE, list], [`${HERE}/:id`, version]],
    post: [
      [HERE, (u, g) => `${HERE}/${C.submitReport(u, g)}`, 'Its made-up cases came out right. Someone has a task to check it.'],
      [`${HERE}/ai`, (u, g) => { C.setAiUse(u, g); }, 'Saved.'],
      [`${HERE}/:id/safe`, (u, g, id) => { C.approveSafe(u, id, g); }, 'Checked. Someone has a task to check the figures.'],
      [`${HERE}/:id/figures`, (u, g, id) => { C.approveFigures(u, id, g); }, 'In use. It is on the Reports page.'],
      [`${HERE}/:id/no`, (u, g, id) => { C.turnDown(u, id, g); }, 'Turned down.'],
      [`${HERE}/:id/stop`, (u, g, id) => { C.retireReport(u, id, g); }, 'Stopped.'],
    ],
  };
}
