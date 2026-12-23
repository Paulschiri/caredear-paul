// Turns a model (entities, indexes, triggers, views as data) into SQL. Paul's own schema and a module's use the same code.
// model: { ENTITIES, INDEXES = [], TRIGGERS = [], VIEWS = [] } in the shapes schema/model.mjs uses.

export function modelSql({ ENTITIES = [], INDEXES = [], TRIGGERS = [], VIEWS = [] }, head = []) {
  const out = [...head, ''];
  for (const e of ENTITIES.filter((x) => x.table && x.level !== 'F')) {
    out.push(`-- ${e.id}: ${e.about}`);
    const lines = e.cols.map(([n, t, c]) => `  ${n.padEnd(20)} ${t}${c ? ' ' + c : ''}`);
    for (const x of e.tableExtra || []) lines.push(`  ${x}`);
    out.push(`CREATE TABLE ${e.table} (\n${lines.join(',\n')}\n) STRICT;`, '');
  }
  if (INDEXES.length) out.push('-- Indexes', ...INDEXES.map((i) => `${i};`), '');
  if (TRIGGERS.length) { out.push('-- Append-only and redaction rules'); for (const t of TRIGGERS) out.push(`${t};`, ''); }
  if (VIEWS.length) {
    out.push('-- Read models for people and AI. The server wraps these per request to filter to the user\'s clients.');
    for (const [name, about, sql] of VIEWS) out.push(`-- ${about}`, `CREATE VIEW ${name} AS${/^\s/.test(sql) ? '' : ' '}${sql};`, '');
  }
  return out.join('\n');
}
