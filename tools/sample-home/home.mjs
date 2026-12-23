// SPDX-License-Identifier: AGPL-3.0-or-later
// The day Paul's Home starts: its units, rooms, staff and residents, keyed in from paper on 13 November 2026.
// This is an import, so it writes the rows itself through Paul's write path. Everything after it goes through the
// same functions the screens use (days.mjs, admissions.mjs).

import { addDays, atLocal, dramaMobile, slugify } from './lib.mjs';
import { GO_LIVE, HOME, MIGRATION_DAY } from './people.mjs';
import { carePlanBody, domainsFor } from './text.mjs';

const FUNDING = { 'Local authority + FNC': ['Local authority', true], 'NHS CHC': ['NHS continuing healthcare', false], 'Self-funded + FNC': ['Self-funded', true] };
const FEES = { residential: [950, 1150], dementia: [1100, 1350], nursing: [1300, 1600] };
export const ROLE = { manager: 'manager', deputy: 'manager', nurse: 'nurse', senior: 'senior', carer: 'carer', admin: 'admin' };
export const emailOf = (name) => `${slugify(name).replace(/-/g, '.')}@example.com`;
export const areaOf = (domain) => domain.replace(/-/g, '_');

// The plan for one area. Catheter care is part of the continence plan.
export function planBody(r, domain, v = {}) {
  const body = carePlanBody(r, domain, v);
  return domain === 'continence' && r.catheter ? `${carePlanBody(r, 'catheter', v)}\n### Continence\n${P(r)} is prompted to use the toilet after meals.\n` : body;
}
const P = (r) => r.preferred;

export function setUp({ app, rng, staff, residents }) {
  const id = app.domain.kit.newId;
  const ids = { users: {}, teams: {}, rooms: {}, residents: {} };
  const iso = (ms) => new Date(ms).toISOString();
  const sys = (fn) => app.writer.transaction({ kind: 'system', id: 'sys_import' }, fn);

  sys((tx) => {
    const site = tx.insert('sites', { id: id('sit'), site_kind: 'premises', label: HOME.name, line1: HOME.address[0], town: HOME.address[1], postcode: HOME.address[2] }).id;
    // The company, its region and this home. Other homes of the company would each have their own Paul.
    const unit = (kind, code, name, parent, extra = {}) => { const o = tx.insert('org_units', { id: id('org'), unit_kind: kind, code, name, ...extra }).id; if (parent) tx.insert('org_unit_parents', { org_unit_id: o, parent_id: parent, from_date: MIGRATION_DAY }); return o; };
    ids.company = unit('provider', 'PAULS-CARE', "Paul's Home Care Ltd (fictional)"); ids.region = unit('region', 'TEST-NORTH', 'North', ids.company);
    ids.org = unit('branch', 'PAULS-HOME', HOME.name, ids.region, { site_id: site, details_json: JSON.stringify({ cqc_location: HOME.cqc_location_id }) });
    for (const u of HOME.units) ids.teams[u.id] = tx.insert('teams', { id: id('tem'), org_unit_id: ids.org, name: u.name, team_kind: 'team' }).id;
    ids.teams.nurses = tx.insert('teams', { id: id('tem'), org_unit_id: ids.org, name: 'Nurses', team_kind: 'team' }).id;
    const user = (key, name, role, extra = {}) => { ids.users[key] = tx.insert('users', { id: id('usr'), email: emailOf(name), display_name: name, role, status: 'active', all_clients: ['owner', 'manager', 'admin', 'finance'].includes(role) ? 1 : 0, ...extra }).id; };
    user('owner', 'Helen Ainsworth', 'owner');
    user('finance', 'Gillian Frost', 'finance');
    user('quality', 'Imogen Hartley', 'head_office'); user('regional', 'Rowena Sharpe', 'head_office'); user('it', 'Morgan Ellery', 'it');
    for (const s of staff.filter((x) => ROLE[x.role])) {
      user(s.account, s.name, ROLE[s.role], s.account_ends ? { ends_at: iso(atLocal(s.account_ends, 23, 59)) } : {});
      const teams = s.role === 'nurse' ? ['nurses'] : s.unit ? [s.unit] : [];
      for (const t of teams) tx.insert('team_members', { team_id: ids.teams[t], user_id: ids.users[s.account], from_date: s.start_date > MIGRATION_DAY ? MIGRATION_DAY : s.start_date });
    }
    const post = (unitId, name, holder, extra = {}) => tx.insert('post_holders', { id: id('pst'), org_unit_id: unitId, post: name, holder_name: holder, from_date: MIGRATION_DAY, ...extra });
    const boss = staff.find((s) => s.role === 'manager');
    post(ids.org, 'registered_manager', boss.name, { user_id: ids.users[boss.account] });
    post(ids.org, 'clinical_safety_officer', 'Helen Marsh', { holder_title: 'registered nurse' });
    post(ids.company, 'nominated_individual', 'Helen Ainsworth', { user_id: ids.users.owner }); post(ids.company, 'quality_lead', 'Imogen Hartley', { user_id: ids.users.quality }); post(ids.region, 'regional_manager', 'Rowena Sharpe', { user_id: ids.users.regional }); post(ids.company, 'it_lead', 'Morgan Ellery', { user_id: ids.users.it });
    for (const u of HOME.units) for (let n = u.rooms[0]; n <= u.rooms[1]; n++) ids.rooms[n] = tx.insert('assets', { id: id('ast'), site_id: site, asset_kind: 'room', label: `Room ${n}`, details_json: JSON.stringify({ unit_team_id: ids.teams[u.id] }) }).id;
    ids.site = site;
    // People several residents share: one row each.
    ids.gps = Object.fromEntries([['Testbury Health Centre', 'Dr Anil Mehra'], ['Riverside Surgery', 'Dr Ffion Rees'], ['Market Street Medical Practice', 'Dr Tomi Adeleke']].map(([practice, name]) => [practice, tx.insert('people', { id: id('per'), full_name: name, email: emailOf(name), phone: '01632 960150' }).id]));
    ids.socialWorkers = ['Carys Bowen', 'Duncan Leith'].map((name) => tx.insert('people', { id: id('per'), full_name: name, email: emailOf(name), phone: '01632 960180' }).id);
  });

  const nadia = ids.users[staff.find((s) => s.role === 'deputy').account];
  const leads = (unit) => staff.filter((s) => s.status === 'active' && (unit === 'willow' ? s.role === 'nurse' : s.role === 'senior' && s.unit === unit));
  let photosRefused = false; let familyRefused = false;
  residents.forEach((r, i) => {
    const lead = leads(r.unit)[i % leads(r.unit).length];
    const capable = r.capacity === 'Has capacity';
    const [funding, fnc] = FUNDING[r.funding] ?? [r.funding, false];
    const reviewed = r.care_plan_last_review || addDays(MIGRATION_DAY, -rng.int(3, 26));
    const inDays = (d, h, m = 0) => iso(atLocal(d, h, m));
    sys((tx) => {
      const client = id('cli'); const slug = slugify(r.name);
      tx.insert('clients', { id: client, client_kind: 'person', slug, name: r.name, folder_name: `${slug}_${client.slice(-6).toLowerCase()}`, relationship: 'customer', lifecycle_stage: 'active', owner_user_id: ids.users[lead.account], metadata_json: '{}' });
      const person = tx.insert('people', { id: id('per'), full_name: r.name, care_flag: 'vulnerable' }).id;
      tx.insert('client_units', { client_id: client, org_unit_id: ids.org, from_date: r.admitted });
      tx.insert('contacts', { id: id('con'), client_id: client, person_id: person, role_title: 'Resident', subscriber_type: 'individual', is_primary: 1 });
      const res = tx.insert('residents', { id: id('res'), client_id: client, person_id: person, preferred_name: r.preferred, date_of_birth: r.dob, nhs_number: r.nhs.replace(/ /g, ''), allergies: r.allergies.join(', '), resuscitation: r.dnacpr ? 'do_not_attempt' : r.respect ? 'attempt' : 'not_recorded', status: 'resident' }).id;
      ids.residents[r.id] = { id: res, client, person };
      tx.insert('stays', { id: id('sty'), resident_id: res, home_site_id: ids.site, room_asset_id: ids.rooms[r.room], stay_kind: 'permanent', from_at: inDays(r.admitted, 11) });
      for (const t of [r.unit, 'nurses']) tx.insert('team_client_access', { team_id: ids.teams[t], client_id: client, access: 'write', granted_by: nadia, granted_at: tx.at });

      const check = (kind, at, f = {}) => tx.insert('checks', { id: id('chk'), kind, client_id: client, person_id: person, done_at: at, done_by: nadia, result: 'pass', details_json: '{}', ...f }).id;
      // Family, the GP, and a social worker where the council pays. A power of attorney counts once its paper has been seen.
      let health = null;
      for (const c of r.contacts) {
        const per = tx.insert('people', { id: id('per'), full_name: c.name, phone: c.phone ?? dramaMobile(rng), email: null }).id;
        c.contact = tx.insert('contacts', { id: id('con'), client_id: client, person_id: per, role_title: c.relation, email: c.email, subscriber_type: 'individual', is_primary: 0 }).id;
        const authority = (kind) => {
          const seen = kind !== 'next_of_kin' && rng.chance(0.85);
          const a = id('aut');
          const chk = seen ? check('authority_document', inDays(r.admitted, 12), { person_id: per, details_json: JSON.stringify({ authority_id: a, kind, seen: 'Registered document, stamped on every page' }) }) : null;
          tx.insert('resident_authorities', { id: a, resident_id: res, person_id: per, kind, evidence_check_id: chk });
          return seen ? a : null;
        };
        if (c.next_of_kin) authority('next_of_kin');
        if (c.lpa_health) health = authority('lpa_health') ?? health;
        if (c.lpa_finance) authority('lpa_finance');
      }
      tx.insert('contacts', { id: id('con'), client_id: client, person_id: ids.gps[r.gp], role_title: `GP, ${r.gp}`, subscriber_type: 'corporate', is_primary: 0 });
      if (funding.startsWith('Local')) tx.insert('contacts', { id: id('con'), client_id: client, person_id: ids.socialWorkers[i % 2], role_title: 'Social worker', subscriber_type: 'corporate', is_primary: 0 });

      // Consents. Two people have said no to something, for the tests.
      const noPhotos = capable && !r.scenario && !photosRefused; const noFamily = capable && !r.scenario && !noPhotos && !familyRefused && r.contacts.length;
      if (noPhotos) photosRefused = r.name; if (noFamily) familyRefused = r.name;
      for (const subject of ['care_and_treatment', 'sharing_with_professionals', 'sharing_with_family', 'photographs']) {
        const no = (subject === 'photographs' && noPhotos) || (subject === 'sharing_with_family' && noFamily);
        const basis = capable ? 'resident' : health ? 'attorney_or_deputy' : 'best_interests';
        tx.insert('care_consents', { id: id('ccn'), resident_id: res, subject, decision: no ? 'refused' : 'given', basis, authority_id: basis === 'attorney_or_deputy' ? health : null, note: basis === 'best_interests' ? 'Best interests meeting with the family, the GP and the home.' : no && subject === 'sharing_with_family' ? 'Wants to tell the family things in person.' : null, decided_at: inDays(r.admitted, 13), recorded_by: nadia });
      }
      check('consent_review', inDays(addDays(MIGRATION_DAY, -rng.int(20, 300)), 14));
      if (r.dols.granted) check('dols', inDays(r.dols.granted, 9), { done_by: null, done_by_other: 'Local authority', expires_at: iso(atLocal(r.dols.expires, 23, 59)) });

      // The plans and assessments in force, with the paper review's own date.
      for (const d of domainsFor(r).filter((x) => x !== 'catheter')) {
        const p = tx.insert('care_plans', { id: id('cpl'), resident_id: res, area: areaOf(d) }).id;
        tx.insert('care_plan_versions', { id: id('cpv'), care_plan_id: p, version_no: 1, body_md: planBody(r, d), change_summary: 'Copied from the paper care plan.', status: 'approved', affects_fee: 0, written_by: nadia, written_at: inDays(reviewed, 14), decided_by: nadia, decided_at: inDays(reviewed, 14) });
      }
      for (const a of assessmentsOnPaper(r, rng)) tx.insert('assessments', { id: id('asm'), resident_id: res, ...a, assessed_by: nadia, assessed_at: inDays(reviewed, 15) });
      check('care_review', inDays(reviewed, 16), { details_json: JSON.stringify({ summary: 'Reviewed on paper before the move to Paul.' }) });

      // The agreement in force. The signed paper stays in the filing cabinet, so there is no signature request.
      const fee = rng.int(FEES[r.type][0] / 10, FEES[r.type][1] / 10) * 1000;
      const agreement = tx.insert('work_items', { id: id('wki'), client_id: client, org_unit_id: ids.org, item_type: 'agreement', pipeline: 'agreements', stage: 'in_force', title: `Agreement: ${r.name}`, value_minor: fee, assigned_to: ids.users.finance, details_json: JSON.stringify({ funding, ...(fnc ? { nursing_contribution: true } : {}), start_date: r.admitted }) }).id;
      tx.insert('work_item_team', { id: id('wtm'), work_item_id: agreement, user_id: ids.users.finance, role: 'finance', is_lead: 1, from_date: r.admitted });
    });
  });
  return { ids, notes: { photosRefused, familyRefused, goLive: GO_LIVE } };
}

function assessmentsOnPaper(r, rng) {
  const w = r.waterlow;
  return [
    { tool: 'waterlow', score: w, band: w >= 20 ? 'very high risk' : w >= 15 ? 'high risk' : w >= 10 ? 'at risk' : 'low risk', answers_json: JSON.stringify({ summary: `Mobility: ${r.mobility}.` }) },
    { tool: 'must', score: r.must, band: r.must >= 2 ? 'high risk' : r.must === 1 ? 'medium risk' : 'low risk', answers_json: '{}' },
    { tool: 'falls_risk', score: { low: rng.int(2, 5), medium: rng.int(6, 10), high: rng.int(11, 16) }[r.falls_risk], band: r.falls_risk, answers_json: '{}' },
  ];
}
