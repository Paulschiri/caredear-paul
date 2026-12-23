// The test module's model, in the same shapes as schema/model.mjs: a register of the keys a firm holds for its clients.
const at = (n) => [n, 'TEXT', "NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))"];
export const ENTITIES = [
  { id: 'KeySet', table: 'key_sets', prefix: 'kst', about: 'A set of keys held for a client.',
    cols: [['id', 'TEXT', "PRIMARY KEY CHECK (id GLOB 'kst_*')"], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'], ['label', 'TEXT', 'NOT NULL'],
      ['status', 'TEXT', "NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'out', 'returned'))"], ['version', 'INTEGER', 'NOT NULL DEFAULT 1'], at('created_at'), at('updated_at')] },
  { id: 'KeyNote', table: 'key_notes', prefix: 'ksn', about: 'What happened to a set of keys. Append-only.',
    cols: [['id', 'TEXT', "PRIMARY KEY CHECK (id GLOB 'ksn_*')"], ['key_set_id', 'TEXT', 'NOT NULL REFERENCES key_sets(id)'], ['client_id', 'TEXT', 'NOT NULL REFERENCES clients(id)'],
      ['body', 'TEXT', 'NOT NULL'], ['recorded_by', 'TEXT', 'NOT NULL REFERENCES users(id)'], ['assisted_by', 'TEXT', 'REFERENCES ai_proposals(id)'], at('created_at')] },
];
export const INDEXES = ['CREATE INDEX ix_key_notes_set ON key_notes(key_set_id)'];
export const TRIGGERS = [
  "CREATE TRIGGER key_notes_no_update BEFORE UPDATE ON key_notes BEGIN SELECT RAISE(ABORT, 'key notes are append-only'); END",
  "CREATE TRIGGER key_notes_no_delete BEFORE DELETE ON key_notes BEGIN SELECT RAISE(ABORT, 'key notes are append-only'); END",
];
export const VIEWS = [
  ['v_ai_keys_held', 'Sets of keys held for each client, with the latest note.', `
SELECT k.id AS key_set_id, k.client_id, c.name AS client, k.label, k.status, (SELECT n.body FROM key_notes n WHERE n.key_set_id = k.id ORDER BY n.id DESC LIMIT 1) AS latest_note
FROM key_sets k JOIN clients c ON c.id = k.client_id`, { info: 'security' }],
];
