// SPDX-License-Identifier: AGPL-3.0-or-later
// Hyacinth's agreement signed through a signing service, from the screens. The service is Paul's stand-in: nothing leaves this computer.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fromPaul, ROOT } from '../tools/paul.mjs';
import { signIn } from './browse.mjs';
import { sampleHome } from './sample-copy.mjs';

const { startFakeSign } = await fromPaul('tools/fakesign/fakesign.mjs');
let s; let h; let office; let page; let agreement; let send; let poll;
before(async () => {
  s = await startFakeSign({ clock: () => h.t.now }); process.env.PAUL_ESIGN_API_KEY = s.key;
  h = await sampleHome({ workers: true, config: (c) => `${c}\nplugins:\n  esign: { adapter: fakesign, base_url: "${s.base}" }\n` });
  const p = { db: h.app.db, writer: h.app.writer, plugins: h.app.plugins, clock: () => h.t.now };
  send = (await fromPaul('workers/outbox.mjs')).createOutboxWorker(p); poll = (await fromPaul('workers/poller.mjs')).createPoller(p);
  const r = h.resident('Hyacinth Campbell');
  agreement = h.one("SELECT * FROM work_items WHERE pipeline = 'agreements' AND client_id = ? AND closed_at IS NULL", r.client_id);
  page = `/care/agreements/${agreement.id}`; office = await signIn(h.base, h.user('Jake Okafor'));
});
after(async () => { delete process.env.PAUL_ESIGN_API_KEY; await h?.close(); await s?.close(); });

test('the PDF goes to the signing service, and the paper request that was waiting is cancelled', async () => {
  assert.match((await office.open(page)).words, /print it to PDF/);
  const folder = h.one('SELECT folder_name f FROM clients WHERE id = ?', agreement.client_id).f;
  writeFileSync(join(h.ws, 'clients', folder, 'agreements', 'agreement-to-sign.pdf'), '%PDF-1.4 made-up agreement');
  await office.fill(page, `${page}/check`);
  const file = h.one("SELECT id FROM files WHERE rel_path LIKE '%agreement-to-sign.pdf'").id; const signer = h.one("SELECT id FROM people WHERE full_name = 'Marcia Campbell-Reid'").id;
  const done = await office.fill(page, `${page}/service`, { file_id: file, signer_person_id: signer }); assert.ok(!done.problem, done.problem);
  assert.deepEqual(h.all('SELECT method, status FROM signature_requests WHERE work_item_id = ? ORDER BY method', agreement.id).map((x) => `${x.method} ${x.status}`), ['paper cancelled', 'service waiting']);
  await send.runOnce(); await send.runOnce(); assert.equal(s.requests.length, 1, 'sent once');
});
test('signed there, it is filed here, and nobody moves in by that alone', async () => {
  s.act('sign', s.requests[0].id); await poll.runOnce(); await poll.runOnce();
  const x = h.one("SELECT * FROM signature_requests WHERE work_item_id = ? AND method = 'service'", agreement.id); assert.equal(x.status, 'signed'); assert.ok(x.signed_file_id && x.evidence_file_id);
  const p = await office.open(page); assert.match(p.words, /signed by the signing service/); assert.match(p.words, /Marcia Campbell-Reid/);
  assert.equal(h.resident('Hyacinth Campbell').status, 'prospective');
  const w = h.one("SELECT * FROM work_items WHERE pipeline = 'admissions' AND client_id = ?", agreement.client_id); const a = `/care/admissions/${w.id}`;
  if (w.stage === 'pack') { const d = await office.fill(a, `${a}/stage`); assert.ok(!d.problem, d.problem); }
  assert.equal(h.one('SELECT stage FROM work_items WHERE id = ?', w.id).stage, 'signed');
});
test('with eSignKit, the page says who still has to approve it', async () => {
  const { startFakeEsignkit } = await fromPaul('tools/fakesign/fake-esignkit.mjs'); const k = await startFakeEsignkit(); const key = process.env.PAUL_ESIGN_API_KEY; process.env.PAUL_ESIGN_API_KEY = k.key;
  const g = await sampleHome({ workers: true, config: (c) => `${c}\nplugins:\n  esign: { adapter: esignkit, base_url: "${k.base}" }\n` });
  try {
    const b = await signIn(g.base, g.user('Jake Okafor')); const folder = g.one('SELECT folder_name f FROM clients WHERE id = ?', agreement.client_id).f;
    writeFileSync(join(g.ws, 'clients', folder, 'agreements', 'to-sign.pdf'), '%PDF-1.4 made-up agreement'); await b.fill(page, `${page}/check`);
    const done = await b.fill(page, `${page}/service`, { file_id: g.one("SELECT id FROM files WHERE rel_path LIKE '%to-sign.pdf'").id, signer_person_id: g.one("SELECT id FROM people WHERE full_name = 'Marcia Campbell-Reid'").id });
    assert.ok(!done.problem, done.problem); assert.match((await b.open(page)).words, /once the owner of the eSignKit account approves it there/);
  } finally { if (key) process.env.PAUL_ESIGN_API_KEY = key; await g.close(); await k.close(); }
});
test('a new home is ready for eSignKit, a practice one never is, and the check says what is wrong', async () => {
  const { run } = await import('../tools/home.mjs'); const { loadConfig } = await fromPaul('server/config.mjs');
  const { startFakeEsignkit } = await fromPaul('tools/fakesign/fake-esignkit.mjs'); const { checkSigning } = await fromPaul('server/plugins/esign.mjs');
  const at = mkdtempSync(join(tmpdir(), 'caredear-sign-')); const lists = join(ROOT, 'tools', 'new-home'); const full = await startFakeEsignkit({ name: 'Elm Lodge' }); const partial = await startFakeEsignkit({ scopes: ['read'] });
  try {
    await run('new', lists, join(at, 'real')); await run('new', lists, join(at, 'practice'), { practice: true });
    const real = loadConfig(join(at, 'real', 'server', 'config.yaml')); assert.equal(real.plugins.esign.adapter, 'esignkit');
    assert.equal(loadConfig(join(at, 'practice', 'server', 'config.yaml')).plugins, undefined);
    assert.match((await checkSigning(real, {})).says, /key is not in PAUL_ESIGN_API_KEY/);
    const to = (k) => ({ plugins: { esign: { adapter: 'esignkit', base_url: k.base } } });
    const good = await checkSigning(to(full), { PAUL_ESIGN_API_KEY: full.key }); assert.ok(good.ok); assert.match(good.says, /Connected to Elm Lodge/); assert.deepEqual(full.calls, ['GET /me'], 'nothing else is asked or sent');
    const wrong = await checkSigning(to(full), { PAUL_ESIGN_API_KEY: 'esk_wrong' }); assert.ok(!wrong.ok); assert.ok(!wrong.says.includes('esk_wrong'));
    assert.match((await checkSigning(to(partial), { PAUL_ESIGN_API_KEY: partial.key })).says, /may not draft or request/);
  } finally { await full.close(); await partial.close(); rmSync(at, { recursive: true, force: true, maxRetries: 5 }); }
});
