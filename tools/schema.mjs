// SPDX-License-Identifier: AGPL-3.0-or-later
// Generates module/migrations/001_care.sql and docs/CARE-DATA.md from module/model.mjs and module/packs/care.json.
//   node tools/schema.mjs           write them
//   node tools/schema.mjs --check   fail if they are out of date

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as model from '../module/model.mjs';
import { INFORMATION } from '../module/information.mjs';
import { fromPaul, ROOT } from './paul.mjs';

const { modelSql } = await fromPaul('schema/build.mjs');
const pack = JSON.parse(readFileSync(join(ROOT, 'module/packs/care.json'), 'utf8'));
const sql = `${modelSql(model, ['-- SPDX-License-Identifier: AGPL-3.0-or-later', '-- Generated from module/model.mjs by "npm run schema". Do not edit by hand.']).trimEnd()}\n`;

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const er = ['```mermaid', 'erDiagram', ...model.RELATIONS.map(([a, ca, cb, b, l]) => {
  const left = { '1': '||', '0..1': '|o', '0..*': '}o', '1..*': '}|' }[ca]; const right = { '1': '||', '0..1': 'o|' }[cb];
  return `  ${a} ${left}--${right} ${b} : "${l}"`;
}), '```'].join('\n');
const doc = `# Care data

Generated from \`module/model.mjs\` and \`module/packs/care.json\` by \`npm run schema\`. Do not edit by hand.

These are the ${model.ENTITIES.length} tables that care adds to Paul's own. Client, Person, Asset, Check, WorkItem and the rest are in [the engine's data](../engine/docs/DATA-MODEL.md).

${er}

${model.ENTITIES.map((e) => `## ${e.table}

${e.about}

${table(['Column', 'Type', 'Rule', 'Note'], e.cols.map(([n, t, c]) => [`\`${n}\``, t, c ? `\`${c}\`` : '', e.notes?.[n] ?? '']))}
${e.tableExtra.length ? `\nAlso:\n\n${e.tableExtra.map((x) => `- \`${x}\``).join('\n')}\n` : ''}`).join('\n')}
## Rules the database keeps

${model.TRIGGERS.map((t) => `- ${/RAISE\(ABORT, '((?:[^']|'')*)'\)/.exec(t)[1]} (\`${/TRIGGER (\w+)/.exec(t)[1]}\`)`).join('\n')}
${model.INDEXES.filter((i) => /UNIQUE/.test(i)).map((i) => `- only one: \`${i.replace('CREATE UNIQUE INDEX ', '')}\``).join('\n')}

## Views

${table(['View', 'What it shows', 'Kind of information'], model.VIEWS.map(([n, about, , o]) => [`\`${n}\``, about, o?.info ?? (n.startsWith('v_ai_') ? '' : 'inside Paul only')]))}

## Kinds of information

${table(['Kind', 'What it covers'], Object.entries(INFORMATION).map(([k, v]) => [`\`${k}\``, v]))}

## What the care pack sets

${Object.entries(pack.pipelines).map(([k, p]) => `- **${k}:** ${p.stages.join(' → ').replaceAll('_', ' ')}`).join('\n')}

${table(['Rule', 'Starts from', 'Due', 'Reminder'], pack.obligation_rules.map((r) => [r.title, pack.check_kinds[r.on.check].title, r.due.at ? 'when it expires' : r.due.days ? `${r.due.days} days later` : `${r.due.months} month${r.due.months === 1 ? '' : 's'} later`, `${r.task.before_days} days before`]))}

${table(['Area of care', 'Key'], Object.entries(pack.care.areas).map(([k, v]) => [v, `\`${k}\``]))}

${table(['Admission document', 'Needed before moving in'], Object.values(pack.care.documents).map((d) => [d.title, d.before_moving_in ? 'Yes' : 'No']))}

${table(['Consent', 'Key'], Object.entries(pack.care.consents).map(([k, v]) => [v, `\`${k}\``]))}
`;

const out = [['module/migrations/001_care.sql', sql], ['docs/CARE-DATA.md', doc]];
const same = (f, text) => existsSync(join(ROOT, f)) && readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n') === text;
if (process.argv.includes('--check')) {
  const old = out.filter(([f, t]) => !same(f, t)).map(([f]) => f);
  if (old.length) { console.error(`Out of date: ${old.join(', ')}. Run "npm run schema".`); process.exit(1); }
  console.log('Generated files are up to date.');
} else for (const [f, t] of out) { writeFileSync(join(ROOT, f), t); console.log(`${f} ${t.split('\n').length} lines`); }
