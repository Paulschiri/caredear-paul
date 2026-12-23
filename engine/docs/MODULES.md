# Writing a module

A module adds what one trade needs to Paul, from its own folder or repository. Paul stays general. The module in [modules/test/fixture/](../modules/test/fixture/) is small but whole: copy it to start.

A firm turns a module on in `config.yaml`, with the folder that holds `paul-module.mjs`:

```yaml
modules: ["../../caredear-paul/module"]
roles:
  owner: { users: true, see_sensitive: true, see: [security], change: [security] }
  staff: { clients: granted }
```

**A module is code that runs inside the server, with the server's rights.** Add only modules you trust as much as Paul itself.

## What a module can hold

`paul-module.mjs` exports one object by default. Only `api` and `key` are required.

| Part | What it is |
| --- | --- |
| `api` | The contract it is written for: `1`. Paul refuses any other |
| `key` | A short word, such as `keys`. It names the module's screens, views and actions |
| `model` | `ENTITIES`, `INDEXES`, `TRIGGERS`, `VIEWS`, in the shapes of [schema/model.mjs](../schema/model.mjs) |
| `migrations` | A folder of numbered SQL files with their own numbering from 001 |
| `packs` | A folder with more vertical packs |
| `information` | Kinds of information, such as `{ security: 'Keys held' }`. Roles are given these |
| `exports` | CSV copies: `{ name, info, sql, cols }`. With `parts(db)`, one file for each part (such as a month), and `sql({ part })` |
| `documents` | Generated pages for people: `{ folder, info, files(db, now) }`, giving `{ name, text, rows }` |
| `holdBack` | `{ exports, deadlines }`: Paul's general copies and kinds of deadline that would show too much, and so are not written |
| `actions` | What AI may propose, named `key.something` ([more](#ai-actions)) |
| `aiOptIn` | `true`: AI help is off until `config.yaml` has `ai: { enabled: true }` |
| `aiManager` | `{ title, holder(one, today) }`: AI use is by name. Only the person that `holder` finds in the record, as `{ user_id, org_unit_id }`, decides who may use it, on **Who may use AI**. No role has it, and with nobody named it is off for everyone |
| `skills`, `context` | Skills and rules for the AI, written into the context pack |
| `guards(kit)` | Checks that run before Paul's own functions, for rules this trade adds |
| `notice` | One line of small print at the foot of every page |
| `domain(kit)` | The functions that change records. Screens and approved proposals both use them |
| `screens(kit)` | `{ nav, home, get, post, clientPage, clientSection, workSection }`, with addresses under `/key`. A `get` page may return `{ csv: 'name.csv', head, rows }` instead of a page: Paul sends it as a file for Excel, with formulas made harmless |

`modelSql()` in [schema/build.mjs](../schema/build.mjs) turns the model into SQL for the first migration.

## Rules Paul checks

- A module only adds. It cannot take the name of a table, id prefix, view, export, action or pack that exists.
- A module's migration may touch only the tables and views in its own model. Its tables must be STRICT. A migration that breaks this is rolled back.
- A migration that has run cannot be changed. Add the next number.
- Views are named `v_key_…`, or `v_ai_key_…` if AI may query them. A `v_ai_` view needs a `client_id` column or its own `filter`.
- An export that holds a kind of information goes in a folder of its own, because file permissions are set on folders.
- Once a module's migrations have run, Paul will not start without that module.

## Who sees what

Paul asks two questions: may this person see this client, and may their role see this kind of information?

- In `config.yaml`, `see` and `change` list the kinds for each role. Anything not listed is not allowed, and an unknown name stops Paul from starting.
- **Paul checks the kind itself** for AI views, AI actions, proposals, menu links, and copies read through the AI tools.
- **The module must check it** in its own functions and screens, with `needSee(user, kind)` and `needChange(user, kind)`. It must also check the client, with `access.client(user, id, { write: true })`.
- **Files in the shared folder** are protected only by the folder's own permissions. Paul cannot check who opens a CSV there.

- **A role without AI** (`ai: false`) can never be allowed to use the AI tools, even by the person who decides. Use it for people who should see totals and reports only.
- **A role kept to the module** (`general: false`) reaches only the module's pages, its own tasks, and its own proposals. Use it when the general client page would show too much.
- **Access can end.** A grant and an account may each carry an end date, checked at every request.

## AI actions

An action is `{ label, about, info, fields, client, run(A, user, payload, current) }`. `client` says which client it is about, as a function or as `target: { table, id, versioned, load }`. `run` happens only when a person approves, as that person. Optional parts:

| Part | What it does |
| --- | --- |
| `normalise(payload, …)` | Checks and tidies the draft when it is made, and again when it is approved. Refuse here what must never reach a person |
| `mayApprove(A, user, payload)` | A rule for who may approve, beyond their role |
| `notes(A, payload)` | Lines shown to the approver, with warnings marked |
| `now(A, user, payload)` | The values in force, shown beside the proposed ones |
| a field with `long: true` | Shown and edited as a block of text |
| a field with `reviewer: true` | A tick only the approver can give. The AI is not told of it and cannot send it, and the proposal cannot be approved in a batch |

## Signatures

`kit` can ask for a signature on a document that is already on file. The request holds the document's SHA-256, so a changed file has to be asked for again. Paper and a scan always work. A signing service is set in `plugins: { esign: { adapter: … } }`, with its key in `PAUL_ESIGN_API_KEY`. There are two adapters:

- **`esignkit`** is a real service. Paul makes a draft there, and nothing is emailed until the owner of the eSignKit account approves it. Its token needs the permissions read, draft and request, and a daily limit of 1,000. Paul asks for answers every 15 minutes, and only while a request is waiting.
- **`fakesign`** is a local stand-in for tests ([tools/fakesign](../tools/fakesign/)).

## Changing records

Write only inside `inTx(user, (tx) => …)`. Each change then gets an audit row and a fingerprint of the whole record.

- A migration may add a column that can be empty. If it changes what existing rows say, the integrity check reports those rows, so make such changes through the writer.
- A table filled by a database trigger has no audit rows. Mark its entity `derived: true`, and the check leaves it out.
- When a person's words are erased, use `tx.update(…, { action: 'redact' })`. The record gets a new salt, so its old fingerprints can no longer be matched against a guess.

## Checking a firm's record

```sh
npm run verify -- <server folder>
```

It checks the audit log's chain, then compares every record with the log's last fingerprint. It finds words changed, rows added and rows deleted straight in the file. It does not cover tables filled by triggers, or the AI query log. Someone who can rewrite the whole file could also rewrite the log, so compare the newest daily anchor with a copy kept elsewhere. Emailing that copy is part of phase 9.
