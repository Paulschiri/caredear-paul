// SPDX-License-Identifier: AGPL-3.0-or-later
// Care plans, assessments, the monthly review, consents and authorities.

export function planScreens(ui, { note, canWrite }) {
  const { html, table, link, f, render, C, one, all, form, fold, area: textarea, when, plan, badge, day, due, who, select, options, compare, clock, NotFound, sees, Refused } = ui;
  const care = C.care;
  const living = (r) => r.status === 'resident' || r.status === 'in_hospital';
  // Sign-off is the right to approve, wherever the person's right to write comes from.
  const writes = (u, r) => (u.mayChange('care') || C.maySignOff(u)) && ui.editable(u, r.client_id) && !['discharged', 'deceased'].includes(r.status);
  const scoreOf = (a) => html`${a.score ?? ''}${a.band ? html`${a.score != null ? ', ' : ''}${a.band}` : ''}`;
  const summaryOf = (a) => { try { return JSON.parse(a.answers_json).summary ?? ''; } catch { return ''; } };

  function planPage(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id, { info: 'care' }); const here = `/care/residents/${id}/plan`;
    const now = new Map(all('SELECT * FROM v_care_plan_current WHERE resident_id = ?', id).map((p) => [p.area, p]));
    const drafts = new Map(all("SELECT p.area, v.id FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND v.status = 'draft'", id).map((d) => [d.area, d.id]));
    const missing = options(care.areas).filter(([k]) => !now.has(k));
    return render(ctx, { title: 'Care plan', nav: '/care', body: html`${who(ctx, r, 'Care plan')}
<p class="no-print">${options(care.areas).filter(([k]) => now.has(k)).map(([k, l], i) => html`${i ? ' · ' : ''}<a href="#${k}">${l}</a>`)}</p>
${options(care.areas).filter(([k]) => now.has(k)).map(([k, l]) => { const p = now.get(k); return html`<section id="${k}"><h2>${l}${drafts.has(k) ? html` ${link(`/care/versions/${drafts.get(k)}`, 'draft waiting')}` : ''}</h2>${plan(p.body_md)}
<p class="muted">Version ${p.version_no}, approved ${f.date(p.approved_at)} by ${p.approved_by_name}.${p.review_due ? html` Look again by ${due(p.review_due)}.` : ''} ${link(`/care/plans/${p.care_plan_id}`, writes(u, r) ? 'Change it, or read older versions' : 'Older versions')}</p></section>`; })}
${missing.length ? html`<section><h2>Not in the plan</h2>${missing.map(([k, l]) => html`<p>${l}${care.first_plans.includes(k) ? html` ${badge('needed', 'late')}` : ''}${drafts.has(k) ? html` ${link(`/care/versions/${drafts.get(k)}`, 'draft waiting')}` : writes(u, r) ? fold('Write it', write(ctx, r, k, null, here)) : ''}</p>`)}</section>` : ''}` });
  }
  const write = (ctx, r, k, now, here) => form(ctx, `/care/residents/${r.id}/plan/write`, here, (v) => html`<input type="hidden" name="area" value="${k}"><input type="hidden" name="base" value="${v.base ?? now?.version_no ?? 0}">
<label>The plan ${textarea('body', v.body ?? now?.body_md, 14)}</label><p class="muted">Start a heading with ###, and a point in a list with a dash.</p>
<label>What changed, and why <input name="change_summary" required value="${v.change_summary ?? ''}"></label><label>Look at it again by <input type="date" name="review_due" value="${v.review_due ?? ''}"></label>
${C.maySignOff(ctx.user) ? html`<label class="check"><input type="checkbox" name="affects_fee"> This may change the weekly fee. Finance is asked to look, without the reason.</label><label>When saved ${select('decision', [['approve', 'Approve it now, in my name'], ['draft', 'Leave it as a draft']], v.decision)}</label>` : html`<p class="muted">It is saved as a draft. Someone with sign-off approves it.</p>`}`, { name: `plan-${r.id}-${k}` });

  function areaPage(ctx, id) {
    const u = ctx.user; const p = one('SELECT * FROM care_plans WHERE id = ?', id);
    if (!p) throw new NotFound();
    const r = C.resident(u, p.resident_id, { info: 'care' });
    const now = one('SELECT * FROM v_care_plan_current WHERE care_plan_id = ?', id);
    const rows = all('SELECT v.*, w.display_name writer, d.display_name decider FROM care_plan_versions v JOIN users w ON w.id = v.written_by LEFT JOIN users d ON d.id = v.decided_by WHERE v.care_plan_id = ? ORDER BY v.version_no DESC', id);
    const draft = rows.find((v) => v.status === 'draft');
    return render(ctx, { title: care.areas[p.area], nav: '/care', body: html`${who(ctx, r, care.areas[p.area])}
<section><h2>In force now</h2>${now ? plan(now.body_md) : html`<p class="empty">Nothing approved yet.</p>`}</section>
${draft ? html`<p class="problem">A draft by ${draft.writer} is waiting. ${link(`/care/versions/${draft.id}`, 'Look at it')} before writing another.</p>` : writes(u, r) ? html`<section>${fold('Change this plan', write(ctx, r, p.area, now, `/care/plans/${id}`), !!ctx.typed)}</section>` : ''}
<section><h2>Every version</h2>${table(['Version', 'What changed', 'Written', 'Decided'], rows.map((v) => [html`${link(`/care/versions/${v.id}`, String(v.version_no))} ${badge(v.id === now?.version_id ? 'in force' : v.status === 'approved' ? 'replaced' : v.status, v.id === now?.version_id ? '' : 'closed')}`, html`${v.change_summary}${v.assisted_by ? html` ${badge('with AI help')}` : ''}`, html`${f.date(v.written_at)}, ${v.writer}`, v.decided_at ? html`${f.date(v.decided_at)}, ${v.decider}` : '']), '', { keep: true })}</section>` });
  }
  function versionPage(ctx, id) {
    const u = ctx.user; const { v, r } = C.planVersion(u, id); const here = `/care/versions/${id}`;
    const now = one('SELECT * FROM v_care_plan_current WHERE care_plan_id = ?', v.care_plan_id);
    const earlier = v.status === 'draft' ? now : one("SELECT body_md, version_no FROM care_plan_versions WHERE care_plan_id = ? AND version_no < ? AND status = 'approved' ORDER BY version_no DESC LIMIT 1", v.care_plan_id, v.version_no);
    const name = (x) => one('SELECT display_name FROM users WHERE id = ?', x)?.display_name;
    const draft = v.status === 'draft' && ui.editable(u, r.client_id);
    return render(ctx, { title: `${care.areas[v.area]}, version ${v.version_no}`, nav: '/care', body: html`${who(ctx, r, `${care.areas[v.area]}, version ${v.version_no}`)}
<p>${badge(v.id === now?.version_id ? 'in force' : v.status === 'approved' ? 'replaced' : v.status, v.status === 'draft' ? 'late' : v.id === now?.version_id ? '' : 'closed')} Written ${f.when(v.written_at)} by ${name(v.written_by)}${v.assisted_by ? ', with AI help' : ''}.${v.decided_at ? ` ${v.status === 'approved' ? 'Approved' : 'Withdrawn'} ${f.when(v.decided_at)} by ${name(v.decided_by)}.` : ''}</p><p><b>What changed:</b> ${v.change_summary}</p>
${draft && C.maySignOff(u) ? html`<section><h2>Approve it</h2>${form(ctx, `${here}/approve`, here, () => html`<label class="check"><input type="checkbox" name="affects_fee"> This may change the weekly fee</label><p class="muted">Approving puts your name on it and makes it the plan in force.</p>`, { button: 'Approve' })}</section>` : ''}
${draft && (C.maySignOff(u) || v.written_by === u.id) ? form(ctx, `${here}/withdraw`, here, () => '', { cls: 'inline', button: 'Withdraw the draft' }) : ''}
<div class="compare"><section><h2>${v.status === 'draft' ? 'The draft' : 'This version'}</h2>${plan(v.body_md)}</section>${earlier ? html`<section><h2>Beside version ${earlier.version_no}</h2>${compare(earlier.body_md, v.body_md)}</section>` : ''}</div>
<p>${link(`/care/plans/${v.care_plan_id}`, 'Every version')}</p>` });
  }

  function assessments(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id, { info: 'care' }); const here = `/care/residents/${id}/assessments`;
    const rows = all('SELECT a.*, u.display_name, (SELECT c.id FROM assessments c WHERE c.corrects = a.id) corrected_by FROM assessments a JOIN users u ON u.id = a.assessed_by WHERE a.resident_id = ? ORDER BY a.assessed_at DESC, a.id DESC', id);
    const tools = options(care.assessment_tools).filter(([k]) => k !== 'pre_admission');
    return render(ctx, { title: 'Assessments', nav: '/care', body: html`${who(ctx, r, 'Assessments')}
${writes(u, r) ? html`<section>${fold('Record an assessment', form(ctx, here, here, (v) => html`<div class="inline"><label>Which ${select('tool', tools, v.tool, { blank: 'Choose' })}</label><label>Score <input name="score" inputmode="numeric" size="4" value="${v.score ?? ''}"></label><label>Risk or result <input name="band" value="${v.band ?? ''}" placeholder="low, medium, high"></label></div>
<label>Notes ${textarea('summary', v.summary, 3, false)}</label><label>Do it again by <input type="date" name="review_due" value="${v.review_due ?? ''}"></label>${when(v)}<p class="muted">Use the home's own form to work out the score. Paul keeps the score and the result.</p>`), !!ctx.typed)}</section>` : ''}
${tools.concat([['pre_admission', care.assessment_tools.pre_admission]]).filter(([k]) => rows.some((a) => a.tool === k)).map(([k, l]) => html`<section><h2>${l}</h2>${table(['When', 'Result', 'Notes', 'By', ''], rows.filter((a) => a.tool === k).map((a) => [f.date(a.assessed_at), a.corrected_by ? html`<s>${scoreOf(a)}</s>` : k === 'pre_admission' ? link(`/care/admissions/${a.work_item_id}`, 'Read it') : scoreOf(a), html`${summaryOf(a)}${a.corrects ? html` <span class="muted">Corrected: ${a.correction_reason}</span>` : ''}`, a.display_name,
  a.corrected_by || k === 'pre_admission' || !writes(u, r) ? '' : fold('Correct', form(ctx, `/care/assessments/${a.id}/correct`, here, () => html`<label>Score <input name="score" size="4" value="${a.score ?? ''}"></label><label>Result <input name="band" value="${a.band ?? ''}"></label><label>What was wrong <input name="reason" required></label>`))]), '', { keep: true })}</section>`)}
${rows.length ? '' : html`<p class="empty">None yet.</p>`}` });
  }

  // Everything due for the residents this person sees, and the drafts waiting for a decision.
  function reviews(ctx) {
    const u = ctx.user; ui.needSee(u, 'care'); const soon = new Date(clock() + 14 * 86_400_000).toISOString().slice(0, 10); const today = f.day(clock());
    const rows = all(`SELECT d.*, p.full_name, v.unit FROM v_care_reviews_due d JOIN v_care_residents v ON v.resident_id = d.resident_id JOIN people p ON p.id = v.person_id WHERE d.client_id IN (${sees(u)}) AND d.due_on <= ? ORDER BY d.due_on, p.full_name`, soon);
    const drafts = all(`SELECT v.id, v.change_summary, v.written_at, p.area, r.client_id, r.id resident_id, n.full_name, w.display_name writer FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id JOIN residents r ON r.id = p.resident_id JOIN people n ON n.id = r.person_id JOIN users w ON w.id = v.written_by WHERE v.status = 'draft' AND r.client_id IN (${sees(u)}) ORDER BY v.written_at`);
    const go = (d) => (d.what === 'care_review' && C.maySignOff(u) ? link(`/care/residents/${d.resident_id}/review`, 'Do it') : d.source === 'plan' ? link(`/care/plans/${d.ref}`, 'Open') : d.source === 'assessment' ? link(`/care/residents/${d.resident_id}/assessments`, 'Open') : ['dols', 'consent_review'].includes(d.what) ? link(`/care/residents/${d.resident_id}/consents`, 'Open') : link(`/care/residents/${d.resident_id}`, 'Open'));
    const list = (x) => table(['Due', 'Resident', 'What', ''], x.map((d) => [due(d.due_on), html`${link(`/care/residents/${d.resident_id}`, d.full_name)} <span class="muted">${d.unit}</span>`, d.title, go(d)]), 'Nothing.', { keep: true });
    return render(ctx, { title: 'Reviews', nav: '/care/reviews', body: html`<h1>Reviews and renewals</h1>
<section><h2>Drafts waiting to be approved</h2>${table(['Resident', 'Area', 'What changed', 'Written'], drafts.map((d) => [d.full_name, link(`/care/versions/${d.id}`, care.areas[d.area]), d.change_summary, html`${f.date(d.written_at)}, ${d.writer}`]), 'None.', { keep: true })}</section>
<section><h2>Late</h2>${list(rows.filter((d) => d.due_on < today))}</section><section><h2>In the next 14 days</h2>${list(rows.filter((d) => d.due_on >= today))}</section>` });
  }

  function review(ctx, id) {
    const u = ctx.user; const { r, last, from } = C.reviewPeriod(u, id); const here = `/care/residents/${id}/review`;
    if (!C.maySignOff(u)) throw new Refused('Only someone with sign-off rights does the review.');
    const entries = all('SELECT * FROM v_care_entries WHERE resident_id = ? AND occurred_at > ? ORDER BY occurred_at DESC, entry_id DESC', id, from);
    const plans = all('SELECT * FROM v_care_plan_current WHERE resident_id = ?', id);
    const scores = all('SELECT * FROM v_care_assessment_current WHERE resident_id = ?', id);
    const drafts = all("SELECT v.id, p.area FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND v.status = 'draft'", id);
    return render(ctx, { title: 'Review', nav: '/care/reviews', body: html`${who(ctx, r, 'Review')}
<p>${last ? `Last reviewed ${f.date(last)}.` : 'Not reviewed yet: the last month is shown.'} ${entries.length} notes since then.</p>
${drafts.length ? html`<p class="problem">Decide these drafts first: ${drafts.map((d, i) => html`${i ? ', ' : ''}${link(`/care/versions/${d.id}`, care.areas[d.area])}`)}.</p>` : ''}
<div class="compare"><section><h2>Notes since the last review</h2>${entries.map((e) => note(u, e))}${entries.length ? '' : html`<p class="empty">None.</p>`}</section>
<section><h2>The plan now</h2><p>${scores.filter((a) => a.tool !== 'pre_admission').map((a) => html`${care.assessment_tools[a.tool]}: <b>${scoreOf(a)}</b> (${f.date(a.assessed_at)})<br>`)}</p>
${options(care.areas).map(([k, l]) => { const p = plans.find((x) => x.area === k); return p ? fold(l, html`${plan(p.body_md)}<p>${link(`/care/plans/${p.care_plan_id}`, 'Change this plan')}</p>`) : ''; })}</section></div>
${C.allDrafts(u, id).map((p) => html`<p class="flash">An AI drafted ${p.action_type === 'care.review_summary' ? 'this review' : 'a change'} for you ${f.when(p.created_at)}. ${link(`/proposals/${p.id}`, 'Read it beside its sources')}</p>`)}
${living(r) ? html`<section><h2>Finish the review</h2>${form(ctx, here, here, (v) => html`<label>What the review found ${textarea('summary', v.summary, 4)}</label><label class="check"><input type="checkbox" name="read"> I have read the notes and the plans. The plans are right as they now stand.</label>`, { button: 'Finish' })}<p class="muted">The next review date is set from today.</p></section>` : ''}` });
  }

  function consents(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id, { info: 'consents' }); const here = `/care/residents/${id}/consents`;
    const can = canWrite(u, r, 'consents');
    const now = new Map(all('SELECT * FROM v_care_consent_current WHERE resident_id = ?', id).map((c) => [c.subject, c]));
    const auth = all('SELECT a.*, p.full_name FROM resident_authorities a JOIN people p ON p.id = a.person_id WHERE a.resident_id = ? ORDER BY a.to_date IS NOT NULL, p.full_name, a.kind', id);
    const health = auth.filter((a) => !a.to_date && ['lpa_health', 'deputy_health'].includes(a.kind));
    const contacts = all('SELECT k.id, p.full_name, k.role_title FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL AND k.person_id <> ?', r.client_id, r.person_id);
    const dols = all("SELECT * FROM checks WHERE client_id = ? AND kind IN ('dols', 'dols_application', 'dols_refused') ORDER BY done_at DESC", r.client_id);
    const files = can ? all("SELECT id, rel_path FROM files WHERE client_id = ? AND status = 'present' ORDER BY first_seen_at DESC LIMIT 40", r.client_id) : [];
    const basis = { resident: r.full_name, best_interests: 'Best interests decision' };
    const history = all('SELECT * FROM care_consents WHERE resident_id = ? ORDER BY decided_at DESC, id DESC', id).filter((c) => now.get(c.subject)?.id !== c.id);
    return render(ctx, { title: 'Consents', nav: '/care', body: html`${who(ctx, r, 'Consents and who may decide')}
<section><h2>Consents</h2>${table(['For', 'Decision', 'Decided by', 'When'], options(care.consents).map(([k, l]) => { const c = now.get(k); return [l, c ? badge(c.decision, c.decision === 'given' ? '' : 'late') : html`<span class="muted">not asked</span>`, c ? html`${basis[c.basis] ?? `${c.decided_by_name}, ${care.authorities[c.authority_kind]?.toLowerCase()}`}${c.note ? html`<br><span class="muted">${c.note}</span>` : ''}` : '', c ? f.date(c.decided_at) : '']; }), '', { keep: true })}
${can ? fold('Record a decision', form(ctx, here, here, (v) => html`<label>For ${select('subject', options(care.consents), v.subject, { blank: 'Choose' })}</label><label>Decision ${select('decision', [['given', 'Yes'], ['refused', 'No'], ['withdrawn', 'Withdrawn: it was yes before']], v.decision, { blank: 'Choose' })}</label>
<label>Who decided ${select('basis', [['resident', r.full_name], ...(health.length ? [['attorney_or_deputy', 'The attorney or deputy for health and welfare']] : []), ['best_interests', 'Nobody could: a best interests decision']], v.basis, { blank: 'Choose' })}</label>
${health.length ? html`<label>Which attorney or deputy ${select('authority_id', health.map((a) => [a.id, `${a.full_name}${a.evidence_check_id ? '' : ' (document not seen)'}`]), v.authority_id, { blank: 'Not used' })}</label>` : ''}<label>Note. For a best interests decision: who was asked, and why ${textarea('note', v.note, 2, false)}</label>${when(v)}`)) : ''}
${history.length ? fold('Earlier decisions', table(['For', 'Decision', 'When'], history.map((c) => [care.consents[c.subject], c.decision, f.date(c.decided_at)]), '', { keep: true })) : ''}</section>
<section><h2>Who may decide</h2><p class="muted">"Told" means someone said so. "Seen" means the home has looked at the document.</p>
${table(['Person', 'Authority', 'Document', ''], auth.map((a) => [a.full_name, html`${care.authorities[a.kind]}${a.to_date ? html` ${badge(`ended ${day(a.to_date)}`, 'closed')}` : ''}`, a.kind === 'next_of_kin' ? html`<span class="muted">none: gives no power to decide</span>` : a.evidence_check_id ? badge('seen') : badge('told only', 'late'),
  can && !a.to_date ? html`${a.kind !== 'next_of_kin' && !a.evidence_check_id ? fold('I have seen it', form(ctx, `/care/authorities/${a.id}/seen`, here, () => html`<label>What you saw <input name="what" required placeholder="stamped on every page"></label><label>Copy in the folder ${select('file_id', files.map((x) => [x.id, x.rel_path.split('/').slice(2).join('/')]), null, { blank: 'No copy kept' })}</label><label class="check"><input type="checkbox" name="seen"> I have looked at the document</label>`, { version: a.version })) : ''}${fold('Ended', form(ctx, `/care/authorities/${a.id}/end`, here, () => '', { version: a.version, button: 'It has ended' }))}` : '']), 'Nobody recorded.', { keep: true })}
${can ? fold('Add someone', contacts.length ? form(ctx, `${here}/authority`, here, (v) => html`<label>Who ${select('contact_id', contacts.map((k) => [k.id, `${k.full_name}, ${k.role_title}`]), v.contact_id)}</label><label>Authority ${select('kind', options(care.authorities), v.kind, { blank: 'Choose' })}</label><label>From <input type="date" name="from_date" value="${v.from_date ?? ''}"></label>`, { button: 'Add' }) : html`<p class="empty">Add the person under family first.</p>`) : ''}</section>
<section><h2>Deprivation of liberty (DoLS)</h2>${table(['What', 'When', 'Runs out', 'Note'], dols.map((d) => [{ dols: 'Authorised by the local authority', dols_refused: 'Not authorised by the local authority' }[d.kind] ?? 'Applied for', f.date(d.done_at), d.expires_at ? due(f.day(Date.parse(d.expires_at))) : '', JSON.parse(d.details_json).note ?? '']), 'None recorded.', { keep: true })}
${can ? fold('Record', form(ctx, `${here}/dols`, here, (v) => html`<label>What ${select('step', [['applied', 'We applied'], ['authorised', 'The local authority authorised it'], ['refused', 'The local authority did not authorise it']], v.step, { blank: 'Choose' })}</label><label>If authorised, until <input type="date" name="expires_on" value="${v.expires_on ?? ''}"></label><label>Note, such as conditions <input name="note" value="${v.note ?? ''}"></label>${when(v)}`)) : ''}</section>
${can && living(r) ? html`<section><h2>Yearly look at consents</h2>${form(ctx, `${here}/review`, here, (v) => html`<label>What it found <input name="summary" required value="${v.summary ?? ''}"></label>`, { cls: 'inline', button: 'Done today' })}</section>` : ''}` });
  }

  return {
    get: [['/care/residents/:id/plan', planPage], ['/care/plans/:id', areaPage], ['/care/versions/:id', versionPage], ['/care/residents/:id/assessments', assessments], ['/care/reviews', reviews], ['/care/residents/:id/review', review], ['/care/residents/:id/consents', consents]],
    post: [
      ['/care/residents/:id/plan/write', (u, g, id) => `/care/versions/${C.writePlan(u, id, g)}`, 'Saved.'],
      ['/care/versions/:id/approve', (u, g, id) => C.approvePlan(u, id, g), 'Approved. It is the plan in force now.'],
      ['/care/versions/:id/withdraw', (u, g, id) => C.withdrawPlan(u, id), 'Withdrawn.'],
      ['/care/residents/:id/assessments', (u, g, id) => { C.assess(u, id, g); }, 'Saved.'],
      ['/care/assessments/:id/correct', (u, g, id) => { C.correctAssessment(u, id, g); }, 'Corrected. Both are kept.'],
      ['/care/residents/:id/review', (u, g, id) => { C.review(u, id, g); return `/care/residents/${id}`; }, 'Review finished. The next one has a date.'],
      ['/care/residents/:id/consents', (u, g, id) => { C.recordConsent(u, id, g); }, 'Recorded.'],
      ['/care/residents/:id/consents/authority', (u, g, id) => { C.addAuthority(u, id, g); }, 'Added. The document still has to be seen.'],
      ['/care/authorities/:id/seen', (u, g, id) => C.authoritySeen(u, id, g), 'Recorded as seen.'],
      ['/care/authorities/:id/end', (u, g, id) => C.endAuthority(u, id, g), 'Ended.'],
      ['/care/residents/:id/consents/dols', (u, g, id) => { C.recordDols(u, id, g); }, 'Recorded.'],
      ['/care/residents/:id/consents/review', (u, g, id) => { C.consentReview(u, id, g); }, 'Recorded.'],
    ],
  };
}
