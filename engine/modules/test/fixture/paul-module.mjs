// A small but whole module, used by modules/test/modules.test.mjs and as the example in docs/MODULES.md.
// It imports nothing from Paul: everything it needs is handed to it.
import { fileURLToPath } from 'node:url';
import * as model from './model.mjs';

const S = (about, required = false) => ({ type: 'string', about, required });

export default {
  api: 1,
  key: 'keys',
  title: 'Key register',
  model,
  migrations: fileURLToPath(new URL('./migrations', import.meta.url)),
  information: { security: 'Keys held and what happened to them' },
  exports: [{ name: 'keys/key_sets.csv', info: 'security', sql: 'SELECT * FROM v_ai_keys_held ORDER BY key_set_id', cols: ['key_set_id', 'client_id', 'client', 'label', 'status'] }],

  // Every change a person or an approved proposal can make.
  domain: ({ one, access, inTx, need, version, newId, needSee, needChange, NotFound, Refused }) => {
    const set = (user, id, opts) => { needSee(user, 'security'); const k = one('SELECT * FROM key_sets WHERE id = ?', id); if (!k) throw new NotFound(); access.client(user, k.client_id, opts); return k; };
    return {
      set,
      addSet(user, clientId, f) {
        needChange(user, 'security'); access.client(user, clientId, { write: true });
        const id = newId('kst');
        inTx(user, (tx) => tx.insert('key_sets', { id, client_id: clientId, label: need(f.label, 'A label') }));
        return id;
      },
      addNote(user, id, f) {
        needChange(user, 'security'); const k = set(user, id, { write: true });
        inTx(user, (tx) => tx.insert('key_notes', { id: newId('ksn'), key_set_id: k.id, client_id: k.client_id, body: need(f.body, 'A note'), recorded_by: user.id, assisted_by: user.assistedBy ?? null }));
      },
      move(user, id, f) {
        needChange(user, 'security'); const k = set(user, id, { write: true });
        if (!['held', 'out', 'returned'].includes(f.status)) throw new Refused('Choose held, out or returned.');
        inTx(user, (tx) => tx.update('key_sets', k.id, { status: f.status }, { version: version(f.version) }));
      },
    };
  },

  actions: {
    'keys.move': {
      label: 'Move keys', about: 'Record that a set of keys is held, out or returned.', info: 'security',
      fields: { key_set_id: S('The set (v_ai_keys_held.key_set_id)', true), status: { type: 'string', enum: ['held', 'out', 'returned'], about: 'Where the keys are now', required: true } },
      target: { table: 'key_sets', id: 'key_set_id', load: (A, user, id) => A.set(user, id, { write: true }) },
      line: (p) => `Keys now ${p.status}`,
      run: (A, user, p, cur) => A.move(user, p.key_set_id, { status: p.status, version: cur.base_version }),
    },
  },

  screens: ({ html, table, csrfField, link, clientLink, render, all, sees, domain, NotFound }) => {
    const register = (ctx) => {
      if (!ctx.user.maySee('security')) throw new NotFound();
      const rows = all(`SELECT * FROM v_ai_keys_held WHERE client_id IN (${sees(ctx.user)}) ORDER BY client`);
      return render(ctx, { title: 'Keys', nav: '/keys', body: html`<h1>Keys</h1>${table(['Keys', 'Client', 'Status'], rows.map((k) => [link(`/keys/sets/${k.key_set_id}`, k.label), clientLink(k.client_id, k.client), k.status]))}` });
    };
    const one = (ctx, id) => {
      const k = domain.set(ctx.user, id);
      const notes = all('SELECT * FROM key_notes WHERE key_set_id = ? ORDER BY id', id);
      return render(ctx, { title: k.label, nav: '/keys', body: html`<h1>${k.label}</h1>${table(['Note'], notes.map((n) => [n.body]))}
<form method="post" action="/keys/sets/${id}/notes">${csrfField(ctx.session.csrf)}<label>Note <input name="body" required></label><button>Add</button></form>` });
    };
    return {
      nav: [{ href: '/keys', label: 'Keys', info: 'security' }],
      get: [['/keys', register], ['/keys/sets/:id', one]],
      post: [['/keys/sets/:id/notes', (u, f, id) => domain.addNote(u, id, f), 'Note added.']],
      clientSection: (ctx, c) => {
        if (!ctx.user.maySee('security')) return '';
        const rows = all('SELECT * FROM key_sets WHERE client_id = ?', c.id);
        return rows.length ? html`<section><h2>Keys held</h2>${table(['Keys', 'Status'], rows.map((k) => [link(`/keys/sets/${k.id}`, k.label), k.status]))}</section>` : '';
      },
    };
  },
};
