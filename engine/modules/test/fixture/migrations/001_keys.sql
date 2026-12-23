-- Key register, migration 001. Generated from model.mjs by schema/build.mjs; do not edit by hand.

-- KeySet: A set of keys held for a client.
CREATE TABLE key_sets (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'kst_*'),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  label                TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'out', 'returned')),
  version              INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- KeyNote: What happened to a set of keys. Append-only.
CREATE TABLE key_notes (
  id                   TEXT PRIMARY KEY CHECK (id GLOB 'ksn_*'),
  key_set_id           TEXT NOT NULL REFERENCES key_sets(id),
  client_id            TEXT NOT NULL REFERENCES clients(id),
  body                 TEXT NOT NULL,
  recorded_by          TEXT NOT NULL REFERENCES users(id),
  assisted_by          TEXT REFERENCES ai_proposals(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- Indexes
CREATE INDEX ix_key_notes_set ON key_notes(key_set_id);

-- Append-only and redaction rules
CREATE TRIGGER key_notes_no_update BEFORE UPDATE ON key_notes BEGIN SELECT RAISE(ABORT, 'key notes are append-only'); END;

CREATE TRIGGER key_notes_no_delete BEFORE DELETE ON key_notes BEGIN SELECT RAISE(ABORT, 'key notes are append-only'); END;

-- Read models for people and AI. The server wraps these per request to filter to the user's clients.
-- Sets of keys held for each client, with the latest note.
CREATE VIEW v_ai_keys_held AS
SELECT k.id AS key_set_id, k.client_id, c.name AS client, k.label, k.status, (SELECT n.body FROM key_notes n WHERE n.key_set_id = k.id ORDER BY n.id DESC LIMIT 1) AS latest_note
FROM key_sets k JOIN clients c ON c.id = k.client_id;
