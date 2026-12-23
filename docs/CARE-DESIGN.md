# Caredear Paul: care design v0.3

22 December 2026. This replaces the v0.2 idea that "the folder is the database". Caredear Paul is now **Paul with a care module**: the same database, write path, sign-in, CSV copies and AI rules as the general Paul CRM, plus the few tables only a care home needs.

Status: built for the first release, with made-up residents only. What was assumed on the way is in [ASSUMPTIONS.md](ASSUMPTIONS.md), and what is left in [BUILD-PLAN.md](BUILD-PLAN.md).

## In short

- **One database file is the record.** SQLite, on the home's own server or cloud account, written only by the Paul server.
- **CSV and markdown copies** are generated for people, Excel and the home's AI. They are never the record.
- **Most of it is reused.** Care adds 8 tables. Paul gained general tables for signatures, for who may use AI, and for the company, its homes and report requests.
- **Nothing in the care record is overwritten.** Notes, assessments and care plan versions are added to, never edited.
- **AI is optional, off by default and by name.** Nothing needs it. Whoever is responsible for IT decides what it may be used for. On records, only the registered manager and people they allow can use it, and every draft waits for a person to approve.

## SQLite, not MySQL

The request said MySQL. The general Paul design uses SQLite, and this design follows it.

| | SQLite (as in Paul) | MySQL |
| --- | --- | --- |
| Reuse of Paul's data core | All of it | Little: the write path, triggers, migrations and AI query sandbox are written for SQLite |
| What a home has to run | One file, no database server | A database server to install, patch, secure and back up |
| Load at a 50-bed home | About 900 entries a day in the sample home, a small load | Also fine |
| Leaving | Copy one file | Export and restore |
| Several servers writing at once | No | Yes |

Move to a server database (Postgres or MySQL) only if a provider needs several Paul servers writing to one record. The CSV copies and Paul's planned history store can already feed other databases for reporting.

## What changes from v0.2

| Topic | v0.2 (folder design) | v0.3 (this design) |
| --- | --- | --- |
| The record | JSON files sealed into a journal | SQLite tables |
| Who writes | Each device writes to an inbox; a hub seals | The Paul server only |
| Proof nothing was changed | A hash chain per resident | Paul's audit chain, extended to cover the content of care entries |
| Views | CSV and markdown | The same, from Paul's export worker |
| Screens | An installable web app (PWA) | Paul's server pages, which work in a phone browser |
| Recording offline | Yes | **Not in the first release.** A printed handover sheet covers an outage |
| Storage adapters for Microsoft, Google and Nextcloud | Needed first | Not needed. The CSV folder can sync to any of them |
| AI | Reads files, writes draft files | Paul's MCP tools and proposals |
| Code | TypeScript packages | Plain JavaScript modules, as in Paul, with no build step |

Kept from v0.2: the principles, roles, use cases, care datasets, change rules, the skills list, the hosting idea and the sample home, Paul's Home.

**What we give up:** offline recording, and a record you can open in a text editor. The first can come back later. The CSV and markdown copies cover most of the second.

## What is reused

| Care need | Paul's part | Notes |
| --- | --- | --- |
| Care home | `sites` | A provider's homes are sites in one database, so a group view needs no merging |
| Room | `assets` at the home, kind `room` | The unit is in the room's details |
| Unit (Oak, Willow, Rowan) | `teams` with `team_client_access` | A room move changes which team can see the resident, in the same transaction |
| Resident as a customer | `clients` (kind `person`) and `people` | Clinical facts go in `residents` |
| Family, attorney, neighbour | `people` and `contacts` | One person, one row, even with two relatives in the home |
| GP, council, hospital team | `clients` with relationship `professional` | Linked through `client_relationships` |
| Enquiry to moving in | `work_items`, pipeline `admissions` | Stage history comes free |
| Show-round, review meeting | `appointments` | Clash checks come free |
| Residency agreement and weekly fee | `work_items`, type `agreement` | A fee change creates a task for finance |
| Family call, GP visit | `interactions` | Already append-only, with corrections |
| Review done, power of attorney seen, DoLS authorised | `checks` | Evidence file and expiry date included |
| Review due, authorisation expiring | `obligations` and pack rules | The rules worker creates the reminder |
| Documents | `files` and the client folder | Fingerprinted, with a check for moved or missing files |
| AI drafts | `ai_proposals` | Needs care actions added |
| Who changed what | `audit_log` | Each entry fingerprints the whole record, so the care tables need no fingerprint of their own |
| Marketing and data consent | `consents` | Consent to care is different, so it has its own table |

## What care adds

| Table | Holds | Why Paul's tables do not fit |
| --- | --- | --- |
| `residents` | Date of birth, NHS number, allergies, resuscitation decision, status | Clinical facts need their own rules and access |
| `stays` | Which room, from when, why it ended | One open stay for each resident and room, enforced by the database |
| `resident_authorities` | Next of kin, powers of attorney, deputies, advocates | It is a claim until a check has seen the document |
| `care_consents` | Decision, who made it and on what basis | Follows the Mental Capacity Act, not marketing law |
| `care_entries` | Daily notes now, charts later | Hundreds a day would bury family calls in `interactions` |
| `care_plans` | One plan for each area of care | |
| `care_plan_versions` | Every approved version | The old plan must stay readable |
| `assessments` | Pre-admission assessment and risk scores | `checks` only hold pass, fail or attention |

One general table goes into Paul itself: `signature_requests`. It serves every kind of firm, not only care.

The tables, rules and views are in [module/model.mjs](../module/model.mjs), and [CARE-DATA.md](CARE-DATA.md) is generated from it.

The **care pack** ([module/packs/care.json](../module/packs/care.json)) holds what varies without code: the admission stages, areas of care, documents an admission needs, consent subjects, check kinds, review rules and note types.

## One resident's journey

This journey is the test for the first release, using the made-up resident Hyacinth Campbell.

| Step | Who | What is saved |
| --- | --- | --- |
| 1. Enquiry | Manager | Client, people, admission at `enquiry` |
| 2. Show-round | Manager | Appointment, then an interaction |
| 3. Assessment | Nurse | Resident (prospective), assessment |
| 4. Decision | Nurse and manager | Stage change; the nurse records that the home can meet the need |
| 5. Pack | Office or manager prepares; AI may draft | Proposal, files, list of what is missing |
| 6. Signing | Family | Signature request, signed file, care consents |
| 7. Care plan | Nurse | First version for each area, before the move |
| 8. Moving in | Manager | Stay, status, unit access, agreement, date of the first review |
| 9. Daily care | Carers | Care entries |
| 10. Monthly review | Nurse writes and decides; AI may draft | Proposal, new plan version, review check, next due date |
| 11. Fee change | Manager and finance | Agreement updated, signature request, finance task |

## CSV and markdown copies

Paul's export worker writes these with its existing rules: UTF-8 for Excel, NHS and phone numbers protected, formulas neutralised, and a manifest that marks stale files.

| Folder | Files | Who should have access |
| --- | --- | --- |
| `exports/office/` | `admissions.csv`, `occupancy.csv`, `documents_missing.csv`, `agreements.csv`, `contacts.csv` | Manager, admin, finance |
| `exports/care/` | `residents.csv`, `care_entries_<yyyy-mm>.csv`, `care_plans_current.csv`, `assessments.csv`, `reviews_due.csv`, `family_contacts.csv` | Manager, nurses |
| `exports/care/handover/` | `<unit>.md`, ready to print | Care staff on that unit |
| `clients/<folder>/` | `_profile.md` (no clinical facts), signed documents | Manager, admin |

- **These are copies of health records.** The folders need the right permissions, and the disk needs encryption. A home can switch the care copies off ([how](SETUP.md)).
- **No long text in CSV.** Notes are shortened, with the entry's ID. The full text is on screen and in the handover sheet.
- **Office files hold no clinical facts.** `documents_missing.csv` says that a document is missing, not what it says.

## Who sees what

Paul asks two questions: may this person see this resident, and may their role see this kind of information?

| | Carer | Senior | Nurse | Manager | Office | Finance |
| --- | --- | --- | --- | --- | --- | --- |
| Which residents | Their unit | Their unit | The whole home | All | All | All |
| Their details | Read | Read, write | Read, write | Read, write | Read, no care facts | Name, room |
| Daily notes | Write | Write | Write | Write | No | No |
| Care plans, assessments | Read | Write drafts | Write, approve | Read; approve if named | No | No |
| Admissions | No | No | Assessment, decision | Write, move in | Write | No |
| Consents, authorities | Read | Read | Write | Write | Write | No |
| Incidents | Report, read | Add to | Add to | Decide, close | Report | Report |
| Safeguarding concerns, complaints | Report only | Report only | Report only | Decide, close | Report only | Report only |
| Agreements and fees | No | No | No | Write | Write | Write |

A care plan is approved, and a review finished, only by someone with the `sign_off` right: a nurse, or a person named in `config.yaml`. Their name goes on it. Carers, seniors, nurses and finance reach only the care pages, not the general CRM.

**AI is not in this table, because no role has it.** Whoever is responsible for IT switches a use on, and the registered manager allows people by name.

**Responsible for IT** is a ninth role. It sees how reports and AI are set up, and no resident, figure or incident. Managers see that page too.

**Head office** is an eighth role. It sees no resident, no list of residents and no record: only the reports it asked for and the monthly totals. It can never be allowed to use AI.

## Incidents

Anyone who sees residents can report a fall, an injury, a pressure ulcer, a medicine error, a complaint, a worry about someone's safety or something else that went wrong ([picture](pictures/incident.png)).

| Table | Holds |
| --- | --- |
| `incidents` | What was first reported, which never changes; whether it is a safeguarding concern; how it ended |
| `incident_entries` | What was found or done later, in order. Append-only |
| `care_notices` | Who outside the home was told, when and with what reference, or why they need not be. For incidents, deaths and DoLS answers. Append-only: the last decision counts |

1. **The manager gets one task.** It names a number, not a person or a kind. It closes when everything is decided, and comes back if the matter gets worse.
2. **Is it a safeguarding concern?** A manager answers this for every incident. A yes can never be taken back.
3. **Who was told?** Paul asks about each body on a list in the care pack. It cannot be closed until each has an answer. **Paul does not decide, and sends nothing.**
4. **Closing** asks what was found and what changes.

**Safeguarding concerns and complaints are kept apart.** Only managers and the owner can open them. The person who reported one loses sight of it. They are not in the daily record, the copies in the shared folder, head office's totals or anything AI can read. For other incidents, the daily record says only "Fall. No harm seen. See incident 12."

**AI** can read an ordinary incident about a resident once a manager has said it is not a safeguarding concern, and only for people the registered manager allowed. It cannot write or draft one. **What staff write in a daily note is still a daily note:** if they repeat a worry there, everyone who reads the notes can see it, AI included. The form asks them not to.

**Full timeline** puts one incident in order, word for word: the report, what came later, who was told, and the resident's daily notes for the days chosen. It is there to help a manager write their own account for the council.

## Fixed reports

Eight reports for the home itself, under **Reports** ([picture](pictures/fixed-report.png)). Each is worked out by plain queries from the record, so the same record always gives the same figures. **No AI is used**, and the AI tools cannot open them.

| Report | Shows | Who may open it |
| --- | --- | --- |
| DoLS register | Run out, running out within 42 days, applied for, not authorised, in force, and whether the CQC was told | Owner, manager |
| Care plans and reviews | Late, due soon, first plans missing, drafts, allergies, resuscitation, consent, authority documents | Owner, manager |
| Notifications log | What the CQC and others were told, what need not be told and why, and what waits for a decision | Owner, manager |
| Safeguarding concerns | Each concern, who was told, how it ended | Owner, manager |
| Falls, injuries and pressure ulcers | By unit and time of day, people who fell more than once, serious harm, and falls for every 1,000 days lived here | Owner, manager |
| Complaints | How each ended, how long it took, what changed | Owner, manager |
| Deaths and moves | Who came, left, died or was in hospital, for any dates. The start and the end must add up, or the page says so | Owner, manager |
| Beds for the monthly national return | Beds, occupied, kept, free and out of use, with no names | Owner, manager, office |

- **All or nothing.** Someone who may not see every resident, or every kind of information in a report, does not get it: half a report would look like a whole one. Head office gets none of them.
- Each says when it was made, by whom, and the number of the last change in the record. Each table can be downloaded for Excel.
- Dates follow the home's own clock. Head office's monthly totals follow universal time, so the two can differ for a move within an hour of midnight at a month's end in summer.
- **Not recorded yet:** DoLS conditions except as a note, visiting, staff absence, flu vaccination, and CQC notifications that are not about an incident, a death or DoLS, such as a change of manager.

## Reports a home makes for itself

A home can add its own report. Someone writes it, often with an AI assistant that sees only made-up cases. Then two other people approve it: whoever is responsible for IT, that it is safe to run, and the registered manager, that its figures are right. Every change goes the same way. The table `report_versions` itself refuses anything less. See [REPORTS.md](REPORTS.md).

## A home and its group

**Each home has its own Paul.** The registered manager answers for that home's records, so they stay there. Paul refuses to start with two homes in one record, because access is by unit and the nurses of one home would see the residents of the other.

| In the record | Holds |
| --- | --- |
| `org_units`, `org_unit_parents` | The company, its regions and the home, each with a code that never changes. Where a unit belongs is dated, so a change of region leaves past figures alone |
| `post_holders` | Registered manager, clinical safety officer, nominated individual, regional manager, head of quality, data protection lead, responsible for IT: who, and from when to when |
| `client_units` | Which home looks after each resident, with dates |
| `report_requests` | What head office asked, why, and the manager's answer. The question never changes, and an answer is given once |
| `user_unit_access` | **Not used yet.** What someone may see of a region or home, totals or records, once several homes can share a record |

- **Reports:** head office asks, and only the registered manager answers, declines, or gets help with it.
- **Totals:** `exports/group/home_totals.csv` holds counts by month. `tools/group-totals.mjs` joins the files of several homes for head office's own spreadsheet.
- **To put several homes in one record later:** clinical teams, room lists, tasks, copies and `all_clients` accounts all have to be cut down to the home first. The tables are ready for it.

## AI rules

Paul hides sensitive notes from AI. In care, nearly everything is sensitive, so hiding it all would make AI useless, and showing it all would be wrong.

1. **Off by default.** The home turns it on, after its own data protection assessment and with an AI account the home controls. The sample home has it on.
2. **Two keys.** Whoever is responsible for IT decides what AI may be used for, and it is off until they do. The registered manager decides who. Neither can do the other's part.
3. **By name, not by role.** Only the person on record as registered manager can use it, and only they allow others: one person at a time, with a reason and an end date, to ask or also to draft. Not even the owner has it otherwise.
4. **Separate views** (`v_ai_care_*`), cut down to the residents and information the person asking may see.
5. **Drafts only,** of four kinds: an admission pack, a review summary, a plan change, and a letter about missing papers.
6. **Every point has a source.** Each line of a review names the record it came from. The server refuses a draft that names a record which does not exist, belongs to another resident or has been corrected. It cannot tell whether the sentence is true, so the nurse sees the source beside it.
7. **Recorded text is data.** A note containing instructions to the AI is quoted, not followed. The sample home has one to test this.
8. **Never:** diagnose, give clinical advice, approve a plan, decide on an admission, or send anything.

## Signing

Signing on a phone uses a **plugin**, like email. The home can use any service with an adapter. **Paper always works:** print, sign, scan, and a person confirms it. So the open source version never depends on a paid service.

## Changes needed in Paul

These are general improvements, made in Paul and useful to every kind of firm. **E1 to E5 are done** (Paul v0.15), with a made-up service standing in for the signing one. The "Why" column says how things were before.

| # | Change | Why |
| --- | --- | --- |
| E1 | **Modules.** A module adds its own migrations, model, views, exports, AI actions, screens and pack from another repo | Today these are fixed lists. Migrations must be one unbroken sequence, and packs load only from Paul's own folder |
| E2 | **Content fingerprints in the audit chain** | The audit log records which fields changed, not what they said. The proof shows that changing a note's words directly in the file goes unnoticed today |
| E3 | **AI actions from the module** | `ai_proposals` accepts a fixed list and refuses `draft_care_plan` |
| E4 | **Access by type of information** | See "Who sees what" |
| E5 | **`signature_requests` and a signing plugin** | ED1 |
| E6 | **Backup, restore, erasure and access requests** | Already Paul's phase 9 |

## Repositories

| Folder | Holds |
| --- | --- |
| `engine/` | Paul, the general CRM engine, with the changes above. A copy: it is not changed here |
| Everything else | The care module, care pack, Paul's Home, care documents and safety notes |

A home gets one project, and Paul stays general. `npm run paul` checks that the copy is exact. All of it is AGPL-3.0-or-later.

## Decisions

| # | Decision | Revisit when |
| --- | --- | --- |
| CP1 | SQLite is the record; CSV and markdown are copies | Several servers must write to one record |
| CP2 | Reuse Paul's tables first; add a table only where the rules differ | — |
| CP3 | One home, one record (changed 23 December: it was one record for the whole company). The company and region are held in each home, and codes join the totals | A group needs staff to work across homes in one record |
| CP4 | Care entries, assessments and plan versions are append-only. Redaction blanks the words once and keeps the fingerprint | — |
| CP5 | A review is a check, so Paul's deadline rules work unchanged | Reviews need their own workflow for each area of care |
| CP6 | Online only in the first release | Pilot homes lose Wi-Fi often enough to matter |
| CP7 | No medicines. The home's medicines system stays in charge | A partner and a safety case exist |
| CP8 | Paper signing always works; services are plugins | — |
| CP9 | Two repos, with Paul pinned to a release | Changes always land in both together |
| CP11 | Head office gets totals and answers, never residents' records or AI | The company needs a named route for safeguarding |
| CP12 | Safeguarding concerns and complaints are for managers and the owner only, and never for AI | A home names a safeguarding lead who is not a manager |
| CP10 | The project itself uses made-up residents only. A home that puts it to use arranges its own backups, security test and safety case (changed 23 December) | — |

## Not in the first release

Medicines, staff rota, payroll, HR, training records, fluid and food charts, alerts, NHS connections, family access and offline recording. Charts come next, because `care_entries` already leaves room for them.

## Open questions

1. **Risk tools.** Some scored tools, such as MUST and Waterlow, may have licence conditions. Until checked, store the score and band, not the tool's wording.
2. **NHS data standard.** Compared by class of information in [DATA-STANDARD.md](DATA-STANDARD.md). A field-by-field check is needed before a real home uses it.
3. **How long records are kept.** The periods need checking against the current records management code.

## Proof

`npm test` starts Paul with this module and takes one resident from enquiry to monthly review through the module's own functions, on the real tables ([test/journey.test.mjs](../test/journey.test.mjs)). It also tries every write that must be refused: two people in one room, a damaged NHS number, an attorney's consent when nobody has seen the document, an edited note, and a save over someone else's change. It then changes a note's words straight in the file, and checks that the audit log finds it.
