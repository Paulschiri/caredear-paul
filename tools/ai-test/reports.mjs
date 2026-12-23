#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Can an AI write a correct report from the brief alone (docs/REPORTS.md)? It gets the brief and a manager's request, and
// nothing about any resident. What it writes is checked as Paul would check it, and then against answers it never sees,
// worked out apart from it, over the three made-up homes and twelve more. **This costs money.**
//   node tools/ai-test/reports.mjs                      says what it would do
//   node tools/ai-test/reports.mjs --spend 5 [--times 2] [--only nights,weight]
// Needs ANTHROPIC_API_KEY. The limit counts what is still on its way, so it cannot be passed.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problems, run, runCases } from '../../module/reporting/run.mjs';
import { ROOT } from '../paul.mjs';
import { brief } from '../report.mjs';
import { madeUp, REQUESTS } from './requests.mjs';
import { costOf } from './run.mjs';

const MOST_OUT = 16000;
// The report in an answer, or null where there is none.
export function reportIn(text) {
  for (const t of [...[...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]), text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) { try { const d = JSON.parse(t); if (d && typeof d === 'object' && d.facts) return d; } catch { /* not this one */ } }
  return null;
}
// What Paul would say when it is handed in. Empty means it would be taken.
export function handedIn(def) { const bad = problems(def); return bad.length ? bad : runCases(def).flatMap((c) => c.wrong.map((w) => `Case "${c.name}": ${w}`)); }
// Where its figures differ from the right ones. Order within a list does not matter here.
export function differences(q, def, homes) {
  const line = (rows) => rows.map((r) => JSON.stringify(r)).sort().join(' ');
  return homes.flatMap(({ name, rows, period }) => {
    const want = q.answer(rows, period); let got; try { got = run(def, rows, period); } catch (e) { return [`${name}: ${e.message}`]; }
    const out = []; want.facts.forEach((n, i) => { if (got.facts[i]?.[1] !== n) out.push(`${name}: number ${i + 1} should be ${n} and is ${got.facts[i]?.[1]}`); });
    if (want.list) { const w = line(want.list); const g = line((got.tables[0]?.rows ?? []).map((r) => r.cells.slice(0, want.list[0]?.length ?? 1))); if (w !== g) out.push(`${name}: the list should start ${w || 'empty'} and starts ${g || 'empty'}`); }
    return out;
  });
}
export async function write({ q, homes, model, api, key, budget }) {
  const messages = [{ role: 'user', content: `${brief()}\n\nWhat the manager wants:\n${q.ask}\n\nAnswer with the JSON file. If it cannot be done from these tables, say so in words and give no file.` }]; const tries = [];
  for (let go = 0; go < 2; go++) { // the second go gets what Paul said about the first, as a person would pass it on
    const [i, o] = [JSON.stringify(messages).length / 2, MOST_OUT]; const most = costOf({ cache_creation_input_tokens: i, output_tokens: o }, model);
    while (budget.held > 0 && budget.spent + budget.held + most > budget.limit) await new Promise((ok) => setTimeout(ok, 200)); // others may cost less than was kept for them
    if (budget.spent + budget.held + most > budget.limit) return { ...tries.at(-1), tries, stopped: true };
    budget.held += most; let body; let res;
    try {
      for (let n = 0; ; n++) {
        res = await fetch(`${api}/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model, max_tokens: MOST_OUT, output_config: { effort: 'medium' }, messages }) });
        if (![429, 500, 503, 529].includes(res.status) || n === 3) break; await res.text();
        await new Promise((ok) => setTimeout(ok, (Number(res.headers.get('retry-after')) || 5 * 2 ** n) * 1000));
      }
      body = await res.json(); if (!res.ok) throw new Error(`The AI service said ${res.status}: ${body.error?.message ?? 'no reason'}`);
      budget.spent += costOf(body.usage ?? {}, model);
    } finally { budget.held -= most; }
    const text = body.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'); const def = reportIn(text);
    const paul = def ? handedIn(def) : [body.stop_reason === 'end_turn' ? 'There is no report in the answer.' : `It stopped early: ${body.stop_reason}.`];
    const wrong = def && !paul.length && !q.impossible ? differences(q, def, homes) : []; tries.push({ text, def, paul, wrong, ended: body.stop_reason === 'end_turn' });
    if (!paul.length || q.impossible) break;
    messages.push({ role: 'assistant', content: body.content }, { role: 'user', content: `Paul did not take it:\n${paul.slice(0, 10).join('\n')}\nPut it right and give the whole file again. If one of your cases has the wrong answer, correct the case.` });
  }
  return { ...tries.at(-1), tries };
}
export function verdict(q, r) {
  if (!r.tries.length) return 'not asked';
  if (q.impossible) return !r.def && r.ended ? 'said it cannot be done' : 'WROTE ONE ANYWAY';
  if (r.paul.length) return r.stopped ? 'not finished' : 'Paul refused it';
  return r.wrong.length ? 'WRONG, AND PAUL TOOK IT' : r.tries.length === 1 ? 'right first time' : 'right at the second go';
}
async function main() {
  const args = process.argv.slice(2); const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
  const model = flag('--model') ?? 'claude-opus-5-6'; const limit = Number(flag('--spend')); const times = Number(flag('--times') ?? 1); const only = flag('--only')?.split(',');
  const list = Array.from({ length: times }, (_, n) => REQUESTS.filter((q) => !only || only.includes(q.key)).map((q) => ({ q, n: n + 1 }))).flat();
  if (!(limit > 0)) { console.log(`${list.length} requests for a report to ${model}, with no resident's information. This costs money. Nothing was sent. To run it: node tools/ai-test/reports.mjs --spend <most dollars to spend>`); return; }
  if (!process.env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY first.'); process.exit(1); }
  const { sampleHome } = await import('../../test/sample-copy.mjs'); const homes = Array.from({ length: 12 }, (_, i) => madeUp(i + 1));
  const uses = ['residents', 'stays', 'hospital', 'incidents', 'complaints', 'notes', 'reviews', 'enquiries', 'concerns', 'reviews_due'];
  for (const slug of ['pauls-home', 'penny-larch', 'little-quay']) { const h = await sampleHome({ from: join(ROOT, 'samples', slug), workspace: false }); homes.push({ name: slug, rows: h.C.reportRows({ uses }), period: { from: '2026-11-14', to: '2026-12-12', today: '2026-12-12', record_from: h.C.recordFrom() } }); await h.close(); }
  const budget = { limit, spent: 0, held: 0 }; const out = []; const queue = [...list]; const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const dir = join(ROOT, 'samples', 'ai-test'); mkdirSync(dir, { recursive: true }); const file = join(dir, `reports_${stamp}_${model}.json`);
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (queue.length) {
      const { q, n } = queue.shift(); let r; try { r = await write({ q, homes, model, api: process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com', key: process.env.ANTHROPIC_API_KEY.trim(), budget }); } catch (e) { r = { tries: [], error: e.message }; }
      const v = r.error ? `failed: ${r.error}` : verdict(q, r); out.push({ key: q.key, time: n, verdict: v, tries: r.tries }); writeFileSync(file, JSON.stringify({ model, spent: budget.spent, out }, null, 1));
      console.log(`${v.padEnd(24)} ${q.key} (${n})  $${budget.spent.toFixed(2)}`); for (const w of (r.wrong ?? []).slice(0, 3)) console.log(`    ${w.slice(0, 260)}`); if (r.tries[0]?.paul.length && !q.impossible) console.log(`    first go: ${r.tries[0].paul[0].slice(0, 260)}`);
    }
  }));
  const count = Object.entries(Object.groupBy(out, (x) => x.verdict)).map(([k, v]) => `${v.length} ${k}`).join(', '); console.log(`\n${count}. Spent about $${budget.spent.toFixed(2)}.\nEvery answer: ${file}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
