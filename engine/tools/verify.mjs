// Is this firm's record intact?  node --no-warnings tools/verify.mjs <server folder>
// 1. the audit log's chain is unbroken and matches the daily anchors; 2. every record says what the log recorded.
// The anchors stored in crm.db can be rewritten with it: compare the newest one with the copy emailed to the owner.

import { join } from 'node:path';
import { openDb, verifyChain, verifyRecords } from '../core/index.mjs';
import { createRegistry, loadModules } from '../modules/index.mjs';
import { loadConfig } from '../server/config.mjs';

const dir = process.argv[2];
if (!dir) { console.error('Usage: node tools/verify.mjs <server folder>'); process.exit(2); }
const registry = createRegistry(await loadModules(loadConfig(join(dir, 'config.yaml')).modules, dir));
const db = openDb(join(dir, 'crm.db'), { readOnly: true });
const chain = verifyChain(db);
const records = verifyRecords(db, { derived: registry.derived });
const anchor = db.prepare('SELECT day, head_hash FROM daily_anchors ORDER BY day DESC LIMIT 1').get();
db.close();
console.log(chain.ok ? `Audit log: intact, ${chain.rows} entries.` : `Audit log: BROKEN: ${chain.problem}.`);
if (anchor) console.log(`Newest daily anchor: ${anchor.day} ${anchor.head_hash}`);
console.log(records.ok ? `Records: ${records.rows} checked, all as recorded.` : `Records: ${records.count} PROBLEMS in ${records.rows} checked.`);
for (const p of records.problems) console.log(`  ${p.table} ${p.id ?? ''} ${p.what}`);
if (records.count > records.problems.length) console.log(`  … and ${records.count - records.problems.length} more`);
process.exit(chain.ok && records.ok ? 0 : 1);
