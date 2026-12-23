// SPDX-License-Identifier: AGPL-3.0-or-later
// What every part of the care domain shares: finding a resident with the two access questions asked (this resident?
// this kind of information?), times, rooms and unit access.

import { registeredManager } from './group.mjs';

export const iso = (ms) => new Date(ms).toISOString();
export const DAY = 86_400_000;
export const OPEN = ['resident', 'in_hospital'];

export function createBase(kit) {
  const { one, all, access, needSee, NotFound, Refused, opt, need, clock, localTime, localDate, newId, setTeamAccess, pack, config } = kit;
  const care = pack.care;
  if (!care) throw new Error('The care module needs the care pack: set "pack: care" in config.yaml.');
  const settings = { clinical_team: 'Nurses', sign_off: [], ...(config.care ?? {}) };

  // The home itself. One Paul holds one home: access here is by unit, so a second home's staff could see the first's residents.
  const homes = () => all("SELECT * FROM org_units WHERE unit_kind = 'branch' AND closed_on IS NULL");
  const homeUnit = () => homes()[0] ?? null;
  if (homes().length > 1) throw new Error('This record holds more than one home. Caredear Paul does not keep homes apart inside one record yet: give each home its own Paul (docs/ROLLOUT.md).');

  // Someone named for sign-off may also write care records, whatever their role: a deputy who is a registered nurse, say.
  const needChange = (user, kind) => { if (!(kind === 'care' && maySignOff(user))) kit.needChange(user, kind); };

  // A resident, as this person may see them. Anything they may not see is "not found", whether it exists or not.
  function resident(user, id, { info = 'residents', write = false } = {}) {
    needSee(user, info);
    const r = one('SELECT * FROM v_care_residents WHERE resident_id = ?', id);
    if (!r) throw new NotFound();
    access.client(user, r.client_id, { write });
    return { id: r.resident_id, ...r };
  }
  const change = (user, id, info) => { needChange(user, info); return resident(user, id, { info, write: true }); };
  const living = (r) => { if (!OPEN.includes(r.status)) throw new Refused(`${r.preferred_name} does not live in the home now.`); return r; };

  // Approving a plan, and deciding whether the home can meet a need, are for named people: a role with sign_off, or
  // someone listed by email under care: sign_off in config.yaml (a manager who is a registered nurse, say).
  const maySignOff = (user) => user.maySee('care') && (user.has('sign_off') || [].concat(settings.sign_off ?? []).includes(user.email));
  const needSignOff = (user) => { if (!maySignOff(user)) throw new Refused('Only someone with sign-off rights can do that.'); };

  // A time typed on a form, or now. Never in the future, and not further back than the form allows.
  function when(f, { back = 7, dateField = 'date', timeField = 'time' } = {}) {
    const now = clock();
    if (!opt(f[dateField])) return now;
    const t = localTime(f[dateField], opt(f[timeField]) ?? '12:00');
    const at = t > now && f[dateField] === localDate(now) && !opt(f[timeField]) ? now : t;
    if (at > now) throw new Refused('That time has not come yet.');
    if (back && at < now - back * DAY) throw new Refused(`That is more than ${back} days ago.`);
    return at;
  }
  const dateOf = (v, what, { future = null } = {}) => {
    const d = opt(v);
    if (!d) return null;
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || Number.isNaN(Date.parse(d)) || iso(Date.parse(d)).slice(0, 10) !== d) throw new Refused(`${what} is not a date.`);
    const today = localDate(clock());
    if (future === true && d < today) throw new Refused(`${what} must be today or later.`);
    if (future === false && d > today) throw new Refused(`${what} cannot be in the future.`);
    return d;
  };
  const key = (map, v, what) => { const k = opt(v); if (!k || !Object.hasOwn(map, k)) throw new Refused(`Choose ${what}.`); return k; };
  const shiftAt = (ms) => { const t = new Date(ms).toLocaleTimeString('en-GB', { timeZone: kit.tz, hour: '2-digit', minute: '2-digit' }); return t >= care.shifts.day[0] && t < care.shifts.day[1] ? 'day' : 'night'; };

  // ---------- who may see a resident ----------
  const clinicalTeam = () => { const t = one('SELECT id FROM teams WHERE name = ? AND archived_at IS NULL', settings.clinical_team); if (!t) throw new Refused(`There is no team called ${settings.clinical_team}. Add it, or name another under care: clinical_team in config.yaml.`); return t.id; };
  // The unit's staff and the nurses. Before moving in, the nurses only; after leaving, the nurses may still read.
  const shareWith = (tx, user, r, { unit = null, nurses = 'write' }) => setTeamAccess(tx, user, r.client_id, { ...(unit ? { [unit]: 'write' } : {}), ...(nurses === 'none' ? {} : { [clinicalTeam()]: nurses }) });

  // ---------- rooms ----------
  function room(id) {
    const a = one('SELECT * FROM v_care_rooms WHERE room_asset_id = ?', opt(id));
    if (!a) throw new Refused('Choose a room.');
    if (!a.unit_team_id) throw new Refused(`${a.room} is not in a unit yet.`);
    if (a.out_of_use) throw new Refused(`${a.room} is out of use.`);
    return a;
  }
  // Puts a resident in a room from a moment. Asked inside the transaction, so two people cannot take the last room.
  function placeIn(tx, user, r, roomId, at, stayKind) {
    const a = room(roomId);
    if (a.resident_id) throw new Refused(`${a.room} is taken${a.resident_id === r.id ? ' by the same person' : ''}. Choose another room.`);
    const last = one('SELECT max(to_at) t FROM stays WHERE room_asset_id = ?', a.room_asset_id).t;
    if (last && last > iso(at)) throw new Refused(`Someone was still in ${a.room} then.`);
    const id = tx.insert('stays', { id: newId('sty'), resident_id: r.id, home_site_id: a.home_site_id, room_asset_id: a.room_asset_id, stay_kind: stayKind, from_at: iso(at) }).id;
    shareWith(tx, user, r, { unit: a.unit_team_id });
    return { id, ...a };
  }
  function endStay(tx, r, reason, at) {
    const s = one('SELECT * FROM stays WHERE resident_id = ? AND to_at IS NULL', r.id);
    if (!s) throw new Refused(`${r.preferred_name} is not in a room.`);
    if (iso(at) <= s.from_at) throw new Refused('That is before they moved into the room they are in.');
    tx.update('stays', s.id, { to_at: iso(at), end_reason: reason }, { version: s.version });
    return s;
  }

  const entry = (tx, user, r, f) => tx.insert('care_entries', {
    id: newId('cen'), resident_id: r.id, kind: f.kind, note_text: f.text ?? null, data_json: JSON.stringify(f.data ?? {}), occurred_at: iso(f.at ?? tx.ms), recorded_by: user.id,
    assisted_by: user.assistedBy ?? null, corrects: f.corrects ?? null, correction_reason: f.reason ?? null,
  }).id;

  // A task for someone in a role, on the client. Says that something is to be done, never the clinical reason. What is for a
  // manager goes to the registered manager, not to whichever deputy comes first; so does a nurse's task in a home with no nurse.
  const taskFor = (tx, clientId, role, title, days = 2) => {
    const boss = () => one("SELECT id FROM users WHERE id = ? AND status = 'active'", registeredManager(one)?.user_id ?? null);
    const who = (role === 'manager' ? boss() : null) ?? one("SELECT u.id FROM users u JOIN v_user_clients v ON v.user_id = u.id AND v.client_id = ? WHERE u.role = ? AND u.status = 'active' ORDER BY u.created_at, u.id LIMIT 1", clientId, role)
      ?? boss() ?? one("SELECT id FROM users WHERE role IN ('manager', 'owner') AND status = 'active' ORDER BY role = 'owner', created_at, id LIMIT 1");
    return tx.insert('tasks', { id: newId('tsk'), client_id: clientId, title, due_at: iso(tx.ms + days * DAY), assigned_to: who?.id ?? null }).id;
  };

  // The step a task asked for has been taken, so the task is done. Tasks made here are found by how their title starts.
  const taskDone = (tx, user, clientId, ...starts) => { for (const t of all('SELECT id, title, version FROM tasks WHERE client_id = ? AND done_at IS NULL', clientId)) if (starts.some((s) => t.title.startsWith(s))) tx.update('tasks', t.id, { done_at: tx.at, done_by: user.id }, { version: t.version }); };

  return { ...kit, homeUnit, needChange, taskDone, care, settings, resident, change, living, maySignOff, needSignOff, when, dateOf, key, shiftAt, clinicalTeam, shareWith, room, placeIn, endStay, entry, taskFor, all, need };
}
