// The views the AI may query, and how each is cut down to one person's clients.
// A query never runs against crm.db: the query worker copies the rows of the views a query names,
// filtered here, into an in-memory database that holds nothing else (D60).

import { VIEWS } from '../../schema/model.mjs';

// $A is replaced by the person's allowed client ids (from v_user_clients); $U by their user id.
// Columns that would name clients outside $A are rebuilt from $A only.
const byClient = (v) => `SELECT * FROM ${v} WHERE client_id IN $A`;
export const FILTERS = {
  v_ai_client_360: byClient('v_ai_client_360'),
  v_ai_active_pipeline: byClient('v_ai_active_pipeline'),
  v_ai_assets: byClient('v_ai_assets'),
  v_ai_callable: byClient('v_ai_callable'),
  v_ai_checks: byClient('v_ai_checks'),
  v_ai_contactable: byClient('v_ai_contactable'),
  v_ai_obligations_due: byClient('v_ai_obligations_due'),
  v_ai_overdue_tasks: byClient('v_ai_overdue_tasks'),
  v_ai_service_levels: byClient('v_ai_service_levels'),
  v_ai_stage_history: byClient('v_ai_stage_history'),
  v_ai_diary: `SELECT appointment_id, starts_at, ends_at, kind, status, user_id, staff, staff_role, team, client_id, client, contact, address, work_item, work_item_id,
      (SELECT group_concat(CASE WHEN pc.id IN $A THEN pc.name ELSE 'another client' END || ' (' || ap.role || ')', '; ')
         FROM appointment_parties ap JOIN clients pc ON pc.id = ap.client_id WHERE ap.appointment_id = d.appointment_id) AS other_parties,
      interaction_id, clash_reason
    FROM v_ai_diary d WHERE client_id IN $A`,
  v_ai_recent_interactions: `SELECT interaction_id, client_id, client, channel, direction, sensitive, subject, summary_md, occurred_at, contact, staff,
      (SELECT group_concat(CASE WHEN pc.id IN $A THEN pc.name ELSE 'another client' END || ' (' || ip.role || ')', '; ')
         FROM interaction_parties ip JOIN clients pc ON pc.id = ip.client_id WHERE ip.interaction_id = r.interaction_id) AS other_parties,
      full_text_path
    FROM v_ai_recent_interactions r WHERE client_id IN $A`,
  v_ai_people: `SELECT v.person_id, v.full_name, v.email, v.phone, v.suppressed, v.handle_with_care, v.blocked,
      (SELECT group_concat(c.name || ' (' || coalesce(k.role_title, 'contact') || ')', '; ') FROM contacts k JOIN clients c ON c.id = k.client_id
         WHERE k.person_id = v.person_id AND k.ended_at IS NULL AND k.archived_at IS NULL AND k.client_id IN $A) AS roles,
      (SELECT count(*) FROM contacts k WHERE k.person_id = v.person_id AND k.ended_at IS NULL AND k.archived_at IS NULL AND k.client_id IN $A) AS client_count
    FROM v_ai_people v WHERE v.person_id IN (SELECT person_id FROM contacts WHERE client_id IN $A)`,
  v_ai_sites: `SELECT v.site_id, v.site_kind, v.label, v.line1, v.town, v.postcode,
      (SELECT group_concat(c.name || ' (' || cs.role || ')', '; ') FROM client_sites cs JOIN clients c ON c.id = cs.client_id
         WHERE cs.site_id = v.site_id AND cs.to_date IS NULL AND cs.client_id IN $A) AS clients,
      v.assets, v.open_work_items
    FROM v_ai_sites v WHERE v.site_id IN (SELECT site_id FROM client_sites WHERE client_id IN $A)`,
  // Staff rows: an owner or manager sees everyone's; others only their own.
  v_ai_clashes: 'SELECT * FROM v_ai_clashes WHERE $EVERYONE OR user_id = $U',
  v_ai_team_workload: 'SELECT * FROM v_ai_team_workload WHERE $EVERYONE OR user_id = $U',
};

export const AI_VIEWS = VIEWS.filter(([n]) => n.startsWith('v_ai_')).map(([name, about]) => ({ name, about }));
const missing = AI_VIEWS.filter((v) => !FILTERS[v.name]).map((v) => v.name);
if (missing.length) throw new Error(`no per-user filter for ${missing.join(', ')}: every v_ai_* view needs one`);
