// SPDX-License-Identifier: AGPL-3.0-or-later
// Incidents, safeguarding concerns and complaints, and who outside the home was told (docs/CARE-DESIGN.md, "Incidents").
// Paul asks for a decision about each body and remembers it. It never decides, and it sends nothing.

import { DAY, iso } from './base.mjs';

const URGENT = ['serious', 'death'];

export function incidents(b, care) {
  const { one, all, clock, inTx, needSee, need, opt, key, when, access, newId, localDate, localTime, version, Refused, NotFound } = b;
  const P = b.care.incidents;
  // Whoever may change safeguarding matters takes the decisions: managers and the owner, unless config.yaml says otherwise.
  const isLead = (user) => user.mayChange('safeguarding');
  const needLead = (user) => { if (!isLead(user)) throw new Refused('Only a manager decides that.'); };
  const infoOf = (i) => (i.safeguarding ? 'safeguarding' : i.kind === 'complaint' ? 'complaints' : 'incidents');
  const mayOpen = (user, i) => user.maySee(infoOf(i)) && (i.client_id ? !!access.accessTo(user, i.client_id) : user.allClients || i.reported_by === user.id);
  function incident(user, id) {
    const i = one('SELECT * FROM v_care_incidents WHERE id = ?', id);
    if (!i || !mayOpen(user, i)) throw new NotFound();
    return i;
  }
  const changeable = (user, id) => { const i = incident(user, id); if (!user.mayChange(infoOf(i))) throw new Refused('Your role can read this but not add to it. Tell a senior or a nurse.'); return i; };
  const list = (user, where = '1', ...p) => all(`SELECT * FROM v_care_incidents WHERE ${where} ORDER BY occurred_at DESC, number DESC`, ...p).filter((i) => mayOpen(user, i));
  const entries = (id) => all('SELECT e.*, u.display_name AS recorded_by_name FROM incident_entries e JOIN users u ON u.id = e.recorded_by WHERE e.incident_id = ? ORDER BY e.occurred_at, e.id', id);

  // ---------- who is to be told ----------
  const COLUMN = { incident: 'incident_id', death: 'stay_id', dols: 'check_id' };
  const notices = (subject, id) => all(`SELECT * FROM v_care_notices_current WHERE ${COLUMN[subject]} = ? ORDER BY created_at, id`, id);
  const noticeHistory = (subject, id) => all(`SELECT n.*, u.display_name AS recorded_by_name FROM care_notices n JOIN users u ON u.id = n.recorded_by WHERE n.${COLUMN[subject]} = ? ORDER BY n.created_at, n.id`, id);
  const bodiesFor = (i) => (i.outcome === 'error' ? [] : [...new Set([...(i.resident_id && i.kind !== 'complaint' ? P.decide.resident : []), ...(i.safeguarding ? P.decide.safeguarding : []), ...(URGENT.includes(i.harm) ? P.decide.serious : []), ...(P.decide.kind[i.kind] ?? [])])]);
  const undecided = (i) => { const done = new Set(notices('incident', i.id).map((n) => n.body)); return bodiesFor(i).filter((k) => !done.has(k)); };
  // Deaths, and answers to a DoLS application: the CQC is the body to decide about.
  const EVENTS = {
    death: `SELECT s.id, s.to_at AS at, r.client_id, r.id AS resident_id, p.full_name, 'Death' AS what FROM stays s JOIN residents r ON r.id = s.resident_id JOIN people p ON p.id = r.person_id WHERE s.end_reason = 'deceased'`,
    dols: `SELECT k.id, k.done_at AS at, r.client_id, r.id AS resident_id, p.full_name, CASE k.kind WHEN 'dols' THEN 'DoLS authorised' ELSE 'DoLS not authorised' END AS what FROM checks k JOIN residents r ON r.client_id = k.client_id JOIN people p ON p.id = r.person_id
      WHERE k.kind IN ('dols', 'dols_refused') AND NOT EXISTS (SELECT 1 FROM checks c WHERE c.corrects = k.id)`,
  };
  const events = () => ['death', 'dols'].flatMap((subject) => all(EVENTS[subject]).map((e) => ({ subject, ...e })));
  function event(user, id) {
    needLead(user);
    const e = events().find((x) => x.id === id);
    if (!e || !access.accessTo(user, e.client_id)) throw new NotFound();
    return e;
  }
  // Everything still waiting for a decision. What happened before this record began is left out: the old record has it.
  function waiting(user) {
    if (!isLead(user)) return [];
    const began = b.homeUnit()?.created_at ?? ''; const has = new Set(all("SELECT coalesce(stay_id, check_id) x FROM care_notices WHERE body = 'cqc' AND incident_id IS NULL").map((n) => n.x));
    return [
      ...all("SELECT * FROM v_care_incidents WHERE status = 'open' ORDER BY occurred_at").filter((i) => mayOpen(user, i)).map((i) => ({ subject: 'incident', id: i.id, at: i.occurred_at, full_name: i.full_name, resident_id: i.resident_id, what: `Incident ${i.number}: ${P.kinds[i.kind]}`, look: i.safeguarding == null, bodies: undecided(i) })).filter((x) => x.look || x.bodies.length),
      ...events().filter((e) => e.at >= began && !has.has(e.id) && access.accessTo(user, e.client_id)).map((e) => ({ ...e, look: false, bodies: ['cqc'] })),
    ].sort((x, y) => (x.at < y.at ? -1 : 1));
  }

  // ---------- reporting ----------
  // Anyone who sees residents may report. They may not be able to open it afterwards, and the form says so.
  const mayReport = (user) => user.maySee('residents');
  const taskTitle = (n) => `Incident ${n}: look at it and decide who to tell`;
  function report(user, f) {
    needSee(user, 'residents');
    const kind = key(P.kinds, f.kind, 'what kind it was');
    const r = opt(f.resident_id) ? b.resident(user, f.resident_id) : null;
    if (kind === 'pressure_ulcer' && !r) throw new Refused('Choose the resident.');
    const harm = ['complaint', 'service'].includes(kind) && !opt(f.harm) ? null : key(P.harm, f.harm, 'how badly anyone was hurt');
    const facts = {};
    if (kind === 'fall') { if (['yes', 'no'].includes(f.seen)) facts.seen = f.seen; if (['yes', 'no', 'unknown'].includes(f.head)) facts.hit_head = f.head; if (!facts.seen || !facts.hit_head) throw new Refused('For a fall, say whether anyone saw it and whether they hit their head.'); }
    if (kind === 'pressure_ulcer') { facts.category = key(P.ulcer_categories, f.category, 'the category, or that it is not graded yet'); facts.where = need(f.body_site, 'Where on the body'); if (!['here', 'before', 'unknown'].includes(f.began)) throw new Refused('Say whether it began here.'); facts.began = f.began; }
    if (kind === 'complaint') facts.from = need(f.from_whom, 'Who complained');
    const at = when(f, { back: 90 }); const worried = kind === 'safeguarding' || f.worried === 'on';
    return inTx(user, (tx) => {
      const number = (one('SELECT max(number) n FROM incidents').n ?? 0) + 1;
      const id = tx.insert('incidents', { id: newId('inc'), number, kind, safeguarding: worried ? 1 : null, resident_id: r?.id ?? null, occurred_at: iso(at), place: opt(f.place), harm, what_happened: need(f.what_happened, 'What happened'), done_at_once: opt(f.done_at_once), others: opt(f.others), facts_json: JSON.stringify(facts), reported_by: user.id }).id;
      // The daily record says that it happened and nothing more: the words stay with the incident, in case it becomes a concern.
      if (r && !worried && kind !== 'complaint') b.entry(tx, user, r, { kind: 'incident', at, text: `${P.kinds[kind]}. ${P.harm[harm] ?? ''}${harm ? '. ' : ''}See incident ${number}.`, data: { incident_id: id } });
      remind(tx, user, id);
      return { id, number };
    }).result;
  }
  // One task for the manager while something is undecided. It closes by itself, and comes back if the matter gets worse.
  function remind(tx, user, id) {
    const i = one('SELECT * FROM v_care_incidents WHERE id = ?', id); const waits = i.status === 'open' && (i.safeguarding == null || undecided(i).length > 0);
    const tasks = all('SELECT id, version FROM tasks WHERE title = ? AND client_id IS NULL AND done_at IS NULL', taskTitle(i.number));
    if (!waits) for (const t of tasks) tx.update('tasks', t.id, { done_at: tx.at, done_by: user.id }, { version: t.version });
    if (!waits || tasks.length) return;
    const lead = care.holder('registered_manager')?.user_id ?? one("SELECT id FROM users WHERE role IN ('manager', 'owner') AND status = 'active' ORDER BY role = 'owner', created_at, id LIMIT 1")?.id;
    const soon = i.safeguarding || URGENT.includes(i.harm);
    tx.insert('tasks', { id: newId('tsk'), title: taskTitle(i.number), due_at: iso(soon ? Math.max(localTime(localDate(tx.ms), '17:00'), tx.ms) : localTime(localDate(tx.ms + DAY), '17:00')), assigned_to: lead ?? null });
  }
  const addEntry = (tx, user, i, kind, body, at = tx.ms) => tx.insert('incident_entries', { id: newId('ine'), incident_id: i.id, kind, body, occurred_at: iso(at), recorded_by: user.id }).id;
  // Something found or done later. The harm may turn out worse than it looked, or better.
  function addToIncident(user, id, f) {
    const i = changeable(user, id); const harm = opt(f.harm) ? key(P.harm, f.harm, 'how badly anyone was hurt') : i.harm; const at = when(f, { back: 90 });
    if (iso(at) < i.occurred_at) throw new Refused('That is before it happened.');
    if (harm !== i.harm && i.status === 'closed') throw new Refused('It is closed, so the harm stays as it was. Write what you found, and report a new incident if more has to be done.');
    inTx(user, (tx) => {
      addEntry(tx, user, i, 'update', need(f.text, 'What you found or did'), at);
      if (harm !== i.harm) { tx.update('incidents', i.id, { harm }, { version: version(f.version) }); addEntry(tx, user, i, 'harm', `Harm changed from "${P.harm[i.harm] ?? 'not given'}" to "${P.harm[harm]}".`); remind(tx, user, i.id); }
    });
  }
  // The first decision about every incident. It can later become a concern, but a concern is never taken back.
  function decideSafeguarding(user, id, f) {
    const i = incident(user, id); const yes = f.safeguarding === 'yes';
    if (!yes && f.safeguarding !== 'no') throw new Refused('Choose yes or no.');
    // Someone who reports or finds a worry may always raise it. Only a manager says there is none.
    if (yes ? !user.mayChange(infoOf(i)) : !isLead(user)) throw new Refused('Only a manager decides that.');
    if (i.safeguarding === 1) throw new Refused('It is already a safeguarding concern, and stays one.');
    if (i.safeguarding === 0 && !yes) throw new Refused('That was already decided.');
    if (i.status === 'closed' && yes) throw new Refused('It is closed. Report the concern as a new one and name this number.');
    inTx(user, (tx) => { tx.update('incidents', i.id, { safeguarding: yes ? 1 : 0 }, { version: version(f.version) }); addEntry(tx, user, i, 'safeguarding', `${yes ? 'Now a safeguarding concern' : 'Not a safeguarding concern'}: ${need(f.why, 'Why')}`); remind(tx, user, i.id); });
  }
  function tell(user, subject, id, f) {
    let since;
    const body = key(P.bodies, f.body, 'who it is about'); const told = f.decision === 'told';
    if (!told && f.decision !== 'not_needed') throw new Refused('Choose whether they were told.');
    if (subject === 'incident') { const i = changeable(user, id); since = i.occurred_at; if (!(told && P.staff_may_tell.includes(body))) needLead(user); if (i.outcome === 'error') throw new Refused('That was entered by mistake.'); } else { const e = event(user, id); if (e.subject !== subject) throw new NotFound(); since = e.at; }
    const at = told ? when(f, { back: 400 }) : null;
    // A day on its own is enough on the day it happened, so only the days are compared.
    if (told && localDate(at) < localDate(Date.parse(since))) throw new Refused('That is before it happened.');
    return inTx(user, (tx) => {
      const n = tx.insert('care_notices', { id: newId('ntc'), [COLUMN[subject]]: id, body, decision: told ? 'told' : 'not_needed', told_at: told ? iso(at) : null, told_who: told ? opt(f.told_who) : null, reference: told ? opt(f.reference) : null, reason: told ? opt(f.reason) : need(f.reason, 'Why they need not be told'), recorded_by: user.id }).id;
      if (subject === 'incident') remind(tx, user, id);
      return n;
    }).result;
  }
  function closeIncident(user, id, f) {
    const i = incident(user, id); needLead(user);
    if (i.status === 'closed') throw new Refused('It is already closed.');
    const outcome = i.kind === 'complaint' ? key({ upheld: 1, partly_upheld: 1, not_upheld: 1, error: 1 }, f.outcome, 'how the complaint ended') : key({ done: 1, error: 1 }, f.outcome, 'how it ended');
    if (outcome !== 'error') {
      if (i.safeguarding == null) throw new Refused('Decide first whether it is a safeguarding concern.');
      const left = undecided(i); if (left.length) throw new Refused(`Decide first about: ${left.map((k) => P.bodies[k]).join(', ')}.`);
    } else if (i.safeguarding) throw new Refused('A safeguarding concern is not a mistake to be taken out. Close it and say what was found.');
    const learned = need(f.learned, outcome === 'error' ? 'What the mistake was' : 'What was found, and what changes now');
    inTx(user, (tx) => {
      tx.update('incidents', i.id, { status: 'closed', outcome, learned, closed_by: user.id, closed_at: tx.at }, { version: version(f.version) });
      addEntry(tx, user, i, 'closed', learned);
      remind(tx, user, i.id);
    });
  }

  // The whole of one incident in order, word for word: the report, what came after, who was told, and the resident's
  // daily notes for the days asked for. Nothing is summed up or left out, and a corrected note shows both versions.
  function incidentPack(user, id, q = {}) {
    const i = incident(user, id); needLead(user); needSee(user, 'notes');
    const from = b.dateOf(q.from, 'The first day') ?? localDate(Date.parse(i.occurred_at) - 7 * DAY); const to = b.dateOf(q.to, 'The last day') ?? localDate(clock());
    if (to < from) throw new Refused('The last day is before the first day.');
    const a = iso(localTime(from, '00:00')); const z = iso(localTime(iso(Date.parse(to) + DAY).slice(0, 10), '00:00'));
    const notes = i.resident_id ? all('SELECT * FROM v_care_entries WHERE resident_id = ? AND occurred_at >= ? AND occurred_at < ?', i.resident_id, a, z) : [];
    const line = (at, what, by, words, ref, written) => ({ at, what, by, words, ref, written });
    const lines = [
      line(i.occurred_at, 'The incident', i.reported_by_name, [i.what_happened, i.done_at_once && `Done at once: ${i.done_at_once}`, i.others && `Others there: ${i.others}`].filter(Boolean).join('\n'), i.id, i.created_at),
      ...entries(i.id).map((e) => line(e.occurred_at, { update: 'Later', harm: 'Harm', safeguarding: 'Safeguarding', closed: 'Closed' }[e.kind], e.recorded_by_name, e.body, e.id, e.created_at)),
      ...noticeHistory('incident', i.id).map((n) => line(n.told_at ?? n.created_at, n.decision === 'told' ? `Told: ${P.bodies[n.body]}` : `Not told: ${P.bodies[n.body]}`, n.recorded_by_name, [n.told_who && `Spoke to: ${n.told_who}`, n.reference && `Reference: ${n.reference}`, n.reason].filter(Boolean).join('\n'), n.id, n.created_at)),
      ...notes.map((e) => line(e.occurred_at, `Daily note${e.corrected_by ? ', later corrected' : ''}${e.corrects ? `, a correction: ${e.correction_reason}` : ''}`, e.recorded_by_name, e.redacted_at ? '[removed under the retention rules]' : e.note_text ?? '', e.entry_id, e.recorded_at)),
    ].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.written < y.written ? -1 : 1));
    return { i, from, to, lines, undecided: undecided(i), made_at: iso(clock()), entry: one('SELECT max(seq) n FROM audit_log').n ?? 0 };
  }
  return { incident, incidents: list, incidentEntries: entries, mayOpenIncident: mayOpen, mayReport, isLead, notices, noticeHistory, undecided, bodiesFor, noticeEvents: events, noticeEvent: event, waiting, reportIncident: report, addToIncident, decideSafeguarding, tell, closeIncident, incidentPack };
}
