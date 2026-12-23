// config.yaml: the firm's settings (business, roles, pack, sign-in, plugins). Secrets never live here.
// Paul reads a small, strict subset of YAML (nested maps, inline { } maps and [ ] lists, quoted or plain
// scalars, # comments), so there is no YAML dependency. Anything else is refused with the line number.

import { readFileSync } from 'node:fs';

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function scalar(s, where) {
  const t = s.trim();
  if (t === '') return null;
  if (/^"(.*)"$/.test(t)) return JSON.parse(t);
  if (/^'(.*)'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^[[{]/.test(t)) return flow(t, where);
  if (/[:{}[\],]/.test(t) && !/^[a-z]+:\/\//i.test(t) && !/^\d\d:\d\d$/.test(t)) throw new Error(`${where}: quote "${t}"`);
  return t;
}

// Inline { a: 1, b: [x, y] } and [a, b].
function flow(text, where) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const atom = () => {
    ws();
    if (text[i] === '{' || text[i] === '[') return value();
    let q = null; const start = i;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") q = c;
      else if (',}]'.includes(c)) break;
    }
    return scalar(text.slice(start, i), where);
  };
  const value = () => {
    ws();
    if (text[i] === '[') {
      i++; const out = [];
      for (ws(); text[i] !== ']'; ws()) { out.push(atom()); ws(); if (text[i] === ',') i++; else if (text[i] !== ']') throw new Error(`${where}: bad list`); }
      i++; return out;
    }
    if (text[i] === '{') {
      i++; const out = {};
      for (ws(); text[i] !== '}'; ws()) {
        const m = /^([A-Za-z_][\w-]*)\s*:/.exec(text.slice(i));
        if (!m) throw new Error(`${where}: bad map`);
        i += m[0].length;
        out[m[1]] = atom(); ws();
        if (text[i] === ',') i++; else if (text[i] !== '}') throw new Error(`${where}: bad map`);
      }
      i++; return out;
    }
    return atom();
  };
  const v = value(); ws();
  if (i !== text.length) throw new Error(`${where}: unexpected "${text.slice(i)}"`);
  return v;
}

export function parseConfig(text, name = 'config.yaml') {
  const root = {};
  const stack = [{ indent: -1, obj: root }];
  text.split(/\r?\n/).forEach((raw, n) => {
    const where = `${name} line ${n + 1}`;
    const line = stripComment(raw).replace(/\s+$/, '');
    if (!line.trim()) return;
    if (/\t/.test(line.match(/^\s*/)[0])) throw new Error(`${where}: use spaces, not tabs`);
    const indent = line.match(/^ */)[0].length;
    const m = /^([A-Za-z_][\w-]*)\s*:(.*)$/.exec(line.trim());
    if (!m) throw new Error(`${where}: expected "key: value"`);
    while (stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    if (m[1] in parent) throw new Error(`${where}: ${m[1]} given twice`);
    if (m[2].trim() === '') { parent[m[1]] = {}; stack.push({ indent, obj: parent[m[1]] }); }
    else parent[m[1]] = scalar(m[2], where);
  });
  return root;
}

export const loadConfig = (path) => parseConfig(readFileSync(path, 'utf8'), path);
