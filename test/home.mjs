// SPDX-License-Identifier: AGPL-3.0-or-later
// A small made-up home for the tests: two units, six rooms, one person in each role.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROLES } from '../module/information.mjs';
import { fromPaul, ROOT } from '../tools/paul.mjs';

const { openApp } = await fromPaul('server/app.mjs');
export const START = Date.parse('2026-12-01T09:00:00Z');
const flow = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v));
export const rolesYaml = () => ['roles:', ...Object.entries(ROLES).map(([r, caps]) => `  ${r}: { ${Object.entries(caps).map(([k, v]) => `${k}: ${flow(v)}`).join(', ')} }`)].join('\n');

export async function smallHome({ extra = '', start = START, serve = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'caredear-paul-'));
  const dir = join(root, 'server');
  mkdirSync(dir);
  writeFileSync(join(dir, 'config.yaml'), `business: { name: "Test Home", timezone: Europe/London }\npack: care\nworkspace: ../workspace\nmodules: ["${join(ROOT, 'module').replaceAll('\\', '/')}"]\ncare: { clinical_team: Nurses, sign_off: ["deputy@example.com"] }\n${rolesYaml()}\n${extra}\n`);
  const t = { now: start };
  const app = await openApp({ dir, clock: () => t.now, devSignIn: serve, workers: true, projectorOptions: { debounceMs: 5 }, log: () => {} });
  const people = [['owner', 'owner', 1], ['quality', 'head_office', 0], ['it', 'it', 0], ['manager', 'manager', 1], ['deputy', 'manager', 1], ['nurse', 'nurse', 0, 'Nurses'], ['senior', 'senior', 0, 'Oak'], ['carer', 'carer', 0, 'Oak'], ['carer2', 'carer', 0, 'Willow'], ['admin', 'admin', 1], ['finance', 'finance', 1]];
  app.writer.transaction({ kind: 'system', id: 'sys_test' }, (tx) => {
    tx.insert('sites', { id: 'sit_home', site_kind: 'premises', label: 'Test Home', line1: '1 Garden Lane', town: 'Testbury', postcode: 'TE5 7AA' });
    for (const [id, unit_kind, code, name] of [['co', 'provider', 'TEST-CO', 'Test Care Ltd'], ['north', 'region', 'NORTH', 'North'], ['home', 'branch', 'TEST-HOME', 'Test Home']]) tx.insert('org_units', { id: `org_${id}`, unit_kind, code, name, site_id: id === 'home' ? 'sit_home' : null });
    for (const [a, z] of [['north', 'co'], ['home', 'north']]) tx.insert('org_unit_parents', { org_unit_id: `org_${a}`, parent_id: `org_${z}`, from_date: '2026-11-01' });
    for (const n of ['Oak', 'Willow', 'Nurses']) tx.insert('teams', { id: `tem_${n}`, org_unit_id: 'org_home', name: n });
    for (const [id, role, all, team] of people) {
      tx.insert('users', { id: `usr_${id}`, email: `${id}@example.com`, display_name: `Test ${id}`, role, status: 'active', all_clients: all });
      if (team) tx.insert('team_members', { team_id: `tem_${team}`, user_id: `usr_${id}`, from_date: '2026-11-01' });
    }
    tx.insert('post_holders', { id: 'pst_rm', org_unit_id: 'org_home', post: 'registered_manager', user_id: 'usr_manager', holder_name: 'Test manager', from_date: '2026-11-01' });
    tx.insert('post_holders', { id: 'pst_it', org_unit_id: 'org_co', post: 'it_lead', user_id: 'usr_it', holder_name: 'Test it', from_date: '2026-11-01' });
    for (const use of ['records', 'reports']) tx.insert('ai_use_decisions', { id: `aiu_${use}`, use, is_on: 1, reason: 'Tests', decided_by: 'usr_it', decided_at: '2026-11-01T09:00:00.000Z' });
    tx.insert('post_holders', { id: 'pst_cso', org_unit_id: 'org_home', post: 'clinical_safety_officer', holder_name: 'Test officer', from_date: '2026-11-01' });
    for (const [n, unit] of [[1, 'Oak'], [2, 'Oak'], [3, 'Oak'], [21, 'Willow'], [22, 'Willow'], [23, 'Willow']]) tx.insert('assets', { id: `ast_${n}`, site_id: 'sit_home', asset_kind: 'room', label: `Room ${n}`, details_json: JSON.stringify({ unit_team_id: `tem_${unit}` }) });
  });
  const U = (k) => app.userContext(`usr_${k}`);
  const C = app.domain.modules.care;
  const h = { root, dir, app, t, U, C, A: app.domain.actions, ws: join(root, 'workspace'), db: app.db, one: (s, ...p) => app.db.prepare(s).get(...p), all: (s, ...p) => app.db.prepare(s).all(...p) };
  h.ver = (table, id) => h.one(`SELECT version FROM ${table} WHERE id = ?`, id).version;
  if (serve) {
    const srv = createServer((q, r) => app.handle(q, r));
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    h.base = `http://127.0.0.1:${srv.address().port}`; h.srv = srv;
  }
  h.close = async () => { if (h.srv) { h.srv.close(); h.srv.closeAllConnections(); } await app.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); };

  // ---------- shortcuts through the same functions the screens use ----------
  const plan = (k) => `Plan for ${k}.`;
  h.areas = (prefix) => Object.fromEntries(C.care.first_plans.map((k) => [`${prefix}_${k}`, prefix === 'plan' ? plan(k) : `Seen: ${k}.`]));
  h.enquire = (f = {}) => { const id = C.enquiry(U('manager'), { name: 'Hyacinth Test', date_of_birth: '1943-06-21', planned_for: '2026-12-14', contact_name: 'Marcia Test', contact_relation: 'Daughter', contact_phone: '07700 900417', contact_email: `${Math.random().toString(36).slice(2)}@example.com`, weekly_fee: '1250', funding: 'Self-funded', ...f }); const w = h.one('SELECT client_id FROM work_items WHERE id = ?', id); return { id, client: w.client_id, resident: h.one('SELECT id FROM residents WHERE client_id = ?', w.client_id).id }; };
  // Straight to living in a room: every step, with the documents and signature put aside with a reason.
  h.admit = (name, room, f = {}) => {
    const a = h.enquire({ name, ...f });
    C.assessNeed(U('nurse'), a.id, { ...h.areas('area'), allergies: 'Penicillin' });
    C.decideNeed(U('nurse'), a.id, { can_meet: 'yes', note: 'Needs are within what we do.' });
    C.firstPlans(U('nurse'), a.id, h.areas('plan'));
    C.moveIn(U('manager'), a.id, { room_asset_id: `ast_${room}`, without_reason: 'Test', version: h.ver('work_items', a.id) });
    return a;
  };
  return h;
}
