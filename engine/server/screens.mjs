// The screens. Every query is filtered to the signed-in person's clients through v_user_clients,
// and sensitive notes and care details are shown only to roles with see_sensitive (config.yaml).

import { LEVELS } from './ai/access.mjs';
import { html, raw, page, csrfField, table, select, fmt, label } from './html.mjs';
import { CHANNELS, NotFound } from './domain.mjs';
import { utcFor } from '../tools/lib/time.mjs';


export function createScreens({ db, config, pack, domain, clock, files = { enabled: false }, ai = null, email = null, actions: ACTIONS = {}, extensions = { nav: [], clientSections: [] } }) {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const tz = domain.tz;
  const f = fmt(tz);
  const firm = config.business?.name ?? 'Paul';
  const today = () => f.day(clock());
  const dayBounds = (day) => [new Date(utcFor(day, 0, 0, tz)).toISOString(), new Date(utcFor(shiftDay(day, 1), 0, 0, tz)).toISOString()];
  const shiftDay = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

  const link = (href, text) => html`<a href="${href}">${text}</a>`;
  const clientLink = (id, name) => link(`/clients/${id}`, name);
  const stageBadge = (s, closed) => html`<span class="badge ${closed ? 'closed' : ''}">${label(s)}</span>`;
  const sensitiveText = (user, row, field) => (row.sensitive && !user.seeSensitive ? html`<span class="muted">[sensitive: ask the owner or a manager]</span>` : row[field] ?? '');
  const sees = (user) => `SELECT client_id FROM v_user_clients WHERE user_id = '${user.id.replace(/'/g, "''")}'`;
  const editable = (user, clientId) => user.canWrite && domain.access.accessTo(user, clientId) === 'write';
  const back = (path) => html`<input type="hidden" name="back" value="${path}">`;

  // Where AI use is by name, the Proposals page is there only for those who use it or have something to decide.
  const showsProposals = (u) => !ai?.access.named || !!u && (ai.access.level(u) === 'draft' || ai.proposals.visible(u, { status: 'pending' }).length > 0);
  function render(ctx, { title, nav, body }) {
    return page({ title, nav, body, user: ctx.user, csrf: ctx.session.csrf, flash: ctx.flash, problem: ctx.problem, firm, notices: extensions.notices ?? [], proposals: showsProposals(ctx.user),
      more: extensions.nav.filter((n) => !n.info || ctx.user.maySee(n.info)).map((n) => [n.href, n.label]) });
  }
  // Values typed into a form that was refused, so the person does not type them again.
  const typed = (ctx, form) => (ctx.typed?.form === form ? ctx.typed.values : {});

  // ---------- today ----------
  function today_(ctx) {
    const u = ctx.user;
    const d = today();
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(clock())));
    const [from, to] = dayBounds(d);
    const visits = all(`SELECT * FROM v_ai_diary WHERE user_id = ? AND starts_at >= ? AND starts_at < ? ORDER BY starts_at`, u.id, from, to);
    const tasks = all(`SELECT t.*, c.name client FROM tasks t LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.assigned_to = ? AND t.done_at IS NULL AND t.archived_at IS NULL ORDER BY t.due_at IS NULL, t.due_at LIMIT 25`, u.id);
    const overdue = tasks.filter((t) => t.due_at && t.due_at < new Date(clock()).toISOString()).length;
    const work = all(`SELECT w.*, c.name client FROM work_items w JOIN clients c ON c.id = w.client_id
      JOIN work_item_team t ON t.work_item_id = w.id AND t.user_id = ? AND t.is_lead = 1 AND t.to_date IS NULL
      WHERE w.closed_at IS NULL AND w.archived_at IS NULL ORDER BY w.resolve_by IS NULL, w.resolve_by, w.updated_at DESC LIMIT 25`, u.id);
    const sl = all(`SELECT * FROM v_ai_service_levels WHERE closed_at IS NULL AND client_id IN (${sees(u)}) AND work_item_id IN
      (SELECT work_item_id FROM work_item_team WHERE user_id = ? AND to_date IS NULL) ORDER BY resolve_by LIMIT 10`, u.id);
    return render(ctx, { title: 'Today', nav: '/', body: html`
<h1>Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${u.name.split(' ')[0]}</h1>
<p class="muted">${f.date(new Date(clock()).toISOString())}. ${visits.length} visit${visits.length === 1 ? '' : 's'} today, ${tasks.length} open task${tasks.length === 1 ? '' : 's'}${overdue ? `, ${overdue} overdue` : ''}.</p>
${filesNotice(u)}
<section><h2>Your diary today</h2>${diaryTable(u, visits)}<p>${link(`/diary?day=${shiftDay(d, 1)}`, 'Tomorrow →')}</p></section>
${sl.length ? html`<section><h2>Care tickets against their targets</h2>${table(['Ticket', 'Client', 'Priority', 'Respond by', 'Fix by'], sl.map((s) => [link(`/work/${s.work_item_id}`, s.title), clientLink(s.client_id, s.client), label(s.priority), html`${f.when(s.respond_by)} ${s.response_missed ? raw('<span class="badge late">missed</span>') : ''}`, html`${f.when(s.resolve_by)} ${s.resolve_by < new Date(clock()).toISOString() ? raw('<span class="badge late">late</span>') : ''}`]))}</section>` : ''}
<section><h2>Your tasks</h2>${taskTable(ctx, tasks, '/')}</section>
<section><h2>Work you lead</h2>${table(['Work', 'Client', 'Pipeline', 'Stage', 'Value'], work.map((w) => [link(`/work/${w.id}`, w.title), clientLink(w.client_id, w.client), label(w.pipeline), stageBadge(w.stage), f.money(w.value_minor)]), 'You lead no open work.')}</section>` });
  }

  // ---------- files: read copies and the client folders ----------
  const ago = (min) => (min < 1 ? 'under a minute' : min < 90 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} hours` : `${Math.round(min / 1440)} days`);
  function filesNotice(u) {
    if (!files.enabled || !u.seesEveryone) return '';
    const st = files.status();
    const missing = one(`SELECT count(*) n FROM files WHERE status = 'missing' AND client_id IN (${sees(u)})`).n;
    const notes = [
      ...(st?.stale ?? []).map((x) => `${x.name} has been out of date for ${ago(x.behind_min)}: someone has it open, so Paul cannot replace it. It will be refreshed when it is closed.`),
      ...(missing ? [`${missing} file${missing === 1 ? ' is' : 's are'} missing from client folders.`] : []),
    ];
    return notes.length ? html`<div class="problem">${notes.map((n) => html`${n} `)}${link('/files', 'See files')}</div>` : '';
  }

  function filesScreen(ctx) {
    const u = ctx.user;
    if (!files.enabled) return render(ctx, { title: 'Files', nav: '/files', body: html`<h1>Files</h1><p class="muted">No workspace is set in config.yaml, so Paul keeps no client folders or spreadsheet copies here.</p>` });
    const missing = all(`SELECT f.*, c.name client FROM files f JOIN clients c ON c.id = f.client_id WHERE f.status = 'missing' AND f.client_id IN (${sees(u)}) ORDER BY f.last_seen_at DESC LIMIT 200`);
    const found = all(`SELECT f.*, c.name client FROM files f JOIN clients c ON c.id = f.client_id WHERE f.source = 'staff_drop' AND f.client_id IN (${sees(u)}) ORDER BY f.first_seen_at DESC, f.id DESC LIMIT 20`);
    const st = files.status();
    const chk = files.lastCheck();
    const short = (p) => p.replace(/^clients\//, '');
    return render(ctx, { title: 'Files', nav: '/files', body: html`<h1>Files</h1>
<p class="muted">Staff save documents straight into each client's folder. Paul checks the folders every few minutes and keeps its list in step: new files, changes, moves and deletions.</p>
${u.seesEveryone ? html`<section><h2>Spreadsheet copies</h2><p class="muted">Copies of Paul's lists for Excel, in the workspace's exports folder. Editing a copy changes nothing in Paul; it is replaced after each change.</p>
${table(['File', 'Rows', 'Made', 'State'], (st?.files ?? []).map((x) => [x.name, x.rows == null ? '' : String(x.rows), x.generated_at ? f.when(x.generated_at) : 'not yet',
      x.stale ? html`<span class="badge late">${ago(x.behind_min)} out of date</span> someone has it open; Paul keeps trying` : 'up to date']), 'Not made yet; the first copies appear a few seconds after start.')}</section>
<section><h2>Folder check</h2>${chk ? (chk.error ? html`<p class="problem">${chk.error}</p>` : html`<p>Last checked ${f.when(chk.at)}: ${chk.scanned} files; ${chk.added.length} new, ${chk.changed.length} changed, ${chk.moved.length} moved, ${chk.missing.length} newly missing, ${chk.restored.length} back.${chk.busy.length ? ` ${chk.busy.length} open in another program, left for next time.` : ''}${chk.unknown.length ? ` ${chk.unknown.length} not in any client's folder: ${chk.unknown.slice(0, 3).join(', ')}.` : ''}</p>`) : html`<p class="muted">Not checked since Paul started.</p>`}
<form method="post" action="/files/check">${csrfField(ctx.session.csrf)}${back('/files')}<button>Check folders now</button></form></section>` : ''}
<section><h2>Missing files</h2><p class="muted">In Paul's list but no longer in the folder. Put the file back, or tell the owner if it was removed on purpose.</p>
${table(['Client', 'File', 'Last seen'], missing.map((x) => [clientLink(x.client_id, x.client), short(x.rel_path), f.when(x.last_seen_at)]), 'None.')}</section>
<section><h2>Recently saved by staff</h2>${table(['Client', 'File', 'Kind', 'Found'], found.map((x) => [clientLink(x.client_id, x.client), short(x.rel_path), label(x.kind), f.when(x.first_seen_at)]), 'None.')}</section>` });
  }

  // ---------- email: the plugin's queue, problems and what came back ----------
  const EMAIL_STATE = { pending: ['waiting', 'open'], in_flight: ['sending', 'open'], failed: ['will try again', 'late'], dead: ['not sent', 'late'], cancelled: ['cancelled', 'closed'], done: ['sent', 'won'] };
  const emailBadge = (st) => raw(`<span class="badge ${EMAIL_STATE[st]?.[1] ?? ''}">${EMAIL_STATE[st]?.[0] ?? st}</span>`);
  function emailScreen(ctx) {
    const u = ctx.user;
    if (!u.seesEveryone) throw new NotFound();
    const plugin = email?.plugin;
    const counts = Object.fromEntries(all("SELECT status, count(*) n FROM plugin_outbox WHERE plugin = 'email' GROUP BY status").map((r) => [r.status, r.n]));
    const cols = `o.id, o.status, o.attempts, o.last_error, o.created_at, o.done_at, o.next_attempt_at, json_extract(o.payload_json, '$.subject') subject, json_extract(o.payload_json, '$.to_name') to_name, json_extract(o.payload_json, '$.client_id') client_id, c.name client`;
    const from = "FROM plugin_outbox o LEFT JOIN clients c ON c.id = json_extract(o.payload_json, '$.client_id') WHERE o.plugin = 'email'";
    const problems = all(`SELECT ${cols} ${from} AND o.status IN ('failed', 'dead', 'cancelled') ORDER BY o.created_at DESC LIMIT 50`);
    const waiting = all(`SELECT ${cols} ${from} AND o.status IN ('pending', 'in_flight') ORDER BY o.created_at LIMIT 50`);
    const sent = all(`SELECT ${cols} ${from} AND o.status = 'done' ORDER BY o.done_at DESC LIMIT 15`);
    const events = all("SELECT * FROM plugin_inbox WHERE plugin = 'email' ORDER BY rowid DESC LIMIT 30");
    const unmatched = all("SELECT * FROM plugin_inbox WHERE plugin = 'email' AND result LIKE 'unmatched%' ORDER BY received_at DESC LIMIT 50");
    const cur = one("SELECT * FROM plugin_cursors WHERE plugin = 'email'");
    const st = email?.poller?.status('email');
    const row = (o) => [f.when(o.created_at), o.client_id ? clientLink(o.client_id, o.client) : '', o.to_name ?? '', o.subject ?? '', html`${emailBadge(o.status)}${o.last_error ? html`<br><span class="muted">${o.last_error}</span>` : ''}`];
    const again = (o) => (['dead', 'cancelled'].includes(o.status) ? html`<form method="post" action="/email/${o.id}/retry">${csrfField(ctx.session.csrf)}${back('/email')}<button class="small">Try again</button></form>` : '');
    const evText = (e) => { const x = JSON.parse(e.payload_json); return x.type === 'reply' ? `${x.from}: ${x.subject ?? ''}` : x.email ?? ''; };
    return render(ctx, { title: 'Email', nav: '/email', body: html`<h1>Email</h1>
<p>${plugin?.ready ? html`Sending through the email service, and reading replies, bounces and unsubscribes from it every few minutes.` : html`<span class="problem">Email is not set up: ${plugin?.why ?? 'no email plugin'}</span> Queued email waits until it is.`}</p>
<p class="muted">${['pending', 'in_flight', 'failed', 'dead', 'cancelled', 'done'].map((k) => `${EMAIL_STATE[k][0]}: ${counts[k] ?? 0}`).join(' · ')}. Last read from the service: ${st?.at ? f.when(st.at) : cur?.polled_at ? f.when(cur.polled_at) : 'never'}${st?.error || cur?.last_error ? html` <span class="problem">${st?.error ?? cur.last_error}</span>` : ''}</p>
<section><h2>Not sent</h2><p class="muted">Cancelled: Paul checked just before sending and the person may no longer be emailed (the reason is shown). Not sent: the service refused it, or it failed five times.</p>
${table(['Queued', 'Client', 'To', 'Subject', 'State', ''], problems.map((o) => [...row(o), again(o)]), 'None.')}</section>
<section><h2>Waiting</h2>${table(['Queued', 'Client', 'To', 'Subject', 'State'], waiting.map(row), 'Nothing waiting.')}</section>
<section><h2>Replies Paul could not place</h2><p class="muted">From an address that is not one client's. Add the sender to the right client, then try again.</p>
${table(['Received', 'From', 'Subject', 'Message', ''], unmatched.map((e) => { const x = JSON.parse(e.payload_json); return [f.when(e.received_at), x.from ?? '', x.subject ?? '', html`<pre class="care-note">${String(x.text ?? '').slice(0, 600)}</pre>`,
      html`<form method="post" action="/email/inbound/${e.id}/retry">${csrfField(ctx.session.csrf)}${back('/email')}<button class="small">Try again</button></form>`]; }), 'None.')}</section>
<section><h2>What came back</h2>${table(['Received', 'Event', 'About', 'What Paul did'], events.map((e) => [f.when(e.received_at), label(e.event_type), evText(e), e.result ?? 'not yet']), 'Nothing yet.')}</section>
<section><h2>Recently sent</h2>${table(['Queued', 'Client', 'To', 'Subject', 'State'], sent.map(row), 'None yet.')}</section>` });
  }

  // ---------- AI: proposals, keys, query log ----------
  const LEGAL_LABEL = { sole_trader: 'Sole trader', partnership: 'Partnership', ltd: 'Limited company', llp: 'LLP', plc: 'PLC', cic: 'CIC', charity: 'Charity' };
  const yn = (v) => (v === true ? 'yes' : v === false ? 'no' : String(v));
  const ACTION_LABEL = { create_client: 'New client', create_contact: 'Add a person', update_person: 'Correct a person', log_interaction: 'Add to history', create_task: 'New task', update_work_item: 'Change work', book_appointment: 'Book a visit', send_email: 'Send an email', ...Object.fromEntries(Object.entries(ACTIONS).filter(([, a]) => a.module).map(([k, a]) => [k, a.label])) };
  function proposalLine(p) {
    const x = JSON.parse(p.payload_json);
    if (ACTIONS[p.action_type]?.line) return ACTIONS[p.action_type].line(x);
    switch (p.action_type) {
      case 'create_client': return `${x.name || x.person_name}${x.name && x.person_name ? ` (${x.person_name})` : ''}${x.town ? `, ${x.town}` : ''}`;
      case 'create_contact': return `${x.person_name}${x.role_title ? `, ${x.role_title}` : ''}`;
      case 'log_interaction': return `${label(x.channel)}: ${x.subject}`;
      case 'create_task': return `${x.title}${x.due_date ? `, due ${x.due_date}` : ''}`;
      case 'book_appointment': return `${x.kind} on ${x.date} at ${x.time}`;
      case 'send_email': return x.subject;
      default: return Object.keys(x).filter((k) => !k.endsWith('_id')).join(', ');
    }
  }
  const statusBadge = (st) => raw(`<span class="badge${st === 'pending' ? '' : st === 'executed' ? ' closed' : ' late'}">${st}</span>`);

  const ticksOf = (type) => Object.entries(ACTIONS[type]?.fields ?? {}).filter(([, s]) => s.reviewer);
  function proposals(ctx) {
    const u = ctx.user;
    const pending = ai.proposals.visible(u, { status: 'pending' });
    const recent = ai.proposals.visible(u, { status: 'all' }).filter((p) => p.status !== 'pending').slice(0, 30);
    return render(ctx, { title: 'Proposals', nav: '/proposals', body: html`<h1>Proposals</h1>
<p class="muted">Changes an AI assistant drafted. Nothing changes until someone approves it here; the record then shows who approved it and that the AI helped. ${ai.access.named && !ai.access.level(u) ? '' : link('/me/ai', 'Connect your AI assistant')}${ai.access.decides(u) && ai.access.named ? html` · ${link('/admin/ai/people', 'Who may use AI')}` : ''}${u.seesEveryone ? html` · ${link('/admin/ai', 'AI query log')}` : ''}</p>
<section><h2>Waiting for a decision</h2>${pending.length ? html`<form method="post" action="/proposals/batch">${csrfField(ctx.session.csrf)}${back('/proposals')}
${table(['', 'What', 'Client', 'Asked by', 'When', ''], pending.map((p) => [ticksOf(p.action_type).length ? '' : raw(`<input type="checkbox" name="p_${p.id}" aria-label="Approve">`), html`${link(`/proposals/${p.id}`, ACTION_LABEL[p.action_type] ?? p.action_type)}<br><span class="muted">${proposalLine(p)}</span>`,
      p.client_id ? clientLink(p.client_id, p.client) : '', p.requester, f.when(p.created_at), ai.proposals.notes(p).some((n) => n.warn) ? raw('<span class="badge late">check</span>') : '']))}
${u.canWrite ? html`<p><button>Approve the ticked ones</button> <span class="muted">Open one to see it in full, change it, or reject it.</span></p>` : ''}</form>` : html`<p class="empty">Nothing waiting.</p>`}</section>
<section><h2>Decided</h2>${table(['What', 'Client', 'Asked by', 'Decided by', 'Status'], recent.map((p) => [html`${link(`/proposals/${p.id}`, ACTION_LABEL[p.action_type] ?? p.action_type)}<br><span class="muted">${proposalLine(p)}</span>`, p.client_id ? clientLink(p.client_id, p.client) : '', p.requester, p.reviewer ?? '', statusBadge(p.status)]), 'None yet.')}</section>` });
  }

  function proposal(ctx, id) {
    const u = ctx.user;
    const p = ai.proposals.visible(u, { id, status: 'all' })[0];
    if (!p) throw new NotFound();
    const spec = ACTIONS[p.action_type];
    const x = JSON.parse(p.payload_json);
    const done = p.approved_payload_json ? JSON.parse(p.approved_payload_json) : null;
    const cur = ai.proposals.current(p);
    const notes = p.status === 'pending' ? ai.proposals.notes(p) : []; // worked out now, so only meaningful before the decision
    let detail = '';
    const big = (k) => ['body', 'summary'].includes(k) || !!spec?.fields[k]?.long;
    if (p.action_type === 'send_email') {
      const k = one('SELECT p.full_name, coalesce(k.email, p.email) email FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ?', x.contact_id);
      detail = html`<dl><dt>To</dt><dd>${k ? `${k.full_name} <${k.email ?? 'no email'}>` : 'unknown contact'}</dd><dt>Kind</dt><dd>${x.purpose === 'marketing' ? 'Marketing' : 'About their own work (service)'}</dd><dt>Subject</dt><dd>${x.subject}</dd><dt>Message</dt><dd><pre class="care-note">${x.body}</pre></dd></dl>`;
    } else if (cur && spec) {
      const before = ai.proposals.before(p, u);
      const show = (k, v) => (big(k) ? html`<pre class="care-note">${v}</pre>` : v);
      const now = (k) => (before ? before[k] ?? '' : k === 'value' ? (cur.value_minor == null ? '' : String(cur.value_minor / 100)) : k === 'due_date' ? cur.due_at?.slice(0, 10) ?? '' : k === 'details' ? cur.details_json : cur[k] ?? '');
      detail = table(['Field', 'Now', 'Proposed'], Object.entries(x).filter(([k]) => k !== spec.target.id).map(([k, v]) => [label(k), String(now(k)) ? show(k, String(now(k))) : '–', show(k, typeof v === 'object' ? JSON.stringify(v) : String(v))]));
    } else detail = table(['Field', 'Value'], Object.entries(x).flatMap(([k, v]) => (k === 'details' && p.action_type === 'create_client' ? Object.entries(v).map(([dk, dv]) => [label(dk), yn(dv)])
      : [[label(k), k === 'legal_form' ? LEGAL_LABEL[v] ?? v : typeof v === 'object' ? JSON.stringify(v) : String(v)]])));
    const editable = spec ? Object.entries(spec.fields).filter(([, s]) => s.type !== 'object' && !s.reviewer) : [];
    const metaSchema = p.action_type === 'create_client' ? pack.client_metadata_schema?.[x.client_kind] : null;
    const input = (k, sp) => (big(k) ? html`<textarea name="e_${k}" rows="6">${x[k] ?? ''}</textarea>`
      : sp.enum ? select(`e_${k}`, sp.enum.map((e) => [e, k === 'legal_form' ? LEGAL_LABEL[e] : label(e)]), x[k] ?? null, sp.required ? {} : { blank: 'Not given' })
      : html`<input name="e_${k}" value="${x[k] ?? ''}">`);
    return render(ctx, { title: ACTION_LABEL[p.action_type] ?? 'Proposal', nav: '/proposals', body: html`<p class="crumbs">${link('/proposals', 'Proposals')} ›</p>
<h1>${ACTION_LABEL[p.action_type] ?? p.action_type} ${statusBadge(p.status)}</h1>
<p class="muted">${p.client_id ? html`For ${clientLink(p.client_id, p.client)}. ` : ''}Asked by ${p.requester} with ${p.drafted_by}, ${f.when(p.created_at)}.${p.reviewer ? ` Decided by ${p.reviewer}, ${f.when(p.reviewed_at)}.` : ''}</p>
${notes.filter((n) => n.warn).length ? html`<div class="problem">${notes.filter((n) => n.warn).map((n) => html`${n.text} `)}</div>` : ''}${notes.filter((n) => !n.warn).map((n) => html`<p class="muted">${n.text}</p>`)}
${p.rationale ? html`<section><h2>The AI's reason</h2><p class="care-note">${p.rationale}</p><p class="muted">Written by the AI; check it against the record.</p></section>` : ''}
<section><h2>The change</h2>${detail}${done && Object.entries(done).some(([k, v]) => !spec?.fields[k]?.reviewer && JSON.stringify(v) !== JSON.stringify(x[k])) ? html`<p class="muted">Approved with changes: ${Object.entries(done).filter(([k, v]) => !spec?.fields[k]?.reviewer && JSON.stringify(v) !== JSON.stringify(x[k])).map(([k, v]) => `${label(k)} → ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; ')}</p>` : ''}
${p.review_note ? html`<p class="muted">Note: ${p.review_note}</p>` : ''}${p.error ? html`<p class="problem">${p.error}</p>` : ''}</section>
${p.status === 'pending' && u.canWrite ? html`<section><h2>Decide</h2>${editable.length ? '' : html`<p class="muted">Paul no longer runs this kind of change; reject it.</p>`}
<form method="post" action="/proposals/${p.id}/approve" class="stack">${csrfField(ctx.session.csrf)}${back(`/proposals/${p.id}`)}
<details><summary>Change it before approving</summary>${editable.map(([k, sp]) => html`<label>${label(k)}${sp.required ? ' *' : ''} ${input(k, sp)}</label>`)}
${metaSchema ? detailFields({ ...metaSchema, required: [] }, x.details ?? {}, {}, { prefix: 'e_d_', yesNo: true }) : ''}</details>
${ticksOf(p.action_type).map(([k, s]) => html`<label class="check"><input type="checkbox" name="e_${k}"> ${s.about}</label>`)}
<p><button>Approve</button></p></form>
<form method="post" action="/proposals/${p.id}/reject" class="inline">${csrfField(ctx.session.csrf)}${back('/proposals')}<label>Why not (the AI is told) <input name="note"></label><button class="small">Reject</button></form></section>` : ''}` });
  }

  function connectAi(ctx) {
    const u = ctx.user;
    if (!ai.on) return render(ctx, { title: 'Connect an AI assistant', nav: '/proposals', body: html`<h1>Connect an AI assistant</h1><p>AI tools are switched off here. The owner decides whether to turn them on, in config.yaml: <code>ai: { enabled: true }</code>.</p>` });
    const level = ai.access.level(u);
    if (!level) return render(ctx, { title: 'Connect an AI assistant', nav: '/proposals', body: html`<h1>Connect an AI assistant</h1><p>AI use is by name here. The ${ai.access.title} decides who may use it${ai.access.decider() ? html`: ask ${ai.access.decider().name}` : ', and nobody is named yet, so it is off for everyone'}.</p>` });
    const grant = ai.access.live(u.id);
    const keys = all('SELECT * FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC', u.id);
    const fresh = ctx.session.newKey; ctx.session.newKey = null;
    const now = new Date(clock()).toISOString();
    return render(ctx, { title: 'Connect an AI assistant', nav: '/proposals', body: html`<p class="crumbs">${link('/proposals', 'Proposals')} ›</p><h1>Connect an AI assistant</h1>
<p>Your assistant (Claude, for example) can read the records and files you can see${level === 'draft' ? ', and propose changes for you to approve' : ', and make reports from them'}. It cannot change anything by itself, and every query it runs is logged.</p>${grant ? html`<p class="muted">${grant.reason}. Until ${f.date(grant.ends_at)}.</p>` : ''}
${fresh ? html`<section><h2>Your new key</h2><p class="problem">Copy it now; Paul shows it only once.</p><pre class="care-note">${fresh}</pre>
<p>For Claude Code, run this once in a terminal:</p><pre class="care-note">claude mcp add --transport http paul ${ctx.origin}/mcp --header "Authorization: Bearer ${fresh}"</pre>
<p class="muted">Other assistants: an MCP server at ${ctx.origin}/mcp (Streamable HTTP) with the header Authorization: Bearer and the key.</p></section>` : ''}
<section><h2>Your keys</h2>${table(['Name', 'Made', 'Expires', ''], keys.map((k) => [k.label, f.when(k.created_at), k.revoked_at ? 'revoked' : k.expires_at < now ? 'expired' : f.date(k.expires_at),
      k.revoked_at || k.expires_at < now ? '' : html`<form method="post" action="/me/ai/keys/${k.id}/revoke">${csrfField(ctx.session.csrf)}${back('/me/ai')}<button class="small">Revoke</button></form>`]), 'No keys yet.')}
<form method="post" action="/me/ai/keys" class="inline">${csrfField(ctx.session.csrf)}${back('/me/ai')}<label>Name <input name="label" value="Claude on my laptop" required></label><label>Lasts ${select('days', [['30', '30 days'], ['90', '90 days'], ['180', '180 days']], '90')}</label><button>Make a key</button></form></section>` });
  }

  function aiPeople(ctx) {
    const u = ctx.user;
    if (!ai.access.named || !ai.access.decides(u)) throw new NotFound();
    const t = typed(ctx, 'ai-people');
    const rows = ai.access.list();
    const row = (a) => [html`${a.who}<br><span class="muted">${a.role}</span>`, LEVELS[a.level], a.reason, a.granter, f.date(a.ends_at)];
    return render(ctx, { title: 'Who may use AI', nav: '/proposals', body: html`<p class="crumbs">${link('/proposals', 'Proposals')} ›</p><h1>Who may use AI</h1>
<p>As the ${ai.access.title}, you may use an AI assistant on these records, and you decide who else may. No role has it by itself. Each person's assistant sees only what that person may already see. ${u.seesEveryone ? link('/admin/ai', 'What was asked') : ''}</p>
<section><h2>Allowed now</h2>${table(['Who', 'May', 'What for', 'Allowed by', 'Until', ''], rows.filter((a) => a.live).map((a) => [...row(a), html`<form method="post" action="/admin/ai/people/${a.id}/withdraw">${csrfField(ctx.session.csrf)}${back('/admin/ai/people')}<button class="small">Withdraw</button></form>`]), 'Only you.')}</section>
<section><h2>Allow someone</h2><form method="post" action="/admin/ai/people" class="stack">${csrfField(ctx.session.csrf)}${back('/admin/ai/people')}<input type="hidden" name="form" value="ai-people">
<label>Who ${select('user_id', ai.access.people(u).map((p) => [p.id, `${p.display_name} (${p.role})`]), t.user_id ?? null, { blank: 'Choose' })}</label>
<label>What they may do ${select('level', Object.entries(LEVELS), t.level ?? 'read')}</label>
<label>What for <input name="reason" value="${t.reason ?? ''}" maxlength="300" required></label>
<label>For ${select('days', [['30', '30 days'], ['90', '90 days'], ['180', '180 days'], ['365', 'a year']], t.days ?? '90')}</label>
<p class="muted">Allowing someone again replaces what they had.</p><button>Allow</button></form></section>
<section><h2>Earlier</h2>${table(['Who', 'Could', 'What for', 'Allowed by', 'Until', 'Ended'], rows.filter((a) => !a.live).map((a) => [...row(a), a.withdrawn_at ? html`${f.date(a.withdrawn_at)}<br><span class="muted">${a.withdrawer}</span>` : 'ran out, or the person who allowed it no longer decides']), 'Nobody.')}</section>` });
  }

  function aiLog(ctx) {
    const u = ctx.user;
    if (!u.seesEveryone) throw new NotFound();
    const refusedOnly = ctx.query.get('refused') === '1';
    const rows = all(`SELECT q.*, u.display_name who FROM ai_query_log q JOIN users u ON u.id = q.user_id ${refusedOnly ? 'WHERE q.refused_reason IS NOT NULL' : ''} ORDER BY q.seq DESC LIMIT 200`);
    const since = new Date(clock() - 30 * 86_400_000).toISOString();
    const byUser = all('SELECT u.display_name who, count(*) n, sum(q.refused_reason IS NOT NULL) refused, sum(coalesce(q.row_count, 0)) rows_read FROM ai_query_log q JOIN users u ON u.id = q.user_id WHERE q.at >= ? GROUP BY 1 ORDER BY 2 DESC', since);
    return render(ctx, { title: 'AI query log', nav: '/proposals', body: html`<p class="crumbs">${link('/proposals', 'Proposals')} ›</p><h1>AI query log</h1>
<p class="muted">Every query and file read an AI assistant made, for whom, and anything refused. The log cannot be changed.</p>
<section><h2>Last 30 days</h2>${table(['Who', 'Queries and reads', 'Refused', 'Rows read'], byUser.map((b) => [b.who, String(b.n), String(b.refused), String(b.rows_read)]), 'No AI use yet.')}</section>
<section><h2>${refusedOnly ? 'Refused' : 'Latest'}</h2><p>${refusedOnly ? link('/admin/ai', 'Show all') : link('/admin/ai?refused=1', 'Show only refused')}</p>
${table(['When', 'Who', 'Tool', 'Query or file', 'Rows', 'Refused because'], rows.map((q) => [f.when(q.at), q.who, q.tool, html`<code>${q.query_text.slice(0, 300)}</code>`, q.row_count == null ? '' : String(q.row_count), q.refused_reason ?? '']), 'Nothing logged.')}</section>` });
  }

  function diaryTable(user, rows, { showStaff = false } = {}) {
    return table(['Time', ...(showStaff ? ['Who'] : []), 'What', 'Client', 'Where', 'Status'], rows.map((r) => [
      html`${f.time(r.starts_at)}–${f.time(r.ends_at)}`,
      ...(showStaff ? [r.staff] : []),
      html`${link(`/appointments/${r.appointment_id}`, label(r.kind))}${r.work_item ? html`<br><span class="muted">${r.work_item}</span>` : ''}${r.clash_reason ? html`<br><span class="badge late" title="${r.clash_reason}">booked over another visit</span>` : ''}`,
      html`${r.client_id ? clientLink(r.client_id, r.client) : r.client}${r.other_parties ? html`<br><span class="muted">with ${r.other_parties}</span>` : ''}`,
      r.address ?? '', stageBadge(r.status, r.status !== 'booked'),
    ]), 'Nothing booked.');
  }

  function diary(ctx) {
    const u = ctx.user;
    const d = /^\d{4}-\d\d-\d\d$/.test(ctx.query.get('day') ?? '') ? ctx.query.get('day') : today();
    const everyone = u.seesEveryone && ctx.query.get('who') === 'all';
    const [from, to] = dayBounds(d);
    const rows = everyone
      ? all('SELECT * FROM v_ai_diary WHERE starts_at >= ? AND starts_at < ? ORDER BY staff, starts_at', from, to)
      : all('SELECT * FROM v_ai_diary WHERE user_id = ? AND starts_at >= ? AND starts_at < ? ORDER BY starts_at', u.id, from, to);
    const q = everyone ? '&who=all' : '';
    return render(ctx, { title: 'Diary', nav: '/diary', body: html`
<h1>Diary · ${f.date(new Date(Date.parse(from) + 43_200_000).toISOString())}</h1>
<p class="row">${link(`/diary?day=${shiftDay(d, -1)}${q}`, '← Day before')} ${link(`/diary?day=${today()}${q}`, 'Today')} ${link(`/diary?day=${shiftDay(d, 1)}${q}`, 'Day after →')}
${u.seesEveryone ? (everyone ? link(`/diary?day=${d}`, 'Just mine') : link(`/diary?day=${d}&who=all`, 'Everyone')) : ''}</p>
${diaryTable(u, rows, { showStaff: everyone })}` });
  }

  // ---------- clients ----------
  function clients(ctx) {
    const u = ctx.user;
    const q = (ctx.query.get('q') ?? '').trim();
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const rows = q
      ? all(`SELECT c.id, c.name, c.client_kind, c.lifecycle_stage, c.relationship FROM clients c WHERE c.id IN (${sees(u)}) AND c.merged_into_id IS NULL AND (
          c.name LIKE ? OR c.id IN (SELECT k.client_id FROM contacts k JOIN people p ON p.id = k.person_id WHERE p.full_name LIKE ? OR p.email LIKE ? OR replace(p.phone, ' ', '') LIKE replace(?, ' ', ''))
          OR c.id IN (SELECT cs.client_id FROM client_sites cs JOIN sites s ON s.id = cs.site_id WHERE s.line1 LIKE ? OR replace(s.postcode, ' ', '') LIKE replace(?, ' ', '')))
          ORDER BY c.archived_at IS NOT NULL, c.name LIMIT 60`, like, like, like, like, like, like)
      : all(`SELECT c.id, c.name, c.client_kind, c.lifecycle_stage, c.relationship FROM clients c WHERE c.id IN (${sees(u)}) AND c.merged_into_id IS NULL AND c.archived_at IS NULL
          ORDER BY (SELECT max(occurred_at) FROM interactions i WHERE i.client_id = c.id) DESC LIMIT 30`);
    const extra = rows.length ? all(`SELECT client_id, main_address, open_work_items, last_interaction_at FROM v_ai_client_360 WHERE client_id IN (${rows.map(() => '?').join(',')})`, ...rows.map((r) => r.id)) : [];
    const ex = new Map(extra.map((x) => [x.client_id, x]));
    return render(ctx, { title: 'Clients', nav: '/clients', body: html`
<h1>Clients</h1>
<form class="search" method="get" action="/clients"><input type="search" name="q" value="${q}" placeholder="Name, email, phone, street or postcode" aria-label="Search clients"><button>Search</button>
${u.canWrite ? link('/clients/new', 'New client') : ''}</form>
<p class="muted">${q ? `${rows.length === 60 ? 'First 60' : rows.length} found for “${q}”.` : 'Most recently in touch.'}</p>
${table(['Client', 'Kind', 'Stage', 'Main address', 'Open work', 'Last contact'], rows.map((r) => { const x = ex.get(r.id) ?? {}; return [clientLink(r.id, r.name), label(r.client_kind), label(r.lifecycle_stage), x.main_address ?? '', String(x.open_work_items ?? 0), f.date(x.last_interaction_at)]; }), 'No clients match.')}` });
  }

  function newClient(ctx) {
    const t = typed(ctx, 'new-client');
    return render(ctx, { title: 'New client', nav: '/clients', body: html`
<h1>New client</h1>
<form method="post" action="/clients" class="stack">${csrfField(ctx.session.csrf)}${back('/clients/new')}<input type="hidden" name="form" value="new-client">
<label>Kind ${select('client_kind', [['person', 'A person'], ['household', 'A household'], ['business', 'A business']], t.client_kind ?? 'person')}</label>
<label>Client name <input name="name" value="${t.name ?? ''}" placeholder="For a person, leave blank to use their name"></label>
<label>Stage ${select('lifecycle_stage', [['prospect', 'Prospect (may become a client)'], ['active', 'Active (we work for them; deadlines are tracked)']], t.lifecycle_stage ?? 'prospect')}</label>
<fieldset><legend>Main person</legend>
<label>Name <input name="person_name" value="${t.person_name ?? ''}"></label>
<label>Role <input name="role_title" value="${t.role_title ?? ''}" placeholder="Owner, tenant, director…"></label>
<label>Email <input type="email" name="email" value="${t.email ?? ''}"></label>
<label>Phone <input name="phone" value="${t.phone ?? ''}"></label></fieldset>
<fieldset><legend>Address (optional)</legend>
<label>First line <input name="line1" value="${t.line1 ?? ''}"></label><label>Town <input name="town" value="${t.town ?? ''}"></label><label>Postcode <input name="postcode" value="${t.postcode ?? ''}"></label></fieldset>
<fieldset><legend>For a business (optional)</legend>
<label>Legal form ${select('legal_form', domain.LEGAL_FORMS.map((x) => [x, LEGAL_LABEL[x]]), t.legal_form ?? null, { blank: 'Not known' })}</label>
<label>Company number <input name="company_number" value="${t.company_number ?? ''}"></label>
${detailFields({ ...pack.client_metadata_schema?.business, required: [] }, {}, t, { yesNo: true })}</fieldset>
<button>Add client</button></form>` });
  }

  function client360(ctx, id) {
    const u = ctx.user;
    const c0 = one('SELECT id, merged_into_id FROM clients WHERE id = ?', id);
    if (c0?.merged_into_id) return { redirect: `/clients/${c0.merged_into_id}`, flash: 'That record was merged into this one.' };
    const c = domain.access.client(u, id);
    const can = editable(u, id);
    const v = one('SELECT * FROM v_ai_client_360 WHERE client_id = ?', id) ?? {};
    const people = all(`SELECT k.id contact_id, k.role_title, k.is_primary, p.id person_id, p.full_name, coalesce(k.email, p.email) email, coalesce(k.phone, p.phone) phone, p.care_flag, p.suppressed
      FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL ORDER BY k.is_primary DESC, p.full_name`, id);
    const sites = all('SELECT s.*, cs.role FROM client_sites cs JOIN sites s ON s.id = cs.site_id WHERE cs.client_id = ? AND cs.to_date IS NULL ORDER BY s.line1', id);
    const work = all(`SELECT w.*, u.display_name lead FROM work_items w LEFT JOIN users u ON u.id = w.assigned_to WHERE w.client_id = ? AND w.archived_at IS NULL ORDER BY w.closed_at IS NOT NULL, w.updated_at DESC`, id);
    const open = work.filter((w) => !w.closed_at);
    const apts = all(`SELECT a.*, (SELECT group_concat(u.display_name, ', ') FROM appointment_staff s JOIN users u ON u.id = s.user_id WHERE s.appointment_id = a.id) staff
      FROM appointments a WHERE a.client_id = ? AND a.status = 'booked' ORDER BY a.starts_at LIMIT 10`, id);
    const tasks = all("SELECT t.*, u.display_name who FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to WHERE t.client_id = ? AND t.done_at IS NULL AND t.archived_at IS NULL ORDER BY t.due_at", id);
    const obligations = all('SELECT * FROM v_ai_obligations_due WHERE client_id = ? ORDER BY due_at LIMIT 10', id);
    const ints = all(`SELECT i.*, (SELECT group_concat(u.display_name, ', ') FROM interaction_staff s JOIN users u ON u.id = s.user_id WHERE s.interaction_id = i.id) staff,
      (SELECT p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = i.contact_id) contact
      FROM interactions i WHERE i.client_id = ? OR i.id IN (SELECT interaction_id FROM interaction_parties WHERE client_id = ?) ORDER BY i.occurred_at DESC LIMIT 25`, id, id);
    const files = all("SELECT rel_path, kind, status, modified_at FROM files WHERE client_id = ? AND status <> 'deleted' ORDER BY modified_at DESC LIMIT 15", id);
    const t = typed(ctx, 'log');
    const here = `/clients/${id}`;
    const mailable = people.filter((p) => p.email && !p.suppressed);
    const te = typed(ctx, 'email');
    const queued = all(`SELECT id, status, last_error, created_at, json_extract(payload_json, '$.subject') subject, json_extract(payload_json, '$.to_name') to_name FROM plugin_outbox
      WHERE plugin = 'email' AND json_extract(payload_json, '$.client_id') = ? AND (status IN ('pending', 'in_flight', 'failed') OR (status IN ('dead', 'cancelled') AND created_at > ?)) ORDER BY created_at DESC LIMIT 10`, id, new Date(clock() - 30 * 86_400_000).toISOString());
    return render(ctx, { title: c.name, nav: '/clients', body: html`
<p class="crumbs">${link('/clients', 'Clients')} ›</p>
<h1>${c.name} ${c.archived_at ? raw('<span class="badge closed">archived</span>') : ''}</h1>
<p class="muted">${label(c.client_kind)} · ${label(c.relationship)} · ${label(c.lifecycle_stage)}${v.owner ? ` · looked after by ${v.owner}` : ''}${v.main_address ? ` · ${v.main_address}` : ''}</p>
${v.linked_clients ? html`<p class="muted">Linked: ${v.linked_clients}</p>` : ''}
${can ? html`<details><summary>Edit client</summary><form method="post" action="/clients/${id}/edit" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${c.version}">
<label>Name <input name="name" value="${c.name}" required></label><label>Stage ${select('lifecycle_stage', ['prospect', 'active', 'paused', 'churned'].map((s) => [s, label(s)]), c.lifecycle_stage)}</label><button>Save</button></form></details>` : ''}
<div class="grid">
<section><h2>People</h2>${table(['Name', 'Role', 'Email', 'Phone'], people.map((p) => [
      html`${link(`/people/${p.person_id}`, p.full_name)}${p.care_flag ? html` <span class="badge care" title="${u.seeSensitive ? label(p.care_flag) : 'Handle with care'}">handle with care</span>` : ''}${p.suppressed ? raw(' <span class="badge closed">no contact</span>') : ''}`,
      p.role_title ?? '', p.email ?? '', p.phone ?? '']), 'No one recorded.', { keep: true })}
${can ? html`<details><summary>Add a person</summary><form method="post" action="/clients/${id}/contacts" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<label>Name <input name="person_name" required></label><label>Role <input name="role_title"></label><label>Email <input type="email" name="email"></label><label>Phone <input name="phone"></label><button>Add</button></form></details>` : ''}</section>
<section><h2>Places</h2>${table(['Address', 'As'], sites.map((s) => [`${s.line1}, ${s.town}${s.postcode ? ' ' + s.postcode : ''}`, label(s.role)]), 'No address recorded.')}
${can ? html`<details><summary>Add a place</summary><form method="post" action="/clients/${id}/sites" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<label>First line <input name="line1" required></label><label>Town <input name="town" required></label><label>Postcode <input name="postcode"></label><label>As ${select('role', [['occupier', 'occupier'], ['owner', 'owner'], ['premises', 'premises'], ['billing', 'billing']])}</label><button>Add</button></form></details>` : ''}</section>
</div>
<section><h2>Work</h2>${table(['Work', 'Pipeline', 'Stage', 'Value', 'Lead', 'Updated'], open.map((w) => [link(`/work/${w.id}`, w.title), label(w.pipeline), stageBadge(w.stage), f.money(w.value_minor), w.lead ?? '', f.date(w.updated_at)]), 'No open work.')}
${work.length > open.length ? html`<details><summary>${work.length - open.length} closed</summary>${table(['Work', 'Pipeline', 'Outcome', 'Closed'], work.filter((w) => w.closed_at).slice(0, 30).map((w) => [link(`/work/${w.id}`, w.title), label(w.pipeline), label(w.outcome), f.date(w.closed_at)]))}</details>` : ''}
${can ? html`<form method="get" action="/clients/${id}/work/new" class="inline"><label>New work in ${select('pipeline', Object.keys(pack.pipelines).map((k) => [k, label(k)]))}</label><button>Next</button></form>` : ''}</section>
<div class="grid">
<section><h2>Booked</h2>${table(['When', 'What', 'Who'], apts.map((a) => [f.when(a.starts_at), link(`/appointments/${a.id}`, label(a.kind)), a.staff ?? '']), 'Nothing booked.')}</section>
<section><h2>Tasks</h2>${taskTable(ctx, tasks, here, { who: true })}
${can ? addTask(ctx, { client_id: id }, here) : ''}</section>
</div>
${obligations.length ? html`<section><h2>Coming due</h2>${table(['Due', 'What', 'For'], obligations.map((o) => [f.date(o.due_at), o.title, [o.site, o.asset, o.person].filter(Boolean).join(' · ')]))}</section>` : ''}
${extensions.clientSections.map((fn) => fn(ctx, c))}
<section><h2>History</h2>
${can ? html`<details ${t.subject ? raw('open') : ''}><summary>Log a call, email, visit or note</summary>${logForm(ctx, { client_id: id }, people, here, t)}</details>` : ''}
${can && mailable.length ? html`<details ${te.subject ? raw('open') : ''}><summary>Write an email</summary><form method="post" action="/clients/${id}/email" class="stack">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="form" value="email">
<label>To ${select('contact_id', mailable.map((p) => [p.contact_id, `${p.full_name} <${p.email}>`]), te.contact_id ?? null)}</label>
<label>Kind ${select('purpose', [['service', 'About their own work with us'], ['marketing', 'Marketing (only to people who agreed)']], te.purpose ?? 'service')}</label>
<label>Subject <input name="subject" value="${te.subject ?? ''}" required></label><label>Message <textarea name="body" rows="8" required>${te.body ?? ''}</textarea></label>
<p class="muted">${email?.plugin?.ready ? 'Paul checks again just before sending that this person may be emailed, then sends it and keeps a copy in the client\'s comms folder.' : `It will wait in the queue: ${email?.plugin?.why ?? 'email is not set up.'}`}</p><button>Send</button></form></details>` : ''}
${queued.length ? html`<h3>Email not sent yet</h3>${table(['Queued', 'To', 'Subject', 'State'], queued.map((q) => [f.when(q.created_at), q.to_name ?? '', q.subject ?? '', html`${emailBadge(q.status)}${q.last_error ? html` <span class="muted">${q.last_error}</span>` : ''}`]))}` : ''}
${table(['When', 'How', 'What', 'Who'], ints.map((i) => [f.when(i.occurred_at), label(i.channel), html`<b>${sensitiveText(u, i, 'subject')}</b>${i.client_id !== id ? html` <span class="muted">(at ${clientName(u, i.client_id)})</span>` : ''}<br>${i.sensitive && !u.seeSensitive ? '' : i.summary_md ?? ''}`, [i.staff, i.contact].filter(Boolean).join(' · ')]), 'Nothing recorded yet.')}</section>
${u.manageUsers ? accessSection(ctx, id) : ''}
${files.length ? html`<section><h2>Files</h2>${table(['File', 'Kind', 'Changed', ''], files.map((x) => [x.rel_path.replace(/^clients\/[^/]+\//, ''), label(x.kind), f.date(x.modified_at), x.status === 'present' ? '' : raw(`<span class="badge late">${x.status}</span>`)]))}<p class="muted">Open these from the client's folder in the shared workspace.</p></section>` : ''}` });
  }
  function accessSection(ctx, id) {
    const who = all('SELECT v.access, v.via, u.display_name, u.role FROM v_user_clients v JOIN users u ON u.id = v.user_id WHERE v.client_id = ? AND u.all_clients = 0 ORDER BY u.display_name', id);
    const others = all("SELECT id, display_name, role FROM users WHERE status IN ('active', 'invited') AND all_clients = 0 ORDER BY display_name");
    return html`<section><h2>Who can see this client</h2><p class="muted">Owners, managers and anyone with every client, plus:</p>
${table(['Who', 'Role', 'Access', 'Through'], who.map((w) => [w.display_name, w.role, w.access, w.via]), 'No one else.')}
<form method="post" action="/clients/${id}/access" class="inline">${csrfField(ctx.session.csrf)}${back(`/clients/${id}`)}<label>Give ${select('user_id', others.map((o) => [o.id, `${o.display_name} (${o.role})`]))}</label><label>Access ${select('access', [['write', 'Read and change'], ['read', 'Read only'], ['none', 'No longer']])}</label><button>Grant</button></form></section>`;
  }
  const clientName = (u, id) => (domain.access.accessTo(u, id) ? one('SELECT name FROM clients WHERE id = ?', id)?.name : 'another client');

  function logForm(ctx, target, people, here, t = {}) {
    return html`<form method="post" action="/interactions" class="stack">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="form" value="log">
${target.client_id ? html`<input type="hidden" name="client_id" value="${target.client_id}">` : ''}${target.work_item_id ? html`<input type="hidden" name="work_item_id" value="${target.work_item_id}">` : ''}
<div class="inline"><label>How ${select('channel', CHANNELS.map((c) => [c, label(c)]), t.channel ?? 'call')}</label>
<label>With ${select('contact_id', people.map((p) => [p.contact_id, p.full_name]), t.contact_id ?? null, { blank: '—' })}</label></div>
<label>Subject <input name="subject" value="${t.subject ?? ''}" required></label>
<label>What was said or done <textarea name="summary" rows="3">${t.summary ?? ''}</textarea></label>
<label class="check"><input type="checkbox" name="sensitive"> Sensitive (health, money worries, bereavement): hidden from the AI and from staff without access</label>
<button>Save</button></form>`;
  }
  function addTask(ctx, target, here) {
    return html`<details><summary>Add a task</summary><form method="post" action="/tasks" class="inline">${csrfField(ctx.session.csrf)}${back(here)}
${Object.entries(target).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<label>Task <input name="title" required></label><label>Due <input type="date" name="due_date"></label><button>Add</button></form></details>`;
  }
  function taskTable(ctx, rows, here, { who = false } = {}) {
    const now = new Date(clock()).toISOString();
    return table(['Task', 'Client', 'Due', ...(who ? ['Who'] : []), ''], rows.map((t) => [
      t.work_item_id ? link(`/work/${t.work_item_id}`, t.title) : t.title,
      t.client_id ? clientLink(t.client_id, t.client ?? clientName(ctx.user, t.client_id)) : '',
      html`${f.date(t.due_at)}${t.due_at && t.due_at < now ? raw(' <span class="badge late">overdue</span>') : ''}`,
      ...(who ? [t.who ?? ''] : []),
      ctx.user.canWrite && (!t.client_id || editable(ctx.user, t.client_id)) ? html`<form method="post" action="/tasks/${t.id}/done">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${t.version}"><button class="small">Done</button></form>` : '',
    ]), 'No open tasks.');
  }

  function person(ctx, id) {
    const u = ctx.user;
    const p = domain.access.person(u, id);
    const roles = all(`SELECT k.*, c.name client FROM contacts k JOIN clients c ON c.id = k.client_id WHERE k.person_id = ? AND k.client_id IN (${sees(u)}) ORDER BY k.ended_at IS NOT NULL, c.name`, id);
    const hidden = one(`SELECT count(*) n FROM contacts k WHERE k.person_id = ? AND k.client_id NOT IN (${sees(u)})`, id).n;
    const can = u.canWrite && roles.some((r) => editable(u, r.client_id)) && !p.erased_at;
    const blocks = all('SELECT channel, purpose, reason FROM contact_preferences WHERE person_id = ? AND ended_at IS NULL', id);
    return render(ctx, { title: p.full_name, nav: '/clients', body: html`
<h1>${p.full_name}</h1>
${p.care_flag ? html`<p class="care-note">Handle with care${u.seeSensitive ? html`: ${label(p.care_flag)}` : ''}.</p>` : ''}
<p>${p.email ?? 'No email'} · ${p.phone ?? 'No phone'}</p>
${blocks.length ? html`<p class="muted">Not to be contacted: ${blocks.map((b) => `${label(b.channel)} (${label(b.purpose)}, ${label(b.reason)})`).join('; ')}</p>` : ''}
<h2>Roles</h2>${table(['Client', 'Role', 'Since', ''], roles.map((r) => [clientLink(r.client_id, r.client), r.role_title ?? '', f.date(r.created_at), r.ended_at ? `ended ${f.date(r.ended_at)}` : '']))}
${hidden ? html`<p class="muted">Also known at ${hidden} client${hidden === 1 ? '' : 's'} you do not look after.</p>` : ''}
${can ? html`<h2>Edit</h2><form method="post" action="/people/${id}" class="inline">${csrfField(ctx.session.csrf)}${back(`/people/${id}`)}<input type="hidden" name="version" value="${p.version}">
<label>Name <input name="full_name" value="${p.full_name}" required></label><label>Email <input type="email" name="email" value="${p.email ?? ''}"></label><label>Phone <input name="phone" value="${p.phone ?? ''}"></label><button>Save</button></form>` : ''}` });
  }

  // ---------- work ----------
  // yesNo: a yes/no detail is a choice that can be left blank (not known), not a tick box that reads blank as no.
  function detailFields(schema, values = {}, typedValues = {}, { prefix = 'd_', yesNo = false } = {}) {
    return Object.entries(schema?.properties ?? {}).map(([k, s]) => {
      const req = (schema.required ?? []).includes(k);
      const name = `${prefix}${k}`;
      let v = typedValues[name] ?? values[k];
      if (k.endsWith('_minor') && typeof v === 'number') v = (v / 100).toFixed(v % 100 ? 2 : 0);
      if (Array.isArray(v)) v = v.join(', ');
      const text = `${label(k.replace(/_minor$/, ''))}${k.endsWith('_minor') ? ' (£)' : ''}`;
      if (s.type === 'object' || (s.type === 'array' && s.items?.type === 'object')) return '';
      if (s.type === 'boolean' && yesNo) return html`<label>${text} ${select(name, [['true', 'Yes'], ['false', 'No']], v == null || v === '' ? null : String(v), { blank: 'Not known' })}</label>`;
      if (s.type === 'boolean') return html`<label class="check"><input type="checkbox" name="${name}" ${v ? raw('checked') : ''}> ${text}</label>`;
      if (s.enum) return html`<label>${text} ${select(name, s.enum.map((e) => [e, label(e)]), v ?? null, { blank: req ? null : '—', required: req })}</label>`;
      const type = s.format === 'date' ? 'date' : 'text';
      return html`<label>${text}${req ? ' *' : ''} <input type="${type}" name="${name}" value="${v ?? ''}" ${req ? raw('required') : ''}></label>`;
    });
  }

  function newWork(ctx, clientId) {
    const c = domain.access.client(ctx.user, clientId, { write: true });
    const key = ctx.query.get('pipeline');
    const p = domain.pipeline(key);
    const t = typed(ctx, 'new-work');
    const sites = all('SELECT s.id, s.line1, s.town FROM client_sites cs JOIN sites s ON s.id = cs.site_id WHERE cs.client_id = ? AND cs.to_date IS NULL', clientId);
    const people = all('SELECT k.id, p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL', clientId);
    return render(ctx, { title: 'New work', nav: '/clients', body: html`
<p class="crumbs">${clientLink(c.id, c.name)} ›</p><h1>New ${label(key)} work for ${c.name}</h1>
<form method="post" action="/clients/${clientId}/work" class="stack">${csrfField(ctx.session.csrf)}${back(`/clients/${clientId}/work/new?pipeline=${key}`)}<input type="hidden" name="form" value="new-work"><input type="hidden" name="pipeline" value="${key}">
<label>Title <input name="title" value="${t.title ?? ''}" required></label>
<div class="inline"><label>Value (£) <input name="value" value="${t.value ?? ''}" inputmode="decimal"></label><label>Due <input type="date" name="due_date" value="${t.due_date ?? ''}"></label>
${p.service_levels ? html`<label>Priority ${select('priority', Object.entries(p.service_levels).map(([k, s]) => [k, `${label(k)} (respond in ${s.respond_hours} h)`]), t.priority ?? 'normal')}</label>` : ''}</div>
<div class="inline"><label>Where ${select('site_id', sites.map((s) => [s.id, `${s.line1}, ${s.town}`]), t.site_id ?? sites[0]?.id ?? null, { blank: '—' })}</label>
<label>Main person ${select('contact_id', people.map((k) => [k.id, k.full_name]), t.contact_id ?? people[0]?.id ?? null, { blank: '—' })}</label></div>
${Object.keys(p.details_schema?.properties ?? {}).length ? html`<fieldset><legend>Details for ${label(key)}</legend><div class="inline">${detailFields(p.details_schema, {}, t)}</div></fieldset>` : ''}
<button>Create</button></form>` });
  }

  function work(ctx, id) {
    const u = ctx.user;
    const w = domain.access.workItem(u, id);
    const c = one('SELECT id, name FROM clients WHERE id = ?', w.client_id);
    const can = editable(u, w.client_id);
    const p = pack.pipelines[w.pipeline] ?? { stages: [w.stage] };
    const d = JSON.parse(w.details_json || '{}');
    const team = all("SELECT t.*, u.display_name FROM work_item_team t JOIN users u ON u.id = t.user_id WHERE t.work_item_id = ? AND t.to_date IS NULL ORDER BY t.is_lead DESC", id);
    const hist = all('SELECT * FROM v_ai_stage_history WHERE work_item_id = ? ORDER BY entered_at', id);
    const apts = all(`SELECT a.*, (SELECT group_concat(u.display_name, ', ') FROM appointment_staff s JOIN users u ON u.id = s.user_id WHERE s.appointment_id = a.id) staff FROM appointments a WHERE a.work_item_id = ? ORDER BY a.starts_at DESC LIMIT 20`, id);
    const tasks = all("SELECT t.*, u.display_name who FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to WHERE t.work_item_id = ? AND t.done_at IS NULL ORDER BY t.due_at", id);
    const ints = all(`SELECT i.*, (SELECT group_concat(u.display_name, ', ') FROM interaction_staff s JOIN users u ON u.id = s.user_id WHERE s.interaction_id = i.id) staff FROM interactions i WHERE i.work_item_id = ? ORDER BY i.occurred_at DESC LIMIT 25`, id);
    const people = all('SELECT k.id contact_id, p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL', w.client_id);
    const staffChoices = u.seesEveryone ? all(`SELECT u.id, u.display_name FROM users u JOIN v_user_clients v ON v.user_id = u.id AND v.client_id = ? WHERE u.status = 'active' ORDER BY u.display_name`, w.client_id) : [];
    const here = `/work/${id}`;
    const tb = typed(ctx, 'book');
    const site = w.site_id ? one('SELECT line1, town, postcode FROM sites WHERE id = ?', w.site_id) : null;
    return render(ctx, { title: w.title, nav: '/pipeline', body: html`
<p class="crumbs">${clientLink(c.id, c.name)} ›</p>
<h1>${w.title} ${w.closed_at ? html`<span class="badge closed">${label(w.outcome)}</span>` : ''}</h1>
<p class="muted">${label(w.pipeline)} · ${f.money(w.value_minor)}${w.probability != null ? ` · ${w.probability}% likely` : ''}${w.due_at ? ` · due ${f.date(w.due_at)}` : ''}${site ? ` · ${site.line1}, ${site.town}` : ''}${w.priority ? ` · ${label(w.priority)} priority` : ''}</p>
${w.priority ? html`<p class="muted">Respond by ${f.when(w.respond_by)}${w.responded_at ? ` (responded ${f.when(w.responded_at)})` : ''}; fix by ${f.when(w.resolve_by)}.</p>` : ''}
<ol class="stages">${p.stages.map((s) => {
      const i = p.stages.indexOf(s); const at = p.stages.indexOf(w.stage);
      const cls = s === w.stage ? 'now' : i < at ? 'past' : '';
      return html`<li class="${cls}">${can && !w.closed_at && s !== w.stage ? html`<form method="post" action="/work/${id}/stage">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${w.version}"><input type="hidden" name="stage" value="${s}"><button class="stage">${label(s)}</button></form>` : label(s)}</li>`;
    })}</ol>
<div class="grid">
<section><h2>Details</h2>${table(['', ''], Object.entries(d).filter(([, v]) => typeof v !== 'object' || Array.isArray(v)).map(([k, v]) => [label(k.replace(/_minor$/, '')), k.endsWith('_minor') ? f.money(v) : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)]), 'No details.')}
${can && !w.closed_at ? html`<details><summary>Edit</summary><form method="post" action="/work/${id}/edit" class="stack">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${w.version}">
<label>Title <input name="title" value="${w.title}" required></label><div class="inline"><label>Value (£) <input name="value" value="${(w.value_minor / 100).toFixed(w.value_minor % 100 ? 2 : 0)}"></label><label>Due <input type="date" name="due_date" value="${w.due_at ? f.day(Date.parse(w.due_at)) : ''}"></label></div>
<div class="inline">${detailFields(p.details_schema, d)}</div><button>Save</button></form></details>
<details><summary>Close as lost or cancelled</summary><form method="post" action="/work/${id}/close" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${w.version}">
${select('outcome', [['lost', 'Lost'], ['cancelled', 'Cancelled']])}<label>Reason <input name="lost_reason"></label><button>Close</button></form></details>` : ''}</section>
<section><h2>Team</h2>${table(['Who', 'Role'], team.map((t) => [html`${t.display_name}${t.is_lead ? raw(' <span class="badge">lead</span>') : ''}`, label(t.role)]))}
<h2>Stages so far</h2>${table(['Stage', 'From', 'Days'], hist.map((h) => [label(h.stage), f.date(h.entered_at), h.days_in_stage == null ? '' : String(Math.round(h.days_in_stage))]))}</section>
</div>
${(extensions.workSections ?? []).map((fn) => fn(ctx, w))}
${signaturesSection(ctx, w, can)}
<section><h2>Appointments</h2>${table(['When', 'What', 'Who', 'Status'], apts.map((a) => [f.when(a.starts_at), link(`/appointments/${a.id}`, label(a.kind)), a.staff ?? '', stageBadge(a.status, a.status !== 'booked')]), 'None yet.')}
${can && !w.closed_at ? html`<details ${tb.date ? raw('open') : ''}><summary>Book</summary><form method="post" action="/work/${id}/appointments" class="stack">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="form" value="book">
<div class="inline"><label>Kind <input name="kind" value="${tb.kind ?? defaultKind(w)}" required></label><label>Date <input type="date" name="date" value="${tb.date ?? f.day(clock() + 86_400_000)}" required></label><label>Time <input type="time" name="time" value="${tb.time ?? '09:00'}" required></label>
<label>Minutes <input type="number" name="mins" value="${tb.mins ?? 60}" min="10" max="600"></label>
${staffChoices.length ? html`<label>Who ${select('staff', staffChoices.map((s) => [s.id, s.display_name]), tb.staff ?? u.id)}</label>` : ''}</div>
<label>Notes <input name="notes" value="${tb.notes ?? ''}"></label>
${tb.date ? html`<label>Reason to book over the other visit <input name="clash_reason" placeholder="Only if you mean to double-book"></label>` : ''}
<button>Book</button></form></details>` : ''}</section>
<section><h2>Tasks</h2>${taskTable(ctx, tasks, here, { who: true })}${can ? addTask(ctx, { work_item_id: id }, here) : ''}</section>
<section><h2>History</h2>${can ? html`<details><summary>Log a call, email, visit or note</summary>${logForm(ctx, { work_item_id: id }, people, here)}</details>` : ''}
${table(['When', 'How', 'What', 'Who'], ints.map((i) => [f.when(i.occurred_at), label(i.channel), html`<b>${sensitiveText(u, i, 'subject')}</b><br>${i.sensitive && !u.seeSensitive ? '' : i.summary_md ?? ''}`, i.staff ?? '']), 'Nothing recorded yet.')}</section>` });
  }
  const defaultKind = (w) => ({ care_ticket: 'callout', renewal: 'service', deal: 'visit', project: 'meeting', agreement: 'visit' })[w.item_type] ?? 'visit';

  // ---------- signatures ----------
  const sigBadge = (st) => raw(`<span class="badge ${{ waiting: '', signed: 'closed', declined: 'late', expired: 'late', cancelled: 'closed' }[st]}">${st}</span>`);
  const shortPath = (p) => p.replace(/^clients\/[^/]+\//, '');
  function signaturesSection(ctx, w, can) {
    const rows = all('SELECT s.*, p.full_name FROM signature_requests s JOIN people p ON p.id = s.signer_person_id WHERE s.work_item_id = ? ORDER BY s.created_at DESC', w.id);
    const docs = can && !w.closed_at ? all("SELECT id, rel_path FROM files WHERE client_id = ? AND status = 'present' AND kind IN ('agreement', 'deliverable') ORDER BY modified_at DESC LIMIT 50", w.client_id) : [];
    if (!rows.length && !docs.length) return '';
    const people = all('SELECT k.person_id, p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = ? AND k.ended_at IS NULL AND p.erased_at IS NULL', w.client_id);
    return html`<section><h2>Signatures</h2>${table(['Document', 'Signer', 'State', 'When'], rows.map((s) => [link(`/signatures/${s.id}`, s.title), html`${s.full_name}${s.signer_capacity ? html` <span class="muted">(${s.signer_capacity})</span>` : ''}`, sigBadge(s.status), f.date(s.signed_on ? `${s.signed_on}T12:00:00Z` : s.closed_at ?? s.created_at)]), 'None yet.')}
${docs.length ? html`<details><summary>Ask someone to sign</summary><form method="post" action="/signatures" class="stack">${csrfField(ctx.session.csrf)}${back(`/work/${w.id}`)}<input type="hidden" name="work_item_id" value="${w.id}">
<label>Document ${select('file_id', docs.map((d) => [d.id, shortPath(d.rel_path)]))}</label><label>What it is <input name="title" required></label>
<div class="inline"><label>Who signs ${select('signer_person_id', people.map((p) => [p.person_id, p.full_name]))}</label><label>Signing as <input name="signer_capacity" placeholder="themselves, director, attorney…"></label>
<label>How ${select('method', [['paper', 'On paper'], ...(domain.signing?.ready ? [['service', 'Signing service (needs a PDF)']] : [])])}</label></div><button>Ask</button></form></details>` : ''}</section>`;
  }
  function signature(ctx, id) {
    const u = ctx.user;
    const s = domain.access.signature(u, id);
    const c = one('SELECT id, name FROM clients WHERE id = ?', s.client_id);
    const w = s.work_item_id ? one('SELECT id, title FROM work_items WHERE id = ?', s.work_item_id) : null;
    const file = one('SELECT * FROM files WHERE id = ?', s.file_id);
    const fileName = (fid) => shortPath(one('SELECT rel_path FROM files WHERE id = ?', fid)?.rel_path ?? '');
    const who = one('SELECT full_name FROM people WHERE id = ?', s.signer_person_id);
    const can = editable(u, s.client_id) && s.status === 'waiting';
    const scans = can && s.method === 'paper' ? all("SELECT id, rel_path, first_seen_at FROM files WHERE client_id = ? AND status = 'present' AND source = 'staff_drop' AND id <> ? ORDER BY first_seen_at DESC LIMIT 30", s.client_id, s.file_id) : [];
    const here = `/signatures/${id}`;
    const sent = one("SELECT status, last_error FROM plugin_outbox WHERE plugin = 'esign' AND record_id = ? AND action = 'request'", id);
    const folder = one('SELECT folder_name FROM clients WHERE id = ?', s.client_id).folder_name;
    return render(ctx, { title: s.title, nav: '/clients', body: html`<p class="crumbs">${clientLink(c.id, c.name)} ›${w ? html` ${link(`/work/${w.id}`, w.title)} ›` : ''}</p>
<h1>${s.title} ${sigBadge(s.status)}</h1>
<dl class="facts"><dt>Signer</dt><dd>${who.full_name}${s.signer_capacity ? `, ${s.signer_capacity}` : ''}</dd><dt>How</dt><dd>${s.method === 'paper' ? 'On paper' : 'Signing service'}${s.method === 'service' && s.status === 'waiting' && sent?.status === 'done' && domain.signing?.note ? ` · ${domain.signing.note}` : ''}${sent && sent.status !== 'done' ? html` · ${sent.status === 'dead' ? 'not sent' : 'waiting to be sent'}${sent.last_error ? html` <span class="problem">${sent.last_error}</span>` : ''}` : ''}</dd>
<dt>Document</dt><dd>${file.source === 'server' && file.rel_path.endsWith('.html') ? link(`/files/${file.id}/open`, shortPath(file.rel_path)) : shortPath(file.rel_path)}</dd>
<dt>Asked</dt><dd>${f.when(s.created_at)} by ${one('SELECT display_name FROM users WHERE id = ?', s.requested_by)?.display_name}</dd>
${s.status === 'signed' ? html`<dt>Signed</dt><dd>${f.date(`${s.signed_on}T12:00:00Z`)}</dd><dt>Signed copy</dt><dd>${fileName(s.signed_file_id)}</dd>${s.evidence_file_id ? html`<dt>Evidence</dt><dd>${fileName(s.evidence_file_id)}</dd>` : ''}${s.confirmed_by ? html`<dt>Checked by</dt><dd>${one('SELECT display_name FROM users WHERE id = ?', s.confirmed_by)?.display_name}</dd>` : ''}` : ''}
${s.close_note ? html`<dt>Note</dt><dd>${s.close_note}</dd>` : ''}</dl>
${file.sha256 !== s.document_sha256 ? html`<p class="problem">The document has changed since this was asked for. Cancel it and ask again.</p>` : ''}
${can && s.method === 'paper' ? html`<section><h2>Signed on paper</h2><ol><li>${file.source === 'server' && file.rel_path.endsWith('.html') ? link(`/files/${file.id}/open`, 'Open the document') : 'Open the document from the folder'}, print it and have it signed.</li>
<li>Scan it and save the scan in <code>clients/${folder}/agreements</code>.</li><li><form method="post" action="${here}/check" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<button class="small">Check the folder now</button></form></li><li>Choose the scan and confirm.</li></ol>
${scans.length ? html`<form method="post" action="${here}/confirm" class="stack">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${s.version}">
<label>The scan ${select('signed_file_id', scans.map((x) => [x.id, `${shortPath(x.rel_path)} (found ${f.date(x.first_seen_at)})`]))}</label><label>Date signed <input type="date" name="signed_on" value="${today()}" required></label>
<label class="check"><input type="checkbox" name="checked"> I have opened the scan. It is this document, signed by ${who.full_name}.</label><button>Confirm</button></form>` : html`<p class="muted">No scan found in the folder yet.</p>`}</section>` : ''}
${can ? html`<details><summary>Not going to be signed</summary><form method="post" action="${here}/close" class="inline">${csrfField(ctx.session.csrf)}${back(here)}<input type="hidden" name="version" value="${s.version}"><label>Because ${select('status', [['cancelled', 'We cancelled it'], ['declined', 'They said no']])}</label><label>Reason <input name="close_note" required></label><button>Close</button></form></details>` : ''}` });
  }

  function appointment(ctx, id) {
    const u = ctx.user;
    const a = domain.access.appointment(u, id);
    const c = one('SELECT id, name FROM clients WHERE id = ?', a.client_id);
    const w = a.work_item_id ? one('SELECT id, title FROM work_items WHERE id = ?', a.work_item_id) : null;
    const site = a.site_id ? one('SELECT line1, town, postcode FROM sites WHERE id = ?', a.site_id) : null;
    const contact = a.contact_id ? one('SELECT p.full_name, coalesce(k.phone, p.phone) phone FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ?', a.contact_id) : null;
    const staff = all('SELECT u.display_name, s.role FROM appointment_staff s JOIN users u ON u.id = s.user_id WHERE s.appointment_id = ? ORDER BY s.role', id);
    const parties = all('SELECT p.client_id, p.role FROM appointment_parties p WHERE p.appointment_id = ?', id);
    const rec = a.interaction_id ? one('SELECT * FROM interactions WHERE id = ?', a.interaction_id) : null;
    const can = u.canWrite && a.status === 'booked' && (a.onIt || editable(u, a.client_id));
    const Kind = label(a.kind).replace(/^./, (x) => x.toUpperCase());
    return render(ctx, { title: Kind, nav: '/diary', body: html`
<p class="crumbs">${clientLink(c.id, c.name)} ›${w ? html` ${link(`/work/${w.id}`, w.title)} ›` : ''}</p>
<h1>${Kind}: ${f.when(a.starts_at)}–${f.time(a.ends_at)} ${stageBadge(a.status, a.status !== 'booked')}</h1>
<p>${site ? `${site.line1}, ${site.town} ${site.postcode ?? ''}` : 'No address'}${contact ? ` · ${contact.full_name}${contact.phone ? ` (${contact.phone})` : ''}` : ''}</p>
<p class="muted">Staff: ${staff.map((s) => `${s.display_name} (${s.role})`).join(', ')}${parties.length ? ` · with ${parties.map((p) => `${clientName(u, p.client_id)} (${p.role})`).join(', ')}` : ''}</p>
${a.notes ? html`<p>Notes: ${a.notes}</p>` : ''}${a.clash_reason ? html`<p class="muted">Booked over another visit: ${a.clash_reason}</p>` : ''}
${rec ? html`<section><h2>What happened</h2><p><b>${sensitiveText(u, rec, 'subject')}</b></p><p>${rec.sensitive && !u.seeSensitive ? '' : rec.summary_md ?? ''}</p></section>` : ''}
${can ? html`<section><h2>Record the outcome</h2><form method="post" action="/appointments/${id}/attend" class="stack">${csrfField(ctx.session.csrf)}${back(`/appointments/${id}`)}<input type="hidden" name="version" value="${a.version}">
<div class="inline"><label>Outcome ${select('status', [['done', 'Done'], ['no_show', 'No one in'], ['cancelled', 'Cancelled']], 'done')}</label><label>How ${select('channel', [['visit', 'Visit'], ['meeting', 'Meeting'], ['call', 'Call']], a.site_id ? 'visit' : 'meeting')}</label></div>
<label>Subject <input name="subject" value="${label(a.kind).replace(/^./, (x) => x.toUpperCase())} done"></label>
<label>What was done <textarea name="summary" rows="3"></textarea></label>
<label class="check"><input type="checkbox" name="sensitive"> Sensitive</label><button>Save</button></form></section>` : ''}` });
  }

  function pipelineScreen(ctx) {
    const u = ctx.user;
    const key = ctx.query.get('pipeline') && pack.pipelines[ctx.query.get('pipeline')] ? ctx.query.get('pipeline') : Object.keys(pack.pipelines)[0];
    const mine = ctx.query.get('mine') === '1';
    const rows = all(`SELECT * FROM v_ai_active_pipeline WHERE pipeline = ? AND client_id IN (${sees(u)}) ${mine ? 'AND work_item_id IN (SELECT work_item_id FROM work_item_team WHERE user_id = ? AND to_date IS NULL)' : ''} ORDER BY updated_at DESC LIMIT 400`, key, ...(mine ? [u.id] : []));
    const p = pack.pipelines[key];
    return render(ctx, { title: 'Work', nav: '/pipeline', body: html`
<h1>Work</h1><p class="row">${Object.keys(pack.pipelines).map((k) => (k === key ? html`<b>${label(k)}</b>` : link(`/pipeline?pipeline=${k}${mine ? '&mine=1' : ''}`, label(k))))} · ${mine ? link(`/pipeline?pipeline=${key}`, 'Everyone\'s') : link(`/pipeline?pipeline=${key}&mine=1`, 'Just mine')}</p>
<div class="board">${p.stages.map((s) => { const r = rows.filter((x) => x.stage === s); return html`<div class="col"><h3>${label(s)} <span class="muted">${r.length}${r.length ? ` · ${f.money(r.reduce((n, x) => n + (x.value_minor ?? 0), 0))}` : ''}</span></h3>${r.slice(0, 40).map((x) => html`<a class="card" href="/work/${x.work_item_id}"><b>${x.title}</b><br><span class="muted">${x.client}${x.assigned_to ? ` · ${x.assigned_to}` : ''}</span></a>`)}${r.length > 40 ? html`<p class="muted">and ${r.length - 40} more</p>` : ''}</div>`; })}</div>` });
  }

  function tasksScreen(ctx) {
    const u = ctx.user;
    const mine = all(`SELECT t.*, c.name client FROM tasks t LEFT JOIN clients c ON c.id = t.client_id WHERE t.assigned_to = ? AND t.done_at IS NULL AND t.archived_at IS NULL ORDER BY t.due_at IS NULL, t.due_at`, u.id);
    const team = u.seesEveryone ? all(`SELECT o.task_id id, o.title, o.due_at, o.client_id, o.client, o.work_item_id, o.assigned_to who, t.version FROM v_ai_overdue_tasks o JOIN tasks t ON t.id = o.task_id ORDER BY o.due_at LIMIT 100`) : [];
    return render(ctx, { title: 'Tasks', nav: '/tasks', body: html`
<h1>Tasks</h1><section><h2>Yours</h2>${taskTable(ctx, mine, '/tasks')}${u.canWrite ? addTask(ctx, {}, '/tasks') : ''}</section>
${u.seesEveryone ? html`<section><h2>Overdue across the firm</h2>${taskTable(ctx, team, '/tasks', { who: true })}</section>` : ''}` });
  }

  function users(ctx) {
    if (!ctx.user.manageUsers) throw new NotFound();
    const rows = all(`SELECT u.*, (SELECT group_concat(t.name, ', ') FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = u.id AND m.to_date IS NULL) teams,
      (SELECT count(*) FROM v_user_clients v WHERE v.user_id = u.id) clients FROM users u ORDER BY u.status = 'left', u.display_name`);
    const t = typed(ctx, 'invite');
    return render(ctx, { title: 'People who sign in', nav: '/admin/users', body: html`<h1>People who sign in</h1>
${table(['Name', 'Email', 'Role', 'Clients', 'Teams', 'Status', ''], rows.map((u) => [u.display_name, u.email, u.role, u.all_clients ? 'all' : String(u.clients), u.teams ?? '', html`${label(u.status)}${u.ends_at ? html`<br><span class="muted">until ${f.date(u.ends_at)}</span>` : ''}`,
      u.status === 'left' || u.id === ctx.user.id ? '' : html`<form method="post" action="/admin/users/${u.id}/status">${csrfField(ctx.session.csrf)}${back('/admin/users')}<input type="hidden" name="version" value="${u.version}"><input type="hidden" name="status" value="${u.status === 'suspended' ? 'active' : 'suspended'}"><button class="small">${u.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button></form>`]), 'Nobody yet.', { keep: true })}
<section><h2>Invite someone</h2><p class="muted">They sign in with their work account; Paul links it to this invitation the first time, by their verified email.</p>
<form method="post" action="/admin/users" class="inline">${csrfField(ctx.session.csrf)}${back('/admin/users')}<input type="hidden" name="form" value="invite">
<label>Name <input name="display_name" value="${t.display_name ?? ''}" required></label><label>Work email <input type="email" name="email" value="${t.email ?? ''}" required></label>
<label>Role ${select('role', Object.keys(config.roles ?? {}).map((r) => [r, r]), t.role ?? 'staff')}</label><label class="check"><input type="checkbox" name="all_clients"> Sees every client</label><label>Last day (temporary staff) <input type="date" name="ends_on" value="${t.ends_on ?? ''}"></label><button>Invite</button></form></section>` });
  }

  // What a module builds its screens from: Paul's page frame, form helpers and escaping.
  const kit = { html, raw, table, select, csrfField, label, f, link, clientLink, stageBadge, back, typed, render, sees, editable, today, one, all, taskTable, addTask, sigBadge, signing: domain.signing, page };
  return {
    kit, today: today_, users, files: filesScreen, email: emailScreen, proposals, proposal, connectAi, aiPeople, aiLog, diary, clients, newClient, client360, person, newWork, work, appointment, pipeline: pipelineScreen, tasks: tasksScreen, signature,
    notFound: (ctx) => render(ctx, { title: 'Not found', body: html`<h1>Not found</h1><p>${new NotFound().message}. ${link('/', 'Back to today')}</p>` }),
  };
}
