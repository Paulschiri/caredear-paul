// SPDX-License-Identifier: AGPL-3.0-or-later
// The home and the company it belongs to: who holds which post, reports that head office asks for, and monthly totals
// with no names. One Paul holds one home (docs/CARE-DESIGN.md, "A home and its group"). Head office never opens a
// resident's record here: it asks the registered manager, or works from the totals.

import { iso } from './base.mjs';

// at: which part of the organisation the post belongs to. account: the holder must sign in here.
export const POSTS = {
  registered_manager: { title: 'Registered manager', at: 'branch', account: true },
  clinical_safety_officer: { title: 'Clinical safety officer', at: 'branch' },
  nominated_individual: { title: 'Nominated individual', at: 'provider' },
  regional_manager: { title: 'Regional manager', at: 'region' },
  quality_lead: { title: 'Head of quality', at: 'provider' },
  it_lead: { title: 'Responsible for IT', at: 'provider', account: true, roles: ['it', 'owner', 'manager'] },
  data_protection_lead: { title: 'Data protection lead', at: 'provider' },
};

// The home's registered manager, as Paul asks for them (aiManager, docs/MODULES.md in the paul repo).
export const registeredManager = (one) => one(`SELECT p.user_id, p.org_unit_id FROM post_holders p JOIN org_units o ON o.id = p.org_unit_id AND o.unit_kind = 'branch' AND o.closed_on IS NULL
  WHERE p.post = 'registered_manager' AND p.to_date IS NULL AND p.user_id IS NOT NULL ORDER BY p.from_date DESC, p.id DESC LIMIT 1`);

// Whoever is responsible for IT, wherever in the company the post sits. They need a working account.
export const itLead = (one) => one("SELECT p.user_id FROM post_holders p JOIN users u ON u.id = p.user_id AND u.status = 'active' AND u.archived_at IS NULL WHERE p.post = 'it_lead' AND p.to_date IS NULL ORDER BY p.from_date DESC, p.id DESC LIMIT 1");

export const MEASURES = {
  rooms: 'Rooms at the end of the month',
  living_here: 'People living here at the end of the month',
  bed_days: 'Days and part days that rooms were lived in',
  moved_in: 'People who moved in',
  left: 'People who left',
  died: 'People who died',
  enquiries: 'New enquiries',
  home_said_no: 'Enquiries the home turned down',
  chose_not_to_come: 'Enquiries where the person chose not to come',
  daily_notes: 'Daily notes written',
  reviews_done: 'Monthly reviews done',
  reviews_late: 'Reviews late today (latest month only)',
  falls: 'Falls reported',
  falls_hurt: 'Falls where someone was hurt',
  pressure_ulcers: 'Pressure ulcers and skin damage reported',
  other_incidents: 'Other incidents reported',
};

// One row for each month and measure, from the month the home was set up. Counts only, never a name or an id of a person.
// The region is the one on the month's last day. A late entry changes a past month, so head office takes the whole file each time. Months follow UTC.
export function totalsSql(now) {
  // Paul prepares the query once with no time, to see that it works.
  if (now && !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(now)) throw new Error('a time is needed');
  const inMonth = (c) => `${c} >= m.a AND ${c} < m.z`;
  const count = (from) => `(SELECT count(*) FROM ${from})`;
  const ended = (x) => count(`stays s WHERE s.end_reason ${x} AND ${inMonth('s.to_at')}`);
  const admission = (x) => count(`work_items w WHERE w.pipeline = 'admissions' AND ${x}`);
  // Reports made by mistake are left out. Safeguarding concerns and complaints are never counted here, not even as a zero:
  // head office hears of them from the manager.
  const incident = (x) => count(`incidents i WHERE i.outcome IS NOT 'error' AND ${inMonth('i.occurred_at')} AND ${x}`);
  const measure = {
    rooms: count(`assets a WHERE a.asset_kind = 'room' AND a.site_id = h.site_id AND a.created_at < m.z AND (a.archived_at IS NULL OR a.archived_at >= m.z)`),
    living_here: count('stays s WHERE s.from_at < m.z AND (s.to_at IS NULL OR s.to_at >= m.z)'),
    bed_days: `(SELECT coalesce(round(sum(julianday(min(coalesce(s.to_at, m.z), m.z)) - julianday(max(s.from_at, m.a))), 1), 0) FROM stays s WHERE s.from_at < m.z AND (s.to_at IS NULL OR s.to_at > m.a))`,
    moved_in: count(`stays s WHERE ${inMonth('s.from_at')} AND NOT EXISTS (SELECT 1 FROM stays b WHERE b.resident_id = s.resident_id AND b.end_reason = 'room_move' AND b.to_at = s.from_at)`),
    left: ended("IN ('discharged', 'end_of_respite')"),
    died: ended("= 'deceased'"),
    enquiries: admission(inMonth('w.created_at')),
    home_said_no: admission(`w.outcome = 'cancelled' AND ${inMonth('w.closed_at')}`),
    chose_not_to_come: admission(`w.outcome = 'lost' AND ${inMonth('w.closed_at')}`),
    daily_notes: count(`care_entries e WHERE e.kind = 'daily_note' AND e.corrects IS NULL AND ${inMonth('e.occurred_at')}`),
    reviews_done: count(`checks k WHERE k.kind = 'care_review' AND ${inMonth('k.done_at')} AND NOT EXISTS (SELECT 1 FROM checks c WHERE c.corrects = k.id)`),
    reviews_late: `CASE WHEN m.latest THEN ${count(`v_care_reviews_due d WHERE d.due_on < '${now.slice(0, 10)}'`)} END`,
    falls: incident("i.kind = 'fall'"),
    falls_hurt: incident("i.kind = 'fall' AND i.harm IN ('minor', 'serious', 'death')"),
    pressure_ulcers: incident("i.kind = 'pressure_ulcer'"),
    other_incidents: incident("i.kind NOT IN ('fall', 'pressure_ulcer', 'safeguarding', 'complaint')"),
  };
  return `WITH RECURSIVE h AS (SELECT o.*, coalesce(o.opened_on, substr(o.created_at, 1, 10)) began FROM org_units o WHERE o.unit_kind = 'branch' AND o.closed_on IS NULL),
  months(d) AS (SELECT substr(created_at, 1, 7) || '-01' FROM h UNION ALL SELECT date(d, '+1 month') FROM months WHERE date(d, '+1 month') <= '${now}'),
  m AS (SELECT substr(d, 1, 7) month, d || 'T00:00:00.000Z' a, min(date(d, '+1 month') || 'T00:00:00.000Z', '${now}') z, date(d, '+1 month') > '${now}' latest, d < substr((SELECT created_at FROM h), 1, 10) began_late FROM months),
  up AS (SELECT p.org_unit_id, p.parent_id, p.from_date, p.to_date, o.name, o.unit_kind FROM org_unit_parents p JOIN org_units o ON o.id = p.parent_id)
SELECT h.code home_code, h.name home, (SELECT up.name FROM up WHERE up.org_unit_id = h.id AND up.unit_kind = 'region' AND up.from_date <= date(m.z, '-1 second') AND coalesce(up.to_date, '9999') >= date(m.z, '-1 second') ORDER BY up.from_date DESC LIMIT 1) region,
  (SELECT name FROM org_units WHERE unit_kind = 'provider') company, m.month, x.key measure, x.value, CASE WHEN m.latest OR m.began_late THEN 0 ELSE 1 END whole_month
FROM h, m, json_each(json_object(${Object.entries(measure).map(([k, sql]) => `'${k}', ${sql}`).join(', ')})) x WHERE x.value IS NOT NULL ORDER BY m.month, x.id`;
}

export function group(b) {
  const { one, all, clock, inTx, needSee, needChange, need, opt, dateOf, newId, localDate, localTime, Refused, NotFound } = b;
  const home = b.homeUnit;
  const parentOf = (id) => id && one("SELECT o.* FROM org_unit_parents p JOIN org_units o ON o.id = p.parent_id WHERE p.org_unit_id = ? AND p.to_date IS NULL", id);
  function organisation() {
    const h = home(); let up = parentOf(h?.id); const region = up?.unit_kind === 'region' ? up : null;
    while (up && up.unit_kind !== 'provider') up = parentOf(up.id);
    return { branch: h ?? null, region, provider: up ?? null };
  }
  const holders = () => { const o = organisation(); return Object.entries(POSTS).filter(([, p]) => o[p.at]).map(([key, p]) => ({ key, ...p, unit: o[p.at], held: one(`SELECT p.*, u.status, u.email FROM post_holders p LEFT JOIN users u ON u.id = p.user_id WHERE p.org_unit_id = ? AND p.post = ? AND p.to_date IS NULL ORDER BY p.from_date DESC, p.id DESC LIMIT 1`, o[p.at].id, key) ?? null })); };
  // A post whose holder must sign in counts only once they have a working account.
  const holder = (key) => { const p = holders().find((x) => x.key === key); return p?.held && (!p.account || p.held.status === 'active') ? p.held : null; };
  const isManager = (user) => holder('registered_manager')?.user_id === user.id;

  // One person at a time. The one before is ended today, and their name stays in the history.
  function putInPost(tx, unitId, post, who, namedBy) {
    const today = localDate(tx.ms);
    for (const old of all('SELECT id FROM post_holders WHERE org_unit_id = ? AND post = ? AND to_date IS NULL', unitId, post)) tx.update('post_holders', old.id, { to_date: today });
    return tx.insert('post_holders', { id: newId('pst'), org_unit_id: unitId, post, user_id: who.user_id ?? null, holder_name: who.name, holder_title: who.title ?? null, from_date: today, named_by: namedBy }).id;
  }
  function namePost(user, f) {
    if (!user.manageUsers) throw new Refused('Only the owner names who holds a post.');
    const p = holders().find((x) => x.key === opt(f.post));
    if (!p) throw new Refused('Choose the post.');
    const u = opt(f.user_id) ? one("SELECT id, display_name, role FROM users WHERE id = ? AND status IN ('active', 'invited') AND archived_at IS NULL", f.user_id) : null;
    if (opt(f.user_id) && !u) throw new Refused('Choose someone with an account here, or write their name.');
    // Two people hold the two keys: what AI and reports may do here, and whose records they may touch.
    const other = { it_lead: 'registered_manager', registered_manager: 'it_lead' }[p.key];
    if (other && u && holders().find((x) => x.key === other)?.held?.user_id === u.id) throw new Refused(`${u.display_name} is already the ${POSTS[other].title.toLowerCase().replace('responsible for it', 'person responsible for IT')}. These have to be two people.`);
    if (p.account && !u) throw new Refused(`${p.key === 'it_lead' ? 'The person responsible for IT' : `The ${p.title.toLowerCase()}`} needs an account here. Choose them from the list.`);
    if (p.account && !(p.roles ?? ['manager', 'owner']).includes(u.role)) throw new Refused(p.roles ? `${u.display_name}'s account is not one for IT.` : `${u.display_name} does not have a manager's account.`);
    return inTx(user, (tx) => putInPost(tx, p.unit.id, p.key, { user_id: u?.id, name: u?.display_name ?? need(f.name, 'A name'), title: opt(f.title) }, user.id)).result;
  }

  // ---------- reports that head office asks for ----------
  const requests = (user) => { needSee(user, 'reports'); return all(`SELECT r.*, a.display_name asked_by, c.display_name closed_by_name FROM report_requests r JOIN users a ON a.id = r.requested_by LEFT JOIN users c ON c.id = r.closed_by ORDER BY r.status <> 'asked', r.due_on, r.created_at DESC, r.id DESC`); };
  const request = (user, id) => { needSee(user, 'reports'); const r = one('SELECT r.*, a.display_name asked_by, c.display_name closed_by_name FROM report_requests r JOIN users a ON a.id = r.requested_by LEFT JOIN users c ON c.id = r.closed_by WHERE r.id = ?', id); if (!r) throw new NotFound(); return r; };
  const mayAsk = (user) => user.mayChange('reports') && user.has('ask_reports');
  const open = (r) => { if (r.status !== 'asked') throw new Refused('That request is already closed. Ask again if something has changed.'); return r; };
  const close = (user, r, fields, f) => inTx(user, (tx) => {
    tx.update('report_requests', r.id, { ...fields, closed_by: user.id, closed_at: tx.at }, { version: b.version(f.version) });
    for (const t of all("SELECT id, version FROM tasks WHERE client_id IS NULL AND done_at IS NULL AND title = ?", taskTitle(r))) tx.update('tasks', t.id, { done_at: tx.at, done_by: user.id }, { version: t.version });
  });
  const taskTitle = (r) => `Answer head office (${r.id.slice(-5)}): ${r.title}`;
  function ask(user, f) {
    needChange(user, 'reports');
    if (!mayAsk(user)) throw new Refused('Only head office asks for reports.');
    const m = holder('registered_manager');
    if (!m) throw new Refused('The home has not named its registered manager yet, so nobody can answer.');
    const from = dateOf(f.period_from, 'The first day'); const to = dateOf(f.period_to, 'The last day');
    if (from && to && to < from) throw new Refused('The last day is before the first day.');
    const due = dateOf(need(f.due_on, 'When you need it by'), 'The day you need it by', { future: true });
    const r = { id: newId('rpr'), org_unit_id: home().id, requested_by: user.id, title: need(f.title, 'A title').slice(0, 120), question: need(f.question, 'What you need to know'), purpose: need(f.purpose, 'What it is for'), period_from: from, period_to: to, due_on: due };
    return inTx(user, (tx) => {
      tx.insert('report_requests', r);
      tx.insert('tasks', { id: newId('tsk'), title: taskTitle(r), due_at: iso(localTime(due, '12:00')), assigned_to: m.user_id });
      return r.id;
    }).result;
  }
  // Only the registered manager answers, because they answer for the residents' information.
  const mine = (user, id) => { const r = open(request(user, id)); if (!isManager(user)) throw new Refused('Only the registered manager answers head office.'); return r; };
  function answer(user, id, f) {
    const r = mine(user, id);
    if (!['no', 'yes'].includes(f.names)) throw new Refused('Say whether anyone could be recognised from it.');
    if (f.checked !== 'on') throw new Refused('Read it through, then tick the box.');
    const text = need(f.answer, 'The report');
    close(user, r, { status: 'answered', answer_md: f.ai === 'on' ? `${text}\n\n_An AI assistant helped to write this. The registered manager checked it._` : text, names_people: f.names === 'yes' ? 1 : 0 }, f);
  }
  const decline = (user, id, f) => { const r = mine(user, id); close(user, r, { status: 'declined', answer_md: need(f.reason, 'The reason') }, f); };
  const withdraw = (user, id, f) => { const r = open(request(user, id)); if (r.requested_by !== user.id) throw new Refused('Only the person who asked can take it back.'); close(user, r, { status: 'withdrawn' }, f); };

  const totals = (user) => { needSee(user, 'reports'); return home() ? all(totalsSql(iso(clock()))) : []; };
  return { POSTS, MEASURES, organisation, holders, holder, isManager, putInPost, namePost, requests, request, mayAsk, askReport: ask, answerReport: answer, declineReport: decline, withdrawReport: withdraw, totals };
}
