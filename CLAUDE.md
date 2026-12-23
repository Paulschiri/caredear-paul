# Caredear Paul: developer notes

Caredear Paul is Paul (`engine/`, a copy of the general CRM engine) plus a care module. Read docs/CARE-DESIGN.md and docs/BUILD-PLAN.md before changing anything. They replace the v0.2 folder design: where older documents disagree, CARE-DESIGN.md is right.

## Rules

- SQLite is the record, written only by the Paul server through its one write path. CSV and markdown are generated copies.
- Reuse Paul's tables, screens and workers first. Add a care table only where the rules differ, and say why in the design.
- Anything useful to every kind of firm belongs in Paul. Never edit `engine/`: it is a copy, and a check fails if it changes.
- Care entries, assessments and care plan versions are append-only. Correct with a new row.
- AI drafts through proposals; a person approves. AI never writes to the record.
- AI is off by default and by name: only the registered manager and people they allow. No role brings it, no page may need it, and the README keeps it low-key.
- The home that uses the software is responsible for its safe use (docs/SAFETY.md). Do not write anything that says the project approves it for care.
- One home has one Paul. Head office gets reports and totals, never residents' records or AI. A second home in one record is refused until staff can be kept to their own.
- Fixed reports (module/domain/fixed.mjs) are plain queries: never AI, all or nothing, and they must add up. Check a new figure by hand in test/fixed.test.mjs or test/incidents.test.mjs.
- Incidents (module/domain/incidents.mjs): a safeguarding concern or a complaint is only for managers and the owner, and never for AI, a copy, the daily record or head office. Paul asks who was told and never says who must be. The first report never changes.
- docs/ROLLOUT.md must work as written: test/setup.test.mjs follows it.
- Use only made-up residents, and example.com addresses. Never use real personal data in this repo.
- Keep dependencies few; justify each new one.
- Do not copy code from other products without a licence check. Signing is a plugin.
- Do not claim the software is safe, compliant or approved for care. No warning banners either: the small print says that whoever uses it assesses their own requirements and local regulations. Say plainly, in the guides, what does not come with it (backups, a security test, a safety case).

## Working in this repo

- docs/BUILD-PLAN.md says which phases are done, and docs/ASSUMPTIONS.md what was assumed. The care module is `module/`: plain JavaScript (`.mjs`) on Node 22, no dependencies, written to `engine/docs/MODULES.md`.
- `engine/engine.json` names the Paul that was copied. The maintainer changes Paul in its own project, commits it there, then runs `npm run engine`, `npm run sample` and `npm run check` here.
- `npm run check` says whether the generated files are current, then runs the tests: the roles, and one resident from enquiry to review on the real tables. `npm run schema` regenerates the SQL and docs/CARE-DATA.md after a change to `module/model.mjs`.
- `npm run sample` rebuilds Paul's Home in `samples/pauls-home/` through the module's own functions. Stop `npm start` first. Rebuild it after any change to the model, the domain or Paul's schema: the tests use a copy of it.
- `npm run pictures` checks every kind of page at phone width and retakes the README pictures.
- `npm run ai-test` says what the paid AI test would do. **It costs money: agree each run, and its limit, with the maintainer first.**
- Every source file starts with an SPDX line: `AGPL-3.0-or-later`.
