// Server-rendered HTML. Every interpolated value is escaped unless it is already Safe, so free text
// from notes, emails and imports can never become markup. No JavaScript is needed to use Paul.

export class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s));
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const part = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : v == null || v === false ? '' : esc(v));
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += part(v) + strings[i + 1]; });
  return new Safe(out);
}

export function fmt(tz) {
  const d = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return {
    date: (iso) => (iso ? d.format(new Date(iso)) : ''),
    time: (iso) => (iso ? t.format(new Date(iso)) : ''),
    when: (iso) => (iso ? `${d.format(new Date(iso))}, ${t.format(new Date(iso))}` : ''),
    day: (ms) => day.format(new Date(ms)),
    money: (minor) => (minor == null ? '' : `£${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`),
  };
}

export const label = (s) => String(s ?? '').replace(/_/g, ' ');

export function page({ title, user, csrf, nav = '', body, flash = null, problem = null, firm, more = [], notices = [], proposals = true }) { // more: links to modules' screens; notices: a module's small print, at the foot of every page
  const links = [...(user?.general === false ? [...more, ['/tasks', 'Tasks']] : [['/', 'Today'], ['/diary', 'Diary'], ['/clients', 'Clients'], ['/pipeline', 'Work'], ['/tasks', 'Tasks'], ...more]), ...(user?.canWrite === false || !proposals ? [] : [['/proposals', 'Proposals']]), ...(user?.seesEveryone ? [['/files', 'Files'], ['/email', 'Email']] : []), ...(user?.manageUsers ? [['/admin/users', 'People']] : [])];
  return html`<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Paul</title><link rel="stylesheet" href="/static/app.css"></head>
<body>
<header class="top"><a class="brand" href="/">Paul</a><span class="firm">${firm}</span>
${user ? html`<nav>${links.map(([h, l]) => html`<a href="${h}" ${nav === h ? raw('aria-current="page"') : ''}>${l}</a>`)}</nav>
<form class="me" method="post" action="/signout"><input type="hidden" name="csrf" value="${csrf}"><span>${user.name} · ${user.role}</span><button class="link">Sign out</button></form>` : ''}
</header>
<main>
${flash ? html`<p class="flash" role="status">${flash}</p>` : ''}
${problem ? html`<p class="problem" role="alert">${problem}</p>` : ''}
${body}
</main>${notices.map((n) => html`<footer class="notice">${n}</footer>`)}</body></html>`;
}

export const csrfField = (csrf) => html`<input type="hidden" name="csrf" value="${csrf}">`;
// keep: show every column on a phone too (the rest are hidden from the fourth on).
export const table = (head, rows, empty = 'Nothing here.', { keep = false } = {}) => (rows.length
  ? html`<table${keep ? raw(' class="keep"') : ''}><thead><tr>${head.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table>`
  : html`<p class="empty">${empty}</p>`);
export const select = (name, options, chosen = null, { blank = null, required = false } = {}) => html`<select name="${name}" ${required ? raw('required') : ''}>${blank != null ? html`<option value="">${blank}</option>` : ''}${options.map(([v, l]) => html`<option value="${v}" ${v === chosen ? raw('selected') : ''}>${l}</option>`)}</select>`;
