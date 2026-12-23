// SPDX-License-Identifier: AGPL-3.0-or-later
// A browser for the tests: signs in as someone, follows links, and fills in the forms that are really on the page.

import assert from 'node:assert/strict';
import { fromPaul } from '../tools/paul.mjs';

const { browser, csrfOf, flashOf, problemOf } = await fromPaul('server/test/helpers.mjs');
const un = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export async function signIn(base, userId) {
  const b = browser(base);
  const page = await b.get('/signin');
  const pre = /name="pre" value="([^"]+)"/.exec(page.text)?.[1];
  await b.post('/dev-signin', { pre, user_id: userId });
  const me = {
    async open(path) { const p = await b.get(path); assert.notEqual(p.status, 500, `${path} broke`); return wrap(p); },
    // Fills in the form that posts to this address, as it stands on the page: its hidden fields, defaults and choices.
    async fill(path, action, values = {}, { name = null } = {}) {
      const p = await b.get(path); assert.equal(p.status, 200, `${path}: ${p.status}`);
      const f = forms(p.text).filter((x) => x.action === action && (!name || x.fields.form === name));
      assert.ok(f.length, `${path} has no form for ${action}`);
      for (const k of Object.keys(values)) assert.ok(k in f[0].names, `the form for ${action} has no field ${k}`);
      for (const [k, v] of Object.entries(values)) if (f[0].names[k]?.length && v !== '') assert.ok(f[0].names[k].includes(String(v)), `${v} is not a choice for ${k}`);
      return wrap(await b.post(action, { ...f[0].fields, ...values }));
    },
    async post(path, fields) { const p = await b.get('/care'); return wrap(await b.post(path, { csrf: csrfOf(p.text), ...fields })); },
  };
  const wrap = (p) => ({ status: p.status, path: new URL(p.url).pathname, html: p.text, words: un(p.text.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')).replace(/\s+/g, ' '), flash: flashOf(p.text), problem: p.text.match(/class="problem" role="alert">([^<]*)/) ? un(p.text.match(/class="problem" role="alert">([^<]*)/)[1]) : null, links: [...new Set([...p.text.matchAll(/href="(\/[^"#]*)/g)].map((m) => un(m[1])))], choice: (field, text) => { const s = new RegExp(`<select name="${field}"[^>]*>([\\s\\S]*?)</select>`).exec(p.text); return s && [...s[1].matchAll(/<option value="([^"]*)"[^>]*>([^<]*)/g)].find((m) => un(m[2]).includes(text))?.[1]; } });
  return me;
}
function forms(text) {
  return [...text.matchAll(/<form method="post" action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].map((m) => {
    const fields = {}; const names = {};
    for (const i of m[2].matchAll(/<input ([^>]*)>/g)) { const a = (k) => new RegExp(`${k}="([^"]*)"`).exec(i[1])?.[1]; const n = a('name'); if (!n) continue; names[n] ??= null; if (a('type') === 'checkbox') { if (/ checked/.test(i[1])) fields[n] = 'on'; } else fields[n] = un(a('value') ?? ''); }
    for (const t of m[2].matchAll(/<textarea name="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)) { fields[t[1]] = un(t[2]); names[t[1]] = null; }
    for (const s of m[2].matchAll(/<select name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) { const o = [...s[2].matchAll(/<option value="([^"]*)" ?(selected)?/g)]; names[s[1]] = o.map((x) => un(x[1])); fields[s[1]] = un((o.find((x) => x[2]) ?? o[0])?.[1] ?? ''); }
    return { action: un(m[1]), fields, names };
  });
}
export { problemOf };
