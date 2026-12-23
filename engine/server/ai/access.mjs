// Who may use the AI tools. Usually anyone who signs in, while AI is on. A firm with private records can have it by name
// instead (D85): one person, named in config.yaml, decides, and allows other people one at a time, for a time, with a
// reason. A role never brings AI with it, and being allowed never widens what the person may see.
//   ai: { enabled: true, managed_by: someone@example.com }      or a module names the person (aiManager, docs/MODULES.md)
// Two levels: read (ask about the record) and draft (also propose changes and save drafts).

import { Refused, NotFound } from '../domain.mjs';
import { ulid } from '../../core/index.mjs';

const DAY = 86_400_000;
export const LONGEST = 365; // days, then it is decided again
export const LEVELS = { read: 'Ask questions and make reports', draft: 'Also draft changes for a person to approve' };

export function createAiAccess({ db, writer, config, clock, on, manager = null }) {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const named = !!(manager || config.ai?.managed_by);
  const title = manager?.title ?? 'person who manages AI';
  const email = String(manager ? '' : config.ai?.managed_by ?? '').trim().toLowerCase();
  const now = () => new Date(clock()).toISOString();
  // The person who decides, or null: nobody is named, or they have no working account. Then nobody has AI.
  // A module looks them up in the record, as { user_id, org_unit_id }: a care home's registered manager, say.
  const decider = () => {
    if (!named) return null;
    const m = manager ? manager.holder(one, now().slice(0, 10)) : null;
    const id = manager ? m?.user_id : one('SELECT id FROM users WHERE lower(email) = ?', email)?.id;
    const u = id && one("SELECT id, display_name name FROM users WHERE id = ? AND status = 'active' AND archived_at IS NULL AND (ends_at IS NULL OR ends_at > ?)", id, now());
    return u ? { ...u, org_unit_id: m?.org_unit_id ?? null } : null;
  };
  const decides = (user) => on && !barred(user.role) && decider()?.id === user.id;
  // Counts only while the person who gave it still decides, so a new manager starts with a clean list.
  const live = (userId) => { const d = decider(); return d ? one('SELECT * FROM ai_access WHERE user_id = ? AND withdrawn_at IS NULL AND ends_at > ? AND granted_by = ?', userId, now(), d.id) ?? null : null; };
  // ai: false in a role (config.yaml) keeps everyone in it away from the AI tools: head office, say.
  const barred = (role) => config.roles?.[role]?.ai === false;
  function level(user) {
    if (!on || barred(user.role)) return null;
    if (!named || decides(user)) return 'draft';
    return live(user.id)?.level ?? null;
  }
  const need = (user) => { if (!decides(user)) throw new NotFound(); };
  const close = (tx, g, user) => tx.update('ai_access', g.id, { withdrawn_at: tx.at, withdrawn_by: user.id });

  function allow(user, f) {
    need(user);
    const who = one("SELECT id, display_name, role FROM users WHERE id = ? AND status = 'active' AND archived_at IS NULL", f.user_id ?? '');
    if (!who) throw new Refused('Choose someone who signs in here.');
    if (barred(who.role)) throw new Refused(`${who.display_name}'s role may not use AI here.`);
    if (who.id === user.id) throw new Refused('You already have it.');
    if (!Object.hasOwn(LEVELS, f.level ?? '')) throw new Refused('Choose what they may do.');
    const reason = String(f.reason ?? '').trim();
    if (!reason) throw new Refused('Say what they need it for.');
    const days = Number(f.days);
    if (!Number.isInteger(days) || days < 1 || days > LONGEST) throw new Refused(`Choose how long, up to ${LONGEST} days.`);
    writer.transaction({ kind: 'user', id: user.id }, (tx) => {
      const old = one('SELECT * FROM ai_access WHERE user_id = ? AND withdrawn_at IS NULL', who.id);
      if (old) close(tx, old, user);
      tx.insert('ai_access', { id: `aia_${ulid(clock())}`, org_unit_id: decider().org_unit_id, user_id: who.id, level: f.level, reason: reason.slice(0, 300), granted_by: user.id, granted_at: tx.at, ends_at: new Date(clock() + days * DAY).toISOString() });
    });
  }
  // Stops at once, and revokes the person's keys, so that allowing them again later does not bring an old key back.
  function withdraw(user, id) {
    need(user);
    const g = one('SELECT * FROM ai_access WHERE id = ? AND withdrawn_at IS NULL', id);
    if (!g) throw new NotFound();
    writer.transaction({ kind: 'user', id: user.id }, (tx) => {
      close(tx, g, user);
      for (const k of all('SELECT id FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL', g.user_id)) tx.update('api_tokens', k.id, { revoked_at: tx.at });
    });
  }
  const list = () => all(`SELECT a.*, u.display_name who, u.role, u.status, g.display_name granter, w.display_name withdrawer FROM ai_access a JOIN users u ON u.id = a.user_id JOIN users g ON g.id = a.granted_by LEFT JOIN users w ON w.id = a.withdrawn_by ORDER BY a.granted_at DESC, a.id DESC LIMIT 200`)
    .map((a) => ({ ...a, live: live(a.user_id)?.id === a.id }));
  const people = (user) => all("SELECT id, display_name, role FROM users WHERE status = 'active' AND archived_at IS NULL AND id <> ? ORDER BY display_name", user.id).filter((u) => !barred(u.role));
  // How long a key may last: never beyond the person's own permission.
  const keyDays = (user, days) => { const g = named && !decides(user) ? live(user.id) : null; return g ? Math.min(days, Math.max((Date.parse(g.ends_at) - clock()) / DAY, 0)) : days; };
  return { named, title, level, decides, decider, live, allow, withdraw, list, people, keyDays };
}
