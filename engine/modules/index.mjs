// Modules: what a trade needs beyond the general CRM, kept in its own folder or repository (docs/MODULES.md).
// config.yaml names them:  modules: ["../../caredear-paul/module"]   (folders holding paul-module.mjs, relative to config.yaml)
// A module is code that runs inside the server with the server's rights, so only someone trusted with the machine adds one.
//
// The registry joins Paul's own lists (views, exports, AI actions, kinds of information) with each module's, after
// checking that a module only adds: it cannot replace a Paul table, view, export, action, pack or screen.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENTITIES, VIEWS } from '../schema/model.mjs';
import { AI_VIEWS, FILTERS } from '../server/ai/views.mjs';
import { ACTIONS } from '../server/ai/proposals.mjs';
import { EXPORTS } from '../workers/projections.mjs';

// Raised when a change to this contract would break a module written for the version before.
export const MODULE_API = 1;
// Paul's own kind of information: notes marked sensitive. Modules add theirs.
export const PAUL_INFORMATION = { sensitive: 'Notes marked sensitive, and care flags on people' };
const RESERVED = new Set(['paul', 'diary', 'clients', 'people', 'work', 'appointments', 'pipeline', 'tasks', 'admin', 'files', 'proposals', 'me', 'email', 'interactions', 'static', 'mcp', 'signin', 'signout', 'auth', 'exports', 'core', 'signatures']);
const KEYS = new Set(['api', 'key', 'title', 'model', 'migrations', 'packs', 'information', 'exports', 'actions', 'domain', 'screens', 'documents', 'guards', 'notice', 'aiOptIn', 'aiManager', 'skills', 'context', 'holdBack']);

export class ModuleError extends Error { constructor(m) { super(m); this.code = 'module'; } }

// Loads the modules config.yaml names. base: the folder that holds config.yaml.
export async function loadModules(paths, base) {
  if (paths == null) return [];
  if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) throw new ModuleError('config.yaml modules: must be a list of folders, such as ["../my-module"]');
  const out = [];
  for (const p of paths) {
    const dir = resolve(base, p);
    const file = join(dir, 'paul-module.mjs');
    if (!existsSync(file)) throw new ModuleError(`config.yaml modules: ${p} has no paul-module.mjs`);
    out.push({ ...(await import(pathToFileURL(file).href)).default, dir });
  }
  return out;
}

const VIEW_OPTIONS = new Set(['filter', 'info']);

function checkModule(m, seen) {
  const name = m?.key ?? '?';
  const no = (why) => { throw new ModuleError(`module ${name}: ${why}`); };
  if (!/^[a-z][a-z0-9]{1,15}$/.test(name) || RESERVED.has(name)) no('key must be a short lower-case word that Paul does not use');
  if (m.api !== MODULE_API) no(`is written for module contract ${m.api}, and this Paul has ${MODULE_API}`);
  for (const k of Object.keys(m)) if (k !== 'dir' && !KEYS.has(k)) no(`has an unknown part ${k}`);
  const { ENTITIES: ents = [], VIEWS: views = [] } = m.model ?? {};
  for (const e of ents.filter((x) => x.table && x.level !== 'F')) {
    if (seen.tables.has(e.table)) no(`table ${e.table} already exists`);
    if (e.prefix && (!/^[a-z]{3}$/.test(e.prefix) || seen.prefixes.has(e.prefix))) no(`id prefix ${e.prefix} must be three letters that nothing else uses`);
    seen.tables.add(e.table); if (e.prefix) seen.prefixes.add(e.prefix);
  }
  for (const [n, about, sql, opts = {}] of views) {
    if (!n.startsWith(`v_${name}_`) && !n.startsWith(`v_ai_${name}_`)) no(`view ${n} must start v_${name}_ or v_ai_${name}_`);
    if (!about || !sql) no(`view ${n} needs a description and SQL`);
    for (const k of Object.keys(opts)) if (!VIEW_OPTIONS.has(k)) no(`view ${n} has an unknown option ${k}`);
    if (seen.views.has(n)) no(`view ${n} already exists`);
    seen.views.add(n);
  }
  if ((ents.length || views.length) && !m.migrations) no('has a model but no migrations folder');
  for (const k of Object.keys(m.information ?? {})) {
    if (!/^[a-z][a-z0-9_]*$/.test(k) || seen.info.has(k)) no(`kind of information ${k} must be a new lower-case name`);
    seen.info.add(k);
  }
  const known = (info, what) => { if (info != null && !(info in (m.information ?? {}))) no(`${what} names an unknown kind of information ${info}`); };
  for (const [n, , , o] of views) known(o?.info, `view ${n}`);
  for (const x of m.exports ?? []) {
    if (!/^([a-z][a-z0-9_]*\/)?[a-z][a-z0-9_]*\.csv$/.test(x.name ?? '') || seen.exports.has(x.name)) no(`export ${x.name} must be a new name such as folder/name.csv`);
    if (!x.sql || !x.cols?.length) no(`export ${x.name} needs sql and cols`);
    known(x.info, `export ${x.name}`);
    // The folder is what file permissions are set on, so protected copies never share the open one.
    if (x.info && !x.name.includes('/')) no(`export ${x.name} holds ${x.info}, so it needs a folder of its own`);
    if (x.parts && (typeof x.parts !== 'function' || typeof x.sql !== 'function')) no(`export ${x.name}: parts and sql must both be functions`);
    seen.exports.add(x.name);
  }
  // Generated text files in a folder of their own under exports/, such as a sheet to print for each team.
  for (const d of m.documents ?? []) {
    if (!/^[a-z][a-z0-9_]*(\/[a-z][a-z0-9_]*)?$/.test(d.folder ?? '') || seen.docs.has(d.folder)) no(`documents folder ${d.folder} must be a new name such as folder/sheets`);
    if (typeof d.files !== 'function' || !d.info) no(`documents ${d.folder} needs files and info`);
    known(d.info, `documents ${d.folder}`);
    seen.docs.add(d.folder);
  }
  if (m.guards && typeof m.guards !== 'function') no('guards must be a function of the kit');
  if (m.aiManager != null && !(typeof m.aiManager.title === 'string' && typeof m.aiManager.holder === 'function')) no('aiManager needs a title and holder(one, today)');
  if (m.notice != null && typeof m.notice !== 'string') no('notice must be text');
  // The general copies a module's firms must not have, because in that trade they would say too much in an open folder.
  for (const [k, list] of Object.entries(m.holdBack ?? {})) {
    if (!['exports', 'deadlines'].includes(k) || !Array.isArray(list)) no('holdBack may hold two lists: exports and deadlines');
    if (k === 'exports') for (const x of list) if (!EXPORTS.some((e) => e.name === x)) no(`holdBack: ${x} is not one of Paul's copies`);
  }
  for (const [k, s] of Object.entries(m.skills ?? {})) if (!/^[a-z][a-z0-9-]*$/.test(k) || !s.about || !s.steps) no(`skill ${k} needs about and steps`);
  for (const [k, a] of Object.entries(m.actions ?? {})) {
    if (!new RegExp(`^${name}\\.[a-z][a-z0-9_]*$`).test(k)) no(`action ${k} must be named ${name}.something`);
    if (!a.about || !a.label || !a.fields || typeof a.run !== 'function') no(`action ${k} needs label, about, fields and run`);
    if (!a.client && !a.target) no(`action ${k} must say which client it is about (client or target)`);
    if (a.target && (!(a.target.table && a.target.id) || typeof a.target.load !== 'function')) no(`action ${k}: target needs table, id and load`);
    if (a.target && !ents.some((e) => e.table === a.target.table)) no(`action ${k}: target ${a.target.table} is not one of the module's tables`);
    known(a.info, `action ${k}`);
  }
}

export function createRegistry(modules = []) {
  const seen = {
    tables: new Set(ENTITIES.filter((e) => e.table).map((e) => e.table)), prefixes: new Set(ENTITIES.map((e) => e.prefix).filter(Boolean)),
    views: new Set(VIEWS.map((v) => v[0])), info: new Set(Object.keys(PAUL_INFORMATION)), exports: new Set(EXPORTS.map((x) => x.name)), docs: new Set(),
  };
  const keys = new Set();
  const views = AI_VIEWS.map((v) => ({ ...v, filter: FILTERS[v.name], info: null, module: null }));
  const held = new Set(modules.flatMap((m) => m?.holdBack?.exports ?? []));
  const exports = EXPORTS.filter((x) => !held.has(x.name));
  const actions = { ...ACTIONS };
  const information = { ...PAUL_INFORMATION };
  const tables = {};   // id prefix -> table, for the modules' tables
  const migrations = [];
  const derived = [];
  const documents = []; const skills = {};
  for (const m of modules) {
    checkModule(m, seen);
    if (keys.has(m.key)) throw new ModuleError(`module ${m.key} is named twice`);
    keys.add(m.key);
    const ents = (m.model?.ENTITIES ?? []).filter((e) => e.table && e.level !== 'F');
    for (const e of ents) { if (e.prefix) tables[e.prefix] = e.table; if (e.derived) derived.push(e.table); }
    for (const [name, about, , o = {}] of m.model?.VIEWS ?? []) if (name.startsWith('v_ai_')) views.push({ name, about, filter: o.filter ?? `SELECT * FROM ${name} WHERE client_id IN $A`, byClient: !o.filter, info: o.info ?? null, module: m.key });
    exports.push(...(m.exports ?? []));
    documents.push(...(m.documents ?? []));
    Object.assign(skills, m.skills);
    for (const [k, a] of Object.entries(m.actions ?? {})) actions[k] = { ...a, module: m.key };
    Object.assign(information, m.information);
    migrations.push({ module: m.key, dir: m.migrations ?? null, tables: ents.map((e) => e.table), views: (m.model?.VIEWS ?? []).map((v) => v[0]) });
  }
  return {
    modules, views, exports, actions, information, tables, migrations, derived,
    packDirs: modules.map((m) => m.packs).filter(Boolean),
    documents, skills,
    quietDeadlines: modules.flatMap((m) => m.holdBack?.deadlines ?? []),
    notices: modules.map((m) => m.notice).filter(Boolean),
    context: modules.map((m) => m.context).filter(Boolean),
    // A module whose records are too private to share with an AI unasked: the firm says ai: { enabled: true }.
    aiOptIn: modules.some((m) => m.aiOptIn),
    // AI by name (D85): the person who decides who may use it, as { title, holder(one, today) }.
    aiManager: modules.find((m) => m.aiManager)?.aiManager ?? null,
    // What a copy under exports/ holds: { info } for a copy Paul knows (info null when it is open), or null.
    copyInfo(name) {
      const x = exports.find((e) => e.name === name) ?? exports.find((e) => e.parts && name.startsWith(`${e.name.slice(0, -4)}_`) && /^\d{4}-\d\d\.csv$/.test(name.slice(e.name.length - 3)));
      if (x) return { info: x.info ?? null };
      const d = documents.find((q) => name.startsWith(`${q.folder}/`) && !name.slice(q.folder.length + 1).includes('/'));
      return d ? { info: d.info } : null;
    },
    // config.yaml copies: { off: [care] } names folders under exports/ whose copies this firm does not want.
    checkCopies(off = []) {
      if (!Array.isArray(off)) throw new ModuleError('config.yaml copies: off must be a list of folders');
      const folders = new Set([...exports.map((x) => x.name), ...documents.map((d) => `${d.folder}/`)].filter((n) => n.includes('/')).map((n) => n.split('/')[0]));
      for (const k of off) if (!folders.has(k)) throw new ModuleError(`config.yaml copies: ${k} is not a folder of copies here (${[...folders].join(', ') || 'none'})`);
      return new Set(off);
    },

    // Roles in config.yaml may name only kinds of information that exist: a typing mistake must not go unnoticed.
    checkRoles(roles = {}) {
      for (const [role, caps] of Object.entries(roles)) for (const part of ['see', 'change']) {
        const list = caps?.[part] ?? [];
        if (!Array.isArray(list)) throw new ModuleError(`config.yaml roles: ${role} ${part} must be a list`);
        for (const k of list) {
          if (!Object.hasOwn(information, k)) throw new ModuleError(`config.yaml roles: ${role} may ${part} ${k}, which is not a kind of information here (${Object.keys(information).join(', ')})`);
          if (part === 'change' && !(caps.see ?? []).includes(k)) throw new ModuleError(`config.yaml roles: ${role} may change ${k} but not see it`);
        }
      }
    },
    // Asked once the migrations have run: every view and export must work on this database.
    checkDatabase(db) {
      for (const v of views.filter((x) => x.module)) {
        const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all(v.name).map((c) => c.name);
        if (!cols.length) throw new ModuleError(`module ${v.module}: view ${v.name} is in the model but no migration makes it`);
        if (v.byClient && !cols.includes('client_id')) throw new ModuleError(`module ${v.module}: view ${v.name} has no client_id, so it needs its own filter`);
      }
      for (const m of modules) for (const x of m.exports ?? []) {
        try { db.prepare(typeof x.sql === 'function' ? x.sql({ from: '', part: '2000-01' }) : x.sql); } catch (e) { throw new ModuleError(`module ${m.key}: export ${x.name}: ${e.message}`); }
      }
    },
  };
}

// A module writes its screens' addresses as '/care/residents/:id'; :id matches a Paul id.
export function route(key, pattern) {
  if (pattern !== `/${key}` && !pattern.startsWith(`/${key}/`)) throw new ModuleError(`module ${key}: screen ${pattern} must be under /${key}`);
  if (!/^[a-z0-9_/:-]+$/.test(pattern)) throw new ModuleError(`module ${key}: screen ${pattern} may use only letters, numbers, - and :id`);
  return new RegExp(`^${pattern.replace(/:[a-z_]+/g, '([a-z]{3}_\\w+)')}$`);
}
