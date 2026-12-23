// The rules worker: turns the pack's deadline rules into obligations and reminder tasks for clients added in Paul.
// For each active client it works out the dated facts its details imply (packs/engine.mjs clientDates: a year end,
// VAT quarter ends, a confirmation date, a tax year end per person), and the obligations the rules make from them.
// It adds an obligation only if it is still ahead (due no more than a day ago) and none exists for that rule,
// client, person and period, whatever its status: a deadline met, waived or made by hand is never made twice.
// Then each open rule obligation whose reminder day has come gets its task, assigned to the client's owner.
// Everything is one transaction by the system actor sys_rules; a run that finds nothing writes nothing.
// The latest check of each kind on each subject does the same for rules on checks (a yearly service, a monthly review):
// the next one is made from it, even if it is already late, because Paul knows no later check was recorded.
// Rules on work dates (a tenancy start) wait for those to be recorded in Paul.
// The full run also closes temporary accounts whose end has passed.

import { clientDates, obligationsFor, reminderFor, ruleByKey } from '../packs/engine.mjs';
import { ulid } from '../core/index.mjs';

export const ACTOR = { kind: 'system', id: 'sys_rules' };
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

// What a run would add: { obligations: [...], tasks: [...] }. clientIds limits it to some clients.
export function planRules({ db, pack, clock, clientIds = null }) {
  const now = clock();
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const only = clientIds ? ` AND id IN (${clientIds.map(() => '?').join(', ')})` : '';
  const clients = all(`SELECT * FROM clients WHERE lifecycle_stage = 'active' AND archived_at IS NULL AND merged_into_id IS NULL${only} ORDER BY id`, ...(clientIds ?? []));
  const exists = db.prepare("SELECT 1 FROM obligations WHERE client_id = ? AND rule_key = ? AND coalesce(person_id, '') = ? AND coalesce(period, '') = ?");
  const obligations = [];
  for (const c of clients) {
    const people = all(`SELECT k.person_id, k.role_title FROM contacts k JOIN people p ON p.id = k.person_id
      WHERE k.client_id = ? AND k.ended_at IS NULL AND k.archived_at IS NULL AND p.erased_at IS NULL AND p.merged_into_id IS NULL ORDER BY k.id`, c.id);
    // Two years back covers the longest rule (a year end to its tax return, 12 months).
    for (const ev of clientDates(pack, c, people, { from: now - 731 * DAY, to: now })) {
      for (const ob of obligationsFor(pack, ev)) {
        if (ob.due < now - DAY) continue; // past deadlines are not guessed at: Paul cannot know whether they were met
        if (exists.get(c.id, ob.rule.key, ev.person_id ?? '', ob.period)) continue;
        if (obligations.some((o) => o.client_id === c.id && o.rule_key === ob.rule.key && o.person_id === (ev.person_id ?? null) && o.period === ob.period)) continue;
        obligations.push({ client_id: c.id, person_id: ev.person_id ?? null, kind: ob.kind, title: ob.title, period: ob.period, due: ob.due, rule_key: ob.rule.key, rule: ob.rule, owner: c.owner_user_id });
      }
    }
  }
  // From checks: only the newest of its kind on its subject, and not one that a later check corrected.
  const onChecks = new Set((pack.obligation_rules ?? []).filter((r) => r.on?.check).map((r) => r.on.check));
  const newest = onChecks.size ? all(`SELECT k.*, c.owner_user_id owner FROM checks k JOIN clients c ON c.id = k.client_id
    WHERE c.lifecycle_stage = 'active' AND c.archived_at IS NULL AND c.merged_into_id IS NULL${clientIds ? ` AND c.id IN (${clientIds.map(() => '?').join(', ')})` : ''}
      AND k.kind IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM checks x WHERE x.corrects = k.id)
      AND NOT EXISTS (SELECT 1 FROM checks n WHERE n.kind = k.kind AND n.client_id = k.client_id AND n.person_id IS k.person_id AND n.site_id IS k.site_id AND n.asset_id IS k.asset_id AND n.work_item_id IS k.work_item_id
        AND (n.done_at > k.done_at OR (n.done_at = k.done_at AND n.id > k.id)) AND NOT EXISTS (SELECT 1 FROM checks y WHERE y.corrects = n.id))
    ORDER BY k.id`, ...(clientIds ?? []), JSON.stringify([...onChecks])) : [];
  const hasFor = db.prepare(`SELECT 1 FROM obligations WHERE client_id = $c AND rule_key = $r AND person_id IS $p AND site_id IS $s AND asset_id IS $a
    AND (period = $per OR status = 'open' OR created_at > $made)`);
  for (const k of newest) {
    const facts = { ...JSON.parse(k.details_json || '{}'), result: k.result, expires: k.expires_at ? Date.parse(k.expires_at) : null };
    const subject = k.asset_id ? 'asset' : k.site_id ? 'site' : k.person_id ? 'person' : k.work_item_id ? 'work_item' : 'client';
    for (const ob of obligationsFor(pack, { type: 'check', kind: k.kind, at: Date.parse(k.done_at), facts, subject })) {
      // One is enough: an open one, one for this date, or one made since the check (then met or waived by a person).
      if (hasFor.get({ c: k.client_id, r: ob.rule.key, p: k.person_id, s: k.site_id, a: k.asset_id, per: ob.period, made: k.created_at })) continue;
      obligations.push({ client_id: k.client_id, person_id: k.person_id, site_id: k.site_id, asset_id: k.asset_id, kind: ob.kind, title: ob.title, period: ob.period, due: ob.due, rule_key: ob.rule.key, rule: ob.rule, owner: k.owner });
    }
  }
  // Reminders: open rule obligations with no task whose day has come, the new ones included.
  const open = all(`SELECT o.id, o.client_id, o.work_item_id, o.rule_key, o.due_at, o.created_at, o.version, c.owner_user_id owner FROM obligations o JOIN clients c ON c.id = o.client_id
    WHERE o.status = 'open' AND o.task_id IS NULL AND o.rule_key IS NOT NULL AND o.archived_at IS NULL AND c.archived_at IS NULL${clientIds ? ` AND o.client_id IN (${clientIds.map(() => '?').join(', ')})` : ''}`, ...(clientIds ?? []))
    .map((o) => ({ ...o, rule: ruleByKey(pack, o.rule_key), due: Date.parse(o.due_at), made: Date.parse(o.created_at) }));
  const tasks = [];
  for (const o of [...open, ...obligations.map((x) => ({ ...x, made: now, fresh: x }))]) {
    const rem = o.rule && reminderFor(o.rule, o.due, o.made);
    if (!rem || rem.at > now) continue;
    tasks.push({ obligation: o, title: rem.title, due: rem.due, assign: assignee(one, o.owner) });
  }
  const ended = clientIds ? [] : all("SELECT id, version FROM users WHERE status IN ('active', 'invited') AND ends_at IS NOT NULL AND ends_at <= ?", iso(now));
  return { obligations, tasks, ended };
}

// The client's owner if they still work here, else the longest-standing owner.
function assignee(one, ownerId) {
  const u = ownerId && one("SELECT id FROM users WHERE id = ? AND status = 'active'", ownerId);
  return u?.id ?? one("SELECT id FROM users WHERE role = 'owner' AND status = 'active' ORDER BY created_at, id LIMIT 1")?.id ?? null;
}

export function runRules({ db, writer, pack, clock, clientIds = null }) {
  const first = planRules({ db, pack, clock, clientIds });
  if (!first.obligations.length && !first.tasks.length && !first.ended.length) return { obligations: 0, tasks: 0, ended: 0 };
  // Planned again inside the transaction, so two runs at once cannot both add the same deadline.
  return writer.transaction(ACTOR, (tx) => {
    const plan = planRules({ db, pack, clock, clientIds });
    const ids = new Map();
    for (const u of plan.ended) {
      tx.update('users', u.id, { status: 'left' }, { version: u.version });
      for (const m of db.prepare('SELECT team_id, from_date FROM team_members WHERE user_id = ? AND to_date IS NULL').all(u.id)) tx.update('team_members', { team_id: m.team_id, user_id: u.id, from_date: m.from_date }, { to_date: tx.at.slice(0, 10) });
    }
    for (const o of plan.obligations) {
      const id = `obl_${ulid(tx.ms)}`;
      tx.insert('obligations', { id, client_id: o.client_id, person_id: o.person_id, site_id: o.site_id ?? null, asset_id: o.asset_id ?? null, kind: o.kind, title: o.title, period: o.period, due_at: iso(o.due), source: 'rule', rule_key: o.rule_key });
      ids.set(o, id);
    }
    for (const t of plan.tasks) {
      const o = t.obligation;
      const tid = `tsk_${ulid(tx.ms)}`;
      tx.insert('tasks', { id: tid, client_id: o.client_id, work_item_id: o.work_item_id ?? null, title: t.title, due_at: iso(t.due), assigned_to: t.assign });
      if (o.fresh) tx.update('obligations', ids.get(o.fresh), { task_id: tid }, { version: 1 }); // made in this run
      else tx.update('obligations', o.id, { task_id: tid }, { version: o.version });
    }
    return { obligations: plan.obligations.length, tasks: plan.tasks.length, ended: plan.ended.length };
  }).result;
}
