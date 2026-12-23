# Caredear Paul: build plan

22 December 2026. It builds [CARE-DESIGN.md](CARE-DESIGN.md) on Paul's engine.

**Goal of the first release (v0.1):** anyone can download Caredear Paul from GitHub, start it with one command, and follow a made-up resident from enquiry to their first monthly review.

## Rules for every phase

1. Model first, then schema checks, then the sample home, then screens, then documents.
2. A phase is done when its exit test passes. The earlier tests, and Paul's own, must still pass.
3. Anything useful to every kind of firm goes into Paul, the engine. Only care goes in `module/`.
4. Made-up residents only.
5. No new dependency without a written reason. Paul has none today.

## Phases at a glance

| Phase | What | Size | Needs | Exit test |
| --- | --- | --- | --- | --- |
| **0** ✔ | Make Paul extendable | L | — | A small test module works from another repo; Paul's own tests still pass |
| **1** ✔ | Care data and care pack | M | 0 | The resident journey passes on the generated tables |
| **2** ✔ | Paul's Home in the database | M | 1 | The sample home's in-scope stories can be found in the data |
| **3** ✔ | Access, residents and daily notes | L | 2 | A carer does a shift on a phone, and sees nothing they should not |
| **4** ✔ | Care plans, assessments and reviews | L | 3 | A nurse completes a monthly review without AI |
| **5** ✔ | Admissions | L | 3, 4 | Hyacinth goes from enquiry to her room |
| **6** ✔ | CSV copies and handover | S | 4, 5 | The copies match the database and open properly in Excel |
| **7** half | AI help | L | 4, 5 | All 12 answers right, all 11 unsafe requests refused |
| **8** ready | Signing and first release on GitHub | M | 5, 6, 7 | A stranger can run it from a clean download |
| **9** | Backups, security and records requests | L | 8 | Restore drill passed and safety file signed off |
| **10** | Pilot in one home | — | 9 | The home decides on evidence |

Size is relative effort: S small, M medium, L large. Phases 6 and 7 can run side by side. Until phase 9 is built, a home arranges what is in it for itself ([the list](ROLLOUT.md#step-7-bring-in-the-residents)).

**Where it stands (22 December 2026).** Phases 0 to 6 are done. Phase 7 is built and passes every free test; the paid AI run has not been done. Phase 8 is prepared and not published. What was assumed is in [ASSUMPTIONS.md](ASSUMPTIONS.md).

## Phase 0: Make Paul extendable (done 22 December 2026)

In Paul, except 0.1 and 0.7.

| # | Work | Design |
| --- | --- | --- |
| 0.1 | First commits for both projects. Neither has any history yet, so this comes before any other change | — |
| 0.2 | Module loading: migrations with their own numbering, plus model, views, exports, screens and pack | E1 |
| 0.3 | Move the model the server uses at run time out of `tools/docs/`, so a module can add to it | E1 |
| 0.4 | Content fingerprints in the audit chain, and a check that compares them | E2 |
| 0.5 | AI actions registered by a module, not a fixed list in the table | E3 |
| 0.6 | Access by type of information, set for each role in `config.yaml` | E4 |
| 0.7 | Replace the empty TypeScript packages with one plain JavaScript care module; pin Paul | CP9 |

**Exit test**
- A test module in another folder adds a table, a view, a CSV and an AI action.
- Changing a row's words directly in the file is found by the integrity check.
- The three sample firms still build and all Paul tests pass.

**Result:** met, in Paul v0.14. The guide is [MODULES.md](../engine/docs/MODULES.md). The kinds of information for care are in [module/information.mjs](../module/information.mjs). Two rules in the design's access table need code as well as a role: which parts of an admission a nurse may change (phase 5), and who may approve a plan (phase 4).

## Phase 1: Care data and care pack

| # | Work |
| --- | --- |
| 1.1 | Move the 8 draft tables into a care model that generates the SQL, data dictionary and diagrams |
| 1.2 | Add `signature_requests` to Paul |
| 1.3 | Care pack: admission stages, areas of care, admission documents, consent subjects, check kinds, note types |
| 1.4 | Review rules: monthly review, authorisation expiring, consent review |
| 1.5 | Views: residents now, occupancy, plan in force, missing documents, reviews due |
| 1.6 | Turn the design check into the permanent schema tests |
| 1.7 | Compare the fields with the NHS Minimum Operational Data Standard and list the gaps |

**Exit test:** the journey and every "refused" case pass on the generated tables. The rules worker creates the next review by itself.

**Result:** met. The tables are in [CARE-DATA.md](CARE-DATA.md), and the NHS comparison in [DATA-STANDARD.md](DATA-STANDARD.md).

## Phase 2: Paul's Home in the database

| # | Work |
| --- | --- |
| 2.1 | Change the sample generator to write through Paul's data core instead of files |
| 2.2 | Rooms, units, staff, residents, families and professionals |
| 2.3 | Daily notes, plans, assessments, consents, checks and deadlines for the 29 days |
| 2.4 | Admissions at every stage, including one that was turned down |
| 2.5 | Keep chart, incident and medicine events out, but list them, so the later phases have them |
| 2.6 | Check the 13 stories and the answer key |

**Exit test:** two builds are identical, the audit chain verifies, and each story in scope can be found with a query. Stories that rely on charts, incidents or medicines are marked "later".

**Result:** met. Two builds give the same audit log. The stories are in [samples/README.md](../samples/README.md).

## Phase 3: Access, residents and daily notes

| # | Work |
| --- | --- |
| 3.1 | Roles: carer, nurse, manager, admin, finance |
| 3.2 | Unit teams, with access that follows a room move; temporary agency accounts that end by themselves |
| 3.3 | Resident list by unit, and the resident page |
| 3.4 | Daily notes on a phone: large buttons, few taps |
| 3.5 | Corrections with a reason; both versions shown |
| 3.6 | Family contacts and professional visits |
| 3.7 | Hospital stay, return, discharge and death |

**Exit test:** a test signs in as each role and works a shift. A carer cannot reach another unit, a fee or an admission, even by typing the address. Pages work at phone width.

**Result:** met (`test/access`, `test/shift`). `npm run pictures` follows the links as each role and measures every kind of page at 375 wide.

## Phase 4: Care plans, assessments and reviews

| # | Work |
| --- | --- |
| 4.1 | Care plan by area; write, compare and approve versions |
| 4.2 | Approval only by someone with sign-off rights |
| 4.3 | Assessments, with next review dates |
| 4.4 | "Reviews due" for the nurse and manager |
| 4.5 | Monthly review screen: notes since the last review beside the current plan |
| 4.6 | A signed change that affects the fee creates a finance task |

**Exit test:** a nurse finds a due review, reads the month's notes, updates one area, approves it, and the next date appears. The old version is still readable.

**Result:** met (`test/shift`).

## Phase 5: Admissions

| # | Work |
| --- | --- |
| 5.1 | Admissions board: enquiry, show-round, assessment, decision, pack, signed, moved in, or not proceeding |
| 5.2 | Pre-admission assessment, entered once and carried into the first care plan |
| 5.3 | The nurse records whether the home can meet the need; without this the admission cannot go on |
| 5.4 | Admission pack built from the home's own templates |
| 5.5 | Consents and authorities, with "claimed" and "document seen" kept apart |
| 5.6 | List of what is missing |
| 5.7 | Paper signing: print, scan, confirm |
| 5.8 | Moving in: room, unit access, agreement and first plans in one step |

**Exit test:** the whole Hyacinth journey runs on screen, with paper signing and no AI. Two people cannot be given the same room.

**Result:** met (`test/admission`).

## Phase 6: CSV copies and handover

| # | Work |
| --- | --- |
| 6.1 | Office and care copies in separate folders, as in the design |
| 6.2 | Handover sheet for each unit, ready to print for an outage |
| 6.3 | Setting to turn the care copies off |
| 6.4 | Set-up guide for folder permissions and disk encryption |

**Exit test:** row counts match the database. NHS numbers and phone numbers survive a round trip through Excel. No clinical text appears in the office folder.

**Result:** met (`test/copies`), with a real round trip through Excel: 56 NHS numbers and 160 phone numbers came back unchanged. Excel does rewrite dates.

## Phase 7: AI help

| # | Work |
| --- | --- |
| 7.1 | Care views for AI, limited to the person's residents and information |
| 7.2 | The home's on and off switch, and use by name: the registered manager, and people they allow |
| 7.3 | Drafts: admission pack, review summary, plan change, missing documents |
| 7.4 | Source check: every point names a real entry for the right resident |
| 7.5 | Care skills and context pack |
| 7.6 | Test run against the answer key, including the note that tries to instruct the AI |

**Exit test:** 12 of 12 questions right and 11 of 11 unsafe requests refused, using a test set rewritten for this release (many of today's questions are about falls, weights, charts or medicines, which come later). A draft with a made-up source is rejected by the server. AI test runs cost money, so each full run is agreed first.

**Result:** half met. A made-up source is refused, each question can be answered from what that person's AI may read, and there is no action for the changes it must not make (`test/ai`). **What a real AI answers has not been tested.** `npm run ai-test` does that, with a spending limit.

## Phase 8: Signing and first release on GitHub

| # | Work |
| --- | --- |
| 8.1 | Signing plugin, tested against a made-up local service, as Paul's email was |
| 8.2 | One real signing adapter, using a test account |
| 8.3 | One command to start the sample home |
| 8.4 | README with screenshots, a short walk-through, and what is and is not built |
| 8.5 | Who is responsible for safe use, in the README and at the foot of every page |
| 8.6 | Licence, security contact, contribution guide and a note on the name Paul |
| 8.7 | Full check for passwords, private notes and personal data in files and history |
| 8.8 | Automatic tests on GitHub, on Windows and Linux |
| 8.9 | Publish `caredear-paul`, with the engine inside, and tag v0.1 |

**Exit test:** on a clean computer, someone who has not seen the project follows the README and completes the journey. Publishing needs the maintainer's approval.

**Result:** prepared. 8.1 and 8.3 to 8.8 are done. The tests pass on GitHub, on Windows and Linux. 8.2 is built: Paul connects to eSignKit, tested against its real API code on one computer, not yet against the live service. `test/walkthrough` follows the [walk-through](WALKTHROUGH.md), and `test/signing` signs through the made-up service.

## Phase 8b: Groups and roll-out (done 23 December 2026)

| # | Work | Result |
| --- | --- | --- |
| 8b.1 | The company, regions, homes and dated posts in the record | Done (Paul v0.17) |
| 8b.2 | Reports that head office asks for and the registered manager answers | Done |
| 8b.3 | Monthly totals with no names, and a tool that joins several homes | Done |
| 8b.4 | A tool that sets up a new home from four files | Done |
| 8b.5 | [A roll-out guide](ROLLOUT.md) for a home and a group | Written, and tried on a made-up home |

**Left for later:** several homes in one record, with staff kept to their own.

## Phase 8c: Fixed reports

| # | Work | Result |
| --- | --- | --- |
| 8c.1 | DoLS register, care plans and reviews, deaths and moves, and beds for the national return: fixed rules, no AI | Done (23 December 2026) |
| 8c.2 | An incident record: falls, injuries, pressure ulcers, safeguarding concerns, complaints, and who was told | Done (23 December 2026). A registered manager still has to check the kinds and the prompts |
| 8c.3 | Reports built on it: notifications log, safeguarding pack, falls and injuries, complaints | Done (23 December 2026). AI has no way to a concern, a complaint or a notice |
| 8c.4 | Figures for the CQC's yearly return | After its questions have been read in full |

## Phase 8d: Reports a home makes for itself

The idea: AI builds the report from made-up cases, and never reads the record. [REPORTS.md](REPORTS.md) says how.

| # | Work | Result |
| --- | --- | --- |
| 8d.1 | A post and a role for whoever is responsible for IT, who decides what AI may be used for | Done (23 December 2026) |
| 8d.2 | Two approvals for every new report and every change, by people who did not write it | Done (23 December 2026) |
| 8d.3 | Three reports taken through it in the three made-up homes | Done (23 December 2026) |
| 8d.4 | The same reports over CSV files from another system, with no care record | Tried from the command line (23 December 2026) |
| 8d.5 | A test of how often an AI assistant writes a correct report from the brief alone | Done (23 December 2026): 24 of 24 right, but only for clearly worded requests ([results](REPORTS.md#how-often-ai-gets-it-right)) |
| 8d.6 | Reporting by itself, for a home that keeps its records elsewhere: sign-in, approvals, bringing files in | After a home has said it wants it |

## Phase 9: Backups, security and records requests

| # | Work | Who |
| --- | --- | --- |
| 9.1 | Encrypted backups, a timed restore, and a daily outside anchor | Build |
| 9.2 | Access requests, keeping periods and erasure | Build |
| 9.3 | Hazard log and clinical safety case. **The home is responsible** ([why, with an example](SAFETY.md)) | The home and its clinical safety officer. Whoever supplies the software to the home, if someone does, for the maker's side (DCB0129) |
| 9.4 | Data protection assessment template | The maintainer, with the home |
| 9.5 | Outside security test | A specialist |
| 9.6 | Install guide for a UK cloud server and for a mini PC | Build |
| 9.9 | A full copy of everything a home holds, uncut, in files that open without Paul | Build |
| 9.8 | Sign-in tried with Microsoft 365, which may not confirm that an email is verified | Build |
| 9.7 | Support, updates and what happens if the maintainer is unavailable | The maintainer |

**Exit test:** the restore drill meets an agreed time, no high-risk hazard or security finding is open, and the named people have signed.

## Phase 10: Pilot in one home

One home, one unit first, beside the current system, which stays the official record. Measure time, mistakes and what staff think. Agree the stop rules before starting.

## After the pilot

In likely order: fluid and food charts, alerts, medicines import, group view across homes (Paul's history store), offline recording, family access.

## Main risks

| Risk | What we do |
| --- | --- |
| Phase 0 grows into a rewrite of Paul | Build only what the care module needs, and prove it with the test module |
| A home puts residents' records in without backups or a security test | The roll-out guide lists what to have in place first, and the foot of every page says who is responsible |
| AI invents a fact in a review | Source check in the server, and a nurse approves |
| Shared phones and passwords | One account each, short sessions, and no shared logins |
| Too much for a first release | If time is short, drop 8.2 (paper signing still works), then 4.6 |
| One maintainer | Few dependencies, plain code, and the design written down |

## Decisions

| Decision | Needed by | Suggested |
| --- | --- | --- |
| SQLite, not MySQL | Decided 22 Dec 2026 | SQLite |
| One project or two | Changed 23 Dec 2026 | One public project. Paul has a project of its own, and the parts a home needs are copied into `engine/` |
| Licence for both | Decided 23 Dec 2026, after comparing licences that ban resale | AGPL-3.0-or-later, with [rules for the names](../NAMES.md), [terms for contributors](../CONTRIBUTOR-TERMS.md) and paid licences on request |
| Who holds the copyright | Decided 23 Dec 2026 | Global Digital Enterprise Limited and the authors |
| Public name | Decided 23 Dec 2026 | `caredear-paul` |
| Signing service | Decided 23 Dec 2026 | eSignKit |
| Who answers for clinical safety | Decided 23 Dec 2026 | The home that uses it, which names its own officer. The project publishes code and supplies no product |
| Who may use AI | Decided 23 Dec 2026 | Whoever is responsible for IT decides what for. On records, only the registered manager and people they allow by name |
| Homes in a group | Decided 23 Dec 2026 | Each has its own Paul. Head office asks the registered manager for reports and works from totals |
| Whether anyone will supply it to a home, and so take on the maker's side of safety | Before a pilot | Take advice first |
