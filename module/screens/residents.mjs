// SPDX-License-Identifier: AGPL-3.0-or-later
// Residents, daily notes, family, and moves.

export function residentScreens(ui) {
  const { html, notNamed, table, link, f, render, C, one, all, form, fold, area, when, badge, day, due, who, select, clock, NotFound, editable } = ui;
  const roomOrder = (a, b) => (a.unit ?? '~').localeCompare(b.unit ?? '~') || Number(/\d+/.exec(a.room ?? '')?.[0] ?? 999) - Number(/\d+/.exec(b.room ?? '')?.[0] ?? 999) || a.full_name.localeCompare(b.full_name);
  const note = (u, e, canCorrect) => html`<div class="entry" id="${e.entry_id}"><span class="muted">${f.when(e.occurred_at)} · ${e.recorded_by_name}${e.recorded_by_role ? `, ${e.recorded_by_role}` : ''}${e.kind === 'movement' ? ' · move' : ''}${e.assisted_by ? ' · with AI help' : ''}</span>
${e.redacted_at ? html`<p class="muted">Removed under the retention rules.</p>` : e.corrected_by ? html`<p class="was"><s>${e.note_text}</s></p><p class="muted">Put right by ${link(`#${e.corrected_by}`, 'a later entry')}.</p>` : html`<p>${e.note_text}</p>`}
${e.corrects ? html`<p class="muted">Corrects ${link(`#${e.corrects}`, 'an earlier entry')}: ${e.correction_reason}</p>` : ''}
${e.kind === 'incident' ? incidentLink(u, e) : ''}${canCorrect && e.kind === 'daily_note' && !e.corrected_by && !e.redacted_at && (e.recorded_by === u.id || C.maySignOff(u) || u.seesEveryone) ? html`<p>${link(`/care/entries/${e.entry_id}/correct`, 'Correct this')}</p>` : ''}</div>`;
  const incidentLink = (u, e) => { const id = JSON.parse(e.data_json).incident_id; return C.incidents(u, 'id = ?', id).length ? html`<p>${link(`/care/incidents/${id}`, 'Open the incident')}</p>` : ''; };
  const canWrite = (u, r, info) => u.mayChange(info) && editable(u, r.client_id);
  // Finance sees who lives here and in which room, and nothing more about them.
  const personal = (u) => ['notes', 'care', 'admissions', 'consents'].some((k) => u.maySee(k));
  const entries = (id, from, to = '9999') => all('SELECT * FROM v_care_entries WHERE resident_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at DESC, entry_id DESC', id, from, to);
  const daysAgo = (n) => new Date(clock() - n * 86_400_000).toISOString();

  function list(ctx) {
    const u = ctx.user;
    const rows = C.visible(u).sort(roomOrder);
    const living = rows.filter((r) => r.status === 'resident' || r.status === 'in_hospital');
    const units = [...new Map(living.map((r) => [r.unit_team_id, r.unit])).entries()];
    const last = u.maySee('notes') ? new Map(all('SELECT resident_id, max(occurred_at) t FROM care_entries WHERE occurred_at > ? GROUP BY 1', daysAgo(7)).map((x) => [x.resident_id, x.t])) : null;
    const late = u.maySee('care') ? new Set(all("SELECT DISTINCT resident_id FROM v_care_reviews_due WHERE due_on < ?", f.day(clock())).map((x) => x.resident_id)) : new Set();
    const before = rows.filter((r) => ['discharged', 'deceased'].includes(r.status));
    return render(ctx, { title: 'Residents', nav: '/care', body: html`<h1>Residents</h1>
${u.seesEveryone && notNamed().length ? html`<p class="problem">The home has not named its ${notNamed().join(' or its ')} yet. ${link('/care/safety', 'Who is responsible')}</p>` : ''}
${living.length ? '' : html`<p class="empty">Nobody here that you may see. Your manager gives access by unit.</p>`}
${units.map(([id, name]) => { const here = living.filter((r) => r.unit_team_id === id); return html`<h2>${name} · ${here.length}</h2>${u.maySee('notes') ? html`<p>${link(`/care/units/${id}`, 'What was written today')}</p>` : ''}<div class="tiles">${here.map((r) => html`<a class="tile" href="/care/residents/${r.resident_id}"><b>${r.room?.replace('Room ', '')}. ${r.full_name}</b><br>${r.status === 'in_hospital' ? badge('in hospital', 'late') : ''} ${late.has(r.resident_id) ? badge('review late', 'late') : ''} <span class="muted">${last ? (last.get(r.resident_id) ? `Last note ${f.when(last.get(r.resident_id))}` : 'No note this week') : ''}</span></a>`)}</div>`; })}
${before.length ? fold(`People who have left or died (${before.length})`, html`<ul>${before.map((r) => html`<li>${link(`/care/residents/${r.resident_id}`, r.full_name)} ${badge(r.status === 'deceased' ? 'died' : 'left', 'closed')}</li>`)}</ul>`) : ''}
<p>${link('/care/incidents/new', 'Report an incident, a worry or a complaint')}</p><p class="muted">${link('/care/safety', 'Who is responsible for safe use')}</p>` });
  }

  // Everything written about one unit in the last day, for the change of shift.
  function unit(ctx, id) {
    const u = ctx.user;
    const mine = C.visible(u).filter((r) => r.unit_team_id === id);
    if (!mine.length || !u.maySee('notes')) throw new NotFound();
    return render(ctx, { title: mine[0].unit, nav: '/care', body: html`<p class="crumbs">${link('/care', 'Residents')} ›</p><h1>${mine[0].unit}: the last 24 hours</h1>
${mine.sort(roomOrder).map((r) => { const rows = entries(r.resident_id, daysAgo(1)); return html`<section><h2>${link(`/care/residents/${r.resident_id}`, `${r.room}. ${r.full_name}`)}${r.status === 'in_hospital' ? html` ${badge('in hospital', 'late')}` : ''}</h2>${rows.length ? rows.map((e) => note(u, e)) : html`<p class="empty">Nothing written.</p>`}</section>`; })}` });
  }

  function resident(ctx, id) {
    const u = ctx.user;
    const r = C.resident(u, id);
    const here = `/care/residents/${id}`;
    const living = r.status === 'resident' || r.status === 'in_hospital';
    const admission = u.maySee('admissions') ? one("SELECT admission_id, stage FROM v_care_admissions WHERE resident_id = ? AND closed_at IS NULL", id) : null;
    const notes = u.maySee('notes') ? entries(id, daysAgo(4)).slice(0, 12) : [];
    const areas = u.maySee('care') ? all('SELECT area, care_plan_id FROM v_care_plan_current WHERE resident_id = ?', id) : [];
    const dues = u.maySee('care') ? all('SELECT * FROM v_care_reviews_due WHERE resident_id = ? ORDER BY due_on LIMIT 6', id) : [];
    const drafts = u.maySee('care') ? all("SELECT v.id, p.area FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND v.status = 'draft'", id) : [];
    const people = personal(u) ? family(r) : [];
    const agreements = u.maySee('agreements') ? all("SELECT id, stage, value_minor FROM work_items WHERE client_id = ? AND pipeline = 'agreements' ORDER BY closed_at IS NOT NULL, created_at DESC", r.client_id) : [];
    const incidents = u.maySee('incidents') ? C.incidents(u, 'resident_id = ?', id) : [];
    const consents = u.maySee('consents') ? all('SELECT subject, decision FROM v_care_consent_current WHERE resident_id = ?', id) : [];
    return render(ctx, { title: r.full_name, nav: '/care', body: html`${who(ctx, r)}
${admission ? html`<p class="flash">${link(`/care/admissions/${admission.admission_id}`, 'Open the admission')}, now at ${admission.stage.replace(/_/g, ' ')}.</p>` : ''}
<p class="row big no-print">${living && canWrite(u, r, 'notes') ? html`<a class="button" href="${here}/note">Write a note</a>` : ''}${u.maySee('care') ? html`<a class="button" href="${here}/plan">Care plan</a>` : ''}</p>
<p class="no-print">${link(`/care/incidents/new?resident=${id}`, 'Report an incident or a worry')}</p>
${drafts.length ? html`<p class="problem">${drafts.length === 1 ? 'A plan draft is' : `${drafts.length} plan drafts are`} waiting to be approved: ${drafts.map((d, i) => html`${i ? ', ' : ''}${link(`/care/versions/${d.id}`, C.care.areas[d.area])}`)}.</p>` : ''}
<div class="grid">
${u.maySee('notes') ? html`<section><h2>Notes</h2>${notes.length ? notes.map((e) => note(u, e, canWrite(u, r, 'notes'))) : html`<p class="empty">Nothing in the last four days.</p>`}<p>${link(`${here}/notes`, 'All notes')}</p></section>` : ''}
<div>
${u.maySee('care') ? html`<section><h2>Care</h2><p>${areas.length} areas in the plan. ${link(`${here}/plan`, 'Read the plan')} · ${link(`${here}/assessments`, 'Assessments')}${living && C.maySignOff(u) ? html` · ${link(`${here}/review`, 'Do the review')}` : ''}</p>${dues.length ? table(['Due', 'What'], dues.map((d) => [due(d.due_on), d.title]), '', { keep: true }) : ''}</section>` : ''}
${incidents.length ? html`<section><h2>Incidents</h2>${table(['What', 'When'], incidents.slice(0, 6).map((i) => [link(`/care/incidents/${i.id}`, `${i.number}: ${C.care.incidents.kinds[i.kind]}`), f.date(i.occurred_at)]), '', { keep: true })}</section>` : ''}
${u.maySee('consents') ? html`<section><h2>Consents</h2>${consents.filter((c) => c.decision !== 'given').map((c) => html`<p class="problem">${C.care.consents[c.subject]}: ${c.decision}</p>`)}<p>${consents.length} recorded. ${link(`${here}/consents`, 'Consents and who may decide')}</p></section>` : ''}
${personal(u) ? html`<section><h2>Family and professionals</h2>${table(['Name', 'Who', 'Phone'], people.map((k) => [html`${k.full_name}${k.next_of_kin ? html` ${badge('next of kin')}` : ''}`, k.role_title, k.phone ? html`<a href="tel:${k.phone.replace(/\s/g, '')}">${k.phone}</a>` : '']), 'Nobody listed.', { keep: true })}<p>${link(`${here}/family`, 'Calls, visits and changes')}</p></section>` : ''}
${agreements.length ? html`<section><h2>Agreement</h2>${agreements.map((a) => html`<p>${link(`/care/agreements/${a.id}`, `${f.money(a.value_minor)} a week`)} ${badge(a.stage.replace('_', ' '), a.stage === 'ended' ? 'closed' : '')}</p>`)}</section>` : ''}
<section><h2>About</h2><dl class="facts">${personal(u) ? html`<dt>Born</dt><dd>${day(r.date_of_birth) || 'not recorded'}</dd><dt>NHS number</dt><dd>${r.nhs_number ? r.nhs_number.replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3') : 'not recorded'}</dd>` : ''}<dt>Moved in</dt><dd>${r.first_moved_in ? f.date(r.first_moved_in) : 'not yet'}</dd></dl>
${canWrite(u, r, 'residents') ? html`${fold('Change these', form(ctx, `${here}/edit`, here, (v) => html`<label>Likes to be called <input name="preferred_name" value="${v.preferred_name ?? r.preferred_name}"></label><label>Date of birth <input type="date" name="date_of_birth" value="${v.date_of_birth ?? r.date_of_birth ?? ''}"></label><label>NHS number <input name="nhs_number" inputmode="numeric" value="${v.nhs_number ?? r.nhs_number ?? ''}"></label>
${u.mayChange('care') || C.maySignOff(u) ? html`<label>Allergies <input name="allergies" value="${v.allergies ?? r.allergies ?? ''}"></label><label>Resuscitation ${select('resuscitation', [['not_recorded', 'Nothing recorded'], ['attempt', 'Attempt resuscitation'], ['do_not_attempt', 'Do not attempt: there is a form']], v.resuscitation ?? r.resuscitation)}</label>` : ''}`, { version: r.version }))}
${living ? html`<p>${link(`${here}/move`, 'Room, hospital, leaving')}</p>` : ''}` : ''}</section>
</div></div>` });
  }

  function notes(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id, { info: 'notes' });
    const typedDay = ctx.query.get('to') ?? ''; const to = /^\d{4}-\d\d-\d\d$/.test(typedDay) ? typedDay : f.day(clock());
    const from = new Date(Date.parse(to) - 13 * 86_400_000).toISOString().slice(0, 10);
    const rows = entries(id, from, new Date(Date.parse(to) + 86_400_000).toISOString());
    const words = ctx.query.get('q')?.trim(); const found = words ? all("SELECT * FROM v_care_entries WHERE resident_id = ? AND instr(lower(note_text), lower(?)) > 0 ORDER BY occurred_at DESC LIMIT 100", id, words) : null;
    return render(ctx, { title: 'Notes', nav: '/care', body: html`${who(ctx, r, 'Notes')}
<form class="search no-print" method="get"><input name="q" value="${words ?? ''}" placeholder="Find words in the notes"><button>Find</button></form>
${found ? html`<p>${found.length} with "${words}". ${link(`/care/residents/${id}/notes`, 'Show all')}</p>${found.map((e) => note(u, e, canWrite(u, r, 'notes')))}` : html`<p>${day(from)} to ${day(to)} · ${link(`?to=${new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10)}`, 'Earlier')}${to < f.day(clock()) ? html` · ${link(`?to=${new Date(Math.min(clock(), Date.parse(to) + 14 * 86_400_000)).toISOString().slice(0, 10)}`, 'Later')}` : ''}</p>${rows.length ? rows.map((e) => note(u, e, canWrite(u, r, 'notes'))) : html`<p class="empty">Nothing written in these two weeks.</p>`}`}` });
  }
  function writeNote(ctx, id) {
    const r = C.resident(ctx.user, id, { info: 'notes', write: true });
    return render(ctx, { title: 'Write a note', nav: '/care', body: html`${who(ctx, r, 'Write a note')}<section class="big">${form(ctx, `/care/residents/${id}/note`, `/care/residents/${id}/note`, (v) => html`<label>What happened, and how ${r.preferred_name} was ${area('text', v.text, 6)}</label>${fold('It happened earlier', when(v), !!v.time)}`, { button: 'Save the note' })}
<p class="muted">Your name and the time go on it. A note is never changed or deleted: put it right with a correction.</p></section>` });
  }
  function correct(ctx, id) {
    const u = ctx.user; const e = one('SELECT * FROM v_care_entries WHERE entry_id = ?', id);
    if (!e) throw new NotFound();
    const r = C.resident(u, e.resident_id, { info: 'notes', write: true });
    return render(ctx, { title: 'Correct a note', nav: '/care', body: html`${who(ctx, r, 'Correct a note')}<section class="big"><p class="muted">Written ${f.when(e.occurred_at)} by ${e.recorded_by_name}. Both versions stay in the record.</p>${form(ctx, `/care/entries/${id}/correct`, `/care/entries/${id}/correct`, (v) => html`<label>The note, put right ${area('text', v.text ?? e.note_text, 6)}</label><label>What was wrong <input name="reason" required value="${v.reason ?? ''}"></label>`, { button: 'Save the correction' })}</section>` });
  }

  const family = (r) => all(`SELECT k.id, k.version, k.role_title, k.person_id, p.full_name, coalesce(k.phone, p.phone) phone, coalesce(k.email, p.email) email,
    EXISTS (SELECT 1 FROM resident_authorities a WHERE a.resident_id = ? AND a.person_id = k.person_id AND a.kind = 'next_of_kin' AND a.to_date IS NULL) next_of_kin
    FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL AND k.person_id <> ? AND p.erased_at IS NULL ORDER BY next_of_kin DESC, k.created_at, k.id`, r.id, r.client_id, r.person_id);
  function familyPage(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id); const here = `/care/residents/${id}/family`;
    if (!personal(u)) throw new NotFound();
    const people = family(r); const change = canWrite(u, r, 'residents') || canWrite(u, r, 'admissions');
    const talks = u.maySee('notes') ? all(`SELECT i.*, p.full_name, s.display_name FROM interactions i LEFT JOIN contacts k ON k.id = i.contact_id LEFT JOIN people p ON p.id = k.person_id LEFT JOIN users s ON s.id = i.recorded_by WHERE i.client_id = ? ORDER BY i.occurred_at DESC LIMIT 60`, r.client_id) : [];
    const refused = u.maySee('consents') && one("SELECT decision FROM v_care_consent_current WHERE resident_id = ? AND subject = 'sharing_with_family'", id)?.decision;
    return render(ctx, { title: 'Family and professionals', nav: '/care', body: html`${who(ctx, r, 'Family and professionals')}
${refused && refused !== 'given' ? html`<p class="problem">${r.preferred_name} has ${refused} consent to telling family about care. Do not share care news with them.</p>` : ''}
<section><h2>People</h2>${table(['Name', 'Who', 'Phone', 'Email', ''], people.map((k) => [html`${k.full_name}${k.next_of_kin ? html` ${badge('next of kin')}` : ''}`, k.role_title, k.phone ? html`<a href="tel:${k.phone.replace(/\s/g, '')}">${k.phone}</a>` : '', k.email ?? '', canWrite(u, r, 'residents') ? form(ctx, `/care/contacts/${k.id}/end`, here, () => '', { version: k.version, cls: 'inline', button: 'Remove' }) : '']), 'Nobody listed.', { keep: true })}
${change ? fold('Add someone', form(ctx, `${here}/add`, here, (v) => html`<label>Name <input name="name" required value="${v.name ?? ''}"></label><label>Who they are <input name="relation" required placeholder="daughter, friend, GP" value="${v.relation ?? ''}"></label><label>Phone <input name="phone" value="${v.phone ?? ''}"></label><label>Email <input type="email" name="email" value="${v.email ?? ''}"></label><label class="check"><input type="checkbox" name="next_of_kin"> Next of kin</label><p class="muted">Next of kin is who to ring. It gives no power to decide.</p>`, { button: 'Add' })) : ''}</section>
${u.maySee('notes') ? html`<section><h2>Calls and visits</h2>${canWrite(u, r, 'notes') ? fold('Write one down', form(ctx, `${here}/log`, here, (v) => html`<div class="inline"><label>How ${select('channel', [['call', 'Phone call'], ['visit', 'Visit'], ['meeting', 'Meeting'], ['email_in', 'Email from them'], ['letter_in', 'Letter from them']], v.channel)}</label><label>Who rang ${select('direction', [['inbound', 'They rang us'], ['outbound', 'We rang them']], v.direction)}</label><label>With ${select('contact_id', people.map((k) => [k.id, `${k.full_name}, ${k.role_title}`]), v.contact_id, { blank: 'Someone else' })}</label></div><label>About <input name="subject" required value="${v.subject ?? ''}"></label><label>What was said ${area('summary', v.summary, 3, false)}</label>${when(v)}`)) : ''}
${talks.length ? talks.map((i) => html`<div class="entry"><span class="muted">${f.when(i.occurred_at)} · ${{ call: i.direction === 'outbound' ? 'We rang' : 'Call from', visit: 'Visit from', meeting: 'Meeting with', email_in: 'Email from', letter_in: 'Letter from' }[i.channel] ?? i.channel} ${i.full_name ?? 'someone'} · ${i.display_name ?? ''}</span><p><b>${i.subject}</b>${i.summary_md ? html`\n${i.summary_md}` : ''}</p></div>`) : html`<p class="empty">None yet.</p>`}</section>` : ''}` });
  }

  function move(ctx, id) {
    const u = ctx.user; const r = C.resident(u, id, { write: true }); const here = `/care/residents/${id}/move`;
    const rooms = all('SELECT * FROM v_care_rooms WHERE resident_id IS NULL AND NOT out_of_use AND unit_team_id IS NOT NULL ORDER BY unit, room_asset_id').map((a) => [a.room_asset_id, `${a.room}, ${a.unit}`]);
    const stays = all('SELECT s.*, a.label FROM stays s JOIN assets a ON a.id = s.room_asset_id WHERE s.resident_id = ? ORDER BY s.from_at DESC', id);
    const living = r.status === 'resident' || r.status === 'in_hospital';
    return render(ctx, { title: 'Room, hospital, leaving', nav: '/care', body: html`${who(ctx, r, 'Room, hospital, leaving')}
${r.status === 'resident' ? html`<section><h2>Going to hospital</h2>${form(ctx, `${here}/hospital`, here, (v) => html`<label>Why <input name="reason" required value="${v.reason ?? ''}"></label><label>Which hospital <input name="hospital" value="${v.hospital ?? ''}"></label>${when(v)}`, { version: r.version, button: 'Went to hospital' })}<p class="muted">The room stays theirs.</p></section>` : ''}
${r.status === 'in_hospital' ? html`<section><h2>Back from hospital</h2>${form(ctx, `${here}/back`, here, (v) => html`<label>What the hospital said ${area('note', v.note, 3, false)}</label>${when(v)}`, { version: r.version, button: 'Back in the home' })}</section>` : ''}
${living ? html`<section><h2>Another room</h2>${rooms.length ? form(ctx, `${here}/room`, here, (v) => html`<label>To ${select('room_asset_id', rooms, v.room_asset_id)}</label><label>Why <input name="reason" value="${v.reason ?? ''}"></label>${when(v)}`, { button: 'Move' }) : html`<p class="empty">No room is empty.</p>`}<p class="muted">The staff of the new unit can see the record from then on. The staff of the old one no longer can.</p></section>
<section><h2>Leaving for good</h2>${form(ctx, `${here}/leave`, here, (v) => html`<label>What happened ${select('how', [['discharged', 'Moved out'], ['deceased', 'Died']], v.how, { blank: 'Choose' })}</label><label>Note ${area('note', v.note, 2, false)}</label>${when(v)}<label class="check"><input type="checkbox" name="sure"> I am sure. The room becomes free and the unit's staff no longer see the record.</label>`, { version: r.version, button: 'Record' })}</section>` : ''}
<section><h2>Rooms so far</h2>${table(['Room', 'From', 'To'], stays.map((s) => [s.label, f.date(s.from_at), s.to_at ? f.date(s.to_at) : 'now']), 'Has not had a room.', { keep: true })}</section>
${canWrite(u, r, 'residents') && living ? html`<section><h2>Named member of staff</h2>${form(ctx, `/care/residents/${id}/named`, here, () => html`<label>Gets the reminders for this resident ${select('user_id', all("SELECT u.id, u.display_name FROM users u JOIN v_user_clients v ON v.user_id = u.id AND v.client_id = ? WHERE u.status = 'active' AND u.role IN ('nurse', 'senior', 'manager') ORDER BY 2", r.client_id).map((x) => [x.id, x.display_name]), one('SELECT owner_user_id o FROM clients WHERE id = ?', r.client_id).o)}</label>`, { cls: 'inline' })}</section>` : ''}` });
  }

  return {
    get: [['/care', list], ['/care/units/:id', unit], ['/care/residents/:id', resident], ['/care/residents/:id/notes', notes], ['/care/residents/:id/note', writeNote], ['/care/entries/:id/correct', correct], ['/care/residents/:id/family', familyPage], ['/care/residents/:id/move', move]],
    post: [
      ['/care/residents/:id/edit', (u, g, id) => C.updateResident(u, id, g), 'Saved.'],
      ['/care/residents/:id/note', (u, g, id) => { C.addNote(u, id, g); return `/care/residents/${id}`; }, 'Note saved.'],
      ['/care/entries/:id/correct', (u, g, id) => { const n = C.correctNote(u, id, g); return `/care/residents/${one('SELECT resident_id FROM care_entries WHERE id = ?', n).resident_id}`; }, 'Corrected. Both versions are kept.'],
      ['/care/residents/:id/family/add', (u, g, id) => { C.addFamily(u, id, g); }, 'Added.'],
      ['/care/contacts/:id/end', (u, g, id) => C.endFamily(u, id, g), 'Removed from the list.'],
      ['/care/residents/:id/family/log', (u, g, id) => { C.logContact(u, id, g); }, 'Written down.'],
      ['/care/residents/:id/move/hospital', (u, g, id) => C.toHospital(u, id, g), 'Recorded.'],
      ['/care/residents/:id/move/back', (u, g, id) => C.backFromHospital(u, id, g), 'Recorded. A nurse is asked to check the care plans.'],
      ['/care/residents/:id/move/room', (u, g, id) => { C.moveRoom(u, id, g); return u.allClients || u.role === 'nurse' ? undefined : '/care'; }, 'Moved.'],
      ['/care/residents/:id/move/leave', (u, g, id) => { if (g.sure !== 'on') throw new ui.Refused('Tick to say you are sure.'); C.leave(u, id, g); return '/care'; }, 'Recorded.'],
      ['/care/residents/:id/named', (u, g, id) => C.setNamedStaff(u, id, g), 'Saved.'],
    ],
    note, canWrite, family,
  };
}
