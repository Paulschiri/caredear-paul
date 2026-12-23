// SPDX-License-Identifier: AGPL-3.0-or-later
// Admissions from the first call to moving in, resident agreements, and signing on paper.

const STAGE = { enquiry: 'Enquiry', show_round: 'Visit', assessment: 'To assess', decision: 'To decide', pack: 'Pack', signed: 'Signed', moved_in: 'Moved in' };

export function admissionScreens(ui, { family }) {
  const { html, table, link, f, render, C, one, all, form, fold, area: textarea, when, plan, badge, day, who, select, options, clock, NotFound, Refused, sees, editable, checkFolders, signing } = ui;
  const care = C.care;
  const fundings = ui.pack.pipelines.admissions.details_schema.properties.funding.enum; const sources = ui.pack.pipelines.admissions.details_schema.properties.source.enum;
  const money = (u, minor) => (u.maySee('agreements') && minor ? `${f.money(minor)} a week` : '');
  const short = (p) => p.split('/').slice(2).join('/');
  const office = (u, w) => u.mayChange('admissions') && editable(u, w.client_id) && !w.closed_at;
  const nurse = (u, w) => C.maySignOff(u) && editable(u, w.client_id) && !w.closed_at;
  const emptyRooms = (keep) => all('SELECT * FROM v_care_rooms WHERE NOT out_of_use AND unit_team_id IS NOT NULL AND (resident_id IS NULL OR room_asset_id = ?) ORDER BY unit, room_asset_id', keep ?? '').filter((a) => !a.resident_id).map((a) => [a.room_asset_id, `${a.room}, ${a.unit}`]);
  const usual = (v, w, d, r) => html`<div class="inline"><label>How they found us ${select('source', sources.map((s) => [s, s]), v.source ?? d.source, { blank: 'Not known' })}</label><label>Kind of stay ${select('stay_kind', [['permanent', 'Permanent'], ['respite', 'Respite'], ['trial', 'Trial']], v.stay_kind ?? d.stay_kind, { blank: 'Not known' })}</label><label>Hoping to move in <input type="date" name="planned_for" value="${v.planned_for ?? (w?.due_at ? f.day(Date.parse(w.due_at)) : '')}"></label></div>
<div class="inline"><label>Who pays ${select('funding', fundings.map((x) => [x, x]), v.funding ?? d.funding, { blank: 'Not asked yet' })}</label><label class="check"><input type="checkbox" name="nursing_contribution" ${d.nursing_contribution ? 'checked' : ''}> NHS pays towards nursing</label><label>Weekly fee, £ <input name="weekly_fee" inputmode="decimal" size="8" value="${v.weekly_fee ?? (w?.value_minor ? w.value_minor / 100 : '')}"></label>${r ? html`<label>Room ${select('room_asset_id', [...(d.room_asset_id && !emptyRooms().some(([id]) => id === d.room_asset_id) ? [[d.room_asset_id, 'The room chosen before (taken now)']] : []), ...emptyRooms()], v.room_asset_id ?? d.room_asset_id, { blank: 'Not chosen' })}</label>` : ''}</div>
<label>Why now, and what help they need ${textarea('need', v.need ?? d.need, 3, false)}</label>`;

  function board(ctx) {
    const u = ctx.user; ui.needSee(u, 'admissions');
    const rows = all(`SELECT a.*, w.created_at rung FROM v_care_admissions a JOIN work_items w ON w.id = a.admission_id WHERE a.client_id IN (${sees(u)}) ORDER BY a.planned_for IS NULL, a.planned_for, a.full_name`);
    const open = rows.filter((a) => !a.closed_at); const done = rows.filter((a) => a.closed_at).sort((a, b) => b.closed_at.localeCompare(a.closed_at));
    const gaps = new Map(all('SELECT admission_id, count(*) n FROM v_care_missing_documents GROUP BY 1').map((x) => [x.admission_id, x.n]));
    const rooms = one('SELECT count(*) n, sum(resident_id IS NULL AND NOT out_of_use) free FROM v_care_rooms');
    return render(ctx, { title: 'Admissions', nav: '/care/admissions', body: html`<h1>Admissions</h1><p>${rooms.free ?? 0} of ${rooms.n} rooms are empty. ${u.mayChange('admissions') ? html`<a class="button" href="/care/admissions/new">New enquiry</a>` : ''} ${C.fixedReports(u).some((x) => x.key === 'beds') ? link('/care/reports/home/beds', 'Beds for the monthly return') : ''}</p>
<div class="board">${Object.entries(STAGE).filter(([k]) => k !== 'moved_in').map(([k, l]) => { const x = open.filter((a) => a.stage === k); return html`<div class="col"><h3>${l} · ${x.length}</h3>${x.map((a) => html`<a class="card" href="/care/admissions/${a.admission_id}"><b>${a.full_name}</b><br><span class="muted">${a.planned_for ? `${f.date(a.planned_for)}` : 'No day yet'}${a.room ? ` · ${a.room}` : ''}</span>${gaps.get(a.admission_id) && ['pack', 'signed'].includes(a.stage) ? html`<br>${badge(`${gaps.get(a.admission_id)} papers missing`, 'late')}` : ''}${a.stage === 'decision' && a.needs_decision === 'fail' ? html`<br>${badge('cannot meet the need', 'late')}` : ''}</a>`)}</div>`; })}</div>
<section><h2>Finished</h2>${table(['Person', 'How it ended', 'When'], done.slice(0, 30).map((a) => [link(`/care/admissions/${a.admission_id}`, a.full_name), a.outcome === 'won' ? 'Moved in' : html`${a.outcome === 'cancelled' ? 'We said no' : 'They chose not to'}. <span class="muted">${a.lost_reason}</span>`, f.date(a.closed_at)]), 'None yet.', { keep: true })}</section>` });
  }

  function enquiry(ctx) {
    const u = ctx.user; if (!u.mayChange('admissions')) throw new NotFound();
    const here = '/care/admissions/new'; const back = all(`SELECT v.resident_id, v.full_name FROM v_care_residents v WHERE v.status = 'discharged' AND v.client_id IN (${sees(u)}) ORDER BY 2`);
    return render(ctx, { title: 'New enquiry', nav: '/care/admissions', body: html`<p class="crumbs">${link('/care/admissions', 'Admissions')} ›</p><h1>New enquiry</h1><section>${form(ctx, here, here, (v) => html`<label>Who it is for <input name="name" value="${v.name ?? ''}" ${back.length ? '' : 'required'}></label>
${back.length ? html`<label>Or someone who lived here before ${select('resident_id', back.map((r) => [r.resident_id, r.full_name]), v.resident_id, { blank: 'No' })}</label>` : ''}<div class="inline"><label>Likes to be called <input name="preferred_name" value="${v.preferred_name ?? ''}"></label><label>Date of birth <input type="date" name="date_of_birth" value="${v.date_of_birth ?? ''}"></label></div>
<fieldset><legend>Who got in touch</legend><div class="inline"><label>Name <input name="contact_name" value="${v.contact_name ?? ''}"></label><label>Who they are <input name="contact_relation" placeholder="daughter, social worker" value="${v.contact_relation ?? ''}"></label><label>Phone <input name="contact_phone" value="${v.contact_phone ?? ''}"></label><label>Email <input type="email" name="contact_email" value="${v.contact_email ?? ''}"></label></div></fieldset>
${usual(v, null, {}, null)}`, { button: 'Save the enquiry' })}</section>` });
  }

  function admission(ctx, id) {
    const u = ctx.user; const { w, r, d } = C.admission(u, id); const here = `/care/admissions/${id}`;
    const ready = C.readiness(w, r); const asm = C.preAssessment(r, w); const dec = C.decision(w); const missing = C.missing(w); const plans = C.plansReady(r); const agreement = C.agreementOf(w); const signed = C.signedFor(agreement);
    const isOffice = office(u, w); const isNurse = nurse(u, w); const stage = C.STAGES.indexOf(w.stage);
    const inPapers = new Map(all("SELECT k.details_json ->> 'document' doc, k.done_at, k.details_json ->> 'note' note, k.evidence_file_id, u.display_name FROM checks k LEFT JOIN users u ON u.id = k.done_by WHERE k.work_item_id = ? AND k.kind = 'admission_document'", id).map((x) => [x.doc, x]));
    const files = u.maySee('admissions') ? all("SELECT id, rel_path, source FROM files WHERE client_id = ? AND status = 'present' ORDER BY rel_path", w.client_id).filter((x) => u.maySee('agreements') || !/\/agreements\//.test(x.rel_path)) : [];
    const answers = asm ? JSON.parse(asm.answers_json) : null; const decided = dec ? JSON.parse(dec.details_json) : null;
    const people = family(r);
    const open = !w.closed_at; const waits = [...ready.must, ...ready.should];
    const signers = u.maySee('agreements') ? C.signers(r) : [];
    return render(ctx, { title: `Admission: ${r.full_name}`, nav: '/care/admissions', body: html`<p class="crumbs">${link('/care/admissions', 'Admissions')} ›</p>
<h1>${r.full_name}</h1><p class="row">${ui.age(r.date_of_birth) != null ? html`<span>${ui.age(r.date_of_birth)} years old</span>` : ''}<span>${w.due_at ? `Hoping for ${f.date(w.due_at)}` : 'No day chosen'}</span>${d.room_asset_id ? html`<span>${one('SELECT label FROM assets WHERE id = ?', d.room_asset_id)?.label}</span>` : ''}<span>${money(u, w.value_minor)}</span>${link(`/care/residents/${r.id}`, 'Open the record')}</p>
${r.allergies && u.maySee('care') ? html`<p class="${/^no known/i.test(r.allergies) ? 'muted' : 'problem'}">Allergies: ${r.allergies}</p>` : ''}
<ol class="stages">${Object.entries(STAGE).map(([k, l], i) => html`<li class="${i < stage || (w.outcome === 'won' && i === stage) ? 'past' : i === stage && open ? 'now' : ''}">${l}</li>`)}</ol>
${w.closed_at ? html`<p class="${w.outcome === 'won' ? 'flash' : 'problem'}">${w.outcome === 'won' ? `Moved in. Finished ${f.date(w.closed_at)}.${d.moved_in_without ? ` Went ahead without: ${d.moved_in_without}` : ''}` : `${w.outcome === 'cancelled' ? 'The home said no' : 'They chose not to come'}: ${w.lost_reason}`}</p>` : ''}
${isOffice && w.stage === 'enquiry' ? form(ctx, `${here}/stage`, here, () => html`<input type="hidden" name="stage" value="show_round">`, { name: 'visit', cls: 'inline', button: 'A visit is booked' }) : ''}
${isOffice && ['enquiry', 'show_round'].includes(w.stage) ? form(ctx, `${here}/stage`, here, () => html`<input type="hidden" name="stage" value="assessment">`, { name: 'assess', cls: 'inline', button: 'Ask a nurse to assess' }) : ''}
${open && stage >= 4 ? html`<section><h2>Before moving in</h2>${waits.length ? html`<ul>${ready.must.map((x) => html`<li><b>${x}</b></li>`)}${ready.should.map((x) => html`<li>${x}</li>`)}</ul><p class="muted">What is in bold must be done. The rest can be put aside with a written reason.</p>` : html`<p class="flash">Everything is ready.</p>`}</section>` : ''}
<div class="grid"><div>
<section><h2>The enquiry</h2><dl class="facts"><dt>Rang</dt><dd>${f.date(w.created_at)}${d.source ? `, through ${d.source}` : ''}</dd><dt>Who pays</dt><dd>${d.funding ?? 'Not asked yet'}</dd><dt>Kind of stay</dt><dd>${d.stay_kind ?? 'Not known'}</dd><dt>Why</dt><dd>${d.need ?? ''}</dd></dl>
${people.length ? table(['Family and others', 'Who', 'Phone'], people.map((k) => [k.full_name, k.role_title, k.phone ?? '']), '', { keep: true }) : ''}
${isOffice ? fold('Change these', form(ctx, `${here}/edit`, here, (v) => usual(v, w, d, r), { version: w.version })) : ''}</section>
<section><h2>The nurse's assessment</h2>${asm ? html`<p>${f.date(asm.assessed_at)}, ${asm.display_name}${answers.place ? `, at ${answers.place}` : ''}${answers.with ? `, with ${answers.with}` : ''}.</p>${u.maySee('care') ? fold('Read it', html`${options(care.areas).filter(([k]) => answers.areas[k]).map(([k, l]) => html`<p><b>${l}.</b> ${answers.areas[k]}</p>`)}`, isNurse && !dec) : ''}` : html`<p class="empty">Not done yet.</p>`}
${isNurse && stage < 5 ? html`<p><a class="button" href="${here}/assess">${asm ? 'Change the assessment' : 'Write the assessment'}</a></p>` : ''}
${dec ? html`<p class="${dec.result === 'pass' ? 'flash' : 'problem'}">${dec.result === 'pass' ? 'The home can meet the need.' : 'The home cannot meet the need.'} ${dec.display_name}, ${f.date(dec.done_at)}.</p>${u.maySee('care') ? html`<p>${decided.note}${decided.conditions ? html`<br><b>On condition that:</b> ${decided.conditions}` : ''}</p>` : ''}` : ''}
${isNurse && asm && stage < 5 ? fold(dec ? 'Decide again' : 'Can the home meet the need?', form(ctx, `${here}/decide`, here, (v) => html`<label>Decision ${select('can_meet', [['yes', 'Yes, we can meet the need'], ['no', 'No, we cannot']], v.can_meet, { blank: 'Choose' })}</label><label>Why ${textarea('note', v.note, 2)}</label><label>On condition that <input name="conditions" value="${v.conditions ?? ''}"></label>`, { button: 'Record my decision' }), !dec) : ''}
${dec?.result === 'pass' ? html`<p>${plans.have.length} first care plans approved.${plans.missing.length ? ` Still to write: ${plans.missing.map((k) => care.areas[k].toLowerCase()).join(', ')}.` : ''} ${isNurse ? html`<a class="button" href="${here}/plans">Write the first care plans</a>` : ''}</p>` : ''}</section>
</div><div>
<section><h2>Papers</h2>${table(['Paper', '', ''], options(care.documents).filter(([k]) => d.documents_needed.includes(k) || d.not_needed?.[k]).map(([k, x]) => { const got = inPapers.get(k); return [x.title, got && !missing.includes(k) ? html`${badge('in')} <span class="muted">${f.date(got.done_at)}${got.note ? `, ${got.note}` : ''}</span>` : d.not_needed?.[k] ? html`${badge('not needed', 'closed')} <span class="muted">${d.not_needed[k]}</span>` : badge('missing', x.before_moving_in ? 'late' : ''),
  !isOffice || (got && !missing.includes(k)) || d.not_needed?.[k] ? '' : html`${fold('It is in', form(ctx, `${here}/document`, here, () => html`<input type="hidden" name="document" value="${k}"><label>File ${select('file_id', files.map((x2) => [x2.id, short(x2.rel_path)]), null, { blank: 'On paper only' })}</label><label>Note <input name="note"></label>`, { name: `doc-${k}` }))}${x.before_moving_in ? '' : fold('Not needed', form(ctx, `${here}/not-needed`, here, () => html`<input type="hidden" name="document" value="${k}"><label>Why <input name="reason" required></label>`, { name: `no-${k}` }))}`]; }), '', { keep: true })}
${files.length ? html`<p class="muted">In the folder: ${files.map((x, i) => html`${i ? ', ' : ''}${x.source === 'server' && x.rel_path.endsWith('.html') ? link(`/care/documents/${x.id}`, short(x.rel_path)) : short(x.rel_path)}`)}</p>` : ''}</section>
${u.maySee('agreements') ? html`<section><h2>The pack and the agreement</h2>${agreement ? html`<p>${link(`/care/agreements/${agreement.id}`, 'The agreement')} ${badge(signed ? 'signed' : agreement.stage)}</p>` : html`<p class="empty">No pack yet.</p>`}
${isOffice && u.mayChange('agreements') && dec?.result === 'pass' && !signed && stage < 5 ? fold(agreement ? 'Make the pack again' : 'Make the pack', form(ctx, `${here}/pack`, here, (v) => html`<div class="inline"><label>Weekly fee, £ <input name="weekly_fee" inputmode="decimal" required value="${v.weekly_fee ?? (w.value_minor ? w.value_minor / 100 : '')}"></label><label>Starts <input type="date" name="start_date" required value="${v.start_date ?? (w.due_at ? f.day(Date.parse(w.due_at)) : '')}"></label></div>
<label>Who signs ${select('signer_person_id', signers.map((s) => [s.person_id, `${s.name}, ${s.capacity}${s.no ? ' (document not seen)' : ''}`]), v.signer_person_id, { blank: 'Choose' })}</label><label>Who pays ${select('funding', fundings.map((x) => [x, x]), v.funding ?? d.funding)}</label><p class="muted">Makes the agreement, a consent form, a checklist and a welcome letter from the home's own templates. Read them before they go out.</p>`, { button: 'Make the pack' }), !agreement) : ''}
${agreement && signed && w.stage === 'pack' && isOffice ? form(ctx, `${here}/stage`, here, () => html`<input type="hidden" name="stage" value="signed">`, { name: 'signed', cls: 'inline', button: 'Move on: it is signed' }) : ''}</section>` : ''}
${isOffice && u.mayChange('residents') && stage >= 4 ? html`<section><h2>Moving in</h2>${ready.must.length ? html`<p class="empty">Not yet: see "Before moving in".</p>` : form(ctx, `${here}/move-in`, here, (v) => html`<label>Room ${select('room_asset_id', emptyRooms(), v.room_asset_id ?? d.room_asset_id, { blank: 'Choose' })}</label><label>Kind of stay ${select('stay_kind', [['permanent', 'Permanent'], ['respite', 'Respite'], ['trial', 'Trial']], v.stay_kind ?? d.stay_kind)}</label>
<label>Named member of staff ${select('named_staff', all("SELECT id, display_name, role FROM users WHERE status = 'active' AND role IN ('nurse', 'senior') ORDER BY role, display_name").map((x) => [x.id, `${x.display_name}, ${x.role}`]), v.named_staff, { blank: 'Decide later' })}</label>${when(v)}${ready.should.length ? html`<label>Some things are not done. Why go ahead? ${textarea('without_reason', v.without_reason, 2, false)}</label>` : ''}<p class="muted">Gives the room, lets the unit's staff see the record, starts the agreement and sets the first review.</p>`, { version: w.version, button: 'They have moved in' })}</section>` : ''}
${isOffice ? html`<section>${fold('Not going ahead', form(ctx, `${here}/decline`, here, (v) => html`<label>Who decided ${select('whose', [['family', 'The person or their family'], ['home', 'The home']], v.whose)}</label><label>Why <input name="reason" required value="${v.reason ?? ''}"></label>`, { version: w.version, button: 'Close the admission' }))}</section>` : ''}
</div></div>` });
  }

  function assess(ctx, id) {
    const u = ctx.user; const { w, r } = C.admission(u, id); if (!nurse(u, w)) throw new Refused('A nurse writes the assessment.');
    const here = `/care/admissions/${id}/assess`; const asm = C.preAssessment(r, w); const old = asm ? JSON.parse(asm.answers_json) : { areas: {} };
    return render(ctx, { title: 'Assessment before moving in', nav: '/care/admissions', body: html`<p class="crumbs">${link('/care/admissions', 'Admissions')} › ${link(`/care/admissions/${id}`, r.full_name)} ›</p><h1>Assessment before moving in</h1><section>${form(ctx, here, here, (v) => html`<div class="inline"><label>Where <input name="place" value="${v.place ?? old.place ?? ''}"></label><label>Who was there <input name="with" value="${v.with ?? old.with ?? ''}"></label></div>${when(v)}
<label>Allergies <input name="allergies" value="${v.allergies ?? r.allergies ?? ''}" placeholder="or: No known drug allergies"></label>
${options(care.areas).map(([k, l]) => html`<label>${l}${care.first_plans.includes(k) ? '' : ' (if it applies)'} ${textarea(`area_${k}`, v[`area_${k}`] ?? old.areas[k], 3, care.first_plans.includes(k))}</label>`)}${asm ? html`<label>Why it is being changed <input name="reason" required value="${v.reason ?? ''}"></label>` : ''}<p class="muted">These words are carried into the first care plans, so they are written once.</p>`, { button: 'Save the assessment' })}</section>` });
  }
  function firstPlans(ctx, id) {
    const u = ctx.user; const { w, r } = C.admission(u, id); if (!nurse(u, w)) throw new Refused('A nurse writes the first care plans.');
    const here = `/care/admissions/${id}/plans`; const asm = C.preAssessment(r, w); const seen = asm ? JSON.parse(asm.answers_json).areas : {};
    const now = new Map(all('SELECT area, body_md FROM v_care_plan_current WHERE resident_id = ?', r.id).map((p) => [p.area, p.body_md]));
    return render(ctx, { title: 'First care plans', nav: '/care/admissions', body: html`<p class="crumbs">${link('/care/admissions', 'Admissions')} › ${link(`/care/admissions/${id}`, r.full_name)} ›</p><h1>First care plans</h1><p>Each box starts with what the assessment said. Turn it into what staff should do. Empty boxes are left out.</p><section>${form(ctx, here, here, (v) => html`${options(care.areas).map(([k, l]) => html`<label>${l} ${now.has(k) ? badge('approved') : care.first_plans.includes(k) ? badge('needed', 'late') : ''} ${textarea(`plan_${k}`, v[`plan_${k}`] ?? now.get(k) ?? seen[k], 4, false)}</label>`)}<label class="check"><input type="checkbox" name="read" required> I have read every plan here and approve them in my name.</label>`, { button: 'Approve these plans' })}</section>` });
  }

  // ---------- agreements ----------
  function agreements(ctx) {
    const u = ctx.user; ui.needSee(u, 'agreements');
    const rows = all(`SELECT w.id, w.stage, w.value_minor, w.closed_at, w.details_json ->> 'funding' funding, w.details_json ->> 'start_date' start, v.full_name, v.room FROM work_items w JOIN v_care_residents v ON v.client_id = w.client_id WHERE w.pipeline = 'agreements' AND w.client_id IN (${sees(u)}) ORDER BY v.full_name, w.created_at DESC`);
    const open = rows.filter((a) => !a.closed_at); const force = open.filter((a) => a.stage === 'in_force');
    const list = (x) => table(['Resident', 'Weekly fee', 'Who pays', 'Since'], x.map((a) => [html`${link(`/care/agreements/${a.id}`, a.full_name)} <span class="muted">${a.room ?? ''}</span>`, f.money(a.value_minor), a.funding, day(a.start)]), 'None.', { keep: true });
    return render(ctx, { title: 'Agreements', nav: '/care/agreements', body: html`<h1>Agreements</h1><p>${force.length} in force, ${f.money(force.reduce((n, a) => n + a.value_minor, 0))} a week in all.</p>
<section><h2>Waiting to be signed</h2>${list(open.filter((a) => a.stage !== 'in_force'))}</section><section><h2>In force</h2>${list(force)}</section>${rows.some((a) => a.closed_at) ? fold('Ended', list(rows.filter((a) => a.closed_at))) : ''}` });
  }
  function agreement(ctx, id) {
    const u = ctx.user; const { a, r, d } = C.agreement(u, id); const here = `/care/agreements/${id}`;
    const can = u.mayChange('agreements') && editable(u, a.client_id); const signed = C.signedFor(a);
    const requests = all('SELECT s.*, p.full_name, x.rel_path, x.source, y.rel_path signed_path FROM signature_requests s JOIN people p ON p.id = s.signer_person_id JOIN files x ON x.id = s.file_id LEFT JOIN files y ON y.id = s.signed_file_id WHERE s.work_item_id = ? ORDER BY s.created_at DESC', id);
    const waiting = requests.find((s) => s.status === 'waiting'); const folder = one('SELECT folder_name FROM clients WHERE id = ?', a.client_id).folder_name;
    const scans = waiting ? all("SELECT id, rel_path, first_seen_at FROM files WHERE client_id = ? AND status = 'present' AND source = 'staff_drop' ORDER BY first_seen_at DESC LIMIT 30", a.client_id) : [];
    const pdfs = can && signing?.ready ? scans.filter((x) => /\.pdf$/i.test(x.rel_path)) : [];
    const signers = C.signers(r); const chooseSigner = html`<label>Who signs ${select('signer_person_id', signers.map((s) => [s.person_id, `${s.name}, ${s.capacity}${s.no ? ' (document not seen)' : ''}`]), null, { blank: 'Choose' })}</label>`;
    const next = one("SELECT id FROM work_items WHERE pipeline = 'agreements' AND details_json ->> 'replaces_id' = ? AND (closed_at IS NULL OR outcome = 'resolved')", id);
    return render(ctx, { title: `Agreement: ${r.full_name}`, nav: '/care/agreements', body: html`<p class="crumbs">${link('/care/agreements', 'Agreements')} › ${link(`/care/residents/${r.id}`, r.full_name)} ›</p><h1>${f.money(a.value_minor)} a week ${badge(a.stage.replace('_', ' '), a.closed_at ? 'closed' : '')}</h1>
<dl class="facts"><dt>Resident</dt><dd>${r.full_name}${r.room ? `, ${r.room}` : ''}</dd><dt>Who pays</dt><dd>${d.funding ?? ''}${d.nursing_contribution ? ', and the NHS pays towards nursing' : ''}</dd><dt>Starts</dt><dd>${day(d.start_date)}</dd>${d.end_date ? html`<dt>Ends</dt><dd>${day(d.end_date)}</dd>` : ''}${d.reason ? html`<dt>Reason</dt><dd>${d.reason}</dd>` : ''}${d.replaces_id ? html`<dt>Replaces</dt><dd>${link(`/care/agreements/${d.replaces_id}`, 'the agreement before')}</dd>` : ''}${next ? html`<dt>Replaced by</dt><dd>${link(`/care/agreements/${next.id}`, 'a newer agreement')}</dd>` : ''}</dl>
<section><h2>Signing</h2>${requests.length ? table(['Document', 'Signer', '', 'When'], requests.map((s) => [s.source === 'server' && s.rel_path.endsWith('.html') ? link(`/care/documents/${s.file_id}`, s.title) : s.title, html`${s.full_name}, ${s.signer_capacity}`, html`${badge(s.status, s.status === 'signed' ? '' : 'closed')}${s.method === 'service' ? ' by the signing service' : ''}${s.method === 'service' && s.status === 'waiting' && signing?.note ? html`<br><span class="muted">${signing.note}</span>` : ''}`, s.signed_on ? day(s.signed_on) : f.date(s.closed_at ?? s.created_at)]), '', { keep: true }) : html`<p class="muted">Signed on paper before Paul. The paper is in the home's files.</p>`}
${waiting && waiting.method === 'paper' && can ? html`<h3>Signed on paper</h3><ol><li>${link(`/care/documents/${waiting.file_id}`, 'Open the document')}, print it and have ${waiting.full_name} sign it.</li><li>Scan it into <code>clients/${folder}/agreements</code>. ${form(ctx, `${here}/check`, here, () => '', { cls: 'inline', button: 'Check the folder now' })}</li><li>Choose the scan and confirm.</li></ol>
${scans.length ? form(ctx, `/care/signatures/${waiting.id}/confirm`, here, () => html`<label>The scan ${select('signed_file_id', scans.map((x) => [x.id, `${short(x.rel_path)} (found ${f.date(x.first_seen_at)})`]))}</label><label>Date signed <input type="date" name="signed_on" value="${f.day(clock())}" required></label><label class="check"><input type="checkbox" name="checked"> I have opened the scan. It is this document, signed by ${waiting.full_name}.</label>`, { version: waiting.version, button: 'Confirm it is signed' }) : html`<p class="muted">No scan in the folder yet.</p>`}` : ''}
${can && signing?.ready && !signed && !a.closed_at ? fold('Send to the signing service', pdfs.length ? form(ctx, `${here}/service`, here, () => html`<label>The PDF ${select('file_id', pdfs.map((x) => [x.id, short(x.rel_path)]))}</label>${chooseSigner}<p class="muted">They get an email from the signing service. A paper request that is waiting is cancelled.</p>`, { button: 'Send' }) : html`<p class="muted">Open the document, print it to PDF, save it in <code>clients/${folder}/agreements</code>, then check the folder.</p>${form(ctx, `${here}/check`, here, () => '', { name: 'check2', cls: 'inline', button: 'Check the folder now' })}`) : ''}
${waiting && can ? fold('It will not be signed', form(ctx, `/care/signatures/${waiting.id}/close`, here, () => html`<label>Because ${select('status', [['cancelled', 'We cancelled it'], ['declined', 'They said no']])}</label><label>Reason <input name="close_note" required></label>`, { version: waiting.version, button: 'Close the request' })) : ''}</section>
${can && a.stage === 'signing' && signed && ['resident', 'in_hospital'].includes(r.status) ? html`<section><h2>It is signed</h2>${form(ctx, `${here}/start`, here, () => '', { version: a.version, button: 'Put it in force' })}</section>` : ''}
${can && a.stage === 'in_force' ? html`<section>${next ? html`<p>${link(`/care/agreements/${next.id}`, 'A change is waiting to be signed')}.</p>` : fold('Change the fee', form(ctx, `${here}/fee`, here, (v) => html`<div class="inline"><label>New weekly fee, £ <input name="weekly_fee" inputmode="decimal" required value="${v.weekly_fee ?? ''}"></label><label>From <input type="date" name="start_date" required value="${v.start_date ?? ''}"></label></div><label>Reason, as the family will read it <input name="reason" required value="${v.reason ?? ''}"></label>${chooseSigner}`, { button: 'Make the letter' }))}
${fold('End the agreement', form(ctx, `${here}/end`, here, () => html`<label>Last day <input type="date" name="end_date" required></label><label>Reason <input name="reason"></label>`, { version: a.version, button: 'End it' }))}</section>` : ''}` });
  }

  // A document Paul made, for reading and printing. Papers about money need the agreements right.
  function document(ctx, id) {
    const file = one('SELECT * FROM files WHERE id = ?', id); if (!file?.client_id) throw new NotFound();
    ui.needSee(ctx.user, /\/agreements\//.test(file.rel_path) ? 'agreements' : 'admissions'); C.access.client(ctx.user, file.client_id);
    if (file.source !== 'server' || !file.rel_path.endsWith('.html')) throw new Refused('Open this one from the folder.');
    return C.fileBytes(file).toString('utf8');
  }

  return {
    get: [['/care/admissions', board], ['/care/admissions/new', enquiry], ['/care/admissions/:id', admission], ['/care/admissions/:id/assess', assess], ['/care/admissions/:id/plans', firstPlans], ['/care/agreements', agreements], ['/care/agreements/:id', agreement], ['/care/documents/:id', document]],
    post: [
      ['/care/admissions/new', (u, g) => `/care/admissions/${C.enquiry(u, g)}`, 'Saved.'],
      ['/care/admissions/:id/edit', (u, g, id) => C.updateAdmission(u, id, g), 'Saved.'],
      ['/care/admissions/:id/stage', (u, g, id) => C.advance(u, id, g), 'Moved on.'],
      ['/care/admissions/:id/assess', (u, g, id) => { C.assessNeed(u, id, g); return `/care/admissions/${id}`; }, 'Assessment saved.'],
      ['/care/admissions/:id/decide', (u, g, id) => { C.decideNeed(u, id, g); }, 'Decision recorded.'],
      ['/care/admissions/:id/plans', (u, g, id) => { if (g.read !== 'on') throw new Refused('Tick to say you have read every plan.'); C.firstPlans(u, id, g); return `/care/admissions/${id}`; }, 'Plans approved.'],
      ['/care/admissions/:id/document', (u, g, id) => { C.documentIn(u, id, g); }, 'Marked as in.'],
      ['/care/admissions/:id/not-needed', (u, g, id) => C.documentNotNeeded(u, id, g), 'Taken off the list.'],
      ['/care/admissions/:id/pack', (u, g, id) => `/care/agreements/${C.preparePack(u, id, g).agreement}`, 'The pack is ready. Read it, print it and have it signed.'],
      ['/care/admissions/:id/move-in', (u, g, id) => `/care/residents/${C.moveIn(u, id, g)}`, 'Moved in.'],
      ['/care/admissions/:id/decline', (u, g, id) => { C.decline(u, id, g); return '/care/admissions'; }, 'Closed.'],
      ['/care/agreements/:id/check', async (u, g, id) => { C.agreement(u, id, { write: true }); await checkFolders(); }, 'Folder checked.'],
      ['/care/agreements/:id/service', (u, g, id) => C.sendToService(u, id, g), 'Sent to the signing service.'],
      ['/care/agreements/:id/fee', (u, g, id) => `/care/agreements/${C.changeFee(u, id, g).agreement}`, 'The letter is ready to be signed.'],
      ['/care/agreements/:id/start', (u, g, id) => C.startAgreement(u, id, g), 'In force.'],
      ['/care/agreements/:id/end', (u, g, id) => C.endAgreement(u, id, g), 'Ended.'],
      ['/care/signatures/:id/confirm', (u, g, id) => C.confirmSigned(u, id, g), 'Recorded as signed.'],
      ['/care/signatures/:id/close', (u, g, id) => C.closeSigning(u, id, g), 'Closed.'],
    ],
  };
}
