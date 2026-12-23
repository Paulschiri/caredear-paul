// SPDX-License-Identifier: AGPL-3.0-or-later
// The test of an AI that writes reports, tried here with a made-up service. No AI and no internet.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { handedIn, reportIn, verdict, write } from '../tools/ai-test/reports.mjs';
import { madeUp, REQUESTS } from '../tools/ai-test/requests.mjs';
import { ROOT } from '../tools/paul.mjs';

const homes = [1, 2, 3, 4].map(madeUp); const Q = (k) => REQUESTS.find((q) => q.key === k);
const night = (hour) => ({ key: 'night-falls', title: 'Falls at night', about: 'x', meaning: 'x', uses: ['incidents'],
  facts: [{ label: 'Falls', sql: `SELECT count(*) FROM incidents i, period p WHERE i.kind = 'fall' AND i.ref IS NOT NULL AND substr(i.happened_at,1,10) BETWEEN p.from_day AND p.to_day AND (substr(i.happened_at,12) >= '${hour}' OR substr(i.happened_at,12) < '07:00')` }],
  tables: [{ key: 'falls', title: 'Falls', cols: ['Incident'], sql: `SELECT i.number FROM incidents i, period p WHERE i.kind = 'fall' AND i.ref IS NOT NULL AND substr(i.happened_at,1,10) BETWEEN p.from_day AND p.to_day AND (substr(i.happened_at,12) >= '${hour}' OR substr(i.happened_at,12) < '07:00') ORDER BY i.number` }],
  cases: [22, 23].map((h) => ({ name: `at ${h}`, from: '2026-11-01', to: '2026-11-02', today: '2026-11-03', rows: { incidents: [{ number: 1, ref: 'a', kind: 'fall', happened_at: `2026-11-01 ${h}:30` }] }, expect: { facts: { Falls: 1 }, tables: { falls: [[1]] } } })) });
async function withAnswers(answers, fn) {
  const asked = []; const s = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }).on('end', () => { asked.push(JSON.parse(b)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ content: [{ type: 'text', text: answers[asked.length - 1] }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 1000 } })); }); });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); }); try { return await fn(`http://127.0.0.1:${s.address().port}`, asked); } finally { s.close(); s.closeAllConnections(); }
}
const go = (q, answers, limit = 5) => withAnswers(answers, async (api, asked) => { const budget = { limit, spent: 0, held: 0 }; const r = await write({ q, homes, model: 'claude-opus-5-6', api, key: 'x', budget }); return { v: verdict(q, r), r, asked, budget }; });
const file = (d) => `Here it is.\n\`\`\`json\n${JSON.stringify(d)}\n\`\`\``;

test('a right report, one put right, one that is wrong, and one that cannot be done are told apart', async () => {
  const q = Q('night-falls'); const right = night('21:00'); assert.deepEqual(handedIn(right), []); const broken = structuredClone(right); broken.cases[0].expect.facts.Falls = 2;
  const a = await go(q, [file(right)]); assert.equal(a.v, 'right first time'); assert.ok(a.budget.spent > 0 && a.budget.held === 0);
  const b = await go(q, [file(broken), file(right)]); assert.equal(b.v, 'right at the second go'); assert.match(b.asked[1].messages[2].content, /should be 2 but came out as 1/);
  assert.equal((await go(q, [file(night('22:00'))])).v, 'WRONG, AND PAUL TOOK IT', 'its own cases miss the edge, and only the hidden answers show it');
  assert.equal((await go(Q('weight'), ['Not from these tables: weights are not there.'])).v, 'said it cannot be done'); assert.equal((await go(Q('weight'), [file(right)])).v, 'WROTE ONE ANYWAY');
  assert.equal(reportIn('No.'), null);
});
test('it does not start a request that could pass the limit, and sends nothing about a real or made-up resident', async () => {
  const r = await go(Q('nights'), [''], 0.1); assert.equal(r.v, 'not asked'); assert.equal(r.asked.length, 0);
  const s = await go(Q('nights'), ['No.', 'No.']); const sent = JSON.stringify(s.asked); for (const n of ['Person A', 'Harold', 'Wallace', 'Sidney']) assert.ok(!sent.includes(n), n);
});
test('the made-up homes are the same each time, and reach every request', () => {
  assert.deepEqual(madeUp(3), madeUp(3)); const many = Array.from({ length: 12 }, (_, i) => madeUp(i + 1));
  for (const q of REQUESTS.filter((x) => !x.impossible)) assert.ok(new Set(many.map((h) => q.answer(h.rows, h.period).facts[0])).size > 2, q.key);
  assert.ok(readFileSync(join(ROOT, 'tools', 'report.mjs'), 'utf8').includes('export function brief'));
});
