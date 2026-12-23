#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Takes the pictures in the README and checks that every kind of page fits a phone, as each role, on a throwaway copy of
// Paul's Home. Needs Microsoft Edge or Chrome (set BROWSER to its path if it is somewhere unusual).
//   node tools/screenshots.mjs           check the widths
//   node tools/screenshots.mjs --save    and write docs/pictures/

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './paul.mjs';
import { sampleHome } from '../test/sample-copy.mjs';

const exe = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!exe) { console.error('No Edge or Chrome found. Set BROWSER to its path.'); process.exit(1); }
const profile = mkdtempSync(join(tmpdir(), 'caredear-shots-')); const out = join(ROOT, 'docs', 'pictures'); const save = process.argv.includes('--save');
const h = await sampleHome();
spawn(exe, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
// Edge on Windows hands over to another process at once, so the port is read from the file it leaves in its profile.
const portFile = join(profile, 'DevToolsActivePort'); for (let i = 0; i < 100 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await new Promise((ok) => setTimeout(ok, 100));
if (!existsSync(portFile)) { console.error('The browser did not start.'); process.exit(1); }
const [port, path] = readFileSync(portFile, 'utf8').split('\n'); const url = `ws://127.0.0.1:${port}${path.trim()}`;
const ws = new WebSocket(url); await new Promise((ok) => { ws.onopen = ok; });
let n = 0; const waiting = new Map(); let loaded = () => {};
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Page.loadEventFired') loaded(); const w = waiting.get(d.id); if (w) { waiting.delete(d.id); if (d.error) w.no(new Error(d.error.message)); else w.ok(d.result); } };
let sessionId; const cmd = (method, params = {}) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
const evaluate = async (expression) => (await cmd('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const load = async (fn) => { const p = new Promise((ok) => { loaded = ok; }); await fn(); await p; };
const go = (path) => load(() => cmd('Page.navigate', { url: h.base + path }));
const size = (width, height, mobile) => cmd('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: mobile ? 2 : 1 });

const { targetId } = await cmd('Target.createTarget', { url: 'about:blank' }); sessionId = (await cmd('Target.attachToTarget', { targetId, flatten: true })).sessionId; await cmd('Page.enable');
const person = async (id) => { await cmd('Network.clearBrowserCookies'); await go('/signin'); await load(() => evaluate(`document.querySelector('button[value="${id}"]').click()`)); };
const by = (role) => h.one("SELECT u.id FROM users u JOIN team_members m ON m.user_id = u.id JOIN teams t ON t.id = m.team_id WHERE t.name = 'Oak' AND u.role = ? AND u.status = 'active' ORDER BY u.id LIMIT 1", role).id;
let wide = 0;
try {
  const harold = h.resident('Harold Bainbridge'); const hy = h.resident('Hyacinth Campbell');
  const note = h.one("SELECT entry_id FROM v_care_entries WHERE resident_id = ? AND corrected_by IS NULL AND note_text LIKE '%sacrum%' ORDER BY occurred_at LIMIT 1", harold.resident_id).entry_id;
  h.app.proposals.propose(h.app.userContext(h.user('Daniel Lewis')), { action_type: 'care.review_summary', payload: { resident_id: harold.resident_id, summary: `- A category 2 pressure ulcer was found on Harold's sacrum on 21 November. He is now turned every two hours. [${note}]` }, rationale: 'The monthly review' });
  const admission = h.one("SELECT id FROM work_items WHERE pipeline = 'admissions' AND client_id = ?", hy.client_id).id;
  const who = { carer: by('carer'), senior: by('senior'), nurse: h.user('Daniel Lewis'), manager: h.user('Fatima Iqbal'), office: h.user('Jake Okafor'), finance: h.user('Gillian Frost'), head: h.user('Imogen Hartley'), it: h.user('Morgan Ellery'), owner: h.one("SELECT id FROM users WHERE role = 'owner'").id };
  // One page of each kind: follow links, treating pages that differ only by an id as the same kind.
  for (const [role, id] of Object.entries(who)) {
    await size(375, 740, true); await person(id);
    const seen = new Set(); const list = [await evaluate('location.pathname')]; let count = 0;
    while (list.length && count < 100) {
      const path = list.shift(); const kind = path.replace(/[a-z]{3}_\w+/g, ':id').replace(/=[^&]*/g, '='); if (seen.has(kind)) continue; seen.add(kind); await go(path); count++;
      const r = await evaluate(`({ w: document.documentElement.scrollWidth, links: [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href').split('#')[0]) })`);
      if (r.w > 376) { wide++; console.log(`TOO WIDE (${r.w}) ${role} ${path}: ${await evaluate(`[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > 376 && !e.closest('.scroll')).slice(0, 3).map((e) => e.tagName + '.' + e.className + ' ' + e.textContent.trim().slice(0, 40)).join(' | ')`)}`); }
      list.push(...r.links.filter((l) => !/\/(open|download|raw)$|\/file\?table=|^\/care\/documents|^\/files\/fil_/.test(l)));
    }
    console.log(`${role}: ${count} kinds of page looked at`);
  }
  if (save) {
    mkdirSync(out, { recursive: true });
    who.other = h.one("SELECT id FROM users WHERE role = 'nurse' AND status = 'active' AND ends_at IS NULL AND display_name <> 'Daniel Lewis' ORDER BY id LIMIT 1").id; // a nurse without AI, as most are
    const shot = async (name, role, path, w, hgt, mobile = false) => { await size(w, hgt, mobile); await person(who[role]); await go(path); writeFileSync(join(out, `${name}.png`), Buffer.from((await cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    await shot('residents', 'other', '/care', 1200, 760); await shot('resident', 'other', `/care/residents/${harold.resident_id}`, 1200, 900);
    await shot('admissions', 'office', '/care/admissions', 1200, 620); await shot('admission', 'manager', `/care/admissions/${admission}`, 1200, 1000);
    await shot('reports', 'head', '/care/reports', 1200, 900); await shot('fixed-report', 'manager', '/care/reports/home/moves?from=2026-12-01&to=2026-12-12', 1200, 1000);
    await shot('report-set-up', 'manager', `/care/configuration/${h.one("SELECT id FROM report_versions WHERE status = 'submitted'").id}`, 1200, 1300);
    await shot('incident', 'manager', `/care/incidents/${h.one("SELECT id FROM incidents WHERE number = 2").id}`, 1200, 1500);
    await shot('phone', 'carer', `/care/residents/${h.one("SELECT id FROM residents WHERE id IN (SELECT resident_id FROM v_care_residents WHERE full_name = 'Walter Briggs')").id}`, 390, 800, true);
    console.log(`Pictures: ${out}`);
  }
} finally { await cmd('Browser.close').catch(() => {}); ws.close(); await h.close(); await new Promise((ok) => setTimeout(ok, 1500)); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { console.log(`Left behind: ${profile}`); } }
console.log(wide ? `${wide} pages are wider than a phone` : 'Every page fits a phone 375 wide'); process.exit(wide ? 1 : 0);
