-- Paul: migration 001 (initial schema). Generated from schema/model.mjs; do not edit by hand.
-- Every table is STRICT, so SQLite enforces column types.
-- Run these pragmas on every connection (they are not stored in the file):
--   PRAGMA journal_mode = WAL;  -- Readers (screens, AI, exporter) do not block the writer
--   PRAGMA synchronous = NORMAL;  -- Safe in WAL mode; much faster than FULL
--   PRAGMA busy_timeout = 5000;  -- Wait up to 5 s for the write lock
--   PRAGMA foreign_keys = ON;  -- Off by default in SQLite; set on every connection
--   PRAGMA temp_store = MEMORY;  -- Faster sorting for reports and exports

-- User: A person who signs in. One account per person; the role comes from config.yaml. A temporary account (agency staff, a contractor) has an end, after which it stops working by itself.
CREATE TABLE users (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'usr_*'),
  oidc_sub             TEXT UNIQUE,
  email                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name         TEXT NOT NULL,
  role                 TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended', 'left')),
  all_clients          INTEGER NOT NULL DEFAULT 0 CHECK (all_clients IN (0, 1)),
  ends_at              TEXT CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- ApiToken: A key a person makes on screen to connect their AI assistant to Paul's tools. Only its hash is kept. The assistant acts as that person, with their access, until the key expires or is revoked.
CREATE TABLE api_tokens (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'tok_*'),
  user_id              TEXT NOT NULL REFERENCES users(id),
  label                TEXT NOT NULL,
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  revoked_at           TEXT CHECK (revoked_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- AiAccess: Who may use the AI tools, where a firm allows them by name and not by role: what for, by whom, and until when. It never widens what the person may see. A change is a new row, and none is deleted.
CREATE TABLE ai_access (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'aia_*'),
  org_unit_id          TEXT REFERENCES org_units(id),
  user_id              TEXT NOT NULL REFERENCES users(id),
  level                TEXT NOT NULL CHECK (level IN ('read', 'draft')),
  reason               TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  granted_by           TEXT NOT NULL REFERENCES users(id),
  granted_at           TEXT NOT NULL CHECK (granted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  ends_at              TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  withdrawn_at         TEXT CHECK (withdrawn_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  withdrawn_by         TEXT REFERENCES users(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (granted_by <> user_id),
  CHECK (ends_at > granted_at),
  CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))
) STRICT;

-- OrgUnit: The organisation itself: the company (provider), its regions if it has any, and each branch, such as a shop, an office or a care home. code is short and stays the same for ever, because reports from several databases are joined on it.
CREATE TABLE org_units (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'org_*'),
  unit_kind            TEXT NOT NULL CHECK (unit_kind IN ('provider', 'region', 'branch')),
  code                 TEXT NOT NULL UNIQUE CHECK (length(code) BETWEEN 2 AND 24 AND code NOT GLOB '*[^A-Z0-9-]*'),
  name                 TEXT NOT NULL,
  site_id              TEXT UNIQUE REFERENCES sites(id),
  details_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  opened_on            TEXT CHECK (opened_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  closed_on            TEXT CHECK (closed_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (site_id IS NULL OR unit_kind = 'branch'),
  CHECK (closed_on IS NULL OR opened_on IS NULL OR closed_on >= opened_on)
) STRICT;

-- OrgUnitParent: Which region or company a unit belongs to, from when to when. A branch that changes region keeps its past, so last year's regional figures stay right.
CREATE TABLE org_unit_parents (
  org_unit_id          TEXT NOT NULL REFERENCES org_units(id),
  parent_id            TEXT NOT NULL REFERENCES org_units(id),
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (org_unit_id, from_date),
  CHECK (org_unit_id <> parent_id),
  CHECK (to_date IS NULL OR to_date >= from_date)
) STRICT;

-- PostHolder: Who holds a named post, where, and from when to when: a branch manager, a regional manager, a safety officer. Someone who does not sign in is held by name only. A change ends one row and adds another.
CREATE TABLE post_holders (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'pst_*'),
  org_unit_id          TEXT NOT NULL REFERENCES org_units(id),
  post                 TEXT NOT NULL CHECK (post GLOB '[a-z]*' AND post NOT GLOB '*[^a-z0-9_]*'),
  user_id              TEXT REFERENCES users(id),
  holder_name          TEXT NOT NULL CHECK (length(trim(holder_name)) > 0),
  holder_title         TEXT,
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  named_by             TEXT REFERENCES users(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (to_date IS NULL OR to_date >= from_date)
) STRICT;

-- UserUnitAccess: What someone may see of a part of the organisation and everything under it: totals (counts, no names) or records. For head office and regional staff in a database that holds several branches. It gives nothing by itself yet: access to a client still comes through teams and grants.
CREATE TABLE user_unit_access (
  user_id              TEXT NOT NULL REFERENCES users(id),
  org_unit_id          TEXT NOT NULL REFERENCES org_units(id),
  reach                TEXT NOT NULL CHECK (reach IN ('totals', 'records')),
  reason               TEXT,
  granted_by           TEXT NOT NULL REFERENCES users(id),
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (user_id, org_unit_id, from_date),
  CHECK (to_date IS NULL OR to_date >= from_date),
  CHECK (reach = 'totals' OR (reason IS NOT NULL AND to_date IS NOT NULL))
) STRICT;

-- ClientUnit: Which branch looks after a client, from when to when. A move to another branch ends one row and adds another.
CREATE TABLE client_units (
  client_id            TEXT NOT NULL REFERENCES clients(id),
  org_unit_id          TEXT NOT NULL REFERENCES org_units(id),
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (client_id, org_unit_id, from_date),
  CHECK (to_date IS NULL OR to_date >= from_date)
) STRICT;

-- ReportRequest: A report that head office asked a branch for, and the answer its manager chose to give. What was asked never changes, and an answered request is closed for good. Head office sees the answer, not the records behind it.
CREATE TABLE report_requests (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'rpr_*'),
  org_unit_id          TEXT NOT NULL REFERENCES org_units(id),
  requested_by         TEXT NOT NULL REFERENCES users(id),
  title                TEXT NOT NULL,
  question             TEXT NOT NULL,
  purpose              TEXT NOT NULL,
  period_from          TEXT CHECK (period_from GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  period_to            TEXT CHECK (period_to GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  due_on               TEXT CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  status               TEXT NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'answered', 'declined', 'withdrawn')),
  answer_md            TEXT,
  answer_file_id       TEXT REFERENCES files(id),
  names_people         INTEGER CHECK (names_people IN (0, 1)),
  closed_by            TEXT REFERENCES users(id),
  closed_at            TEXT CHECK (closed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from),
  CHECK ((status = 'asked') = (closed_at IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  CHECK (status <> 'answered' OR ((answer_md IS NOT NULL OR answer_file_id IS NOT NULL) AND names_people IS NOT NULL)),
  CHECK (status <> 'declined' OR answer_md IS NOT NULL)
) STRICT;

-- UserClientAccess: Which clients a user may see, unless the user has all_clients. Used to filter screens and every AI query. A grant that ends becomes none, so the log shows when.
CREATE TABLE user_client_access (
  user_id              TEXT NOT NULL REFERENCES users(id),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  access               TEXT NOT NULL CHECK (access IN ('none', 'read', 'write')),
  granted_by           TEXT NOT NULL REFERENCES users(id),
  granted_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (granted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (user_id, client_id)
) STRICT;

-- Team: A team or branch: the unit access is granted to, so a three-branch firm grants a branch, not each person. Members come and go; the grants stay with the team.
CREATE TABLE teams (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'tem_*'),
  org_unit_id          TEXT REFERENCES org_units(id),
  name                 TEXT NOT NULL,
  team_kind            TEXT NOT NULL DEFAULT 'team' CHECK (team_kind IN ('team', 'branch')),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- TeamMember: Who is in a team, from when to when. Ended, never rewritten; a leaver's membership ends the day they leave.
CREATE TABLE team_members (
  team_id              TEXT NOT NULL REFERENCES teams(id),
  user_id              TEXT NOT NULL REFERENCES users(id),
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (team_id, user_id, from_date),
  CHECK (to_date IS NULL OR to_date >= from_date)
) STRICT;

-- TeamClientAccess: Which clients a team may see. A user sees a client through their own grant, a current team's grant or all_clients (v_user_clients). A grant that ends becomes none.
CREATE TABLE team_client_access (
  team_id              TEXT NOT NULL REFERENCES teams(id),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  access               TEXT NOT NULL CHECK (access IN ('none', 'read', 'write')),
  granted_by           TEXT NOT NULL REFERENCES users(id),
  granted_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (granted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (team_id, client_id)
) STRICT;

-- SettingsVersion: Every accepted version of config.yaml, by hash, with its change class and who approved it.
CREATE TABLE settings_versions (
  hash                 TEXT PRIMARY KEY CHECK (hash GLOB 'sha256:*'),
  change_class         TEXT NOT NULL CHECK (change_class IN ('green', 'amber', 'red')),
  summary              TEXT NOT NULL,
  approved_by          TEXT REFERENCES users(id),
  applied_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (applied_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- SchemaMigration: Numbered SQL migrations applied to crm.db, with a checksum so a changed migration is caught. Paul and each module keep their own numbering.
CREATE TABLE schema_migrations (
  module               TEXT NOT NULL DEFAULT 'paul',
  version              INTEGER NOT NULL CHECK (version >= 1),
  name                 TEXT NOT NULL,
  checksum             TEXT NOT NULL,
  applied_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (applied_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (module, version)
) STRICT;

-- Client: Anyone the business deals with: a customer (business, household or person) it works for or hopes to, or a supplier, professional or referrer it works with. Maps one to one to its folder clients/<slug>_<short id>/. metadata_json is checked against the vertical pack.
CREATE TABLE clients (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'cli_*'),
  client_kind          TEXT NOT NULL DEFAULT 'business' CHECK (client_kind IN ('business', 'household', 'person')),
  slug                 TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*'),
  name                 TEXT NOT NULL,
  folder_name          TEXT NOT NULL UNIQUE,
  relationship         TEXT NOT NULL DEFAULT 'customer' CHECK (relationship IN ('customer', 'supplier', 'professional', 'referrer')),
  lifecycle_stage      TEXT NOT NULL DEFAULT 'prospect' CHECK (lifecycle_stage IN ('prospect', 'active', 'paused', 'churned')),
  owner_user_id        TEXT REFERENCES users(id),
  legal_form           TEXT,
  company_number       TEXT,
  website              TEXT,
  main_site_id         TEXT REFERENCES sites(id),
  metadata_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  merged_into_id       TEXT REFERENCES clients(id),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))
) STRICT;

-- Person: A human being, once, however many clients they are part of. Holds personal contact details, a do-not-contact flag for erasure or a request to stop everything, and a care flag that AI views never show. Channel and purpose blocks are in contact_preferences.
CREATE TABLE people (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'per_*'),
  full_name            TEXT NOT NULL,
  email                TEXT COLLATE NOCASE,
  phone                TEXT,
  suppressed           INTEGER NOT NULL DEFAULT 0 CHECK (suppressed IN (0, 1)),
  suppressed_reason    TEXT CHECK (suppressed_reason IN ('request', 'manual', 'erased')),
  care_flag            TEXT CHECK (care_flag IN ('vulnerable', 'health', 'bereavement', 'financial_hardship', 'other')),
  merged_into_id       TEXT REFERENCES people(id),
  erased_at            TEXT CHECK (erased_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((suppressed = 0) = (suppressed_reason IS NULL)),
  CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))
) STRICT;

-- Contact: A person's role at a client (director, partner, tenant, buyer), with the work email and phone for that role. subscriber_type drives PECR rules for that address.
CREATE TABLE contacts (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'con_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  person_id            TEXT NOT NULL REFERENCES people(id),
  role_title           TEXT,
  email                TEXT COLLATE NOCASE,
  phone                TEXT,
  subscriber_type      TEXT NOT NULL DEFAULT 'individual' CHECK (subscriber_type IN ('corporate', 'individual')),
  site_id              TEXT REFERENCES sites(id),
  is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  ended_at             TEXT CHECK (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- Site: A place: a home, a let property, premises or a property for sale. Holds the address once, however many clients are linked to it.
CREATE TABLE sites (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'sit_*'),
  site_kind            TEXT NOT NULL CHECK (site_kind IN ('home', 'let_home', 'premises', 'property', 'other')),
  label                TEXT,
  line1                TEXT NOT NULL,
  line2                TEXT,
  town                 TEXT NOT NULL,
  postcode             TEXT,
  country              TEXT NOT NULL DEFAULT 'GB' CHECK (length(country) = 2),
  details_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  merged_into_id       TEXT REFERENCES sites(id),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND archived_at IS NOT NULL))
) STRICT;

-- ClientSite: How a client is tied to a site: owner, occupier, premises or billing address, and since when. A let home is owned by the landlord and occupied by the tenant.
CREATE TABLE client_sites (
  client_id            TEXT NOT NULL REFERENCES clients(id),
  site_id              TEXT NOT NULL REFERENCES sites(id),
  role                 TEXT NOT NULL CHECK (role IN ('owner', 'occupier', 'premises', 'billing')),
  from_date            TEXT CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (client_id, site_id, role)
) STRICT;

-- Asset: A thing at a site that the business looks after: a boiler, an AC unit, a lift. Vertical details go in details_json.
CREATE TABLE assets (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'ast_*'),
  site_id              TEXT NOT NULL REFERENCES sites(id),
  asset_kind           TEXT NOT NULL,
  label                TEXT,
  make_model           TEXT,
  serial_no            TEXT,
  installed_on         TEXT CHECK (installed_on GLOB '[0-9][0-9][0-9][0-9]' OR installed_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  details_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- Consent: Evidence for contacting a person: purpose, lawful basis, source and wording. Withdrawal is recorded, never deleted.
CREATE TABLE consents (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'cns_*'),
  person_id            TEXT NOT NULL REFERENCES people(id),
  purpose              TEXT NOT NULL,
  lawful_basis         TEXT NOT NULL CHECK (lawful_basis IN ('consent', 'legitimate_interests', 'contract', 'legal_obligation')),
  source               TEXT NOT NULL,
  wording              TEXT,
  given_at             TEXT NOT NULL CHECK (given_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  withdrawn_at         TEXT CHECK (withdrawn_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  evidence_file_id     TEXT REFERENCES files(id),
  recorded_by          TEXT REFERENCES users(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- ContactPreference: A block (or a stated preference) for one person on one channel and purpose: an email bounce blocks email, an unsubscribe blocks marketing email, a TPS or CTPS registration blocks marketing calls. Ended, never rewritten.
CREATE TABLE contact_preferences (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'cpf_*'),
  person_id            TEXT NOT NULL REFERENCES people(id),
  channel              TEXT NOT NULL CHECK (channel IN ('email', 'phone', 'sms', 'whatsapp', 'post')),
  purpose              TEXT NOT NULL CHECK (purpose IN ('all', 'marketing', 'service')),
  status               TEXT NOT NULL DEFAULT 'blocked' CHECK (status IN ('blocked', 'preferred')),
  reason               TEXT NOT NULL CHECK (reason IN ('unsubscribed', 'hard_bounce', 'complaint', 'request', 'tps', 'ctps', 'preference')),
  source               TEXT NOT NULL,
  set_at               TEXT NOT NULL CHECK (set_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  ended_at             TEXT CHECK (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- Interaction: Append-only log of emails, calls, texts, WhatsApp messages, letters, visits, meetings and notes. The full text lives in a file; the row holds a summary. One event is one row: other clients and people in it are linked as parties, never named in the text. A sensitive one (health, hardship) is hidden from AI views and exports.
CREATE TABLE interactions (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'int_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  contact_id           TEXT REFERENCES contacts(id),
  work_item_id         TEXT REFERENCES work_items(id),
  channel              TEXT NOT NULL CHECK (channel IN ('email_out', 'email_in', 'call', 'sms_out', 'sms_in', 'whatsapp_out', 'whatsapp_in', 'letter_out', 'letter_in', 'visit', 'meeting', 'note', 'system')),
  direction            TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound', 'internal')),
  subject              TEXT,
  summary_md           TEXT,
  file_id              TEXT REFERENCES files(id),
  occurred_at          TEXT NOT NULL CHECK (occurred_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  recorded_by          TEXT REFERENCES users(id),
  assisted_by          TEXT REFERENCES ai_proposals(id),
  corrects             TEXT REFERENCES interactions(id),
  correction_reason    TEXT,
  sensitive            INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((corrects IS NULL) = (correction_reason IS NULL))
) STRICT;

-- WorkItem: One unit of work moving through a pipeline: a deal, care ticket, renewal, project or standing agreement (a tenancy, a service plan, an engagement). Money in minor units; the details of the work (search criteria, asking price, fee basis, rent) in details_json, checked against the pipeline's schema in the vertical pack. Care tickets carry a priority and the response and fix targets it set.
CREATE TABLE work_items (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'wki_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  site_id              TEXT REFERENCES sites(id),
  org_unit_id          TEXT REFERENCES org_units(id),
  item_type            TEXT NOT NULL CHECK (item_type IN ('deal', 'care_ticket', 'renewal', 'project', 'agreement')),
  pipeline             TEXT NOT NULL,
  stage                TEXT NOT NULL,
  title                TEXT NOT NULL,
  value_minor          INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
  currency             TEXT NOT NULL DEFAULT 'GBP' CHECK (length(currency) = 3),
  probability          INTEGER CHECK (probability BETWEEN 0 AND 100),
  due_at               TEXT CHECK (due_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  assigned_to          TEXT REFERENCES users(id),
  primary_contact_id   TEXT REFERENCES contacts(id),
  priority             TEXT CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  respond_by           TEXT CHECK (respond_by GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  resolve_by           TEXT CHECK (resolve_by GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  responded_at         TEXT CHECK (responded_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  outcome              TEXT CHECK (outcome IN ('won', 'lost', 'resolved', 'cancelled')),
  closed_at            TEXT CHECK (closed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  lost_reason          TEXT,
  details_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((outcome IS NULL) = (closed_at IS NULL))
) STRICT;

-- WorkItemHistory: Every stage, value, probability, lead and outcome a work item has had, and when: written by a trigger on work_items, append-only, with no personal data. Time in stage, win rates by month and the pipeline on a past date come from here.
CREATE TABLE work_item_history (
  seq                  INTEGER PRIMARY KEY,
  work_item_id         TEXT NOT NULL REFERENCES work_items(id),
  at                   TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  stage                TEXT NOT NULL,
  value_minor          INTEGER NOT NULL,
  probability          INTEGER,
  assigned_to          TEXT REFERENCES users(id),
  outcome              TEXT
) STRICT;

-- Task: A follow-up with a due date, on a client and optionally a work item.
CREATE TABLE tasks (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'tsk_*'),
  client_id            TEXT REFERENCES clients(id),
  work_item_id         TEXT REFERENCES work_items(id),
  title                TEXT NOT NULL,
  due_at               TEXT CHECK (due_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  assigned_to          TEXT REFERENCES users(id),
  done_at              TEXT CHECK (done_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  done_by              TEXT REFERENCES users(id),
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((done_at IS NULL) = (done_by IS NULL))
) STRICT;

-- InteractionParty: Another client in the same event, and the person who acted for them: the buyer on a viewing logged on the sale, the tenant who reported a repair. Append-only, like the interaction.
CREATE TABLE interaction_parties (
  interaction_id       TEXT NOT NULL REFERENCES interactions(id),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  contact_id           TEXT REFERENCES contacts(id),
  role                 TEXT NOT NULL,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (interaction_id, client_id)
) STRICT;

-- Appointment: A booked visit or meeting: what kind, when, where (site), with whom, for which work item and which member of staff. Once it has happened it points to the interaction that records it. A booking that clashes with another for the same staff needs a reason.
CREATE TABLE appointments (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'apt_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  work_item_id         TEXT REFERENCES work_items(id),
  site_id              TEXT REFERENCES sites(id),
  contact_id           TEXT REFERENCES contacts(id),
  kind                 TEXT NOT NULL,
  starts_at            TEXT NOT NULL CHECK (starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  ends_at              TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  assigned_to          TEXT REFERENCES users(id),
  status               TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'cancelled', 'no_show')),
  interaction_id       TEXT REFERENCES interactions(id),
  notes                TEXT,
  clash_reason         TEXT,
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (ends_at > starts_at),
  CHECK (interaction_id IS NULL OR status = 'done')
) STRICT;

-- AppointmentParty: Another client at the appointment and who comes for them: the applicant at a viewing, the tenant who lets the engineer in.
CREATE TABLE appointment_parties (
  appointment_id       TEXT NOT NULL REFERENCES appointments(id),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  contact_id           TEXT REFERENCES contacts(id),
  role                 TEXT NOT NULL,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (appointment_id, client_id)
) STRICT;

-- AppointmentStaff: Every member of staff booked for an appointment: the lead (the same person as assigned_to), and anyone supporting, training or reviewing. The diary shows the appointment to each of them.
CREATE TABLE appointment_staff (
  appointment_id       TEXT NOT NULL REFERENCES appointments(id),
  user_id              TEXT NOT NULL REFERENCES users(id),
  role                 TEXT NOT NULL CHECK (role IN ('lead', 'support', 'trainee', 'reviewer')),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (appointment_id, user_id)
) STRICT;

-- InteractionStaff: Staff who took part in an event, when that is not simply the person who recorded it: the two engineers on an install, the partner at a planning meeting, the engineer whose call the office logged. Append-only, like the interaction.
CREATE TABLE interaction_staff (
  interaction_id       TEXT NOT NULL REFERENCES interactions(id),
  user_id              TEXT NOT NULL REFERENCES users(id),
  role                 TEXT NOT NULL CHECK (role IN ('lead', 'support', 'trainee', 'reviewer')),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  PRIMARY KEY (interaction_id, user_id)
) STRICT;

-- WorkItemTeam: Who works on a job, in what role (partner, manager, engineer, valuer) and since when. One open lead, who is the work item's assigned_to; a handover ends one membership and starts another, so the history stays.
CREATE TABLE work_item_team (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'wtm_*'),
  work_item_id         TEXT NOT NULL REFERENCES work_items(id),
  user_id              TEXT NOT NULL REFERENCES users(id),
  role                 TEXT NOT NULL,
  is_lead              INTEGER NOT NULL DEFAULT 0 CHECK (is_lead IN (0, 1)),
  from_date            TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (to_date IS NULL OR to_date >= from_date)
) STRICT;

-- ClientRelationship: How two clients are linked: a director and their company, a group company, a referrer, a managing agent. Kinds come from the vertical pack. Links are ended, never rewritten.
CREATE TABLE client_relationships (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'crl_*'),
  from_client_id       TEXT NOT NULL REFERENCES clients(id),
  to_client_id         TEXT NOT NULL REFERENCES clients(id),
  kind                 TEXT NOT NULL,
  from_date            TEXT CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  to_date              TEXT CHECK (to_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (from_client_id <> to_client_id),
  CHECK (to_date IS NULL OR from_date IS NULL OR to_date >= from_date)
) STRICT;

-- Check: A regulated check and its evidence: anti-money-laundering, right to rent, gas safety, EICR, F-gas. Who did it, when, the result, when it expires and the evidence file. Append-only: a mistake is put right by a new check that corrects it.
CREATE TABLE checks (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'chk_*'),
  kind                 TEXT NOT NULL,
  client_id            TEXT NOT NULL REFERENCES clients(id),
  person_id            TEXT REFERENCES people(id),
  site_id              TEXT REFERENCES sites(id),
  asset_id             TEXT REFERENCES assets(id),
  work_item_id         TEXT REFERENCES work_items(id),
  done_at              TEXT NOT NULL CHECK (done_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  done_by              TEXT REFERENCES users(id),
  done_by_other        TEXT,
  result               TEXT NOT NULL CHECK (result IN ('pass', 'fail', 'attention')),
  expires_at           TEXT CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  evidence_file_id     TEXT REFERENCES files(id),
  details_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  corrects             TEXT REFERENCES checks(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (done_by IS NOT NULL OR done_by_other IS NOT NULL),
  CHECK (expires_at IS NULL OR expires_at > done_at)
) STRICT;

-- Obligation: Something that must be done by a date: a gas safety check, a deposit to protect, accounts to file. Made by a rule in the vertical pack (or by hand), with a task ahead of the due date; met by a check or by finished work.
CREATE TABLE obligations (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'obl_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  person_id            TEXT REFERENCES people(id),
  site_id              TEXT REFERENCES sites(id),
  asset_id             TEXT REFERENCES assets(id),
  work_item_id         TEXT REFERENCES work_items(id),
  kind                 TEXT NOT NULL,
  title                TEXT NOT NULL,
  period               TEXT,
  due_at               TEXT NOT NULL CHECK (due_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  source               TEXT NOT NULL DEFAULT 'rule' CHECK (source IN ('rule', 'manual', 'import')),
  rule_key             TEXT,
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'met', 'waived')),
  task_id              TEXT REFERENCES tasks(id),
  closed_at            TEXT CHECK (closed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  met_by_check_id      TEXT REFERENCES checks(id),
  met_by_work_item_id  TEXT REFERENCES work_items(id),
  waived_reason        TEXT,
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK (status <> 'waived' OR waived_reason IS NOT NULL),
  CHECK (source <> 'rule' OR rule_key IS NOT NULL)
) STRICT;

-- File: Index of every file in the client folders: path, hash and where it came from. Kept true by the reconciliation job.
CREATE TABLE files (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'fil_*'),
  client_id            TEXT REFERENCES clients(id),
  rel_path             TEXT NOT NULL UNIQUE,
  kind                 TEXT NOT NULL CHECK (kind IN ('agreement', 'comms', 'deliverable', 'export', 'import', 'other')),
  sha256               TEXT NOT NULL,
  size_bytes           INTEGER NOT NULL CHECK (size_bytes >= 0),
  modified_at          TEXT NOT NULL CHECK (modified_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  source               TEXT NOT NULL CHECK (source IN ('staff_drop', 'server', 'plugin', 'ai_draft')),
  status               TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'missing', 'moved')),
  first_seen_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (first_seen_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  last_seen_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (last_seen_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- SignatureRequest: One person asked to sign one document: a contract, an agreement, a consent form. Signed on paper (the scan is filed and a member of staff confirms it) or through a signing service (a plugin). Keeps the fingerprint of the document they were asked to sign, and the signed copy. Once closed it never changes.
CREATE TABLE signature_requests (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'sig_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  work_item_id         TEXT REFERENCES work_items(id),
  title                TEXT NOT NULL,
  file_id              TEXT NOT NULL REFERENCES files(id),
  document_sha256      TEXT NOT NULL,
  signer_person_id     TEXT NOT NULL REFERENCES people(id),
  signer_capacity      TEXT,
  method               TEXT NOT NULL CHECK (method IN ('paper', 'service')),
  status               TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'signed', 'declined', 'cancelled', 'expired')),
  requested_by         TEXT NOT NULL REFERENCES users(id),
  signed_on            TEXT,
  signed_file_id       TEXT REFERENCES files(id),
  evidence_file_id     TEXT REFERENCES files(id),
  confirmed_by         TEXT REFERENCES users(id),
  closed_at            TEXT CHECK (closed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  close_note           TEXT,
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  archived_at          TEXT CHECK (archived_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK ((status = 'waiting') = (closed_at IS NULL)),
  CHECK ((status = 'signed') = (signed_file_id IS NOT NULL AND signed_on IS NOT NULL)),
  CHECK (status <> 'signed' OR method = 'service' OR confirmed_by IS NOT NULL)
) STRICT;

-- AiProposal: AI proposes, a person commits. A proposed change with its base version; refused as stale if the record changed. The AI's draft is kept as it was; what the reviewer approved, edits included, is kept beside it.
CREATE TABLE ai_proposals (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'prp_*'),
  client_id            TEXT REFERENCES clients(id),
  requested_by         TEXT NOT NULL REFERENCES users(id),
  action_type          TEXT NOT NULL CHECK (action_type GLOB '[a-z]*' AND action_type NOT GLOB '*[^a-z0-9_.]*'),
  target_table         TEXT,
  target_id            TEXT,
  base_version         INTEGER,
  payload_json         TEXT NOT NULL CHECK (json_valid(payload_json)),
  rationale            TEXT,
  drafted_by           TEXT NOT NULL,
  approved_payload_json TEXT CHECK (approved_payload_json IS NULL OR json_valid(approved_payload_json)),
  review_note          TEXT,
  status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'stale', 'failed')),
  reviewed_by          TEXT REFERENCES users(id),
  reviewed_at          TEXT CHECK (reviewed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  executed_at          TEXT CHECK (executed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  error                TEXT,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (status IN ('pending', 'stale') OR reviewed_by IS NOT NULL)
) STRICT;

-- AiQueryLog: Every query an AI tool ran for a user, or refused, with row count and time. Append-only.
CREATE TABLE ai_query_log (
  seq                  INTEGER PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES users(id),
  tool                 TEXT NOT NULL,
  query_text           TEXT NOT NULL,
  row_count            INTEGER,
  duration_ms          INTEGER,
  refused_reason       TEXT,
  at                   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- PluginOutbox: Work for outside services, written in the same transaction as the change. Its id is the idempotency key. failed waits for next_attempt_at; in_flight holds a lease until next_attempt_at, then is tried again; dead after the last attempt; cancelled when the send-time check refuses (last_error says why).
CREATE TABLE plugin_outbox (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'obx_*'),
  plugin               TEXT NOT NULL,
  action               TEXT NOT NULL,
  payload_json         TEXT NOT NULL CHECK (json_valid(payload_json)),
  record_table         TEXT,
  record_id            TEXT,
  status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed', 'dead', 'cancelled')),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at      TEXT CHECK (next_attempt_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  last_error           TEXT,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  done_at              TEXT CHECK (done_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- PluginInbox: Events pulled from outside services (replies, bounces, unsubscribes), stored once and processed once.
CREATE TABLE plugin_inbox (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'ibx_*'),
  plugin               TEXT NOT NULL,
  external_event_id    TEXT NOT NULL,
  event_type           TEXT NOT NULL,
  payload_json         TEXT NOT NULL CHECK (json_valid(payload_json)),
  received_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  processed_at         TEXT CHECK (processed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  result               TEXT,
  UNIQUE (plugin, external_event_id)
) STRICT;

-- PluginCursor: Where each plugin's polling got to. Polling first, because a server behind a router cannot receive webhooks.
CREATE TABLE plugin_cursors (
  plugin               TEXT PRIMARY KEY,
  cursor               TEXT,
  polled_at            TEXT CHECK (polled_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  last_error           TEXT
) STRICT;

-- ExternalMapping: Which outside id belongs to which local record, per plugin.
CREATE TABLE external_mappings (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'map_*'),
  local_table          TEXT NOT NULL,
  local_id             TEXT NOT NULL,
  plugin               TEXT NOT NULL,
  external_id          TEXT NOT NULL,
  last_synced_at       TEXT NOT NULL CHECK (last_synced_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  sync_status          TEXT NOT NULL DEFAULT 'ok' CHECK (sync_status IN ('ok', 'pending', 'error')),
  UNIQUE (local_table, local_id, plugin),
  UNIQUE (plugin, external_id)
) STRICT;

-- AuditLog: Hash-chained, append-only record of every change. Holds field names and a salted fingerprint of the whole row as it then was, not personal values, so erasure never breaks it.
CREATE TABLE audit_log (
  seq                  INTEGER PRIMARY KEY,
  at                   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  actor_kind           TEXT NOT NULL CHECK (actor_kind IN ('user', 'plugin', 'system')),
  actor_id             TEXT NOT NULL,
  assisted_by          TEXT REFERENCES ai_proposals(id),
  action               TEXT NOT NULL CHECK (action IN ('insert', 'update', 'archive', 'redact', 'export', 'sign_in', 'settings', 'migration')),
  table_name           TEXT,
  record_id            TEXT,
  changed_fields_json  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(changed_fields_json)),
  content_hash         TEXT,
  prev_hash            TEXT NOT NULL,
  row_hash             TEXT NOT NULL UNIQUE
) STRICT;

-- ContentSalt: One random value per audited record, mixed into its fingerprints on the audit log. Redaction replaces it, so older fingerprints of erased words can no longer be checked against a guess.
CREATE TABLE content_salts (
  table_name           TEXT NOT NULL,
  record_id            TEXT NOT NULL,
  salt                 TEXT NOT NULL CHECK (length(salt) = 32),
  PRIMARY KEY (table_name, record_id)
) STRICT;

-- ChangeEvent: The transactional outbox for the history store (D71): the data core writes one row per captured change, in the same transaction, holding the row as it now is in the columns tools/docs/history-model.mjs CAPTURE names (never free text, contact details or care flags). The history worker relays rows in seq order and prunes them once history.db holds them; a row is never changed.
CREATE TABLE change_events (
  seq                  INTEGER PRIMARY KEY,
  audit_seq            INTEGER NOT NULL UNIQUE REFERENCES audit_log(seq),
  table_name           TEXT NOT NULL,
  record_id            TEXT NOT NULL,
  op                   TEXT NOT NULL CHECK (op IN ('insert', 'update', 'archive', 'redact')),
  version              INTEGER,
  after_json           TEXT NOT NULL CHECK (json_valid(after_json))
) STRICT;

-- DailyAnchor: Each day's last audit hash, emailed to the owner as proof kept outside the machine.
CREATE TABLE daily_anchors (
  day                  TEXT PRIMARY KEY CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  last_seq             INTEGER NOT NULL,
  head_hash            TEXT NOT NULL,
  backup_file          TEXT,
  emailed_to           TEXT,
  emailed_at           TEXT CHECK (emailed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z')
) STRICT;

-- Merge: One merge of a duplicate client, person or site into the one that survives, with what was kept from which (survivorship). The duplicate stays, archived and pointing to the survivor, so old ids in mappings, folders and the audit log still resolve. Append-only.
CREATE TABLE merges (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'mrg_*'),
  record_table         TEXT NOT NULL CHECK (record_table IN ('clients', 'people', 'sites')),
  from_id              TEXT NOT NULL,
  into_id              TEXT NOT NULL,
  merged_at            TEXT NOT NULL CHECK (merged_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  merged_by            TEXT NOT NULL REFERENCES users(id),
  reason               TEXT NOT NULL,
  survivorship_json    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(survivorship_json)),
  moved_json           TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(moved_json)),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  CHECK (from_id <> into_id),
  UNIQUE (record_table, from_id)
) STRICT;

-- ErasureRequest: A GDPR erasure or access request, or a retention proposal for a client gone quiet, and how it was handled. Erasure redacts rows and removes files; suppression is kept.
CREATE TABLE erasure_requests (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'era_*'),
  person_id            TEXT REFERENCES people(id),
  client_id            TEXT REFERENCES clients(id),
  kind                 TEXT NOT NULL CHECK (kind IN ('erasure', 'access', 'retention')),
  rule_key             TEXT,
  received_at          TEXT NOT NULL CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  status               TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('proposed', 'received', 'in_progress', 'completed', 'refused')),
  handled_by           TEXT REFERENCES users(id),
  completed_at         TEXT CHECK (completed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]*Z'),
  retained_note        TEXT,
  CHECK (person_id IS NOT NULL OR client_id IS NOT NULL),
  CHECK ((kind = 'retention') = (rule_key IS NOT NULL)),
  CHECK (status <> 'proposed' OR kind = 'retention')
) STRICT;

-- Indexes
CREATE UNIQUE INDEX ux_ai_access_open ON ai_access(user_id, coalesce(org_unit_id, '')) WHERE withdrawn_at IS NULL;
CREATE UNIQUE INDEX ux_teams_name ON teams(coalesce(org_unit_id, ''), name);
CREATE UNIQUE INDEX ux_org_units_provider ON org_units(unit_kind) WHERE unit_kind = 'provider';
CREATE UNIQUE INDEX ux_org_unit_parents_open ON org_unit_parents(org_unit_id) WHERE to_date IS NULL;
CREATE INDEX ix_org_unit_parents_parent ON org_unit_parents(parent_id);
CREATE UNIQUE INDEX ux_post_holders_open ON post_holders(org_unit_id, post, holder_name) WHERE to_date IS NULL;
CREATE UNIQUE INDEX ux_client_units_open ON client_units(client_id) WHERE to_date IS NULL;
CREATE INDEX ix_client_units_unit ON client_units(org_unit_id);
CREATE INDEX ix_report_requests_open ON report_requests(org_unit_id, due_on) WHERE status = 'asked';
CREATE UNIQUE INDEX ux_people_email ON people(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX ux_contacts_open_role ON contacts(client_id, person_id) WHERE ended_at IS NULL;
CREATE INDEX ix_contacts_person ON contacts(person_id);
CREATE INDEX ix_client_sites_site ON client_sites(site_id);
CREATE INDEX ix_sites_postcode ON sites(postcode);
CREATE INDEX ix_assets_site ON assets(site_id);
CREATE INDEX ix_interactions_client_time ON interactions(client_id, occurred_at);
CREATE INDEX ix_work_items_open ON work_items(client_id, closed_at);
CREATE INDEX ix_work_items_site ON work_items(site_id) WHERE site_id IS NOT NULL;
CREATE INDEX ix_tasks_due ON tasks(done_at, due_at);
CREATE INDEX ix_interaction_parties_client ON interaction_parties(client_id);
CREATE INDEX ix_appointments_staff_time ON appointments(assigned_to, starts_at);
CREATE INDEX ix_appointment_staff_user ON appointment_staff(user_id);
CREATE UNIQUE INDEX ux_appointment_staff_lead ON appointment_staff(appointment_id) WHERE role = 'lead';
CREATE INDEX ix_interaction_staff_user ON interaction_staff(user_id);
CREATE UNIQUE INDEX ux_interaction_staff_lead ON interaction_staff(interaction_id) WHERE role = 'lead';
CREATE INDEX ix_work_item_team_user ON work_item_team(user_id, to_date);
CREATE UNIQUE INDEX ux_work_item_team_open ON work_item_team(work_item_id, user_id, role) WHERE to_date IS NULL;
CREATE UNIQUE INDEX ux_work_item_team_lead ON work_item_team(work_item_id) WHERE is_lead = 1 AND to_date IS NULL;
CREATE INDEX ix_appointments_client ON appointments(client_id, starts_at);
CREATE INDEX ix_appointment_parties_client ON appointment_parties(client_id);
CREATE INDEX ix_files_client ON files(client_id);
CREATE UNIQUE INDEX ux_obligations_open ON obligations(client_id, kind, coalesce(site_id, ''), coalesce(asset_id, ''), coalesce(person_id, ''), coalesce(period, '')) WHERE status = 'open';
CREATE INDEX ix_obligations_due ON obligations(status, due_at);
CREATE INDEX ix_signature_requests_client ON signature_requests(client_id, status);
CREATE UNIQUE INDEX ux_signature_requests_waiting ON signature_requests(file_id, signer_person_id) WHERE status = 'waiting';
CREATE INDEX ix_checks_subject ON checks(kind, client_id, person_id, site_id, asset_id, done_at);
CREATE INDEX ix_client_relationships_to ON client_relationships(to_client_id);
CREATE UNIQUE INDEX ux_client_relationships_open ON client_relationships(from_client_id, to_client_id, kind) WHERE to_date IS NULL;
CREATE INDEX ix_work_items_sla ON work_items(priority, closed_at) WHERE priority IS NOT NULL;
CREATE INDEX ix_team_members_user ON team_members(user_id, to_date);
CREATE UNIQUE INDEX ux_team_members_open ON team_members(team_id, user_id) WHERE to_date IS NULL;
CREATE INDEX ix_team_client_access_client ON team_client_access(client_id);
CREATE INDEX ix_work_item_history_item ON work_item_history(work_item_id, seq);
CREATE INDEX ix_clients_merged ON clients(merged_into_id) WHERE merged_into_id IS NOT NULL;
CREATE UNIQUE INDEX ux_contact_preferences_open ON contact_preferences(person_id, channel, purpose, reason) WHERE ended_at IS NULL;
CREATE INDEX ix_erasure_requests_client ON erasure_requests(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX ix_outbox_due ON plugin_outbox(status, next_attempt_at);
CREATE INDEX ix_proposals_pending ON ai_proposals(status) WHERE status = 'pending';
CREATE INDEX ix_consents_person ON consents(person_id, purpose);
CREATE INDEX ix_audit_log_record ON audit_log(table_name, record_id);

-- Append-only and redaction rules
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER change_events_no_update BEFORE UPDATE ON change_events BEGIN SELECT RAISE(ABORT, 'change_events rows are never changed; the history worker only relays and prunes them'); END;

CREATE TRIGGER ai_query_log_no_update BEFORE UPDATE ON ai_query_log BEGIN SELECT RAISE(ABORT, 'ai_query_log is append-only'); END;

CREATE TRIGGER ai_query_log_no_delete BEFORE DELETE ON ai_query_log BEGIN SELECT RAISE(ABORT, 'ai_query_log is append-only'); END;

CREATE TRIGGER org_unit_parents_shape BEFORE INSERT ON org_unit_parents
WHEN (SELECT unit_kind FROM org_units WHERE id = NEW.org_unit_id) IS 'provider' OR (SELECT unit_kind FROM org_units WHERE id = NEW.parent_id) IS 'branch'
  OR EXISTS (WITH RECURSIVE up(id) AS (SELECT NEW.parent_id UNION SELECT p.parent_id FROM org_unit_parents p JOIN up ON p.org_unit_id = up.id WHERE p.to_date IS NULL) SELECT 1 FROM up WHERE id = NEW.org_unit_id)
BEGIN SELECT RAISE(ABORT, 'a branch or region belongs to a region or the company, never the other way round or in a circle'); END;

CREATE TRIGGER org_unit_parents_end_only BEFORE UPDATE ON org_unit_parents
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.parent_id IS OLD.parent_id AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'where a unit belonged is ended, never changed'); END;

CREATE TRIGGER org_units_code_stays BEFORE UPDATE ON org_units WHEN NEW.code IS NOT OLD.code OR NEW.unit_kind IS NOT OLD.unit_kind
BEGIN SELECT RAISE(ABORT, 'the code and kind of a unit never change'); END;

CREATE TRIGGER org_units_no_delete BEFORE DELETE ON org_units BEGIN SELECT RAISE(ABORT, 'org_units rows are ended or closed, never deleted'); END;

CREATE TRIGGER org_unit_parents_no_delete BEFORE DELETE ON org_unit_parents BEGIN SELECT RAISE(ABORT, 'org_unit_parents rows are ended or closed, never deleted'); END;

CREATE TRIGGER post_holders_no_delete BEFORE DELETE ON post_holders BEGIN SELECT RAISE(ABORT, 'post_holders rows are ended or closed, never deleted'); END;

CREATE TRIGGER client_units_no_delete BEFORE DELETE ON client_units BEGIN SELECT RAISE(ABORT, 'client_units rows are ended or closed, never deleted'); END;

CREATE TRIGGER user_unit_access_no_delete BEFORE DELETE ON user_unit_access BEGIN SELECT RAISE(ABORT, 'user_unit_access rows are ended or closed, never deleted'); END;

CREATE TRIGGER report_requests_no_delete BEFORE DELETE ON report_requests BEGIN SELECT RAISE(ABORT, 'report_requests rows are ended or closed, never deleted'); END;

CREATE TRIGGER post_holders_end_only BEFORE UPDATE ON post_holders
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.post IS OLD.post AND NEW.user_id IS OLD.user_id AND NEW.holder_name IS OLD.holder_name AND NEW.holder_title IS OLD.holder_title AND NEW.from_date IS OLD.from_date AND NEW.named_by IS OLD.named_by)
BEGIN SELECT RAISE(ABORT, 'who held a post is ended, never changed'); END;

CREATE TRIGGER report_requests_close_once BEFORE UPDATE ON report_requests
WHEN OLD.status <> 'asked' OR NEW.id IS NOT OLD.id OR NEW.org_unit_id IS NOT OLD.org_unit_id OR NEW.requested_by IS NOT OLD.requested_by OR NEW.title IS NOT OLD.title OR NEW.question IS NOT OLD.question OR NEW.purpose IS NOT OLD.purpose
  OR NEW.period_from IS NOT OLD.period_from OR NEW.period_to IS NOT OLD.period_to OR NEW.due_on IS NOT OLD.due_on
BEGIN SELECT RAISE(ABORT, 'what was asked never changes, and an answered request is closed'); END;

CREATE TRIGGER ai_access_no_delete BEFORE DELETE ON ai_access BEGIN SELECT RAISE(ABORT, 'who was allowed to use AI is kept; withdraw it instead'); END;

CREATE TRIGGER ai_access_withdraw_only BEFORE UPDATE ON ai_access
WHEN NOT (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND NEW.id IS OLD.id AND NEW.org_unit_id IS OLD.org_unit_id AND NEW.user_id IS OLD.user_id AND NEW.level IS OLD.level AND NEW.reason IS OLD.reason
  AND NEW.granted_by IS OLD.granted_by AND NEW.granted_at IS OLD.granted_at AND NEW.ends_at IS OLD.ends_at)
BEGIN SELECT RAISE(ABORT, 'a permission to use AI is only ever withdrawn; a change is a new one'); END;

CREATE TRIGGER interactions_no_delete BEFORE DELETE ON interactions BEGIN SELECT RAISE(ABORT, 'interactions are append-only; add a correction'); END;

CREATE TRIGGER interactions_redact_only BEFORE UPDATE ON interactions
WHEN NOT (NEW.subject IS '[erased]' AND NEW.summary_md IS '[erased]' AND NEW.id IS OLD.id AND NEW.client_id IS OLD.client_id
  AND NEW.channel IS OLD.channel AND NEW.direction IS OLD.direction AND NEW.occurred_at IS OLD.occurred_at AND NEW.created_at IS OLD.created_at)
BEGIN SELECT RAISE(ABORT, 'interactions are append-only; only erasure may redact them'); END;

CREATE TRIGGER interaction_parties_no_update BEFORE UPDATE ON interaction_parties BEGIN SELECT RAISE(ABORT, 'interaction parties are append-only'); END;

CREATE TRIGGER interaction_parties_no_delete BEFORE DELETE ON interaction_parties BEGIN SELECT RAISE(ABORT, 'interaction parties are append-only'); END;

CREATE TRIGGER interaction_staff_no_update BEFORE UPDATE ON interaction_staff BEGIN SELECT RAISE(ABORT, 'interaction staff are append-only'); END;

CREATE TRIGGER interaction_staff_no_delete BEFORE DELETE ON interaction_staff BEGIN SELECT RAISE(ABORT, 'interaction staff are append-only'); END;

CREATE TRIGGER work_item_team_end_only BEFORE UPDATE ON work_item_team
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.work_item_id IS OLD.work_item_id AND NEW.user_id IS OLD.user_id
  AND NEW.role IS OLD.role AND NEW.is_lead IS OLD.is_lead AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'team memberships can only be ended; start a new one for a change'); END;

CREATE TRIGGER work_item_team_no_delete BEFORE DELETE ON work_item_team BEGIN SELECT RAISE(ABORT, 'team history is kept; end the membership instead'); END;

CREATE TRIGGER checks_no_update BEFORE UPDATE ON checks BEGIN SELECT RAISE(ABORT, 'checks are evidence; record a correcting check'); END;

CREATE TRIGGER checks_no_delete BEFORE DELETE ON checks BEGIN SELECT RAISE(ABORT, 'checks are evidence and are kept'); END;

CREATE TRIGGER client_relationships_end_only BEFORE UPDATE ON client_relationships
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.id IS OLD.id AND NEW.from_client_id IS OLD.from_client_id
  AND NEW.to_client_id IS OLD.to_client_id AND NEW.kind IS OLD.kind AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'client links can only be ended'); END;

CREATE TRIGGER signature_requests_closed_stays BEFORE UPDATE ON signature_requests WHEN OLD.status <> 'waiting'
BEGIN SELECT RAISE(ABORT, 'a closed signature request never changes; make a new one'); END;

CREATE TRIGGER signature_requests_same_document BEFORE UPDATE ON signature_requests
WHEN NEW.file_id IS NOT OLD.file_id OR NEW.document_sha256 IS NOT OLD.document_sha256 OR NEW.signer_person_id IS NOT OLD.signer_person_id OR NEW.method IS NOT OLD.method
BEGIN SELECT RAISE(ABORT, 'the document and the signer of a request never change; cancel it and make a new one'); END;

CREATE TRIGGER signature_requests_no_delete BEFORE DELETE ON signature_requests BEGIN SELECT RAISE(ABORT, 'signature requests are kept'); END;

CREATE TRIGGER obligations_met_stays_met BEFORE UPDATE ON obligations WHEN OLD.status <> 'open' AND NEW.status IS NOT OLD.status
BEGIN SELECT RAISE(ABORT, 'a met or waived obligation stays closed; add a new one'); END;

CREATE TRIGGER work_items_history_insert AFTER INSERT ON work_items
BEGIN INSERT INTO work_item_history (work_item_id, at, stage, value_minor, probability, assigned_to, outcome) VALUES (NEW.id, NEW.created_at, NEW.stage, NEW.value_minor, NEW.probability, NEW.assigned_to, NEW.outcome); END;

CREATE TRIGGER work_items_history_update AFTER UPDATE ON work_items
WHEN NEW.stage IS NOT OLD.stage OR NEW.value_minor IS NOT OLD.value_minor OR NEW.probability IS NOT OLD.probability OR NEW.assigned_to IS NOT OLD.assigned_to OR NEW.outcome IS NOT OLD.outcome
BEGIN INSERT INTO work_item_history (work_item_id, at, stage, value_minor, probability, assigned_to, outcome) VALUES (NEW.id, NEW.updated_at, NEW.stage, NEW.value_minor, NEW.probability, NEW.assigned_to, NEW.outcome); END;

CREATE TRIGGER work_item_history_no_update BEFORE UPDATE ON work_item_history BEGIN SELECT RAISE(ABORT, 'work item history is append-only'); END;

CREATE TRIGGER work_item_history_no_delete BEFORE DELETE ON work_item_history BEGIN SELECT RAISE(ABORT, 'work item history is append-only'); END;

CREATE TRIGGER merges_no_update BEFORE UPDATE ON merges BEGIN SELECT RAISE(ABORT, 'merges are append-only'); END;

CREATE TRIGGER merges_no_delete BEFORE DELETE ON merges BEGIN SELECT RAISE(ABORT, 'merges are append-only'); END;

CREATE TRIGGER clients_merge_once BEFORE UPDATE OF merged_into_id ON clients
WHEN OLD.merged_into_id IS NOT NULL OR (NEW.merged_into_id IS NOT NULL AND ((SELECT x.merged_into_id FROM clients x WHERE x.id = NEW.merged_into_id) IS NOT NULL
  OR EXISTS (SELECT 1 FROM clients y WHERE y.merged_into_id = OLD.id)))
BEGIN SELECT RAISE(ABORT, 'merge into the survivor: a merged record cannot be merged again, merged into, or have records merged into it'); END;

CREATE TRIGGER people_merge_once BEFORE UPDATE OF merged_into_id ON people
WHEN OLD.merged_into_id IS NOT NULL OR (NEW.merged_into_id IS NOT NULL AND ((SELECT x.merged_into_id FROM people x WHERE x.id = NEW.merged_into_id) IS NOT NULL
  OR EXISTS (SELECT 1 FROM people y WHERE y.merged_into_id = OLD.id)))
BEGIN SELECT RAISE(ABORT, 'merge into the survivor: a merged record cannot be merged again, merged into, or have records merged into it'); END;

CREATE TRIGGER sites_merge_once BEFORE UPDATE OF merged_into_id ON sites
WHEN OLD.merged_into_id IS NOT NULL OR (NEW.merged_into_id IS NOT NULL AND ((SELECT x.merged_into_id FROM sites x WHERE x.id = NEW.merged_into_id) IS NOT NULL
  OR EXISTS (SELECT 1 FROM sites y WHERE y.merged_into_id = OLD.id)))
BEGIN SELECT RAISE(ABORT, 'merge into the survivor: a merged record cannot be merged again, merged into, or have records merged into it'); END;

CREATE TRIGGER clients_merge_insert BEFORE INSERT ON clients
WHEN NEW.merged_into_id IS NOT NULL AND (SELECT x.merged_into_id FROM clients x WHERE x.id = NEW.merged_into_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'merge into the survivor, not into a merged record'); END;

CREATE TRIGGER people_merge_insert BEFORE INSERT ON people
WHEN NEW.merged_into_id IS NOT NULL AND (SELECT x.merged_into_id FROM people x WHERE x.id = NEW.merged_into_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'merge into the survivor, not into a merged record'); END;

CREATE TRIGGER sites_merge_insert BEFORE INSERT ON sites
WHEN NEW.merged_into_id IS NOT NULL AND (SELECT x.merged_into_id FROM sites x WHERE x.id = NEW.merged_into_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'merge into the survivor, not into a merged record'); END;

CREATE TRIGGER contact_preferences_end_only BEFORE UPDATE ON contact_preferences
WHEN NOT (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.person_id IS OLD.person_id AND NEW.channel IS OLD.channel AND NEW.purpose IS OLD.purpose
  AND NEW.status IS OLD.status AND NEW.reason IS OLD.reason AND NEW.set_at IS OLD.set_at)
BEGIN SELECT RAISE(ABORT, 'contact preferences can only be ended'); END;

CREATE TRIGGER contact_preferences_no_delete BEFORE DELETE ON contact_preferences BEGIN SELECT RAISE(ABORT, 'contact preferences are kept; end one instead'); END;

CREATE TRIGGER team_members_end_only BEFORE UPDATE ON team_members
WHEN NOT (OLD.to_date IS NULL AND NEW.to_date IS NOT NULL AND NEW.team_id IS OLD.team_id AND NEW.user_id IS OLD.user_id AND NEW.from_date IS OLD.from_date)
BEGIN SELECT RAISE(ABORT, 'team memberships can only be ended'); END;

CREATE TRIGGER team_members_no_delete BEFORE DELETE ON team_members BEGIN SELECT RAISE(ABORT, 'team history is kept; end the membership instead'); END;

CREATE TRIGGER consents_withdraw_only BEFORE UPDATE ON consents
WHEN NOT (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND NEW.person_id IS OLD.person_id AND NEW.purpose IS OLD.purpose
  AND NEW.lawful_basis IS OLD.lawful_basis AND NEW.given_at IS OLD.given_at)
BEGIN SELECT RAISE(ABORT, 'consents can only be withdrawn, not edited'); END;

CREATE TRIGGER consents_no_delete BEFORE DELETE ON consents BEGIN SELECT RAISE(ABORT, 'consent records are kept'); END;

-- Read models for people and AI. The server wraps these per request to filter to the user's clients.
-- Which clients each active user may see, and why: all clients, their own grant or a current team's grant. The per-request filter and the party masks read it.
CREATE VIEW v_user_clients AS
SELECT u.id AS user_id, c.id AS client_id, 'write' AS access, 'all clients' AS via FROM users u CROSS JOIN clients c WHERE u.all_clients = 1 AND u.status = 'active'
UNION SELECT g.user_id, g.client_id, g.access, 'own grant' FROM user_client_access g JOIN users u ON u.id = g.user_id WHERE u.all_clients = 0 AND u.status = 'active' AND g.access <> 'none'
UNION SELECT m.user_id, t.client_id, t.access, 'team: ' || tm.name FROM team_client_access t JOIN teams tm ON tm.id = t.team_id
  JOIN team_members m ON m.team_id = t.team_id AND m.to_date IS NULL JOIN users u ON u.id = m.user_id WHERE u.all_clients = 0 AND u.status = 'active' AND t.access <> 'none';

-- One row per live client: kind, legal form, company number, pack details (year end, VAT…), relationship, stage, owner, main address, people, open work and value, last interaction (as owner or party), next task, next appointment, next obligation and linked clients.
CREATE VIEW v_ai_client_360 AS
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
WHERE c.archived_at IS NULL;

-- Each live person once, with every client they are part of and in what role, which channels are blocked, and whether to handle them with care (never why).
CREATE VIEW v_ai_people AS
SELECT p.id AS person_id, p.full_name, p.email, p.phone, p.suppressed, CASE WHEN p.care_flag IS NULL THEN 0 ELSE 1 END AS handle_with_care,
  (SELECT group_concat(b.channel || '/' || b.purpose, ', ') FROM contact_preferences b WHERE b.person_id = p.id AND b.status = 'blocked' AND b.ended_at IS NULL) AS blocked,
  group_concat(c.name || ' (' || coalesce(k.role_title, 'contact') || ')', '; ') AS roles, count(k.id) AS client_count
FROM people p LEFT JOIN contacts k ON k.person_id = p.id AND k.ended_at IS NULL AND k.archived_at IS NULL LEFT JOIN clients c ON c.id = k.client_id
WHERE p.erased_at IS NULL AND p.archived_at IS NULL
GROUP BY p.id;

-- Each site with its address, the clients tied to it and how, its assets and open work.
CREATE VIEW v_ai_sites AS
SELECT s.id AS site_id, s.site_kind, s.label, s.line1, s.town, s.postcode,
  (SELECT group_concat(c.name || ' (' || cs.role || ')', '; ') FROM client_sites cs JOIN clients c ON c.id = cs.client_id WHERE cs.site_id = s.id AND cs.to_date IS NULL) AS clients,
  (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.archived_at IS NULL) AS assets,
  (SELECT count(*) FROM work_items w WHERE w.site_id = s.id AND w.closed_at IS NULL AND w.archived_at IS NULL) AS open_work_items
FROM sites s WHERE s.archived_at IS NULL;

-- Each asset with its site and the client that owns the site or has it as premises.
CREATE VIEW v_ai_assets AS
SELECT a.id AS asset_id, a.asset_kind, a.label, a.make_model, a.serial_no, a.installed_on, a.details_json,
  s.id AS site_id, s.site_kind, s.line1, s.town, s.postcode, cs.client_id, c.name AS owner_client
FROM assets a JOIN sites s ON s.id = a.site_id
  LEFT JOIN client_sites cs ON cs.site_id = s.id AND cs.role IN ('owner', 'premises') AND cs.to_date IS NULL LEFT JOIN clients c ON c.id = cs.client_id
WHERE a.archived_at IS NULL;

-- Open work items with client, site, stage, value, probability, due date, lead and the current team.
CREATE VIEW v_ai_active_pipeline AS
SELECT w.id AS work_item_id, w.client_id, c.name AS client, w.item_type, w.pipeline, w.stage, w.title, s.line1 AS site, w.value_minor, w.currency,
  w.probability, w.due_at, u.display_name AS assigned_to,
  (SELECT group_concat(tu.display_name || ' (' || t.role || ')', '; ') FROM work_item_team t JOIN users tu ON tu.id = t.user_id WHERE t.work_item_id = w.id AND t.to_date IS NULL) AS team,
  w.updated_at
FROM work_items w JOIN clients c ON c.id = w.client_id LEFT JOIN sites s ON s.id = w.site_id LEFT JOIN users u ON u.id = w.assigned_to
WHERE w.closed_at IS NULL AND w.archived_at IS NULL;

-- One row per appointment per member of staff booked for it: time, kind, status, their role, the whole team, client, site address, work item and the other parties. A party that member of staff may not see is shown as "another client". The diary for engineers, negotiators and partners alike; filter on user_id for one person's day.
CREATE VIEW v_ai_diary AS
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
WHERE a.archived_at IS NULL;

-- Each stage a work item has been in: when it entered, when it left (or closed) and how many days it spent there. For time in stage, conversion and the pipeline on a past date.
CREATE VIEW v_ai_stage_history AS
WITH h AS (SELECT x.*, lag(x.stage) OVER (PARTITION BY x.work_item_id ORDER BY x.seq) AS prev FROM work_item_history x),
  s AS (SELECT h.work_item_id, h.seq, h.stage, h.at, lead(h.at) OVER (PARTITION BY h.work_item_id ORDER BY h.seq) AS next_at FROM h WHERE h.prev IS NULL OR h.prev <> h.stage)
SELECT s.work_item_id, w.client_id, w.pipeline, s.stage, s.at AS entered_at, coalesce(s.next_at, w.closed_at) AS left_at,
  round(julianday(coalesce(s.next_at, w.closed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) - julianday(s.at), 1) AS days_in_stage
FROM s JOIN work_items w ON w.id = s.work_item_id WHERE w.archived_at IS NULL;

-- Bookings that overlap for the same member of staff with no reason given. Should be empty; the server warns at booking.
CREATE VIEW v_ai_clashes AS
SELECT x.user_id, u.display_name AS staff, a.id AS appointment_id, a.kind, a.starts_at, a.ends_at, b.id AS other_appointment_id, b.kind AS other_kind, b.starts_at AS other_starts_at
FROM appointment_staff x JOIN appointments a ON a.id = x.appointment_id
  JOIN appointment_staff y ON y.user_id = x.user_id AND y.appointment_id > x.appointment_id JOIN appointments b ON b.id = y.appointment_id
  JOIN users u ON u.id = x.user_id
WHERE a.starts_at < b.ends_at AND b.starts_at < a.ends_at AND a.status <> 'cancelled' AND b.status <> 'cancelled'
  AND a.archived_at IS NULL AND b.archived_at IS NULL AND a.clash_reason IS NULL AND b.clash_reason IS NULL;

-- When each live client last had anything happen: created, an event (its own or as a party), a change to a work item, a visit, a task or a check. The retention worker reads it; it is not an AI view.
CREATE VIEW v_client_activity AS
SELECT c.id AS client_id, c.relationship, c.client_kind, c.lifecycle_stage,
  max(c.created_at,
    coalesce((SELECT max(i.occurred_at) FROM interactions i WHERE i.client_id = c.id OR i.id IN (SELECT ip.interaction_id FROM interaction_parties ip WHERE ip.client_id = c.id)), ''),
    coalesce((SELECT max(h.at) FROM work_item_history h JOIN work_items w ON w.id = h.work_item_id WHERE w.client_id = c.id), ''),
    coalesce((SELECT max(a.starts_at) FROM appointments a WHERE a.client_id = c.id AND a.starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ''),
    coalesce((SELECT max(t.created_at) FROM tasks t WHERE t.client_id = c.id), ''),
    coalesce((SELECT max(k.done_at) FROM checks k WHERE k.client_id = c.id), '')) AS last_activity_at,
  EXISTS (SELECT 1 FROM work_items w WHERE w.client_id = c.id AND w.closed_at IS NULL) AS has_open_work
FROM clients c WHERE c.archived_at IS NULL;

-- Tasks past their due date and not done.
CREATE VIEW v_ai_overdue_tasks AS
SELECT t.id AS task_id, t.client_id, c.name AS client, t.title, t.due_at, u.display_name AS assigned_to, t.work_item_id
FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN users u ON u.id = t.assigned_to
WHERE t.done_at IS NULL AND t.archived_at IS NULL AND t.due_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- Each active member of staff: open jobs they lead and help on, appointments in the next 14 days and overdue tasks.
CREATE VIEW v_ai_team_workload AS
SELECT u.id AS user_id, u.display_name AS staff, u.role,
  (SELECT count(*) FROM work_item_team t JOIN work_items w ON w.id = t.work_item_id WHERE t.user_id = u.id AND t.to_date IS NULL AND t.is_lead = 1 AND w.closed_at IS NULL AND w.archived_at IS NULL) AS jobs_leading,
  (SELECT count(*) FROM work_item_team t JOIN work_items w ON w.id = t.work_item_id WHERE t.user_id = u.id AND t.to_date IS NULL AND t.is_lead = 0 AND w.closed_at IS NULL AND w.archived_at IS NULL) AS jobs_helping,
  (SELECT count(*) FROM appointment_staff st JOIN appointments a ON a.id = st.appointment_id WHERE st.user_id = u.id AND a.status = 'booked' AND a.archived_at IS NULL
     AND a.starts_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND a.starts_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+14 days')) AS appointments_next_14_days,
  (SELECT count(*) FROM tasks k WHERE k.assigned_to = u.id AND k.done_at IS NULL AND k.archived_at IS NULL AND k.due_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS overdue_tasks
FROM users u WHERE u.status = 'active' AND u.archived_at IS NULL;

-- Open obligations with their client, subject, due date, days left (negative when overdue), reminder task and who it is assigned to.
CREATE VIEW v_ai_obligations_due AS
SELECT o.id AS obligation_id, o.kind, o.title, o.period, o.due_at, CAST(julianday(o.due_at) - julianday('now') AS INTEGER) AS days_left,
  o.client_id, c.name AS client, s.line1 || ', ' || s.town AS site, a.asset_kind || coalesce(' ' || a.label, '') AS asset, p.full_name AS person,
  t.title AS task, u.display_name AS assigned_to, t.due_at AS task_due_at
FROM obligations o JOIN clients c ON c.id = o.client_id LEFT JOIN sites s ON s.id = o.site_id LEFT JOIN assets a ON a.id = o.asset_id
  LEFT JOIN people p ON p.id = o.person_id AND p.erased_at IS NULL LEFT JOIN tasks t ON t.id = o.task_id LEFT JOIN users u ON u.id = t.assigned_to
WHERE o.status = 'open' AND o.archived_at IS NULL;

-- The latest check of each kind for each subject (person, site, asset or client), with its result and whether it has expired.
CREATE VIEW v_ai_checks AS
SELECT k.id AS check_id, k.kind, k.client_id, c.name AS client, p.full_name AS person, s.line1 AS site, a.asset_kind AS asset, k.done_at, k.result, k.expires_at,
  CASE WHEN k.expires_at IS NULL THEN 'no expiry' WHEN k.expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 'expired' ELSE 'valid' END AS status,
  coalesce(u.display_name, k.done_by_other) AS done_by, f.rel_path AS evidence
FROM checks k JOIN clients c ON c.id = k.client_id LEFT JOIN people p ON p.id = k.person_id AND p.erased_at IS NULL LEFT JOIN sites s ON s.id = k.site_id
  LEFT JOIN assets a ON a.id = k.asset_id LEFT JOIN users u ON u.id = k.done_by LEFT JOIN files f ON f.id = k.evidence_file_id
WHERE NOT EXISTS (SELECT 1 FROM checks n WHERE n.kind = k.kind AND n.client_id = k.client_id AND n.person_id IS k.person_id AND n.site_id IS k.site_id
  AND n.asset_id IS k.asset_id AND (n.done_at > k.done_at OR (n.done_at = k.done_at AND n.id > k.id)))
  AND NOT EXISTS (SELECT 1 FROM checks x WHERE x.corrects = k.id);

-- Care tickets with a priority: response and fix targets, when they were met and whether either was missed.
CREATE VIEW v_ai_service_levels AS
SELECT w.id AS work_item_id, w.client_id, c.name AS client, w.pipeline, w.title, w.priority, w.created_at AS logged_at, w.respond_by, w.responded_at, w.resolve_by, w.closed_at,
  CASE WHEN coalesce(w.responded_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) > w.respond_by THEN 1 ELSE 0 END AS response_missed,
  CASE WHEN coalesce(w.closed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) > w.resolve_by THEN 1 ELSE 0 END AS fix_missed
FROM work_items w JOIN clients c ON c.id = w.client_id
WHERE w.priority IS NOT NULL AND w.archived_at IS NULL;

-- Who may receive marketing email, per address: the person is not suppressed, erased or blocked for email, and it is a corporate work address or they have live consent. Rule to confirm with a data protection adviser.
CREATE VIEW v_ai_contactable AS
SELECT k.id AS contact_id, k.client_id, p.id AS person_id, p.full_name, coalesce(k.email, p.email) AS email,
  CASE WHEN k.email IS NOT NULL THEN k.subscriber_type ELSE 'individual' END AS subscriber_type,
  EXISTS (SELECT 1 FROM consents n WHERE n.person_id = p.id AND n.purpose = 'marketing_email' AND n.withdrawn_at IS NULL) AS has_consent
FROM contacts k JOIN people p ON p.id = k.person_id
WHERE p.suppressed = 0 AND p.erased_at IS NULL AND p.archived_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL
  AND coalesce(k.email, p.email) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM contact_preferences b WHERE b.person_id = p.id AND b.channel = 'email' AND b.purpose IN ('all', 'marketing') AND b.status = 'blocked' AND b.ended_at IS NULL)
  AND ((k.email IS NOT NULL AND k.subscriber_type = 'corporate')
    OR EXISTS (SELECT 1 FROM consents n WHERE n.person_id = p.id AND n.purpose = 'marketing_email' AND n.withdrawn_at IS NULL));

-- Who may get a marketing call, per number: not suppressed or erased, not blocked for phone (TPS, CTPS or their own request), and only while the last TPS screening is under 28 days old.
CREATE VIEW v_ai_callable AS
SELECT k.id AS contact_id, k.client_id, p.id AS person_id, p.full_name, coalesce(k.phone, p.phone) AS phone,
  CASE WHEN k.phone IS NOT NULL THEN k.subscriber_type ELSE 'individual' END AS subscriber_type
FROM contacts k JOIN people p ON p.id = k.person_id
WHERE p.suppressed = 0 AND p.erased_at IS NULL AND p.archived_at IS NULL AND k.archived_at IS NULL AND k.ended_at IS NULL
  AND coalesce(k.phone, p.phone) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM contact_preferences b WHERE b.person_id = p.id AND b.channel = 'phone' AND b.purpose IN ('all', 'marketing') AND b.status = 'blocked' AND b.ended_at IS NULL)
  AND EXISTS (SELECT 1 FROM plugin_cursors s WHERE s.plugin = 'tps' AND s.polled_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-28 days'));

-- Interactions from the last 90 days with summaries, the staff who took part (or else who recorded it), the other parties and the path to the full text. A sensitive one shows only that it exists.
CREATE VIEW v_ai_recent_interactions AS
SELECT i.id AS interaction_id, i.client_id, c.name AS client, i.channel, i.direction, i.sensitive,
  CASE WHEN i.sensitive = 1 THEN '[sensitive]' ELSE i.subject END AS subject, CASE WHEN i.sensitive = 1 THEN '[sensitive: open it in Paul]' ELSE i.summary_md END AS summary_md, i.occurred_at,
  p.full_name AS contact,
  coalesce((SELECT group_concat(su.display_name || ' (' || x.role || ')', '; ') FROM interaction_staff x JOIN users su ON su.id = x.user_id WHERE x.interaction_id = i.id),
    (SELECT ru.display_name FROM users ru WHERE ru.id = i.recorded_by)) AS staff,
  (SELECT group_concat(pc.name || ' (' || ip.role || ')', '; ') FROM interaction_parties ip JOIN clients pc ON pc.id = ip.client_id WHERE ip.interaction_id = i.id) AS other_parties,
  CASE WHEN i.sensitive = 1 THEN NULL ELSE f.rel_path END AS full_text_path
FROM interactions i JOIN clients c ON c.id = i.client_id LEFT JOIN contacts k ON k.id = i.contact_id LEFT JOIN people p ON p.id = k.person_id
  LEFT JOIN files f ON f.id = i.file_id
WHERE i.occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days');
