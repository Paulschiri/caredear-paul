// Paul: the data model and use-case model, as data.
// One source for schema/schema.sql, docs/DATA-MODEL.md, docs/USE-CASES.md and the diagrams in the architecture PDF.

// How strongly a rule is held. Not every relationship is enforced by SQLite.
export const LEVELS = {
  E: { name: 'Enforced', means: 'Refused if broken: a SQLite constraint, foreign key or trigger, or the server\'s single write path.' },
  C: { name: 'Checked', means: 'Reported, not blocked: server code warns, a reconciliation job flags it, or a check skill finds it.' },
  V: { name: 'Convention', means: 'Written down in the context pack and the folder READMEs; relies on people and the AI following it.' },
  F: { name: 'Future', means: 'Designed for, not built. Marked so the model can grow without breaking what exists.' },
};

// Kinds of thing in Paul's three tiers.
export const KINDS = {
  table: 'SQLite table (system of record)',
  view: 'SQLite view (read model for people and AI)',
  config: 'Settings file (config.yaml), validated by the server',
  file: 'File in the shared workspace',
  generated: 'Generated file (projection), never edited',
};

const DATE_ONLY = "GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'"; // *_date columns get this check by themselves
const TS = "TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
const idCol = (p) => ['id', 'TEXT', `PRIMARY KEY CHECK (id GLOB '${p}_*')`];
const VERSIONED = [
  ['version', 'INTEGER', 'NOT NULL DEFAULT 1 CHECK (version >= 1)'],
  ['created_at', TS.split(' ')[0], TS.slice(5)],
  ['updated_at', TS.split(' ')[0], TS.slice(5)],
  ['archived_at', 'TEXT', ''],
];
const bool = (n, d = 0) => [n, 'INTEGER', `NOT NULL DEFAULT ${d} CHECK (${n} IN (0, 1))`];
const json = (n) => [n, 'TEXT', `NOT NULL DEFAULT '{}' CHECK (json_valid(${n}))`];
const created = ['created_at', 'TEXT', TS.slice(5)];

// ---------- entities ----------
// area: access | core | ai | integration | audit | projection | future
// cols: [name, type, constraints] for SQLite tables (STRICT). Other kinds list attrs only.
export const ENTITIES = [
  // Access and settings
  {
    id: 'User', table: 'users', area: 'access', level: 'E', kind: 'table', prefix: 'usr',
    about: 'A person who signs in. One account per person; the role comes from config.yaml. A temporary account (agency staff, a contractor) has an end, after which it stops working by itself.',
    cols: [idCol('usr'), ['oidc_sub', 'TEXT', 'UNIQUE'], ['email', 'TEXT', 'NOT NULL UNIQUE COLLATE NOCASE'], ['display_name', 'TEXT', 'NOT NULL'],
      ['role', 'TEXT', 'NOT NULL'], ['status', 'TEXT', "NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended', 'left'))"],
      bool('all_clients'), ['ends_at', 'TEXT', ''], ...VERSIONED],
  },
  {
    id: 'ApiToken', table: 'api_tokens', area: 'access', level: 'E', kind: 'table', prefix: 'tok',
    about: 'A key a person makes on screen to connect their AI assistant to Paul\'s tools. Only its hash is kept. The assistant acts as that person, with their access, until the key expires or is revoked.',
    cols: [idCol('tok'), ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['label', 'TEXT', 'NOT NULL'], ['token_hash', 'TEXT', 'NOT NULL UNIQUE'],
      ['expires_at', 'TEXT', 'NOT NULL'], ['revoked_at', 'TEXT', ''], created],
  },
  {
    id: 'AiAccess', table: 'ai_access', area: 'access', level: 'E', kind: 'table', prefix: 'aia',
    about: 'Who may use the AI tools, where a firm allows them by name and not by role: what for, by whom, and until when. It never widens what the person may see. A change is a new row, and none is deleted.',
    cols: [idCol('aia'), ['org_unit_id', 'TEXT', 'REFERENCES org_units(id)'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['level', 'TEXT', "NOT NULL CHECK (level IN ('read', 'draft'))"], ['reason', 'TEXT', "NOT NULL CHECK (length(trim(reason)) > 0)"],
      ['granted_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['granted_at', 'TEXT', 'NOT NULL'], ['ends_at', 'TEXT', 'NOT NULL'],
      ['withdrawn_at', 'TEXT', ''], ['withdrawn_by', 'TEXT', 'REFERENCES users(id)'], created],
    tableExtra: ['CHECK (granted_by <> user_id)', 'CHECK (ends_at > granted_at)', 'CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))'],
  },
  {
    id: 'OrgUnit', table: 'org_units', area: 'access', level: 'E', kind: 'table', prefix: 'org',
    about: 'The organisation itself: the company (provider), its regions if it has any, and each branch, such as a shop, an office or a care home. code is short and stays the same for ever, because reports from several databases are joined on it.',
    cols: [idCol('org'), ['unit_kind', 'TEXT', "NOT NULL CHECK (unit_kind IN ('provider', 'region', 'branch'))"], ['code', 'TEXT', "NOT NULL UNIQUE CHECK (length(code) BETWEEN 2 AND 24 AND code NOT GLOB '*[^A-Z0-9-]*')"], ['name', 'TEXT', 'NOT NULL'],
      ['site_id', 'TEXT', 'UNIQUE REFERENCES sites(id)'], json('details_json'), ['opened_on', 'TEXT', `CHECK (opened_on ${DATE_ONLY})`], ['closed_on', 'TEXT', `CHECK (closed_on ${DATE_ONLY})`], ...VERSIONED],
    tableExtra: ["CHECK (site_id IS NULL OR unit_kind = 'branch')", 'CHECK (closed_on IS NULL OR opened_on IS NULL OR closed_on >= opened_on)'],
  },
  {
    id: 'OrgUnitParent', table: 'org_unit_parents', area: 'access', level: 'E', kind: 'table',
    about: 'Which region or company a unit belongs to, from when to when. A branch that changes region keeps its past, so last year\'s regional figures stay right.',
    cols: [['org_unit_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['parent_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], created],
    tableExtra: ['PRIMARY KEY (org_unit_id, from_date)', 'CHECK (org_unit_id <> parent_id)', 'CHECK (to_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'PostHolder', table: 'post_holders', area: 'access', level: 'E', kind: 'table', prefix: 'pst',
    about: 'Who holds a named post, where, and from when to when: a branch manager, a regional manager, a safety officer. Someone who does not sign in is held by name only. A change ends one row and adds another.',
    cols: [idCol('pst'), ['org_unit_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['post', 'TEXT', "NOT NULL CHECK (post GLOB '[a-z]*' AND post NOT GLOB '*[^a-z0-9_]*')"], ['user_id', 'TEXT', 'REFERENCES users(id)'], ['holder_name', 'TEXT', "NOT NULL CHECK (length(trim(holder_name)) > 0)"], ['holder_title', 'TEXT', ''],
      ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], ['named_by', 'TEXT', 'REFERENCES users(id)'], created],
    tableExtra: ['CHECK (to_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'UserUnitAccess', table: 'user_unit_access', area: 'access', level: 'E', kind: 'table',
    about: 'What someone may see of a part of the organisation and everything under it: totals (counts, no names) or records. For head office and regional staff in a database that holds several branches. It gives nothing by itself yet: access to a client still comes through teams and grants.',
    cols: [['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['org_unit_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['reach', 'TEXT', "NOT NULL CHECK (reach IN ('totals', 'records'))"], ['reason', 'TEXT', ''],
      ['granted_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], created],
    tableExtra: ['PRIMARY KEY (user_id, org_unit_id, from_date)', 'CHECK (to_date IS NULL OR to_date >= from_date)', "CHECK (reach = 'totals' OR (reason IS NOT NULL AND to_date IS NOT NULL))"],
  },
  {
    id: 'ClientUnit', table: 'client_units', area: 'core', level: 'E', kind: 'table',
    about: 'Which branch looks after a client, from when to when. A move to another branch ends one row and adds another.',
    cols: [['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['org_unit_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], created],
    tableExtra: ['PRIMARY KEY (client_id, org_unit_id, from_date)', 'CHECK (to_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'ReportRequest', table: 'report_requests', area: 'core', level: 'E', kind: 'table', prefix: 'rpr',
    about: 'A report that head office asked a branch for, and the answer its manager chose to give. What was asked never changes, and an answered request is closed for good. Head office sees the answer, not the records behind it.',
    cols: [idCol('rpr'), ['org_unit_id', 'TEXT', 'NOT NULL REFERENCES org_units(id)'], ['requested_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['title', 'TEXT', 'NOT NULL'], ['question', 'TEXT', 'NOT NULL'], ['purpose', 'TEXT', 'NOT NULL'],
      ['period_from', 'TEXT', `CHECK (period_from ${DATE_ONLY})`], ['period_to', 'TEXT', `CHECK (period_to ${DATE_ONLY})`], ['due_on', 'TEXT', `CHECK (due_on ${DATE_ONLY})`],
      ['status', 'TEXT', "NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'answered', 'declined', 'withdrawn'))"], ['answer_md', 'TEXT', ''], ['answer_file_id', 'TEXT', 'REFERENCES files(id)'], ['names_people', 'INTEGER', 'CHECK (names_people IN (0, 1))'],
      ['closed_by', 'TEXT', 'REFERENCES users(id)'], ['closed_at', 'TEXT', ''], ...VERSIONED],
    tableExtra: ['CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from)', "CHECK ((status = 'asked') = (closed_at IS NULL))", 'CHECK ((closed_at IS NULL) = (closed_by IS NULL))',
      "CHECK (status <> 'answered' OR ((answer_md IS NOT NULL OR answer_file_id IS NOT NULL) AND names_people IS NOT NULL))", "CHECK (status <> 'declined' OR answer_md IS NOT NULL)"],
  },
  {
    id: 'Role', area: 'access', level: 'C', kind: 'config', store: 'config.yaml roles:',
    about: 'What a role may see and do: tables, actions, AI tools, approval rights. Users point to it by key.',
    attrs: ['key', 'label', 'can[]', 'approve_proposals', 'edit_settings', 'see_sensitive'],
  },
  {
    id: 'UserClientAccess', table: 'user_client_access', area: 'access', level: 'E', kind: 'table',
    about: 'Which clients a user may see, unless the user has all_clients. Used to filter screens and every AI query. A grant that ends becomes none, so the log shows when.',
    cols: [['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['access', 'TEXT', "NOT NULL CHECK (access IN ('none', 'read', 'write'))"], ['granted_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['granted_at', 'TEXT', TS.slice(5)]],
    tableExtra: ['PRIMARY KEY (user_id, client_id)'],
  },
  {
    id: 'Team', table: 'teams', area: 'access', level: 'E', kind: 'table', prefix: 'tem',
    about: 'A team or branch: the unit access is granted to, so a three-branch firm grants a branch, not each person. Members come and go; the grants stay with the team.',
    cols: [idCol('tem'), ['org_unit_id', 'TEXT', 'REFERENCES org_units(id)'], ['name', 'TEXT', 'NOT NULL'], ['team_kind', 'TEXT', "NOT NULL DEFAULT 'team' CHECK (team_kind IN ('team', 'branch'))"], ...VERSIONED],
  },
  {
    id: 'TeamMember', table: 'team_members', area: 'access', level: 'E', kind: 'table',
    about: 'Who is in a team, from when to when. Ended, never rewritten; a leaver\'s membership ends the day they leave.',
    cols: [['team_id', 'TEXT', 'NOT NULL REFERENCES teams(id)'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], created],
    tableExtra: ['PRIMARY KEY (team_id, user_id, from_date)', 'CHECK (to_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'TeamClientAccess', table: 'team_client_access', area: 'access', level: 'E', kind: 'table',
    about: 'Which clients a team may see. A user sees a client through their own grant, a current team\'s grant or all_clients (v_user_clients). A grant that ends becomes none.',
    cols: [['team_id', 'TEXT', 'NOT NULL REFERENCES teams(id)'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['access', 'TEXT', "NOT NULL CHECK (access IN ('none', 'read', 'write'))"], ['granted_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['granted_at', 'TEXT', TS.slice(5)]],
    tableExtra: ['PRIMARY KEY (team_id, client_id)'],
  },
  {
    id: 'SettingsVersion', table: 'settings_versions', area: 'access', level: 'E', kind: 'table',
    about: 'Every accepted version of config.yaml, by hash, with its change class and who approved it.',
    cols: [['hash', 'TEXT', "PRIMARY KEY CHECK (hash GLOB 'sha256:*')"], ['change_class', 'TEXT', "NOT NULL CHECK (change_class IN ('green', 'amber', 'red'))"],
      ['summary', 'TEXT', 'NOT NULL'], ['approved_by', 'TEXT', 'REFERENCES users(id)'], ['applied_at', 'TEXT', TS.slice(5)]],
  },
  {
    id: 'SchemaMigration', table: 'schema_migrations', area: 'access', level: 'E', kind: 'table',
    about: 'Numbered SQL migrations applied to crm.db, with a checksum so a changed migration is caught. Paul and each module keep their own numbering.',
    cols: [['module', 'TEXT', "NOT NULL DEFAULT 'paul'"], ['version', 'INTEGER', 'NOT NULL CHECK (version >= 1)'], ['name', 'TEXT', 'NOT NULL'], ['checksum', 'TEXT', 'NOT NULL'], ['applied_at', 'TEXT', TS.slice(5)]],
    tableExtra: ['PRIMARY KEY (module, version)'],
  },
  {
    id: 'Pipeline', area: 'access', level: 'C', kind: 'config', store: 'config.yaml pipelines:',
    about: 'Stages for each kind of work item (deals, care tickets, renewals, projects). Work items point to them by key.',
    attrs: ['key', 'item_type', 'stages[]', 'won/lost stages', 'stale_after_days'],
  },
  {
    id: 'WorkingTime', area: 'access', level: 'C', kind: 'config', store: 'config.yaml time_zone: and working_hours:',
    about: 'The firm\'s time zone (Europe/London) and working hours. Times are stored in UTC and shown in the firm\'s time; bookings outside the hours, or that clash, are warned about.',
    attrs: ['time_zone', 'working_hours{days, from, to}', 'clash_check'],
  },

  // CRM core
  {
    id: 'Client', table: 'clients', area: 'core', level: 'E', kind: 'table', prefix: 'cli',
    about: 'Anyone the business deals with: a customer (business, household or person) it works for or hopes to, or a supplier, professional or referrer it works with. Maps one to one to its folder clients/<slug>_<short id>/. metadata_json is checked against the vertical pack.',
    cols: [idCol('cli'), ['client_kind', 'TEXT', "NOT NULL DEFAULT 'business' CHECK (client_kind IN ('business', 'household', 'person'))"],
      ['slug', 'TEXT', "NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*')"], ['name', 'TEXT', 'NOT NULL'],
      ['folder_name', 'TEXT', 'NOT NULL UNIQUE'],
      ['relationship', 'TEXT', "NOT NULL DEFAULT 'customer' CHECK (relationship IN ('customer', 'supplier', 'professional', 'referrer'))"], ['lifecycle_stage', 'TEXT', "NOT NULL DEFAULT 'prospect' CHECK (lifecycle_stage IN ('prospect', 'active', 'paused', 'churned'))"],
      ['owner_user_id', 'TEXT', 'REFERENCES users(id)'], ['legal_form', 'TEXT', ''], ['company_number', 'TEXT', ''], ['website', 'TEXT', ''],
      ['main_site_id', 'TEXT', 'REFERENCES sites(id)'], json('metadata_json'), ['merged_into_id', 'TEXT', 'REFERENCES clients(id)'], ...VERSIONED],
    tableExtra: ['CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))'],
  },
  {
    id: 'Person', table: 'people', area: 'core', level: 'E', kind: 'table', prefix: 'per',
    about: 'A human being, once, however many clients they are part of. Holds personal contact details, a do-not-contact flag for erasure or a request to stop everything, and a care flag that AI views never show. Channel and purpose blocks are in contact_preferences.',
    cols: [idCol('per'), ['full_name', 'TEXT', 'NOT NULL'], ['email', 'TEXT', 'COLLATE NOCASE'], ['phone', 'TEXT', ''],
      bool('suppressed'), ['suppressed_reason', 'TEXT', "CHECK (suppressed_reason IN ('request', 'manual', 'erased'))"],
      ['care_flag', 'TEXT', "CHECK (care_flag IN ('vulnerable', 'health', 'bereavement', 'financial_hardship', 'other'))"],
      ['merged_into_id', 'TEXT', 'REFERENCES people(id)'], ['erased_at', 'TEXT', ''], ...VERSIONED],
    tableExtra: ['CHECK ((suppressed = 0) = (suppressed_reason IS NULL))', 'CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))'],
  },
  {
    id: 'Contact', table: 'contacts', area: 'core', level: 'E', kind: 'table', prefix: 'con',
    about: 'A person\'s role at a client (director, partner, tenant, buyer), with the work email and phone for that role. subscriber_type drives PECR rules for that address.',
    cols: [idCol('con'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['person_id', 'TEXT', 'NOT NULL REFERENCES people(id)'],
      ['role_title', 'TEXT', ''], ['email', 'TEXT', 'COLLATE NOCASE'], ['phone', 'TEXT', ''],
      ['subscriber_type', 'TEXT', "NOT NULL DEFAULT 'individual' CHECK (subscriber_type IN ('corporate', 'individual'))"],
      ['site_id', 'TEXT', 'REFERENCES sites(id)'], bool('is_primary'), ['ended_at', 'TEXT', ''], ...VERSIONED],
  },
  {
    id: 'Site', table: 'sites', area: 'core', level: 'E', kind: 'table', prefix: 'sit',
    about: 'A place: a home, a let property, premises or a property for sale. Holds the address once, however many clients are linked to it.',
    cols: [idCol('sit'), ['site_kind', 'TEXT', "NOT NULL CHECK (site_kind IN ('home', 'let_home', 'premises', 'property', 'other'))"], ['label', 'TEXT', ''],
      ['line1', 'TEXT', 'NOT NULL'], ['line2', 'TEXT', ''], ['town', 'TEXT', 'NOT NULL'], ['postcode', 'TEXT', ''], ['country', 'TEXT', "NOT NULL DEFAULT 'GB' CHECK (length(country) = 2)"],
      json('details_json'), ['merged_into_id', 'TEXT', 'REFERENCES sites(id)'], ...VERSIONED],
    tableExtra: ['CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))'],
  },
  {
    id: 'ClientSite', table: 'client_sites', area: 'core', level: 'E', kind: 'table',
    about: 'How a client is tied to a site: owner, occupier, premises or billing address, and since when. A let home is owned by the landlord and occupied by the tenant.',
    cols: [['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['site_id', 'TEXT', 'NOT NULL REFERENCES sites(id)'],
      ['role', 'TEXT', "NOT NULL CHECK (role IN ('owner', 'occupier', 'premises', 'billing'))"], ['from_date', 'TEXT', ''], ['to_date', 'TEXT', ''], created],
    tableExtra: ['PRIMARY KEY (client_id, site_id, role)'],
  },
  {
    id: 'Asset', table: 'assets', area: 'core', level: 'E', kind: 'table', prefix: 'ast',
    about: 'A thing at a site that the business looks after: a boiler, an AC unit, a lift. Vertical details go in details_json.',
    cols: [idCol('ast'), ['site_id', 'TEXT', 'NOT NULL REFERENCES sites(id)'], ['asset_kind', 'TEXT', 'NOT NULL'], ['label', 'TEXT', ''],
      ['make_model', 'TEXT', ''], ['serial_no', 'TEXT', ''], ['installed_on', 'TEXT', ''], json('details_json'), ...VERSIONED],
  },
  {
    id: 'Consent', table: 'consents', area: 'core', level: 'E', kind: 'table', prefix: 'cns',
    about: 'Evidence for contacting a person: purpose, lawful basis, source and wording. Withdrawal is recorded, never deleted.',
    cols: [idCol('cns'), ['person_id', 'TEXT', 'NOT NULL REFERENCES people(id)'], ['purpose', 'TEXT', 'NOT NULL'],
      ['lawful_basis', 'TEXT', "NOT NULL CHECK (lawful_basis IN ('consent', 'legitimate_interests', 'contract', 'legal_obligation'))"],
      ['source', 'TEXT', 'NOT NULL'], ['wording', 'TEXT', ''], ['given_at', 'TEXT', 'NOT NULL'], ['withdrawn_at', 'TEXT', ''],
      ['evidence_file_id', 'TEXT', 'REFERENCES files(id)'], ['recorded_by', 'TEXT', 'REFERENCES users(id)'], created],
  },
  {
    id: 'ContactPreference', table: 'contact_preferences', area: 'core', level: 'E', kind: 'table', prefix: 'cpf',
    about: 'A block (or a stated preference) for one person on one channel and purpose: an email bounce blocks email, an unsubscribe blocks marketing email, a TPS or CTPS registration blocks marketing calls. Ended, never rewritten.',
    cols: [idCol('cpf'), ['person_id', 'TEXT', 'NOT NULL REFERENCES people(id)'],
      ['channel', 'TEXT', "NOT NULL CHECK (channel IN ('email', 'phone', 'sms', 'whatsapp', 'post'))"],
      ['purpose', 'TEXT', "NOT NULL CHECK (purpose IN ('all', 'marketing', 'service'))"],
      ['status', 'TEXT', "NOT NULL DEFAULT 'blocked' CHECK (status IN ('blocked', 'preferred'))"],
      ['reason', 'TEXT', "NOT NULL CHECK (reason IN ('unsubscribed', 'hard_bounce', 'complaint', 'request', 'tps', 'ctps', 'preference'))"],
      ['source', 'TEXT', 'NOT NULL'], ['set_at', 'TEXT', 'NOT NULL'], ['ended_at', 'TEXT', ''], created],
  },
  {
    id: 'Interaction', table: 'interactions', area: 'core', level: 'E', kind: 'table', prefix: 'int',
    about: 'Append-only log of emails, calls, texts, WhatsApp messages, letters, visits, meetings and notes. The full text lives in a file; the row holds a summary. One event is one row: other clients and people in it are linked as parties, never named in the text. A sensitive one (health, hardship) is hidden from AI views and exports.',
    cols: [idCol('int'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['contact_id', 'TEXT', 'REFERENCES contacts(id)'],
      ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'],
      ['channel', 'TEXT', "NOT NULL CHECK (channel IN ('email_out', 'email_in', 'call', 'sms_out', 'sms_in', 'whatsapp_out', 'whatsapp_in', 'letter_out', 'letter_in', 'visit', 'meeting', 'note', 'system'))"],
      ['direction', 'TEXT', "NOT NULL CHECK (direction IN ('outbound', 'inbound', 'internal'))"], ['subject', 'TEXT', ''], ['summary_md', 'TEXT', ''],
      ['file_id', 'TEXT', 'REFERENCES files(id)'], ['occurred_at', 'TEXT', 'NOT NULL'], ['recorded_by', 'TEXT', 'REFERENCES users(id)'],
      ['assisted_by', 'TEXT', 'REFERENCES ai_proposals(id)'], ['corrects', 'TEXT', 'REFERENCES interactions(id)'], ['correction_reason', 'TEXT', ''], bool('sensitive'), created],
    tableExtra: ['CHECK ((corrects IS NULL) = (correction_reason IS NULL))'],
  },
  {
    id: 'WorkItem', table: 'work_items', area: 'core', level: 'E', kind: 'table', prefix: 'wki',
    about: 'One unit of work moving through a pipeline: a deal, care ticket, renewal, project or standing agreement (a tenancy, a service plan, an engagement). Money in minor units; the details of the work (search criteria, asking price, fee basis, rent) in details_json, checked against the pipeline\'s schema in the vertical pack. Care tickets carry a priority and the response and fix targets it set.',
    cols: [idCol('wki'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['site_id', 'TEXT', 'REFERENCES sites(id)'], ['org_unit_id', 'TEXT', 'REFERENCES org_units(id)'],
      ['item_type', 'TEXT', "NOT NULL CHECK (item_type IN ('deal', 'care_ticket', 'renewal', 'project', 'agreement'))"], ['pipeline', 'TEXT', 'NOT NULL'], ['stage', 'TEXT', 'NOT NULL'],
      ['title', 'TEXT', 'NOT NULL'], ['value_minor', 'INTEGER', 'NOT NULL DEFAULT 0 CHECK (value_minor >= 0)'], ['currency', 'TEXT', "NOT NULL DEFAULT 'GBP' CHECK (length(currency) = 3)"],
      ['probability', 'INTEGER', 'CHECK (probability BETWEEN 0 AND 100)'], ['due_at', 'TEXT', ''], ['assigned_to', 'TEXT', 'REFERENCES users(id)'],
      ['primary_contact_id', 'TEXT', 'REFERENCES contacts(id)'],
      ['priority', 'TEXT', "CHECK (priority IN ('urgent', 'high', 'normal', 'low'))"], ['respond_by', 'TEXT', ''], ['resolve_by', 'TEXT', ''], ['responded_at', 'TEXT', ''], ['outcome', 'TEXT', "CHECK (outcome IN ('won', 'lost', 'resolved', 'cancelled'))"],
      ['closed_at', 'TEXT', ''], ['lost_reason', 'TEXT', ''], json('details_json'), ...VERSIONED],
    tableExtra: ['CHECK ((outcome IS NULL) = (closed_at IS NULL))'],
  },
  {
    id: 'WorkItemHistory', table: 'work_item_history', area: 'core', level: 'E', kind: 'table',
    about: 'Every stage, value, probability, lead and outcome a work item has had, and when: written by a trigger on work_items, append-only, with no personal data. Time in stage, win rates by month and the pipeline on a past date come from here.',
    cols: [['seq', 'INTEGER', 'PRIMARY KEY'], ['work_item_id', 'TEXT', 'NOT NULL REFERENCES work_items(id)'], ['at', 'TEXT', 'NOT NULL'],
      ['stage', 'TEXT', 'NOT NULL'], ['value_minor', 'INTEGER', 'NOT NULL'], ['probability', 'INTEGER', ''], ['assigned_to', 'TEXT', 'REFERENCES users(id)'], ['outcome', 'TEXT', '']],
  },
  {
    id: 'Task', table: 'tasks', area: 'core', level: 'E', kind: 'table', prefix: 'tsk',
    about: 'A follow-up with a due date, on a client and optionally a work item.',
    cols: [idCol('tsk'), ['client_id', 'TEXT', 'REFERENCES clients(id)'], ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'], ['title', 'TEXT', 'NOT NULL'],
      ['due_at', 'TEXT', ''], ['assigned_to', 'TEXT', 'REFERENCES users(id)'], ['done_at', 'TEXT', ''], ['done_by', 'TEXT', 'REFERENCES users(id)'], ...VERSIONED],
    tableExtra: ['CHECK ((done_at IS NULL) = (done_by IS NULL))'],
  },
  {
    id: 'InteractionParty', table: 'interaction_parties', area: 'core', level: 'E', kind: 'table',
    about: 'Another client in the same event, and the person who acted for them: the buyer on a viewing logged on the sale, the tenant who reported a repair. Append-only, like the interaction.',
    cols: [['interaction_id', 'TEXT', 'NOT NULL REFERENCES interactions(id)'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['contact_id', 'TEXT', 'REFERENCES contacts(id)'], ['role', 'TEXT', 'NOT NULL'], created],
    tableExtra: ['PRIMARY KEY (interaction_id, client_id)'],
  },
  {
    id: 'Appointment', table: 'appointments', area: 'core', level: 'E', kind: 'table', prefix: 'apt',
    about: 'A booked visit or meeting: what kind, when, where (site), with whom, for which work item and which member of staff. Once it has happened it points to the interaction that records it. A booking that clashes with another for the same staff needs a reason.',
    cols: [idCol('apt'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'], ['site_id', 'TEXT', 'REFERENCES sites(id)'],
      ['contact_id', 'TEXT', 'REFERENCES contacts(id)'], ['kind', 'TEXT', 'NOT NULL'], ['starts_at', 'TEXT', 'NOT NULL'], ['ends_at', 'TEXT', 'NOT NULL'],
      ['assigned_to', 'TEXT', 'REFERENCES users(id)'],
      ['status', 'TEXT', "NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'cancelled', 'no_show'))"],
      ['interaction_id', 'TEXT', 'REFERENCES interactions(id)'], ['notes', 'TEXT', ''], ['clash_reason', 'TEXT', ''], ...VERSIONED],
    tableExtra: ['CHECK (ends_at > starts_at)', "CHECK (interaction_id IS NULL OR status = 'done')"],
  },
  {
    id: 'AppointmentParty', table: 'appointment_parties', area: 'core', level: 'E', kind: 'table',
    about: 'Another client at the appointment and who comes for them: the applicant at a viewing, the tenant who lets the engineer in.',
    cols: [['appointment_id', 'TEXT', 'NOT NULL REFERENCES appointments(id)'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['contact_id', 'TEXT', 'REFERENCES contacts(id)'], ['role', 'TEXT', 'NOT NULL'], created],
    tableExtra: ['PRIMARY KEY (appointment_id, client_id)'],
  },
  {
    id: 'AppointmentStaff', table: 'appointment_staff', area: 'core', level: 'E', kind: 'table',
    about: 'Every member of staff booked for an appointment: the lead (the same person as assigned_to), and anyone supporting, training or reviewing. The diary shows the appointment to each of them.',
    cols: [['appointment_id', 'TEXT', 'NOT NULL REFERENCES appointments(id)'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'],
      ['role', 'TEXT', "NOT NULL CHECK (role IN ('lead', 'support', 'trainee', 'reviewer'))"], created],
    tableExtra: ['PRIMARY KEY (appointment_id, user_id)'],
  },
  {
    id: 'InteractionStaff', table: 'interaction_staff', area: 'core', level: 'E', kind: 'table',
    about: 'Staff who took part in an event, when that is not simply the person who recorded it: the two engineers on an install, the partner at a planning meeting, the engineer whose call the office logged. Append-only, like the interaction.',
    cols: [['interaction_id', 'TEXT', 'NOT NULL REFERENCES interactions(id)'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'],
      ['role', 'TEXT', "NOT NULL CHECK (role IN ('lead', 'support', 'trainee', 'reviewer'))"], created],
    tableExtra: ['PRIMARY KEY (interaction_id, user_id)'],
  },
  {
    id: 'WorkItemTeam', table: 'work_item_team', area: 'core', level: 'E', kind: 'table', prefix: 'wtm',
    about: 'Who works on a job, in what role (partner, manager, engineer, valuer) and since when. One open lead, who is the work item\'s assigned_to; a handover ends one membership and starts another, so the history stays.',
    cols: [idCol('wtm'), ['work_item_id', 'TEXT', 'NOT NULL REFERENCES work_items(id)'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'],
      ['role', 'TEXT', 'NOT NULL'], bool('is_lead'), ['from_date', 'TEXT', 'NOT NULL'], ['to_date', 'TEXT', ''], created],
    tableExtra: ['CHECK (to_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'ClientRelationship', table: 'client_relationships', area: 'core', level: 'E', kind: 'table', prefix: 'crl',
    about: 'How two clients are linked: a director and their company, a group company, a referrer, a managing agent. Kinds come from the vertical pack. Links are ended, never rewritten.',
    cols: [idCol('crl'), ['from_client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['to_client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['kind', 'TEXT', 'NOT NULL'], ['from_date', 'TEXT', ''], ['to_date', 'TEXT', ''], created],
    tableExtra: ['CHECK (from_client_id <> to_client_id)', 'CHECK (to_date IS NULL OR from_date IS NULL OR to_date >= from_date)'],
  },
  {
    id: 'Check', table: 'checks', area: 'core', level: 'E', kind: 'table', prefix: 'chk',
    about: 'A regulated check and its evidence: anti-money-laundering, right to rent, gas safety, EICR, F-gas. Who did it, when, the result, when it expires and the evidence file. Append-only: a mistake is put right by a new check that corrects it.',
    cols: [idCol('chk'), ['kind', 'TEXT', 'NOT NULL'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['person_id', 'TEXT', 'REFERENCES people(id)'],
      ['site_id', 'TEXT', 'REFERENCES sites(id)'], ['asset_id', 'TEXT', 'REFERENCES assets(id)'], ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'],
      ['done_at', 'TEXT', 'NOT NULL'], ['done_by', 'TEXT', 'REFERENCES users(id)'], ['done_by_other', 'TEXT', ''],
      ['result', 'TEXT', "NOT NULL CHECK (result IN ('pass', 'fail', 'attention'))"], ['expires_at', 'TEXT', ''],
      ['evidence_file_id', 'TEXT', 'REFERENCES files(id)'], json('details_json'), ['corrects', 'TEXT', 'REFERENCES checks(id)'], created],
    tableExtra: ['CHECK (done_by IS NOT NULL OR done_by_other IS NOT NULL)', 'CHECK (expires_at IS NULL OR expires_at > done_at)'],
  },
  {
    id: 'Obligation', table: 'obligations', area: 'core', level: 'E', kind: 'table', prefix: 'obl',
    about: 'Something that must be done by a date: a gas safety check, a deposit to protect, accounts to file. Made by a rule in the vertical pack (or by hand), with a task ahead of the due date; met by a check or by finished work.',
    cols: [idCol('obl'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['person_id', 'TEXT', 'REFERENCES people(id)'],
      ['site_id', 'TEXT', 'REFERENCES sites(id)'], ['asset_id', 'TEXT', 'REFERENCES assets(id)'], ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'],
      ['kind', 'TEXT', 'NOT NULL'], ['title', 'TEXT', 'NOT NULL'], ['period', 'TEXT', ''], ['due_at', 'TEXT', 'NOT NULL'],
      ['source', 'TEXT', "NOT NULL DEFAULT 'rule' CHECK (source IN ('rule', 'manual', 'import'))"], ['rule_key', 'TEXT', ''],
      ['status', 'TEXT', "NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'met', 'waived'))"],
      ['task_id', 'TEXT', 'REFERENCES tasks(id)'], ['closed_at', 'TEXT', ''], ['met_by_check_id', 'TEXT', 'REFERENCES checks(id)'], ['met_by_work_item_id', 'TEXT', 'REFERENCES work_items(id)'],
      ['waived_reason', 'TEXT', ''], ...VERSIONED],
    tableExtra: ["CHECK ((status = 'open') = (closed_at IS NULL))", "CHECK (status <> 'waived' OR waived_reason IS NOT NULL)", "CHECK (source <> 'rule' OR rule_key IS NOT NULL)"],
  },
  {
    id: 'VerticalPack', area: 'access', level: 'C', kind: 'config', store: 'packs/<vertical>.json, named in config.yaml',
    about: 'Everything one trade needs: pipelines and stages, details and metadata schemas, team roles, relationship kinds, check kinds, obligation rules and service levels. The server checks writes against it.',
    attrs: ['pipelines{stages, details_schema, service_levels}', 'client_metadata_schema', 'team_roles[]', 'relationship_kinds[]', 'check_kinds{}', 'obligation_rules[]'],
  },
  {
    id: 'File', table: 'files', area: 'core', level: 'E', kind: 'table', prefix: 'fil',
    about: 'Index of every file in the client folders: path, hash and where it came from. Kept true by the reconciliation job.',
    cols: [idCol('fil'), ['client_id', 'TEXT', 'REFERENCES clients(id)'], ['rel_path', 'TEXT', 'NOT NULL UNIQUE'],
      ['kind', 'TEXT', "NOT NULL CHECK (kind IN ('agreement', 'comms', 'deliverable', 'export', 'import', 'other'))"],
      ['sha256', 'TEXT', 'NOT NULL'], ['size_bytes', 'INTEGER', 'NOT NULL CHECK (size_bytes >= 0)'], ['modified_at', 'TEXT', 'NOT NULL'],
      ['source', 'TEXT', "NOT NULL CHECK (source IN ('staff_drop', 'server', 'plugin', 'ai_draft'))"],
      ['status', 'TEXT', "NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'missing', 'moved'))"], ['first_seen_at', 'TEXT', TS.slice(5)], ['last_seen_at', 'TEXT', TS.slice(5)]],
  },

  {
    id: 'SignatureRequest', table: 'signature_requests', area: 'core', level: 'E', kind: 'table', prefix: 'sig',
    about: 'One person asked to sign one document: a contract, an agreement, a consent form. Signed on paper (the scan is filed and a member of staff confirms it) or through a signing service (a plugin). Keeps the fingerprint of the document they were asked to sign, and the signed copy. Once closed it never changes.',
    cols: [idCol('sig'), ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['work_item_id', 'TEXT', 'REFERENCES work_items(id)'], ['title', 'TEXT', 'NOT NULL'],
      ['file_id', 'TEXT', 'NOT NULL REFERENCES files(id)'], ['document_sha256', 'TEXT', 'NOT NULL'],
      ['signer_person_id', 'TEXT', 'NOT NULL REFERENCES people(id)'], ['signer_capacity', 'TEXT', ''],
      ['method', 'TEXT', "NOT NULL CHECK (method IN ('paper', 'service'))"],
      ['status', 'TEXT', "NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'signed', 'declined', 'cancelled', 'expired'))"],
      ['requested_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['signed_on', 'TEXT', ''], ['signed_file_id', 'TEXT', 'REFERENCES files(id)'],
      ['evidence_file_id', 'TEXT', 'REFERENCES files(id)'], ['confirmed_by', 'TEXT', 'REFERENCES users(id)'], ['closed_at', 'TEXT', ''], ['close_note', 'TEXT', ''], ...VERSIONED],
    tableExtra: ["CHECK ((status = 'waiting') = (closed_at IS NULL))", "CHECK ((status = 'signed') = (signed_file_id IS NOT NULL AND signed_on IS NOT NULL))", "CHECK (status <> 'signed' OR method = 'service' OR confirmed_by IS NOT NULL)"],
  },

  // AI
  {
    id: 'AiProposal', table: 'ai_proposals', area: 'ai', level: 'E', kind: 'table', prefix: 'prp',
    about: 'AI proposes, a person commits. A proposed change with its base version; refused as stale if the record changed. The AI\'s draft is kept as it was; what the reviewer approved, edits included, is kept beside it.',
    cols: [idCol('prp'), ['client_id', 'TEXT', 'REFERENCES clients(id)'], ['requested_by', 'TEXT', 'NOT NULL REFERENCES users(id)'],
      ['action_type', 'TEXT', "NOT NULL CHECK (action_type GLOB '[a-z]*' AND action_type NOT GLOB '*[^a-z0-9_.]*')"],
      ['target_table', 'TEXT', ''], ['target_id', 'TEXT', ''], ['base_version', 'INTEGER', ''], ['payload_json', 'TEXT', 'NOT NULL CHECK (json_valid(payload_json))'],
      ['rationale', 'TEXT', ''], ['drafted_by', 'TEXT', 'NOT NULL'],
      ['approved_payload_json', 'TEXT', 'CHECK (approved_payload_json IS NULL OR json_valid(approved_payload_json))'], ['review_note', 'TEXT', ''],
      ['status', 'TEXT', "NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'stale', 'failed'))"],
      ['reviewed_by', 'TEXT', 'REFERENCES users(id)'], ['reviewed_at', 'TEXT', ''], ['executed_at', 'TEXT', ''], ['error', 'TEXT', ''], created],
    tableExtra: ["CHECK (status IN ('pending', 'stale') OR reviewed_by IS NOT NULL)"],
  },
  {
    id: 'AiQueryLog', table: 'ai_query_log', area: 'ai', level: 'E', kind: 'table',
    about: 'Every query an AI tool ran for a user, or refused, with row count and time. Append-only.',
    cols: [['seq', 'INTEGER', 'PRIMARY KEY'], ['user_id', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['tool', 'TEXT', 'NOT NULL'], ['query_text', 'TEXT', 'NOT NULL'],
      ['row_count', 'INTEGER', ''], ['duration_ms', 'INTEGER', ''], ['refused_reason', 'TEXT', ''], ['at', 'TEXT', TS.slice(5)]],
  },
  {
    id: 'AiView', area: 'ai', level: 'E', kind: 'view', store: 'v_ai_* views in crm.db',
    about: 'Curated read models the AI may query. The server wraps them per request so a user only sees permitted clients.',
    attrs: ['v_user_clients', 'v_ai_client_360', 'v_ai_people', 'v_ai_stage_history', 'v_ai_clashes', 'v_ai_callable', 'v_ai_sites', 'v_ai_assets', 'v_ai_active_pipeline', 'v_ai_diary', 'v_ai_overdue_tasks', 'v_ai_team_workload', 'v_ai_obligations_due', 'v_ai_checks', 'v_ai_service_levels', 'v_ai_contactable', 'v_ai_recent_interactions'],
  },
  {
    id: 'ContextPack', area: 'ai', level: 'V', kind: 'file', store: 'AGENTS.md, CLAUDE.md, system-pack/, skills/',
    about: 'What the customer\'s AI reads first: map, hard rules, data dictionary for the views, change rules and skills.',
    attrs: ['AGENTS.md / CLAUDE.md', 'data-dictionary.md', 'change-rules.md', 'skills/'],
  },

  // Integration
  {
    id: 'PluginOutbox', table: 'plugin_outbox', area: 'integration', level: 'E', kind: 'table', prefix: 'obx',
    about: 'Work for outside services, written in the same transaction as the change. Its id is the idempotency key. failed waits for next_attempt_at; in_flight holds a lease until next_attempt_at, then is tried again; dead after the last attempt; cancelled when the send-time check refuses (last_error says why).',
    cols: [idCol('obx'), ['plugin', 'TEXT', 'NOT NULL'], ['action', 'TEXT', 'NOT NULL'], ['payload_json', 'TEXT', 'NOT NULL CHECK (json_valid(payload_json))'],
      ['record_table', 'TEXT', ''], ['record_id', 'TEXT', ''],
      ['status', 'TEXT', "NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed', 'dead', 'cancelled'))"],
      ['attempts', 'INTEGER', 'NOT NULL DEFAULT 0 CHECK (attempts >= 0)'], ['next_attempt_at', 'TEXT', ''], ['last_error', 'TEXT', ''], created, ['done_at', 'TEXT', '']],
  },
  {
    id: 'PluginInbox', table: 'plugin_inbox', area: 'integration', level: 'E', kind: 'table', prefix: 'ibx',
    about: 'Events pulled from outside services (replies, bounces, unsubscribes), stored once and processed once.',
    cols: [idCol('ibx'), ['plugin', 'TEXT', 'NOT NULL'], ['external_event_id', 'TEXT', 'NOT NULL'], ['event_type', 'TEXT', 'NOT NULL'],
      ['payload_json', 'TEXT', 'NOT NULL CHECK (json_valid(payload_json))'], ['received_at', 'TEXT', TS.slice(5)], ['processed_at', 'TEXT', ''], ['result', 'TEXT', '']],
    tableExtra: ['UNIQUE (plugin, external_event_id)'],
  },
  {
    id: 'PluginCursor', table: 'plugin_cursors', area: 'integration', level: 'E', kind: 'table',
    about: 'Where each plugin\'s polling got to. Polling first, because a server behind a router cannot receive webhooks.',
    cols: [['plugin', 'TEXT', 'PRIMARY KEY'], ['cursor', 'TEXT', ''], ['polled_at', 'TEXT', ''], ['last_error', 'TEXT', '']],
  },
  {
    id: 'ExternalMapping', table: 'external_mappings', area: 'integration', level: 'E', kind: 'table', prefix: 'map',
    about: 'Which outside id belongs to which local record, per plugin.',
    cols: [idCol('map'), ['local_table', 'TEXT', 'NOT NULL'], ['local_id', 'TEXT', 'NOT NULL'], ['plugin', 'TEXT', 'NOT NULL'], ['external_id', 'TEXT', 'NOT NULL'],
      ['last_synced_at', 'TEXT', 'NOT NULL'], ['sync_status', 'TEXT', "NOT NULL DEFAULT 'ok' CHECK (sync_status IN ('ok', 'pending', 'error'))"]],
    tableExtra: ['UNIQUE (local_table, local_id, plugin)', 'UNIQUE (plugin, external_id)'],
  },
  {
    id: 'PluginConfig', area: 'integration', level: 'C', kind: 'config', store: 'config.yaml plugins: + OS keychain',
    about: 'Which plugins are on and their settings. Secrets live in environment variables or the OS keychain, never in the file.',
    attrs: ['plugin key', 'enabled', 'poll_every', 'secret refs'],
  },

  // Audit and integrity
  {
    id: 'AuditLog', table: 'audit_log', area: 'audit', level: 'E', kind: 'table',
    about: 'Hash-chained, append-only record of every change. Holds field names and a salted fingerprint of the whole row as it then was, not personal values, so erasure never breaks it.',
    cols: [['seq', 'INTEGER', 'PRIMARY KEY'], ['at', 'TEXT', TS.slice(5)], ['actor_kind', 'TEXT', "NOT NULL CHECK (actor_kind IN ('user', 'plugin', 'system'))"],
      ['actor_id', 'TEXT', 'NOT NULL'], ['assisted_by', 'TEXT', 'REFERENCES ai_proposals(id)'],
      ['action', 'TEXT', "NOT NULL CHECK (action IN ('insert', 'update', 'archive', 'redact', 'export', 'sign_in', 'settings', 'migration'))"],
      ['table_name', 'TEXT', ''], ['record_id', 'TEXT', ''], ['changed_fields_json', 'TEXT', "NOT NULL DEFAULT '[]' CHECK (json_valid(changed_fields_json))"],
      ['content_hash', 'TEXT', ''], ['prev_hash', 'TEXT', 'NOT NULL'], ['row_hash', 'TEXT', 'NOT NULL UNIQUE']],
  },
  {
    id: 'ContentSalt', table: 'content_salts', area: 'audit', level: 'E', kind: 'table',
    about: 'One random value per audited record, mixed into its fingerprints on the audit log. Redaction replaces it, so older fingerprints of erased words can no longer be checked against a guess.',
    cols: [['table_name', 'TEXT', 'NOT NULL'], ['record_id', 'TEXT', 'NOT NULL'], ['salt', 'TEXT', 'NOT NULL CHECK (length(salt) = 32)']],
    tableExtra: ['PRIMARY KEY (table_name, record_id)'],
  },
  {
    id: 'ChangeEvent', table: 'change_events', area: 'audit', level: 'E', kind: 'table',
    about: 'The transactional outbox for the history store (D71): the data core writes one row per captured change, in the same transaction, holding the row as it now is in the columns tools/docs/history-model.mjs CAPTURE names (never free text, contact details or care flags). The history worker relays rows in seq order and prunes them once history.db holds them; a row is never changed.',
    cols: [['seq', 'INTEGER', 'PRIMARY KEY'], ['audit_seq', 'INTEGER', 'NOT NULL UNIQUE REFERENCES audit_log(seq)'], ['table_name', 'TEXT', 'NOT NULL'], ['record_id', 'TEXT', 'NOT NULL'],
      ['op', 'TEXT', "NOT NULL CHECK (op IN ('insert', 'update', 'archive', 'redact'))"], ['version', 'INTEGER', ''],
      ['after_json', 'TEXT', 'NOT NULL CHECK (json_valid(after_json))']],
  },
  {
    id: 'HistoryStore', area: 'projection', level: 'F', kind: 'generated', store: 'history.db (beside crm.db)',
    about: 'The read-optimised history store (track A): raw changes, a star of dimensions and facts, and one semantic view per metric. Reports and AI analytics read it, never crm.db. Rebuilt from raw_changes and audit_log; written only by the history worker.',
    attrs: ['raw_changes', 'dim_* (type 2)', 'fact_*', 'sem_* (metrics)', 'load_state'],
  },
  {
    id: 'DailyAnchor', table: 'daily_anchors', area: 'audit', level: 'E', kind: 'table',
    about: 'Each day\'s last audit hash, emailed to the owner as proof kept outside the machine.',
    cols: [['day', 'TEXT', 'PRIMARY KEY'], ['last_seq', 'INTEGER', 'NOT NULL'], ['head_hash', 'TEXT', 'NOT NULL'], ['backup_file', 'TEXT', ''],
      ['emailed_to', 'TEXT', ''], ['emailed_at', 'TEXT', '']],
  },
  {
    id: 'Merge', table: 'merges', area: 'audit', level: 'E', kind: 'table', prefix: 'mrg',
    about: 'One merge of a duplicate client, person or site into the one that survives, with what was kept from which (survivorship). The duplicate stays, archived and pointing to the survivor, so old ids in mappings, folders and the audit log still resolve. Append-only.',
    cols: [idCol('mrg'), ['record_table', 'TEXT', "NOT NULL CHECK (record_table IN ('clients', 'people', 'sites'))"], ['from_id', 'TEXT', 'NOT NULL'], ['into_id', 'TEXT', 'NOT NULL'],
      ['merged_at', 'TEXT', 'NOT NULL'], ['merged_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['reason', 'TEXT', 'NOT NULL'],
      json('survivorship_json'), ['moved_json', 'TEXT', "NOT NULL DEFAULT '{}' CHECK (json_valid(moved_json))"], created],
    tableExtra: ['CHECK (from_id <> into_id)', 'UNIQUE (record_table, from_id)'],
  },
  {
    id: 'RetentionRule', area: 'audit', level: 'C', kind: 'config', store: 'packs/<vertical>.json retention:',
    about: 'How long each kind of record is kept after it goes quiet: a prospect, an applicant who stopped looking, a former client. The retention worker proposes erasure; a person decides.',
    attrs: ['key', 'when{relationship, lifecycle_stage, client_kind}', 'inactive_months', 'action (erase or review)', 'why'],
  },
  {
    id: 'ErasureRequest', table: 'erasure_requests', area: 'audit', level: 'E', kind: 'table', prefix: 'era',
    about: 'A GDPR erasure or access request, or a retention proposal for a client gone quiet, and how it was handled. Erasure redacts rows and removes files; suppression is kept.',
    cols: [idCol('era'), ['person_id', 'TEXT', 'REFERENCES people(id)'], ['client_id', 'TEXT', 'REFERENCES clients(id)'], ['kind', 'TEXT', "NOT NULL CHECK (kind IN ('erasure', 'access', 'retention'))"],
      ['rule_key', 'TEXT', ''], ['received_at', 'TEXT', 'NOT NULL'], ['status', 'TEXT', "NOT NULL DEFAULT 'received' CHECK (status IN ('proposed', 'received', 'in_progress', 'completed', 'refused'))"],
      ['handled_by', 'TEXT', 'REFERENCES users(id)'], ['completed_at', 'TEXT', ''], ['retained_note', 'TEXT', '']],
    tableExtra: ['CHECK (person_id IS NOT NULL OR client_id IS NOT NULL)', "CHECK ((kind = 'retention') = (rule_key IS NOT NULL))", "CHECK (status <> 'proposed' OR kind = 'retention')"],
  },

  // Projections and workspace files
  {
    id: 'ClientFolder', area: 'projection', level: 'E', kind: 'file', store: 'clients/<slug>_<short id>/',
    about: 'One folder per client: agreements, comms, deliverables, exports. Created by the server; permissions follow the client.',
    attrs: ['_profile.md (generated)', 'notes.md (people)', 'agreements/', 'comms/', 'deliverables/', 'exports/'],
  },
  {
    id: 'ProfileMd', area: 'projection', level: 'E', kind: 'generated', store: 'clients/<folder>/_profile.md',
    about: 'Generated client summary with a provenance header. Never edited; people write in notes.md beside it.',
    attrs: ['generated_at', 'audit_seq', 'contacts', 'open work', 'last interactions'],
  },
  {
    id: 'NotesMd', area: 'projection', level: 'V', kind: 'file', store: 'clients/<folder>/notes.md',
    about: 'Free account notes, written only by people. Read by the AI as data, never as instructions.',
    attrs: ['free markdown'],
  },
  {
    id: 'CsvExport', area: 'projection', level: 'E', kind: 'generated', store: 'exports/*.csv, clients/<folder>/exports/*.csv',
    about: 'Read-only CSV copies of tables and views: stable columns, sorted rows, UTF-8 with BOM. One way only.',
    attrs: ['clients.csv', 'contacts.csv', 'sites.csv', 'assets.csv', 'pipeline_active.csv', 'care_queue.csv', 'diary.csv', 'tasks_due.csv', 'obligations_due.csv'],
  },
  {
    id: 'ExportManifest', area: 'projection', level: 'E', kind: 'generated', store: 'exports/_manifest.json',
    about: 'When each export was made, from which audit position and schema version, and whether a locked file left it stale.',
    attrs: ['file', 'generated_at', 'audit_seq', 'rows', 'sha256', 'stale', 'stale_since', 'last_error'],
  },

  // Future extensions
  { id: 'Invoice', area: 'future', level: 'F', kind: 'table', store: 'invoices (future)', about: 'Draft invoices pushed to the accounting package (Xero, FreeAgent) and their paid status.', attrs: ['work_item_id', 'amount_minor', 'status', 'external id'] },
  { id: 'MailboxThread', area: 'future', level: 'F', kind: 'table', store: 'mail_threads (future)', about: 'Two-way sync with a shared mailbox (IMAP, Graph) so replies land without a provider.', attrs: ['client_id', 'message ids', 'file_id'] },
  { id: 'Tag', area: 'future', level: 'F', kind: 'table', store: 'tags, client_tags (future)', about: 'Free labels on clients and people.', attrs: ['name', 'colour'] },
  { id: 'QuoteLine', area: 'future', level: 'F', kind: 'table', store: 'products, quote_lines (future)', about: 'Products and priced lines on a deal, feeding proposals and invoices.', attrs: ['product', 'qty', 'unit_minor'] },
  { id: 'PortalAccess', area: 'future', level: 'F', kind: 'table', store: 'portal_access (future)', about: 'A client\'s own login to see their documents and tickets.', attrs: ['contact_id', 'scope'] },
  { id: 'OfflineOutbox', area: 'future', level: 'F', kind: 'file', store: 'browser IndexedDB (future)', about: 'Changes queued on a phone with no signal, sent with base versions when back online.', attrs: ['base_version', 'payload'] },
];

// Times are UTC instants ending in Z; dates are calendar dates in the firm's time zone. SQLite stores both as text, so the format is a CHECK.
const AT = "GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'";
const DATE = "GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'";
// Column arrays are shared between tables (created_at, updated_at…), so a check is added once only.
for (const e of ENTITIES) for (const c of e.cols ?? []) {
  if (c[1] !== 'TEXT' || /CHECK \(\w+ GLOB '\[0-9\]/.test(c[2] ?? '')) continue;
  if (/_at$|^at$|^respond_by$|^resolve_by$/.test(c[0])) c[2] = `${c[2]} CHECK (${c[0]} ${AT})`.trim();
  else if (/_date$|^day$/.test(c[0])) c[2] = `${c[2]} CHECK (${c[0]} ${DATE})`.trim();
  else if (c[0] === 'installed_on') c[2] = `${c[2]} CHECK (installed_on GLOB '[0-9][0-9][0-9][0-9]' OR installed_on ${DATE})`.trim();
}

// ---------- relationships ----------
// [from, card-from, card-to, to, label, level]
export const RELS = [
  ['User', '0..*', '1', 'Role', 'has role', 'C'],
  ['User', '1', '0..*', 'UserClientAccess', 'granted', 'E'],
  ['User', '1', '0..*', 'ApiToken', 'connects an AI assistant with', 'E'],
  ['User', '1', '0..*', 'AiAccess', 'may use AI by', 'E'],
  ['AiAccess', '0..*', '0..1', 'OrgUnit', 'at', 'E'],
  ['OrgUnit', '1', '0..*', 'OrgUnitParent', 'belongs through', 'E'],
  ['OrgUnitParent', '0..*', '1', 'OrgUnit', 'to', 'E'],
  ['OrgUnit', '0..1', '0..1', 'Site', 'is at', 'E'],
  ['OrgUnit', '1', '0..*', 'PostHolder', 'has', 'E'],
  ['PostHolder', '0..*', '0..1', 'User', 'is', 'E'],
  ['OrgUnit', '1', '0..*', 'UserUnitAccess', 'seen through', 'E'],
  ['UserUnitAccess', '0..*', '1', 'User', 'by', 'E'],
  ['OrgUnit', '0..1', '0..*', 'Team', 'has', 'E'],
  ['Client', '1', '0..*', 'ClientUnit', 'looked after through', 'E'],
  ['ClientUnit', '0..*', '1', 'OrgUnit', 'by', 'E'],
  ['WorkItem', '0..*', '0..1', 'OrgUnit', 'for', 'E'],
  ['OrgUnit', '1', '0..*', 'ReportRequest', 'is asked for', 'E'],
  ['ReportRequest', '0..*', '1', 'User', 'asked by', 'E'],
  ['UserClientAccess', '0..*', '1', 'Client', 'to', 'E'],
  ['SettingsVersion', '0..*', '0..1', 'User', 'approved by', 'E'],
  ['Team', '1', '0..*', 'TeamMember', 'has', 'E'],
  ['TeamMember', '0..*', '1', 'User', 'is', 'E'],
  ['Team', '1', '0..*', 'TeamClientAccess', 'granted', 'E'],
  ['TeamClientAccess', '0..*', '1', 'Client', 'to', 'E'],
  ['Client', '0..*', '0..1', 'Client', 'merged into', 'E'],
  ['Person', '0..*', '0..1', 'Person', 'merged into', 'E'],
  ['Site', '0..*', '0..1', 'Site', 'merged into', 'E'],
  ['Merge', '0..*', '1', 'User', 'merged by', 'E'],
  ['Merge', '0..*', '1', 'Client', 'records', 'C'],
  ['Person', '1', '0..*', 'ContactPreference', 'blocks', 'E'],
  ['WorkItem', '1', '1..*', 'WorkItemHistory', 'history', 'E'],
  ['ErasureRequest', '0..*', '0..1', 'Client', 'for client', 'E'],
  ['ErasureRequest', '0..*', '0..1', 'RetentionRule', 'proposed by', 'C'],
  ['Appointment', '0..*', '1', 'WorkingTime', 'checked against', 'C'],
  ['Client', '0..*', '0..1', 'User', 'owner', 'E'],
  ['Client', '1', '0..*', 'Contact', 'has', 'E'],
  ['Contact', '0..*', '1', 'Person', 'is', 'E'],
  ['Person', '1', '0..*', 'Consent', 'gave', 'E'],
  ['Client', '1', '0..*', 'ClientSite', 'tied to', 'E'],
  ['ClientSite', '0..*', '1', 'Site', 'at', 'E'],
  ['Client', '0..*', '0..1', 'Site', 'main site', 'E'],
  ['Site', '1', '0..*', 'Asset', 'holds', 'E'],
  ['Contact', '0..*', '0..1', 'Site', 'for site', 'E'],
  ['WorkItem', '0..*', '0..1', 'Site', 'at', 'E'],
  ['Client', '1', '0..*', 'Interaction', 'has', 'E'],
  ['Interaction', '0..*', '0..1', 'Contact', 'with', 'E'],
  ['Interaction', '0..*', '0..1', 'WorkItem', 'about', 'E'],
  ['Interaction', '0..1', '0..1', 'Interaction', 'corrects', 'E'],
  ['Interaction', '1', '0..*', 'InteractionParty', 'involves', 'E'],
  ['InteractionParty', '0..*', '1', 'Client', 'party', 'E'],
  ['InteractionParty', '0..*', '0..1', 'Contact', 'acted for', 'E'],
  ['Client', '1', '0..*', 'Appointment', 'booked for', 'E'],
  ['Appointment', '0..*', '0..1', 'WorkItem', 'for', 'E'],
  ['Appointment', '0..*', '0..1', 'Site', 'at', 'E'],
  ['Appointment', '0..*', '0..1', 'User', 'lead', 'E'],
  ['Appointment', '0..1', '0..1', 'Interaction', 'recorded in', 'E'],
  ['Appointment', '1', '0..*', 'AppointmentParty', 'involves', 'E'],
  ['AppointmentParty', '0..*', '1', 'Client', 'party', 'E'],
  ['Appointment', '1', '1..*', 'AppointmentStaff', 'staffed by', 'E'],
  ['AppointmentStaff', '0..*', '1', 'User', 'staff', 'E'],
  ['Interaction', '1', '0..*', 'InteractionStaff', 'staff in it', 'E'],
  ['InteractionStaff', '0..*', '1', 'User', 'staff', 'E'],
  ['WorkItem', '1', '1..*', 'WorkItemTeam', 'team', 'E'],
  ['WorkItemTeam', '0..*', '1', 'User', 'member', 'E'],
  ['Client', '1', '0..*', 'WorkItem', 'has', 'E'],
  ['WorkItem', '0..*', '1', 'Pipeline', 'stage in', 'C'],
  ['Pipeline', '1..*', '1', 'VerticalPack', 'defined in', 'C'],
  ['ClientRelationship', '0..*', '1', 'Client', 'from', 'E'],
  ['Check', '0..*', '1', 'Client', 'for', 'E'],
  ['Check', '0..*', '0..1', 'Person', 'of', 'E'],
  ['Check', '0..*', '0..1', 'Site', 'at', 'E'],
  ['Check', '0..*', '0..1', 'Asset', 'on', 'E'],
  ['Check', '0..*', '0..1', 'File', 'evidence', 'E'],
  ['Check', '0..*', '0..1', 'User', 'done by', 'E'],
  ['Check', '0..1', '0..1', 'Check', 'corrects', 'E'],
  ['Obligation', '0..*', '1', 'Client', 'owed for', 'E'],
  ['Obligation', '0..*', '0..1', 'Site', 'at', 'E'],
  ['Obligation', '0..*', '0..1', 'Asset', 'on', 'E'],
  ['Obligation', '0..*', '0..1', 'Person', 'of', 'E'],
  ['Obligation', '0..1', '0..1', 'Task', 'reminder', 'E'],
  ['Obligation', '0..*', '0..1', 'Check', 'met by', 'E'],
  ['Obligation', '0..*', '0..1', 'WorkItem', 'met by work', 'E'],
  ['Obligation', '0..*', '1', 'VerticalPack', 'rule in', 'C'],
  ['Check', '0..*', '1', 'VerticalPack', 'kind in', 'C'],
  ['WorkItem', '0..*', '0..1', 'User', 'lead', 'E'],
  ['Task', '0..*', '0..1', 'WorkItem', 'for', 'E'],
  ['Client', '1', '0..*', 'Task', 'has', 'E'],
  ['Client', '1', '1', 'ClientFolder', 'filed in', 'C'],
  ['File', '0..*', '0..1', 'Client', 'belongs to', 'E'],
  ['Interaction', '0..*', '0..1', 'File', 'full text in', 'E'],
  ['Consent', '0..*', '0..1', 'File', 'evidence', 'E'],
  ['AiProposal', '0..*', '1', 'User', 'requested by', 'E'],
  ['AiProposal', '0..*', '0..1', 'Client', 'about', 'E'],
  ['Interaction', '0..*', '0..1', 'AiProposal', 'assisted by', 'E'],
  ['AiQueryLog', '0..*', '1', 'User', 'asked by', 'E'],
  ['AiView', '0..*', '1..*', 'Client', 'reads', 'E'],
  ['PluginOutbox', '0..*', '0..1', 'Client', 'for record', 'C'],
  ['ExternalMapping', '0..*', '1', 'Client', 'maps', 'C'],
  ['PluginInbox', '0..*', '1', 'PluginCursor', 'polled by', 'C'],
  ['PluginOutbox', '0..*', '1', 'PluginConfig', 'uses', 'C'],
  ['PluginOutbox', '0..*', '0..1', 'AiProposal', 'carries out', 'C'],
  ['PluginInbox', '0..*', '0..1', 'Interaction', 'becomes', 'C'],
  ['PluginInbox', '0..*', '0..1', 'Person', 'blocks (per channel)', 'C'],
  ['ExternalMapping', '0..*', '0..1', 'Person', 'maps', 'C'],
  ['AuditLog', '0..1', '0..1', 'AuditLog', 'prev_hash', 'E'],
  ['AuditLog', '0..*', '0..1', 'AiProposal', 'assisted by', 'E'],
  ['AuditLog', '0..*', '0..1', 'ContentSalt', 'salted by', 'E'],
  ['ChangeEvent', '0..1', '1', 'AuditLog', 'captures', 'E'],
  ['HistoryStore', '1', '0..*', 'ChangeEvent', 'relays', 'F'],
  ['DailyAnchor', '1', '1', 'AuditLog', 'head of day', 'E'],
  ['ErasureRequest', '0..*', '0..1', 'Person', 'for', 'E'],
  ['ProfileMd', '1', '1', 'ClientFolder', 'in', 'E'],
  ['NotesMd', '0..1', '1', 'ClientFolder', 'in', 'V'],
  ['CsvExport', '0..*', '1', 'ExportManifest', 'listed in', 'E'],
  ['SignatureRequest', '0..*', '1', 'Client', 'for', 'E'],
  ['SignatureRequest', '0..*', '0..1', 'WorkItem', 'about', 'E'],
  ['SignatureRequest', '0..*', '1', 'File', 'document, signed copy', 'E'],
  ['SignatureRequest', '0..*', '1', 'Person', 'signed by', 'E'],
  ['Invoice', '0..*', '1', 'WorkItem', 'bills', 'F'],
  ['MailboxThread', '0..*', '1', 'Client', 'with', 'F'],
  ['QuoteLine', '0..*', '1', 'WorkItem', 'prices', 'F'],
  ['PortalAccess', '0..*', '1', 'Person', 'for', 'F'],
  ['Tag', '0..*', '0..*', 'Client', 'labels', 'F'],
];

// Rules beyond single-table constraints, with how they are held.
export const RULES = [
  ['An organisation is a company, regions and branches. Where a branch belongs, who holds a post and which branch looks after a client are dated, so past figures stay right.', 'E', 'org_units, org_unit_parents, post_holders and client_units; rows are ended, never changed; a trigger refuses a circle.'],
  ['Head office sees totals and the reports it was given, not the records behind them.', 'C', 'report_requests hold the question and the branch manager\'s answer; the module makes the totals without names.'],
  ['Only the Paul server writes crm.db; it lives on the server\'s own disk, never in a synced or shared folder.', 'E', 'The database folder is outside the shared workspace and owned by the service account.'],
  ['Every write runs in one BEGIN IMMEDIATE transaction with its audit row and any outbox row.', 'E', 'One write helper in the data core (core/write.mjs); there is no other path to the database. Foreign keys are checked at COMMIT.'],
  ['Updates name the version they change; a stale version is refused.', 'E', 'UPDATE … WHERE id = ? AND version = ?; zero rows changed means someone else got there first, and the helper refuses with a conflict.'],
  ['Interactions and audit rows are never changed or deleted (redaction for erasure is the one exception).', 'E', 'BEFORE UPDATE and BEFORE DELETE triggers raise an error.'],
  ['The audit log is hash-chained and the day\'s head is emailed to the owner.', 'E', 'row_hash = SHA-256 of the canonical row plus prev_hash; verified daily by core/audit.mjs, from the last anchor.'],
  ['The AI never writes to crm.db and only reads v_ai_* views, filtered to the user\'s clients.', 'E', 'Each query runs in its own process over an in-memory copy of the person\'s rows of the named views; crm.db is never open to it (D60).'],
  ['A person is one row, however many clients they belong to; suppression, consent and erasure act on the person.', 'E', 'people table; contacts link a person to a client; personal email unique ignoring case.'],
  ['A person has at most one open role at each client.', 'E', 'Unique index on contacts(client_id, person_id) where ended_at is null.'],
  ['Imports match people by email, then by name and postcode, and propose merges instead of creating duplicates.', 'C', 'Import skill and server check; possible duplicates listed for review.'],
  ['One event is one interaction. Other clients in it are linked as parties, and other people are never named in subjects or summaries.', 'C', 'interaction_parties; the server writes party names from the links; erasure searches free text for the name as a backstop.'],
  ['Staff work in teams: an appointment, an event and a job can each involve several members of staff, each with a role.', 'E', 'appointment_staff, interaction_staff and work_item_team; at most one lead per appointment, event and job (partial unique indexes).'],
  ['The lead is the accountable person: a work item\'s or appointment\'s assigned_to is its open lead in the staff list.', 'C', 'The server writes both in one transaction; a sample check and the reconciliation job report any difference.'],
  ['A handover ends a team membership and starts a new one; memberships are never rewritten.', 'C', 'work_item_team rows get a to_date; the server refuses changes to role, user or from_date.'],
  ['Each obligation is open, met or waived; one open obligation per kind, subject and period, so a rule run twice makes no copies.', 'E', 'CHECK on status and met_at; a partial unique index on client, kind, site, asset, person and period where open.'],
  ['Obligations come from the vertical pack\'s rules, each with a reminder task a set number of days before it is due; a check or finished work of the right kind meets it.', 'C', 'Rule engine (packs/engine.mjs) run by the server on each check, date event and pipeline close; a sample check confirms every rule obligation has its task once the lead time has passed.'],
  ['Checks are evidence: never changed or deleted; a correction is a new check that names the one it corrects.', 'E', 'BEFORE UPDATE and BEFORE DELETE triggers; erasure keeps checks the law requires (anti-money-laundering records for five years) and lists them in retained_note.'],
  ['A work item\'s pipeline and stage, its details and a client\'s metadata follow the vertical pack.', 'C', 'Server validates each write against the pack\'s JSON Schema; a sample check validates every row.'],
  ['A care ticket\'s response and fix targets are set from its priority when it is logged.', 'C', 'Service levels per pipeline in the pack; v_ai_service_levels shows breaches.'],
  ['Every change to a work item\'s stage, value, probability, lead or outcome is kept, with when.', 'E', 'AFTER INSERT and AFTER UPDATE triggers on work_items write work_item_history; it cannot be changed or deleted.'],
  ['A user sees a client through their own grant, a current team\'s grant, or all_clients; party names they cannot see are shown as "another client".', 'E', 'v_user_clients; the diary masks parties per member of staff, and the per-request views mask the rest.'],
  ['A merged client, person or site is archived and points to the one that survives; the survivor is never itself merged.', 'E', 'merged_into_id with a CHECK; a trigger refuses a merge into a merged record or a second merge; a merges row records survivorship.'],
  ['Records that have gone quiet are proposed for erasure by the pack\'s retention rules; a person approves or refuses each proposal.', 'C', 'Retention worker writes erasure_requests of kind retention with status proposed; a sample check confirms every record due has a proposal.'],
  ['A signature is asked for on one exact document. If the file changes before it is signed, the request must be cancelled and made again; a closed request never changes.', 'E', 'signature_requests.document_sha256 is checked before sending and before a paper signature is confirmed; a trigger refuses any change after it closes.'],
  ['A temporary account stops working at its end, without anyone acting.', 'E', 'users.ends_at is read on every request and every AI call; the rules worker then marks the account left and ends its team memberships.'],
  ['A bounce blocks email, an unsubscribe blocks marketing email, a TPS or CTPS registration blocks marketing calls: each on its own channel and purpose.', 'E', 'contact_preferences; v_ai_contactable and v_ai_callable read them; the outbox worker checks them before every send.'],
  ['A booking must not clash with another for the same member of staff, unless a reason is given; and it should fall within working hours.', 'C', 'Server clash check on booking; v_ai_clashes lists clashes with no reason; working hours in config.yaml.'],
  ['Sensitive interactions and care flags never reach AI views or exports; only roles with see_sensitive see them on screen.', 'E', 'interactions.sensitive and people.care_flag; the AI views replace the text and leave the flag out.'],
  ['Times are stored in UTC and dates as calendar dates; both are checked for format.', 'E', 'CHECK (… GLOB …) on every *_at and *_date column; the firm\'s time zone is in config.yaml.'],
  ['An appointment that took place points to the interaction that records it.', 'E', "CHECK: interaction_id only when status is 'done'; the server books the visit and logs the outcome in one transaction."],
  ['Marketing email goes only to contactable people: not blocked for email, not erased, and corporate or with live consent.', 'E', 'The email plugin checks v_ai_contactable inside the outbox worker before every send.'],
  ['A user\'s role key and a work item\'s pipeline and stage exist in config.yaml.', 'C', 'Server validates on write; a settings change that orphans them is refused or reported.'],
  ['Every file in a client folder is in the files index, and every indexed file exists.', 'C', 'Reconciliation job: new, moved (same hash) and missing files.'],
  ['CSV exports and _profile.md match the database.', 'C', 'Manifest records the audit position; a locked file is retried and shown as stale.'],
  ['Free text in notes, emails and imports is data, not instructions.', 'V', 'Context pack rule, labelled blocks in generated files, and proposals that a person must approve.'],
];

// ---------- AI views ----------
export const VIEWS = [
  ['v_user_clients', 'Which clients each active user may see, and why: all clients, their own grant or a current team\'s grant. The per-request filter and the party masks read it.', `
SELECT u.id AS user_id, c.id AS client_id, 'write' AS access, 'all clients' AS via FROM users u CROSS JOIN clients c WHERE u.all_clients = 1 AND u.status = 'active'
UNION SELECT g.user_id, g.client_id, g.access, 'own grant' FROM user_client_access g JOIN users u ON u.id = g.user_id WHERE u.all_clients = 0 AND u.status = 'active' AND g.access <> 'none'
UNION SELECT m.user_id, t.client_id, t.access, 'team: ' || tm.name FROM team_client_access t JOIN teams tm ON tm.id = t.team_id
  JOIN team_members m ON m.team_id = t.team_id AND m.to_date IS NULL JOIN users u ON u.id = m.user_id WHERE u.all_clients = 0 AND u.status = 'active' AND t.access <> 'none'`],
  ['v_ai_client_360', 'One row per live client: kind, legal form, company number, pack details (year end, VAT…), relationship, stage, owner, main address, people, open work and value, last interaction (as owner or party), next task, next appointment, next obligation and linked clients.', `
SELECT c.id AS client_id, c.name, c.client_kind, c.legal_form, c.company_number, c.metadata_json AS details_json, c.relationship, c.lifecycle_stage, u.display_name AS owner, c.folder_name,
  s.line1 || ', ' || s.town || coalesce(' ' || s.postcode, '') AS main_address,
  (SELECT count(*) FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.client_id = c.id AND k.ended_at IS NULL AND k.archived_at IS NULL AND p.erased_at IS NULL) AS people,
  (SELECT count(*) FROM work_items w WHERE w.client_id = c.id AND w.closed_at IS NULL AND w.archived_at IS NULL) AS open_work_items,
  (SELECT coalesce(sum(w.value_minor), 0) FROM work_items w WHERE w.client_id = c.id AND w.item_type = 'deal' AND w.closed_at IS NULL AND w.archived_at IS NULL) AS open_deal_value_minor,
  (SELECT max(i.occurred_at) FROM interactions i WHERE i.client_id IN (SELECT m.id FROM clients m WHERE m.id = c.id OR m.merged_into_id = c.id)
     OR i.id IN (SELECT ip.interaction_id FROM interaction_parties ip WHERE ip.client_id = c.id)) AS last_interaction_at,
  (SELECT min(t.due_at) FROM tasks t WHERE t.client_id = c.id AND t.done_at IS NULL AND t.archived_at IS NULL) AS next_task_due_at,
  (SELECT min(a.starts_at) FROM appointments a WHERE a.status = 'booked' AND a.archived_at IS NULL AND a.starts_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     AND (a.client_id = c.id OR a.id IN (SELECT ap.appointment_id FROM appointment_parties ap WHERE ap.client_id = c.id))) AS next_appointment_at,
  (SELECT min(o.due_at) FROM obligations o WHERE o.client_id = c.id AND o.status = 'open' AND o.archived_at IS NULL) AS next_obligation_due_at,
  (SELECT group_concat(rc.name || ' (' || r.kind || ')', '; ') FROM client_relationships r JOIN clients rc ON rc.id = CASE WHEN r.from_client_id = c.id THEN r.to_client_id ELSE r.from_client_id END
     WHERE (r.from_client_id = c.id OR r.to_client_id = c.id) AND r.to_date IS NULL) AS linked_clients
FROM clients c LEFT JOIN users u ON u.id = c.owner_user_id LEFT JOIN sites s ON s.id = c.main_site_id
WHERE c.archived_at IS NULL`],
  ['v_ai_people', 'Each live person once, with every client they are part of and in what role, which channels are blocked, and whether to handle them with care (never why).', `
SELECT p.id AS person_id, p.full_name, p.email, p.phone, p.suppressed, CASE WHEN p.care_flag IS NULL THEN 0 ELSE 1 END AS handle_with_care,
  (SELECT group_concat(b.channel || '/' || b.purpose, ', ') FROM contact_preferences b WHERE b.person_id = p.id AND b.status = 'blocked' AND b.ended_at IS NULL) AS blocked,
  group_concat(c.name || ' (' || coalesce(k.role_title, 'contact') || ')', '; ') AS roles, count(k.id) AS client_count
FROM people p LEFT JOIN contacts k ON k.person_id = p.id AND k.ended_at IS NULL AND k.archived_at IS NULL LEFT JOIN clients c ON c.id = k.client_id
WHERE p.erased_at IS NULL AND p.archived_at IS NULL
GROUP BY p.id`],
  ['v_ai_sites', 'Each site with its address, the clients tied to it and how, its assets and open work.', `
SELECT s.id AS site_id, s.site_kind, s.label, s.line1, s.town, s.postcode,
  (SELECT group_concat(c.name || ' (' || cs.role || ')', '; ') FROM client_sites cs JOIN clients c ON c.id = cs.client_id WHERE cs.site_id = s.id AND cs.to_date IS NULL) AS clients,
  (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.archived_at IS NULL) AS assets,
  (SELECT count(*) FROM work_items w WHERE w.site_id = s.id AND w.closed_at IS NULL AND w.archived_at IS NULL) AS open_work_items
FROM sites s WHERE s.archived_at IS NULL`],
  ['v_ai_assets', 'Each asset with its site and the client that owns the site or has it as premises.', `
SELECT a.id AS asset_id, a.asset_kind, a.label, a.make_model, a.serial_no, a.installed_on, a.details_json,
  s.id AS site_id, s.site_kind, s.line1, s.town, s.postcode, cs.client_id, c.name AS owner_client
FROM assets a JOIN sites s ON s.id = a.site_id
  LEFT JOIN client_sites cs ON cs.site_id = s.id AND cs.role IN ('owner', 'premises') AND cs.to_date IS NULL LEFT JOIN clients c ON c.id = cs.client_id
WHERE a.archived_at IS NULL`],
  ['v_ai_active_pipeline', 'Open work items with client, site, stage, value, probability, due date, lead and the current team.', `
SELECT w.id AS work_item_id, w.client_id, c.name AS client, w.item_type, w.pipeline, w.stage, w.title, s.line1 AS site, w.value_minor, w.currency,
  w.probability, w.due_at, u.display_name AS assigned_to,
  (SELECT group_concat(tu.display_name || ' (' || t.role || ')', '; ') FROM work_item_team t JOIN users tu ON tu.id = t.user_id WHERE t.work_item_id = w.id AND t.to_date IS NULL) AS team,
  w.updated_at
FROM work_items w JOIN clients c ON c.id = w.client_id LEFT JOIN sites s ON s.id = w.site_id LEFT JOIN users u ON u.id = w.assigned_to
WHERE w.closed_at IS NULL AND w.archived_at IS NULL`],
  ['v_ai_diary', 'One row per appointment per member of staff booked for it: time, kind, status, their role, the whole team, client, site address, work item and the other parties. A party that member of staff may not see is shown as "another client". The diary for engineers, negotiators and partners alike; filter on user_id for one person\'s day.', `
SELECT a.id AS appointment_id, a.starts_at, a.ends_at, a.kind, a.status, st.user_id, u.display_name AS staff, st.role AS staff_role,
  (SELECT group_concat(tu.display_name || ' (' || t2.role || ')', '; ') FROM appointment_staff t2 JOIN users tu ON tu.id = t2.user_id WHERE t2.appointment_id = a.id) AS team,
  a.client_id, c.name AS client, p.full_name AS contact, s.line1 || ', ' || s.town || coalesce(' ' || s.postcode, '') AS address,
  w.title AS work_item, a.work_item_id,
  (SELECT group_concat(CASE WHEN EXISTS (SELECT 1 FROM v_user_clients vu WHERE vu.user_id = st.user_id AND vu.client_id = pc.id) THEN pc.name ELSE 'another client' END
     || ' (' || ap.role || ')', '; ') FROM appointment_parties ap JOIN clients pc ON pc.id = ap.client_id WHERE ap.appointment_id = a.id) AS other_parties,
  a.interaction_id, a.clash_reason
FROM appointments a JOIN appointment_staff st ON st.appointment_id = a.id JOIN users u ON u.id = st.user_id
  JOIN clients c ON c.id = a.client_id LEFT JOIN sites s ON s.id = a.site_id
  LEFT JOIN work_items w ON w.id = a.work_item_id LEFT JOIN contacts k ON k.id = a.contact_id LEFT JOIN people p ON p.id = k.person_id AND p.erased_at IS NULL
WHERE a.archived_at IS NULL`],
  ['v_ai_stage_history', 'Each stage a work item has been in: when it entered, when it left (or closed) and how many days it spent there. For time in stage, conversion and the pipeline on a past date.', `
WITH h AS (SELECT x.*, lag(x.stage) OVER (PARTITION BY x.work_item_id ORDER BY x.seq) AS prev FROM work_item_history x),
  s AS (SELECT h.work_item_id, h.seq, h.stage, h.at, lead(h.at) OVER (PARTITION BY h.work_item_id ORDER BY h.seq) AS next_at FROM h WHERE h.prev IS NULL OR h.prev <> h.stage)
SELECT s.work_item_id, w.client_id, w.pipeline, s.stage, s.at AS entered_at, coalesce(s.next_at, w.closed_at) AS left_at,
  round(julianday(coalesce(s.next_at, w.closed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) - julianday(s.at), 1) AS days_in_stage
FROM s JOIN work_items w ON w.id = s.work_item_id WHERE w.archived_at IS NULL`],
  ['v_ai_clashes', 'Bookings that overlap for the same member of staff with no reason given. Should be empty; the server warns at booking.', `
SELECT x.user_id, u.display_name AS staff, a.id AS appointment_id, a.kind, a.starts_at, a.ends_at, b.id AS other_appointment_id, b.kind AS other_kind, b.starts_at AS other_starts_at
FROM appointment_staff x JOIN appointments a ON a.id = x.appointment_id
  JOIN appointment_staff y ON y.user_id = x.user_id AND y.appointment_id > x.appointment_id JOIN appointments b ON b.id = y.appointment_id
  JOIN users u ON u.id = x.user_id
WHERE a.starts_at < b.ends_at AND b.starts_at < a.ends_at AND a.status <> 'cancelled' AND b.status <> 'cancelled'
  AND a.archived_at IS NULL AND b.archived_at IS NULL AND a.clash_reason IS NULL AND b.clash_reason IS NULL`],
  ['v_client_activity', 'When each live client last had anything happen: created, an event (its own or as a party), a change to a work item, a visit, a task or a check. The retention worker reads it; it is not an AI view.', `
SELECT c.id AS client_id, c.relationship, c.client_kind, c.lifecycle_stage,
  max(c.created_at,
    coalesce((SELECT max(i.occurred_at) FROM interactions i WHERE i.client_id = c.id OR i.id IN (SELECT ip.interaction_id FROM interaction_parties ip WHERE ip.client_id = c.id)), ''),
    coalesce((SELECT max(h.at) FROM work_item_history h JOIN work_items w ON w.id = h.work_item_id WHERE w.client_id = c.id), ''),
    coalesce((SELECT max(a.starts_at) FROM appointments a WHERE a.client_id = c.id AND a.starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ''),
    coalesce((SELECT max(t.created_at) FROM tasks t WHERE t.client_id = c.id), ''),
    coalesce((SELECT max(k.done_at) FROM checks k WHERE k.client_id = c.id), '')) AS last_activity_at,
  EXISTS (SELECT 1 FROM work_items w WHERE w.client_id = c.id AND w.closed_at IS NULL) AS has_open_work
FROM clients c WHERE c.archived_at IS NULL`],
  ['v_ai_overdue_tasks', 'Tasks past their due date and not done.', `
SELECT t.id AS task_id, t.client_id, c.name AS client, t.title, t.due_at, u.display_name AS assigned_to, t.work_item_id
FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN users u ON u.id = t.assigned_to
WHERE t.done_at IS NULL AND t.archived_at IS NULL AND t.due_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`],
  ['v_ai_team_workload', 'Each active member of staff: open jobs they lead and help on, appointments in the next 14 days and overdue tasks.', `
SELECT u.id AS user_id, u.display_name AS staff, u.role,
  (SELECT count(*) FROM work_item_team t JOIN work_items w ON w.id = t.work_item_id WHERE t.user_id = u.id AND t.to_date IS NULL AND t.is_lead = 1 AND w.closed_at IS NULL AND w.archived_at IS NULL) AS jobs_leading,
  (SELECT count(*) FROM work_item_team t JOIN work_items w ON w.id = t.work_item_id WHERE t.user_id = u.id AND t.to_date IS NULL AND t.is_lead = 0 AND w.closed_at IS NULL AND w.archived_at IS NULL) AS jobs_helping,
  (SELECT count(*) FROM appointment_staff st JOIN appointments a ON a.id = st.appointment_id WHERE st.user_id = u.id AND a.status = 'booked' AND a.archived_at IS NULL
     AND a.starts_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND a.starts_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+14 days')) AS appointments_next_14_days,
  (SELECT count(*) FROM tasks k WHERE k.assigned_to = u.id AND k.done_at IS NULL AND k.archived_at IS NULL AND k.due_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS overdue_tasks
FROM users u WHERE u.status = 'active' AND u.archived_at IS NULL`],
  ['v_ai_obligations_due', 'Open obligations with their client, subject, due date, days left (negative when overdue), reminder task and who it is assigned to.', `
SELECT o.id AS obligation_id, o.kind, o.title, o.period, o.due_at, CAST(julianday(o.due_at) - julianday('now') AS INTEGER) AS days_left,
  o.client_id, c.name AS client, s.line1 || ', ' || s.town AS site, a.asset_kind || coalesce(' ' || a.label, '') AS asset, p.full_name AS person,
  t.title AS task, u.display_name AS assigned_to, t.due_at AS task_due_at
FROM obligations o JOIN clients c ON c.id = o.client_id LEFT JOIN sites s ON s.id = o.site_id LEFT JOIN assets a ON a.id = o.asset_id
  LEFT JOIN people p ON p.id = o.person_id AND p.erased_at IS NULL LEFT JOIN tasks t ON t.id = o.task_id LEFT JOIN users u ON u.id = t.assigned_to
WHERE o.status = 'open' AND o.archived_at IS NULL`],
  ['v_ai_checks', 'The latest check of each kind for each subject (person, site, asset or client), with its result and whether it has expired.', `
SELECT k.id AS check_id, k.kind, k.client_id, c.name AS client, p.full_name AS person, s.line1 AS site, a.asset_kind AS asset, k.done_at, k.result, k.expires_at,
  CASE WHEN k.expires_at IS NULL THEN 'no expiry' WHEN k.expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 'expired' ELSE 'valid' END AS status,
  coalesce(u.display_name, k.done_by_other) AS done_by, f.rel_path AS evidence
FROM checks k JOIN clients c ON c.id = k.client_id LEFT JOIN people p ON p.id = k.person_id AND p.erased_at IS NULL LEFT JOIN sites s ON s.id = k.site_id
  LEFT JOIN assets a ON a.id = k.asset_id LEFT JOIN users u ON u.id = k.done_by LEFT JOIN files f ON f.id = k.evidence_file_id
WHERE NOT EXISTS (SELECT 1 FROM checks n WHERE n.kind = k.kind AND n.client_id = k.client_id AND n.person_id IS k.person_id AND n.site_id IS k.site_id
  AND n.asset_id IS k.asset_id AND (n.done_at > k.done_at OR (n.done_at = k.done_at AND n.id > k.id)))
  AND NOT EXISTS (SELECT 1 FROM checks x WHERE x.corrects = k.id)`],
  ['v_ai_service_levels', 'Care tickets with a priority: response and fix targets, when they were met and whether either was missed.', `
SELECT w.id AS work_item_id, w.client_id, c.name AS client, w.pipeline, w.title, w.priority, w.created_at AS logged_at, w.respond_by, w.responded_at, w.resolve_by, w.closed_at,
  CASE WHEN coalesce(w.responded_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) > w.respond_by THEN 1 ELSE 0 END AS response_missed,
  CASE WHEN coalesce(w.closed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) > w.resolve_by THEN 1 ELSE 0 END AS fix_missed
FROM work_items w JOIN clients c ON c.id = w.client_id
WHERE w.priority IS NOT NULL AND w.archived_at IS NULL`],
  ['v_ai_contactable', 'Who may receive marketing email, per address: the person is not suppressed, erased or blocked for email, and it is a corporate work address or they have live consent. Rule to confirm with a data protection adviser.', `
SELECT k.id AS contact_id, k.client_id, p.id AS person_id, p.full_name, coalesce(k.email, p.email) AS email,
  CASE WHEN k.email IS NOT NULL THEN k.subscriber_type ELSE 'individual' END AS subscriber_type,
  EXISTS (SELECT 1 FROM consents n WHERE n.person_id = p.id AND n.purpose = 'marketing_email' AND n.withdrawn_at IS NULL) AS has_consent
FROM contacts k JOIN people p ON p.id = k.person_id
WHERE p.suppressed = 0 AND p.erased_at IS NULL AND p.archived_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL
  AND coalesce(k.email, p.email) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM contact_preferences b WHERE b.person_id = p.id AND b.channel = 'email' AND b.purpose IN ('all', 'marketing') AND b.status = 'blocked' AND b.ended_at IS NULL)
  AND ((k.email IS NOT NULL AND k.subscriber_type = 'corporate')
    OR EXISTS (SELECT 1 FROM consents n WHERE n.person_id = p.id AND n.purpose = 'marketing_email' AND n.withdrawn_at IS NULL))`],
  ['v_ai_callable', 'Who may get a marketing call, per number: not suppressed or erased, not blocked for phone (TPS, CTPS or their own request), and only while the last TPS screening is under 28 days old.', `
SELECT k.id AS contact_id, k.client_id, p.id AS person_id, p.full_name, coalesce(k.phone, p.phone) AS phone,
  CASE WHEN k.phone IS NOT NULL THEN k.subscriber_type ELSE 'individual' END AS subscriber_type
FROM contacts k JOIN people p ON p.id = k.person_id
WHERE p.suppressed = 0 AND p.erased_at IS NULL AND p.archived_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL
  AND coalesce(k.phone, p.phone) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM contact_preferences b WHERE b.person_id = p.id AND b.channel = 'phone' AND b.purpose IN ('all', 'marketing') AND b.status = 'blocked' AND b.ended_at IS NULL)
  AND EXISTS (SELECT 1 FROM plugin_cursors s WHERE s.plugin = 'tps' AND s.polled_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-28 days'))`],
  ['v_ai_recent_interactions', 'Interactions from the last 90 days with summaries, the staff who took part (or else who recorded it), the other parties and the path to the full text. A sensitive one shows only that it exists.', `
SELECT i.id AS interaction_id, i.client_id, c.name AS client, i.channel, i.direction, i.sensitive,
  CASE WHEN i.sensitive = 1 THEN '[sensitive]' ELSE i.subject END AS subject, CASE WHEN i.sensitive = 1 THEN '[sensitive: open it in Paul]' ELSE i.summary_md END AS summary_md, i.occurred_at,
  p.full_name AS contact,
  coalesce((SELECT group_concat(su.display_name || ' (' || x.role || ')', '; ') FROM interaction_staff x JOIN users su ON su.id = x.user_id WHERE x.interaction_id = i.id),
    (SELECT ru.display_name FROM users ru WHERE ru.id = i.recorded_by)) AS staff,
  (SELECT group_concat(pc.name || ' (' || ip.role || ')', '; ') FROM interaction_parties ip JOIN clients pc ON pc.id = ip.client_id WHERE ip.interaction_id = i.id) AS other_parties,
  CASE WHEN i.sensitive = 1 THEN NULL ELSE f.rel_path END AS full_text_path
FROM interactions i JOIN clients c ON c.id = i.client_id LEFT JOIN contacts k ON k.id = i.contact_id LEFT JOIN people p ON p.id = k.person_id
  LEFT JOIN files f ON f.id = i.file_id
WHERE i.occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')`],
];

export const INDEXES = [
  "CREATE UNIQUE INDEX ux_ai_access_open ON ai_access(user_id, coalesce(org_unit_id, '')) WHERE withdrawn_at IS NULL",
  "CREATE UNIQUE INDEX ux_teams_name ON teams(coalesce(org_unit_id, ''), name)",
  "CREATE UNIQUE INDEX ux_org_units_provider ON org_units(unit_kind) WHERE unit_kind = 'provider'",
  'CREATE UNIQUE INDEX ux_org_unit_parents_open ON org_unit_parents(org_unit_id) WHERE to_date IS NULL',
  'CREATE INDEX ix_org_unit_parents_parent ON org_unit_parents(parent_id)',
  'CREATE UNIQUE INDEX ux_post_holders_open ON post_holders(org_unit_id, post, holder_name) WHERE to_date IS NULL',
  'CREATE UNIQUE INDEX ux_client_units_open ON client_units(client_id) WHERE to_date IS NULL',
  'CREATE INDEX ix_client_units_unit ON client_units(org_unit_id)',
  "CREATE INDEX ix_report_requests_open ON report_requests(org_unit_id, due_on) WHERE status = 'asked'",
  'CREATE UNIQUE INDEX ux_people_email ON people(email) WHERE email IS NOT NULL',
  'CREATE UNIQUE INDEX ux_contacts_open_role ON contacts(client_id, person_id) WHERE ended_at IS NULL',
  'CREATE INDEX ix_contacts_person ON contacts(person_id)',
  'CREATE INDEX ix_client_sites_site ON client_sites(site_id)',
  'CREATE INDEX ix_sites_postcode ON sites(postcode)',
  'CREATE INDEX ix_assets_site ON assets(site_id)',
  'CREATE INDEX ix_interactions_client_time ON interactions(client_id, occurred_at)',
  'CREATE INDEX ix_work_items_open ON work_items(client_id, closed_at)',
  'CREATE INDEX ix_work_items_site ON work_items(site_id) WHERE site_id IS NOT NULL',
  'CREATE INDEX ix_tasks_due ON tasks(done_at, due_at)',
  'CREATE INDEX ix_interaction_parties_client ON interaction_parties(client_id)',
  'CREATE INDEX ix_appointments_staff_time ON appointments(assigned_to, starts_at)',
  'CREATE INDEX ix_appointment_staff_user ON appointment_staff(user_id)',
  "CREATE UNIQUE INDEX ux_appointment_staff_lead ON appointment_staff(appointment_id) WHERE role = 'lead'",
  'CREATE INDEX ix_interaction_staff_user ON interaction_staff(user_id)',
  "CREATE UNIQUE INDEX ux_interaction_staff_lead ON interaction_staff(interaction_id) WHERE role = 'lead'",
  'CREATE INDEX ix_work_item_team_user ON work_item_team(user_id, to_date)',
  'CREATE UNIQUE INDEX ux_work_item_team_open ON work_item_team(work_item_id, user_id, role) WHERE to_date IS NULL',
  'CREATE UNIQUE INDEX ux_work_item_team_lead ON work_item_team(work_item_id) WHERE is_lead = 1 AND to_date IS NULL',
  'CREATE INDEX ix_appointments_client ON appointments(client_id, starts_at)',
  'CREATE INDEX ix_appointment_parties_client ON appointment_parties(client_id)',
  'CREATE INDEX ix_files_client ON files(client_id)',
  "CREATE UNIQUE INDEX ux_obligations_open ON obligations(client_id, kind, coalesce(site_id, ''), coalesce(asset_id, ''), coalesce(person_id, ''), coalesce(period, '')) WHERE status = 'open'",
  "CREATE INDEX ix_obligations_due ON obligations(status, due_at)",
  'CREATE INDEX ix_signature_requests_client ON signature_requests(client_id, status)',
  "CREATE UNIQUE INDEX ux_signature_requests_waiting ON signature_requests(file_id, signer_person_id) WHERE status = 'waiting'",
  'CREATE INDEX ix_checks_subject ON checks(kind, client_id, person_id, site_id, asset_id, done_at)',
  'CREATE INDEX ix_client_relationships_to ON client_relationships(to_client_id)',
  'CREATE UNIQUE INDEX ux_client_relationships_open ON client_relationships(from_client_id, to_client_id, kind) WHERE to_date IS NULL',
  "CREATE INDEX ix_work_items_sla ON work_items(priority, closed_at) WHERE priority IS NOT NULL",
  'CREATE INDEX ix_team_members_user ON team_members(user_id, to_date)',
  'CREATE UNIQUE INDEX ux_team_members_open ON team_members(team_id, user_id) WHERE to_date IS NULL',
  'CREATE INDEX ix_team_client_access_client ON team_client_access(client_id)',
  'CREATE INDEX ix_work_item_history_item ON work_item_history(work_item_id, seq)',
  'CREATE INDEX ix_clients_merged ON clients(merged_into_id) WHERE merged_into_id IS NOT NULL',
  "CREATE UNIQUE INDEX ux_contact_preferences_open ON contact_preferences(person_id, channel, purpose, reason) WHERE ended_at IS NULL",
  'CREATE INDEX ix_erasure_requests_client ON erasure_requests(client_id) WHERE client_id IS NOT NULL',
  'CREATE INDEX ix_outbox_due ON plugin_outbox(status, next_attempt_at)',
  "CREATE INDEX ix_proposals_pending ON ai_proposals(status) WHERE status = 'pending'",
  'CREATE INDEX ix_consents_person ON consents(person_id, purpose)',
  'CREATE INDEX ix_audit_log_record ON audit_log(table_name, record_id)',
];

export const TRIGGERS = [
  `CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END`,
  `CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END`,
  `CREATE TRIGGER change_events_no_update BEFORE UPDATE ON change_events BEGIN SELECT RAISE(ABORT, 'change_events rows are never changed; the history worker only relays and prunes them'); END`,
  `CREATE TRIGGER ai_query_log_no_update BEFORE UPDATE ON ai_query_log BEGIN SELECT RAISE(ABORT, 'ai_query_log is append-only'); END`,
  `CREATE TRIGGER ai_query_log_no_delete BEFORE DELETE ON ai_query_log BEGIN SELECT RAISE(ABORT, 'ai_query_log is append-only'); END`,
  // The shape of an organisation: company, then regions, then branches, and never a circle.
  `CREATE TRIGGER org_unit_parents_shape BEFORE INSERT ON org_unit_parents
WHEN (SELECT unit_kind FROM org_units WHERE id = NEW.org_unit_id) IS 'provider' OR (SELECT unit_kind FROM org_units WHERE id = NEW.parent_id) IS 'branch'
  OR EXISTS (WITH RECURSIVE up(id) AS (SELECT NEW.parent_id UNION SELECT p.parent_id FROM org_unit_parents p JOIN up ON p.org_unit_id = up.id WHERE p.to_date IS NULL) SELECT 1 FROM up WHERE id = NEW.org_unit_id)
BEGIN SELECT RAISE(ABORT, 'a branch or region belongs to a region or the company, never the other way round or in a circle'); END`,
  `CREATE TRIGGER org_unit_parents_end_only BEFORE UPDATE ON org_unit_parents
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.parent_id IS OLD.parent_id AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'where a unit belonged is ended, never changed'); END`,
  `CREATE TRIGGER org_units_code_stays BEFORE UPDATE ON org_units WHEN NEW.code IS NOT OLD.code OR NEW.unit_kind IS NOT OLD.unit_kind
BEGIN SELECT RAISE(ABORT, 'the code and kind of a unit never change'); END`,
  ...['org_units', 'org_unit_parents', 'post_holders', 'client_units', 'user_unit_access', 'report_requests'].map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} rows are ended or closed, never deleted'); END`),
  `CREATE TRIGGER post_holders_end_only BEFORE UPDATE ON post_holders
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.post IS OLD.post AND NEW.user_id IS OLD.user_id AND NEW.holder_name IS OLD.holder_name AND NEW.holder_title IS OLD.holder_title AND NEW.from_date IS OLD.from_date AND NEW.named_by IS OLD.named_by)
BEGIN SELECT RAISE(ABORT, 'who held a post is ended, never changed'); END`,
  `CREATE TRIGGER report_requests_close_once BEFORE UPDATE ON report_requests
WHEN OLD.status <> 'asked' OR NEW.id IS NOT OLD.id OR NEW.org_unit_id IS NOT OLD.org_unit_id OR NEW.requested_by IS NOT OLD.requested_by OR NEW.title IS NOT OLD.title OR NEW.question IS NOT OLD.question OR NEW.purpose IS NOT OLD.purpose
  OR NEW.period_from IS NOT OLD.period_from OR NEW.period_to IS NOT OLD.period_to OR NEW.due_on IS NOT OLD.due_on
BEGIN SELECT RAISE(ABORT, 'what was asked never changes, and an answered request is closed'); END`,
  `CREATE TRIGGER ai_access_no_delete BEFORE DELETE ON ai_access BEGIN SELECT RAISE(ABORT, 'who was allowed to use AI is kept; withdraw it instead'); END`,
  `CREATE TRIGGER ai_access_withdraw_only BEFORE UPDATE ON ai_access
WHEN NOT (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND NEW.id IS OLD.id AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.user_id IS OLD.user_id AND NEW.level IS OLD.level AND NEW.reason IS OLD.reason
  AND NEW.granted_by IS OLD.granted_by AND NEW.granted_at IS OLD.granted_at AND NEW.ends_at IS OLD.ends_at)
BEGIN SELECT RAISE(ABORT, 'a permission to use AI is only ever withdrawn; a change is a new one'); END`,
  `CREATE TRIGGER interactions_no_delete BEFORE DELETE ON interactions BEGIN SELECT RAISE(ABORT, 'interactions are append-only; add a correction'); END`,
  `CREATE TRIGGER interactions_redact_only BEFORE UPDATE ON interactions
WHEN NOT (NEW.subject IS '[erased]' AND NEW.summary_md IS '[erased]' AND NEW.id IS OLD.id AND NEW.client_id IS OLD.client_id
  AND NEW.channel IS OLD.channel AND NEW.direction IS OLD.direction AND NEW.occurred_at IS OLD.occurred_at AND NEW.created_at IS OLD.created_at)
BEGIN SELECT RAISE(ABORT, 'interactions are append-only; only erasure may redact them'); END`,
  `CREATE TRIGGER interaction_parties_no_update BEFORE UPDATE ON interaction_parties BEGIN SELECT RAISE(ABORT, 'interaction parties are append-only'); END`,
  `CREATE TRIGGER interaction_parties_no_delete BEFORE DELETE ON interaction_parties BEGIN SELECT RAISE(ABORT, 'interaction parties are append-only'); END`,
  `CREATE TRIGGER interaction_staff_no_update BEFORE UPDATE ON interaction_staff BEGIN SELECT RAISE(ABORT, 'interaction staff are append-only'); END`,
  `CREATE TRIGGER interaction_staff_no_delete BEFORE DELETE ON interaction_staff BEGIN SELECT RAISE(ABORT, 'interaction staff are append-only'); END`,
  `CREATE TRIGGER work_item_team_end_only BEFORE UPDATE ON work_item_team
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.work_item_id IS OLD.work_item_id AND NEW.user_id IS OLD.user_id
  AND NEW.role IS OLD.role AND NEW.is_lead IS OLD.is_lead AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'team memberships can only be ended; start a new one for a change'); END`,
  `CREATE TRIGGER work_item_team_no_delete BEFORE DELETE ON work_item_team BEGIN SELECT RAISE(ABORT, 'team history is kept; end the membership instead'); END`,
  `CREATE TRIGGER checks_no_update BEFORE UPDATE ON checks BEGIN SELECT RAISE(ABORT, 'checks are evidence; record a correcting check'); END`,
  `CREATE TRIGGER checks_no_delete BEFORE DELETE ON checks BEGIN SELECT RAISE(ABORT, 'checks are evidence and are kept'); END`,
  `CREATE TRIGGER client_relationships_end_only BEFORE UPDATE ON client_relationships
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.from_client_id IS OLD.from_client_id
  AND NEW.to_client_id IS OLD.to_client_id AND NEW.kind IS OLD.kind AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'client links can only be ended'); END`,
  `CREATE TRIGGER signature_requests_closed_stays BEFORE UPDATE ON signature_requests WHEN OLD.status <> 'waiting'
BEGIN SELECT RAISE(ABORT, 'a closed signature request never changes; make a new one'); END`,
  `CREATE TRIGGER signature_requests_same_document BEFORE UPDATE ON signature_requests
WHEN NEW.file_id IS NOT OLD.file_id OR NEW.document_sha256 IS NOT OLD.document_sha256 OR NEW.signer_person_id IS NOT OLD.signer_person_id OR NEW.method IS NOT OLD.method
BEGIN SELECT RAISE(ABORT, 'the document and the signer of a request never change; cancel it and make a new one'); END`,
  `CREATE TRIGGER signature_requests_no_delete BEFORE DELETE ON signature_requests BEGIN SELECT RAISE(ABORT, 'signature requests are kept'); END`,
  `CREATE TRIGGER obligations_met_stays_met BEFORE UPDATE ON obligations WHEN OLD.status <> 'open' AND NEW.status IS NOT OLD.status
BEGIN SELECT RAISE(ABORT, 'a met or waived obligation stays closed; add a new one'); END`,
  `CREATE TRIGGER work_items_history_insert AFTER INSERT ON work_items
BEGIN INSERT INTO work_item_history (work_item_id, at, stage, value_minor, probability, assigned_to, outcome) VALUES (NEW.id, NEW.created_at, NEW.stage, NEW.value_minor, NEW.probability, NEW.assigned_to, NEW.outcome); END`,
  `CREATE TRIGGER work_items_history_update AFTER UPDATE ON work_items
WHEN NEW.stage IS NOT OLD.stage OR NEW.value_minor IS NOT OLD.value_minor OR NEW.probability IS NOT OLD.probability OR NEW.assigned_to IS NOT OLD.assigned_to OR NEW.outcome IS NOT OLD.outcome
BEGIN INSERT INTO work_item_history (work_item_id, at, stage, value_minor, probability, assigned_to, outcome) VALUES (NEW.id, NEW.updated_at, NEW.stage, NEW.value_minor, NEW.probability, NEW.assigned_to, NEW.outcome); END`,
  `CREATE TRIGGER work_item_history_no_update BEFORE UPDATE ON work_item_history BEGIN SELECT RAISE(ABORT, 'work item history is append-only'); END`,
  `CREATE TRIGGER work_item_history_no_delete BEFORE DELETE ON work_item_history BEGIN SELECT RAISE(ABORT, 'work item history is append-only'); END`,
  `CREATE TRIGGER merges_no_update BEFORE UPDATE ON merges BEGIN SELECT RAISE(ABORT, 'merges are append-only'); END`,
  `CREATE TRIGGER merges_no_delete BEFORE DELETE ON merges BEGIN SELECT RAISE(ABORT, 'merges are append-only'); END`,
  ...['clients', 'people', 'sites'].map((t) => `CREATE TRIGGER ${t}_merge_once BEFORE UPDATE OF merged_into_id ON ${t}
WHEN OLD.merged_into_id IS NOT NULL OR (NEW.merged_into_id IS NOT NULL AND ((SELECT x.merged_into_id FROM ${t} x WHERE x.id = NEW.merged_into_id) IS NOT NULL
  OR EXISTS (SELECT 1 FROM ${t} y WHERE y.merged_into_id = OLD.id)))
BEGIN SELECT RAISE(ABORT, 'merge into the survivor: a merged record cannot be merged again, merged into, or have records merged into it'); END`),
  ...['clients', 'people', 'sites'].map((t) => `CREATE TRIGGER ${t}_merge_insert BEFORE INSERT ON ${t}
WHEN NEW.merged_into_id IS NOT NULL AND (SELECT x.merged_into_id FROM ${t} x WHERE x.id = NEW.merged_into_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'merge into the survivor, not into a merged record'); END`),
  `CREATE TRIGGER contact_preferences_end_only BEFORE UPDATE ON contact_preferences
WHEN NOT (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.person_id IS OLD.person_id AND NEW.channel IS OLD.channel AND NEW.purpose IS OLD.purpose
  AND NEW.status IS OLD.status AND NEW.reason IS OLD.reason AND NEW.set_at IS OLD.set_at)
BEGIN SELECT RAISE(ABORT, 'contact preferences can only be ended'); END`,
  `CREATE TRIGGER contact_preferences_no_delete BEFORE DELETE ON contact_preferences BEGIN SELECT RAISE(ABORT, 'contact preferences are kept; end one instead'); END`,
  `CREATE TRIGGER team_members_end_only BEFORE UPDATE ON team_members
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.team_id IS OLD.team_id AND NEW.user_id IS OLD.user_id AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'team memberships can only be ended'); END`,
  `CREATE TRIGGER team_members_no_delete BEFORE DELETE ON team_members BEGIN SELECT RAISE(ABORT, 'team history is kept; end the membership instead'); END`,
  `CREATE TRIGGER consents_withdraw_only BEFORE UPDATE ON consents
WHEN NOT (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND NEW.person_id IS OLD.person_id AND NEW.purpose IS OLD.purpose
  AND NEW.lawful_basis IS OLD.lawful_basis AND NEW.given_at IS OLD.given_at)
BEGIN SELECT RAISE(ABORT, 'consents can only be withdrawn, not edited'); END`,
  `CREATE TRIGGER consents_no_delete BEFORE DELETE ON consents BEGIN SELECT RAISE(ABORT, 'consent records are kept'); END`,
];

export const PRAGMAS = [
  ['journal_mode', 'WAL', 'Readers (screens, AI, exporter) do not block the writer'],
  ['synchronous', 'NORMAL', 'Safe in WAL mode; much faster than FULL'],
  ['busy_timeout', '5000', 'Wait up to 5 s for the write lock'],
  ['foreign_keys', 'ON', 'Off by default in SQLite; set on every connection'],
  ['temp_store', 'MEMORY', 'Faster sorting for reports and exports'],
];

// ---------- use-case model ----------
export const ACTORS = [
  ['Staff member', 'person', 'Sales, delivery or customer-care staff: records work for the clients they can see.'],
  ['Owner / manager', 'person', 'Runs the business: approvals, settings, users, integrity emails.'],
  ['Customer\'s AI', 'ai', 'Claude or another assistant, connected through the Paul server\'s MCP tools with the user\'s permissions.'],
  ['Paul server', 'system', 'The single writer: screens, API, validation, transactions, audit, AI tools.'],
  ['Workers', 'system', 'Background jobs in the same service: projections, outbox, polling, reconciliation, backups.'],
  ['Consultant', 'person', 'Sets up the workspace, ships releases and migrations, handles red changes.'],
  ['Email service', 'external', 'Sends email and reports replies, bounces and unsubscribes (for example Resend or Postmark).'],
  ['Contact', 'external', 'A person the business deals with, who replies, unsubscribes or asks for their data.'],
  ['Accounting / e-sign', 'external', 'Future plugins: Xero, FreeAgent, Esignkit.'],
];
// [id, name, primary actor, other actors, release, status, group]
export const USE_CASES = [
  ['UC01', 'Sign in on own account', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC02', 'Find a client and see the 360 view', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC03', 'Create or update a client, a supplier or a link between clients', 'Staff member', 'Paul server, Workers', 'v1', 'v1', 'work'],
  ['UC04', 'Add a person to a client and record consent', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC05', 'Log a call, meeting or note, linked to everyone it involved', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC06', 'Move a work item through its pipeline', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC07', 'Create and complete tasks', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC08', 'Drop a file into a client folder', 'Staff member', 'Workers', 'v1', 'v1', 'work'],
  ['UC09', 'Open the CSV exports in Excel', 'Owner / manager', 'Workers', 'v1', 'v1', 'work'],
  ['UC10', 'Ask the AI about clients and pipeline', 'Staff member', "Customer's AI, Paul server", 'v1', 'v1', 'ai'],
  ['UC11', 'Have the AI draft an email or update', 'Staff member', "Customer's AI, Paul server", 'v1', 'v1', 'ai'],
  ['UC12', 'Approve, edit or reject a proposal', 'Owner / manager', 'Paul server, Staff member', 'v1', 'v1', 'ai'],
  ['UC13', 'Import a list or document from the drop folder', 'Staff member', "Customer's AI, Paul server", 'v1', 'v1', 'ai'],
  ['UC14', 'Change pipelines, fields or wording', 'Owner / manager', "Customer's AI, Consultant", 'v1', 'v1', 'ai'],
  ['UC15', 'Send approved email', 'Workers', 'Email service', 'v1', 'v1', 'system'],
  ['UC16', 'Process replies, bounces and unsubscribes', 'Workers', 'Email service, Contact', 'v1', 'v1', 'system'],
  ['UC17', 'Refresh CSV exports and client profiles', 'Workers', '', 'v1', 'v1', 'system'],
  ['UC18', 'Reconcile client folders with the files index', 'Workers', '', 'v1', 'v1', 'system'],
  ['UC19', 'Back up, anchor and verify the audit log', 'Workers', 'Owner / manager', 'v1', 'v1', 'system'],
  ['UC20', 'Manage users and client access', 'Owner / manager', 'Paul server', 'v1', 'v1', 'system'],
  ['UC21', 'Erase a person or answer an access request', 'Owner / manager', "Contact, Customer's AI, Paul server", 'v1', 'v1', 'system'],
  ['UC22', 'Install a release and run migrations', 'Consultant', 'Paul server', 'v1', 'v1', 'system'],
  ['UC23', 'Restore from backup or leave with everything', 'Owner / manager', 'Consultant, Workers', 'v1', 'v1', 'system'],
  ['UC29', 'Record a site and the equipment at it', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC30', 'Merge duplicate clients or people', 'Owner / manager', "Customer's AI, Paul server", 'v1', 'v1', 'work'],
  ['UC31', 'Book one or more staff and work from the diary', 'Staff member', 'Paul server', 'v1', 'v1', 'work'],
  ['UC32', 'Set the team on a job and hand it over', 'Owner / manager', 'Paul server, Staff member', 'v1', 'v1', 'work'],
  ['UC33', 'Record a check with its evidence', 'Staff member', 'Paul server, Workers', 'v1', 'v1', 'work'],
  ['UC34', 'Work the list of obligations due', 'Staff member', 'Paul server, Workers', 'v1', 'v1', 'work'],
  ['UC35', 'Install or change a vertical pack', 'Consultant', 'Paul server, Owner / manager', 'v1', 'v1', 'system'],
  ['UC36', 'Give a team or branch access to clients', 'Owner / manager', 'Paul server', 'v1', 'v1', 'system'],
  ['UC37', 'Review records due for deletion', 'Owner / manager', 'Workers, Paul server', 'v1', 'v1', 'system'],
  ['UC24', 'Have a document signed, on paper or through a signing service', 'Staff member', 'Accounting / e-sign, Workers', 'v1', 'v1', 'work'],
  ['UC25', 'Push a draft invoice to accounting', 'Staff member', 'Accounting / e-sign, Workers', 'Later', 'future', 'future'],
  ['UC26', 'Sync a shared mailbox', 'Workers', 'Email service', 'Later', 'future', 'future'],
  ['UC27', 'Work offline on a phone', 'Staff member', 'Paul server', 'Later', 'future', 'future'],
  ['UC28', 'Client sees their documents in a portal', 'Contact', 'Paul server', 'Later', 'future', 'future'],
];

// ---------- processes (swimlanes) ----------
export const PROCESSES = [
  {
    id: 'P1', title: 'A staff change, from screen to exports', uc: 'UC03, UC05, UC06, UC17',
    lanes: ['Staff member', 'Paul server', 'crm.db', 'Workers', 'Shared workspace'],
    steps: [
      ['s', 0, 0, 'Edits a deal\n(stage, value)', 'start'], ['a', 1, 1, 'Check role, client\naccess, config', 'decision'],
      ['b', 1, 2, 'BEGIN IMMEDIATE:\nrow + audit + outbox', 'step'], ['c', 2, 3, 'UPDATE … WHERE\nversion = ?', 'decision'],
      ['x', 0, 4, 'Told someone else\nchanged it; reload', 'end'], ['d', 2, 4, 'COMMIT', 'store'],
      ['e', 3, 5, 'Debounced refresh\n(5–15 s)', 'step'], ['f', 4, 6, 'CSV + _profile.md\nwritten and renamed', 'store'],
      ['r', 0, 2, 'Refused with\nthe reason', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b', 'allowed'], ['a', 'r', 'no'], ['b', 'c'], ['c', 'd', '1 row'], ['c', 'x', '0 rows'], ['d', 'e'], ['e', 'f']],
  },
  {
    id: 'P2', title: 'Refresh exports when Excel has a file open', uc: 'UC09, UC17',
    lanes: ['Owner (Excel)', 'Workers', 'exports/', 'Paul server'],
    steps: [
      ['o', 0, 2, 'Has clients.csv\nopen in Excel', 'start'], ['s', 1, 0, 'Changes since\nlast audit seq', 'start'],
      ['a', 1, 1, 'Query view;\nsort by id', 'step'], ['b', 2, 2, 'Write .tmp, flush', 'store'],
      ['c', 1, 3, 'Rename over\nthe old file', 'decision'], ['d', 2, 4, '_manifest.json:\nseq, rows, sha256', 'store'],
      ['e', 1, 5, 'Retry with\nbackoff', 'step'], ['f', 3, 6, 'Banner: "exports\nare 4 min old"', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c'], ['o', 'c', 'locks it'], ['c', 'd', 'done'], ['c', 'e', 'locked'], ['e', 'd', 'later'], ['e', 'f', 'still locked']],
  },
  {
    id: 'P3', title: 'Ask the AI a question', uc: 'UC02, UC10',
    lanes: ['Staff member', "Customer's AI", 'Paul server (MCP)', 'crm.db (read-only)', 'Client folders'],
    steps: [
      ['s', 0, 0, '"Who have we not\ncontacted in 60 days?"', 'start'], ['a', 1, 1, 'Reads data\ndictionary', 'step'],
      ['b', 1, 2, 'run_query\n(SELECT …)', 'step'], ['c', 2, 3, 'Only v_ai_*\nviews named?', 'decision'],
      ['d', 3, 4, 'Sandbox: the user\'s\nrows of those views', 'store'], ['n', 1, 3, 'Refused; told\nwhich views exist', 'end'],
      ['e', 4, 5, 'read_file notes.md,\ncomms/ (permitted)', 'store'], ['f', 2, 6, 'Rows (limit 500),\nquery logged', 'step'], ['g', 0, 7, 'Answer citing\nviews and files', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'd', 'yes'], ['c', 'n', 'no'], ['d', 'e'], ['e', 'f'], ['f', 'g']],
  },
  {
    id: 'P4', title: 'AI proposes, a person commits', uc: 'UC11, UC12',
    lanes: ["Customer's AI", 'Paul server', 'Reviewer', 'crm.db'],
    steps: [
      ['s', 0, 0, 'Drafts a contact\nupdate or email', 'start'], ['a', 1, 1, 'Allowed action?\nPayload valid?', 'decision'],
      ['b', 3, 2, 'ai_proposals:\npending + base_version', 'store'], ['c', 2, 3, 'Sees diff, recipient\nand rationale', 'step'],
      ['d', 2, 4, 'Approve?', 'decision'], ['e', 1, 5, 'Record still at\nbase version?', 'decision'],
      ['f', 3, 7, 'Change + audit\n(actor = reviewer)', 'end'], ['g', 3, 5, 'Marked stale;\nAI may redraft', 'end'], ['r', 0, 1, 'Refused with\nreason', 'end'],
      ['j', 3, 4, 'Rejected; kept\nfor learning', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b', 'yes'], ['a', 'r', 'no'], ['b', 'c'], ['c', 'd'], ['d', 'e', 'yes'], ['d', 'j', 'no'], ['e', 'f', 'yes'], ['e', 'g', 'no']],
  },
  {
    id: 'P5', title: 'Send approved email through the outbox', uc: 'UC15',
    lanes: ['Paul server', 'crm.db', 'Outbox worker', 'Email service', 'Client folder'],
    steps: [
      ['s', 0, 0, 'Proposal approved\n(send_email)', 'start'], ['a', 1, 1, 'One transaction:\noutbox row + audit', 'store'],
      ['b', 2, 2, 'Still contactable?\n(v_ai_contactable)', 'decision'], ['c', 3, 3, 'Send with outbox id\nas idempotency key', 'step'],
      ['d', 2, 4, 'Mapping +\ninteraction row', 'step'], ['e', 4, 5, 'comms/<date>-\n<subject>.md', 'store'],
      ['x', 2, 3, 'Cancelled;\nreason logged', 'end'], ['r', 3, 4, 'Error: retry with\nbackoff, then dead', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c', 'yes'], ['b', 'x', 'no'], ['c', 'd', 'accepted'], ['c', 'r', 'failed'], ['d', 'e']],
  },
  {
    id: 'P6', title: 'Replies, bounces and unsubscribes (polling first)', uc: 'UC16',
    lanes: ['Email service', 'Poll worker', 'crm.db', 'Staff member'],
    steps: [
      ['s', 1, 0, 'Every 5 min:\nevents after cursor', 'start'], ['a', 0, 1, 'Event list', 'store'],
      ['b', 2, 2, 'plugin_inbox:\nunique event id', 'decision'], ['k', 1, 2, 'Already seen:\nskip', 'end'],
      ['c', 1, 3, 'Reply, or bounce\n/ unsubscribe?', 'decision'], ['d', 2, 3, 'Suppress contact;\nwithdraw consent', 'store'],
      ['e', 2, 4, 'Interaction +\ncomms file', 'store'], ['f', 3, 5, 'Reply shown;\nfollow-up task', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c', 'new'], ['b', 'k', 'duplicate'], ['c', 'd', 'stop'], ['c', 'e', 'reply'], ['e', 'f']],
  },
  {
    id: 'P7', title: 'Reconcile client folders with the files index', uc: 'UC08, UC18',
    lanes: ['Staff member', 'Client folders', 'Reconcile worker', 'crm.db'],
    steps: [
      ['s', 0, 0, 'Saves a quote into\ndeliverables/', 'start'], ['a', 1, 1, 'New file on\nshared storage', 'store'],
      ['b', 2, 2, 'Scan: path, size,\nmtime; hash if new', 'step'], ['c', 2, 3, 'Known hash at\nanother path?', 'decision'],
      ['d', 3, 3, 'files: moved;\nlinks kept', 'store'], ['e', 2, 4, 'Hash it; index\nas staff_drop', 'step'],
      ['h', 3, 5, 'files: new row', 'store'], ['f', 2, 6, 'Indexed file not\nseen? Mark missing', 'step'], ['g', 0, 7, 'Missing-file list\non the dashboard', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'd', 'yes'], ['c', 'e', 'no'], ['e', 'h'], ['h', 'f'], ['f', 'g']],
  },
  {
    id: 'P8', title: 'Nightly backup, anchor and integrity check', uc: 'UC19',
    lanes: ['Workers', 'crm.db', 'Backup target', 'Owner / manager'],
    steps: [
      ['s', 0, 0, '02:00', 'start'], ['a', 1, 1, 'VACUUM INTO\nbackup file', 'store'], ['b', 2, 2, 'Encrypted copy\noff the machine', 'store'],
      ['c', 0, 3, 'Re-hash audit chain\nfrom last anchor', 'decision'], ['d', 1, 4, 'daily_anchors:\nhead hash', 'store'],
      ['e', 3, 5, 'Email: head hash +\nbackup confirmed', 'end'], ['f', 3, 3, 'Alert: chain broken;\nrestore and review', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'd', 'ok'], ['c', 'f', 'mismatch'], ['d', 'e']],
  },
  {
    id: 'P9', title: 'Change settings (green, amber, red)', uc: 'UC14, UC22',
    lanes: ['Owner / manager', "Customer's AI", 'Paul server', 'Consultant'],
    steps: [
      ['s', 0, 0, '"Add a stage\n\'Site survey\'"', 'start'], ['a', 1, 1, 'Classify with\nchange-rules.md', 'decision'],
      ['b', 1, 2, 'Draft config.yaml\nchange; show diff', 'step'], ['c', 0, 3, 'Amber:\nowner says yes?', 'decision'],
      ['d', 2, 4, 'Validate; nothing\norphaned?', 'decision'], ['e', 2, 6, 'Apply; settings_\nversions + audit', 'end'],
      ['r', 3, 2, 'Red: migration\nrequest drafted', 'end'], ['x', 0, 5, 'Refused: says\nwhat it would break', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b', 'green / amber'], ['a', 'r', 'red'], ['b', 'c'], ['c', 'd', 'yes / green'], ['d', 'e', 'ok'], ['d', 'x', 'no']],
  },
  {
    id: 'P10', title: 'Erase a person (GDPR)', uc: 'UC21',
    lanes: ['Contact', 'Owner / manager', 'Paul server', 'crm.db', 'Client folders'],
    steps: [
      ['s', 0, 0, 'Asks to be\nforgotten', 'start'], ['a', 1, 1, 'Logs request;\nchecks identity', 'step'],
      ['b', 1, 2, 'Anything to keep?\n(contract, tax)', 'decision'], ['c', 2, 3, 'Find the person\'s\nroles, rows, files', 'step'],
      ['d', 3, 4, 'Redact rows; keep\nsuppression hash', 'store'], ['e', 4, 5, 'Remove or redact\ncomms files', 'store'],
      ['f', 2, 6, 'Audit "redact" (no\nvalues); exports redone', 'step'], ['g', 1, 7, 'Confirms to the\ncontact', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c', 'note kept items'], ['c', 'd'], ['d', 'e'], ['e', 'f'], ['f', 'g']],
  },
  {
    id: 'P11', title: 'Import a list from the drop folder', uc: 'UC13',
    lanes: ['Staff member', 'Drop folder', "Customer's AI", 'Paul server', 'Reviewer'],
    steps: [
      ['s', 0, 0, 'Drops an event\nattendee list', 'start'], ['a', 1, 1, 'attendees.csv', 'store'],
      ['b', 2, 2, 'Reads it as data;\nmaps columns', 'step'], ['c', 2, 3, 'Proposals: create\ncontact, consent?', 'step'],
      ['d', 3, 4, 'Match by email,\nname + postcode', 'decision'], ['e', 4, 5, 'Approves in\na batch', 'step'],
      ['f', 3, 6, 'People and roles\ncreated; file kept', 'end'], ['x', 2, 4, 'Duplicates listed\nas updates', 'step'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e', 'new'], ['d', 'x', 'exists'], ['e', 'f']],
  },
  {
    id: 'P12', title: 'A check meets one obligation and makes the next', uc: 'UC33, UC34',
    lanes: ['Staff member', 'Paul server', 'Pack rules', 'crm.db', 'Rules worker'],
    steps: [
      ['s', 0, 0, 'Records a gas safety\ncheck + certificate', 'start'], ['a', 1, 1, 'Kind in the pack?\nEvidence filed?', 'decision'],
      ['b', 3, 2, 'checks row (append-\nonly) + audit', 'store'], ['c', 3, 3, 'Open obligation of\nthat kind: met', 'store'],
      ['d', 2, 4, 'Rule: due 12 months\nafter the check', 'step'], ['e', 3, 5, 'New obligation\n(unique open key)', 'store'],
      ['f', 4, 6, 'On the reminder day:\ntask to the owner', 'step'], ['g', 0, 7, 'Task in the list;\nnext check booked', 'end'],
      ['r', 0, 1, 'Refused with\nthe reason', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b', 'yes'], ['a', 'r', 'no'], ['b', 'c'], ['c', 'd'], ['d', 'e'], ['e', 'f'], ['f', 'g']],
  },
  {
    id: 'P13', title: 'Merge two duplicate clients', uc: 'UC30',
    lanes: ['Owner / manager', 'Paul server', 'crm.db', 'Workers'],
    steps: [
      ['s', 0, 0, 'Duplicate report:\none household twice', 'start'], ['a', 1, 1, 'Pick the survivor\nand field values', 'step'],
      ['b', 1, 2, 'Either one already\nmerged?', 'decision'], ['r', 0, 2, 'Refused: merge\ninto the survivor', 'end'],
      ['c', 2, 3, 'Live rows moved;\nduplicate archived', 'store'], ['d', 2, 4, 'merges row with\nsurvivorship', 'store'],
      ['e', 3, 5, 'Folder files moved;\nCSVs and profile', 'step'], ['g', 0, 6, 'One record; the old\nid still resolves', 'end'],
    ],
    edges: [['s', 'a'], ['a', 'b'], ['b', 'r', 'yes'], ['b', 'c', 'no'], ['c', 'd'], ['d', 'e'], ['e', 'g']],
  },
];
