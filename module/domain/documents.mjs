// SPDX-License-Identifier: AGPL-3.0-or-later
// Documents made from templates. The home's own templates win: put a file of the same name in the folder that
// care: templates names in config.yaml. The ones in module/templates are samples, not legal wording.
//
// A template is markdown with {{fields}}. Only headings, paragraphs, lists, tables and bold are understood.
// {{sign:Name}} makes a line to sign and date on. Every value is escaped, so a name cannot add markup.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLES = fileURLToPath(new URL('../templates', import.meta.url));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STYLE = 'body{font:16px/1.5 system-ui,sans-serif;color:#111;margin:0}.document{max-width:760px;margin:1rem auto;padding:2rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:.4rem .6rem;text-align:left}.line{border-bottom:1px solid #111;height:2.2rem}';

export function markdown(text) {
  const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  const out = []; let list = false; let rows = null;
  const close = () => { if (list) { out.push('</ul>'); list = false; } if (rows) { out.push(`<table>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join('')}</tr>`).join('')}</table>`); rows = null; } };
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const sign = /^\s*\[\[sign:(.*)\]\]\s*$/.exec(line);
    if (/^\|/.test(line)) { const cells = line.split('|').slice(1, -1).map((c) => c.trim()); if (cells.every((c) => /^-+$/.test(c))) continue; if (list) close(); (rows ??= []).push(cells); continue; }
    if (/^- /.test(line)) { if (rows) close(); if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(line.slice(2))}</li>`); continue; }
    close();
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (sign) out.push(`<div class="line"></div><p>Signed: ${esc(sign[1])}</p><div class="line"></div><p>Date</p>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('\n');
}

export function documents({ settings, serverDir, Refused }) {
  const own = settings.templates ? resolve(serverDir ?? '.', settings.templates) : null;
  return {
    fill(name, fields) {
      const file = [own && join(own, `${name}.md`), join(SAMPLES, `${name}.md`)].find((f) => f && existsSync(f));
      if (!file) throw new Refused(`There is no template ${name}.md.`);
      const missing = [];
      // Values go in as one line each, so a value cannot become a heading or a list; fields that end in _md keep their lines.
      const text = readFileSync(file, 'utf8').replace(/\{\{(sign:)?(\w+)\}\}/g, (_, sign, k) => {
        if (!(k in fields)) { missing.push(k); return ''; }
        const v = String(fields[k] ?? '').trim();
        if (sign) return `[[sign:${v.replace(/[\r\n[\]]+/g, ' ')}]]`;
        return k.endsWith('_md') ? v : (v || '____________________').replace(/\s*[\r\n]+\s*/g, ' ');
      });
      if (missing.length) throw new Refused(`The template ${name}.md has fields Paul does not know: ${missing.join(', ')}.`);
      const title = /^# (.*)$/m.exec(text)?.[1] ?? name;
      return `<!doctype html>\n<html lang="en-GB">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style><link rel="stylesheet" href="/static/app.css"></head>\n<body><div class="document">\n${markdown(text)}\n</div></body>\n</html>\n`;
    },
  };
}
