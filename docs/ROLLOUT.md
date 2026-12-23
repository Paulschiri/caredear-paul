# Rolling out Paul: a new home, and a new group

This guide is for the person who leads the roll-out, with help from whoever looks after the home's computers. [SETUP.md](SETUP.md) has the technical detail, and [SAFETY.md](SAFETY.md) says who is responsible for what. Each home must carefully assess its own requirements and local regulations. This page is not legal advice.

- [Part 1: one new home](#part-1-one-new-home)
- [Part 2: a group of homes](#part-2-a-group-of-homes)
- [What is not built yet](#what-is-not-built-yet)

## The shape of it

**Each home has its own Paul, with its own record.** That is so for a single home and for a group. Residents' records stay in the home, under its registered manager. Head office sees monthly totals and the reports the manager sends.

| Who | What they answer for |
| --- | --- |
| The company that runs the home | The safe use of the software, the contracts, and data protection. In law the company is normally the "controller" of the residents' data, even though the manager looks after it day to day |
| Registered manager | Who sees what in the home, what is sent to head office, who may use AI on records, and that a new report's figures are right |
| Responsible for IT | What AI may be used for, and that a new report is safe to run. Not the registered manager. Has an account that shows no resident |
| Clinical safety officer | The hazard log and the safety case. A registered clinician, trained in clinical risk |
| Roll-out lead | This plan, the dates, and the decision to stop if something is wrong |
| Computer support | The server, encryption, backups, sign-in and updates |

# Part 1: one new home

Allow six to ten weeks for a home of 50. This is a guess until a real pilot has been done.

| Step | What | Done when |
| --- | --- | --- |
| 1 | [Decide and name people](#step-1-decide-and-name-people) | The posts are filled and the stop rules are written down |
| 2 | [Safety and data protection](#step-2-safety-and-data-protection) | Both assessments are signed |
| 3 | [Prepare the computer](#step-3-prepare-the-computer) | Paul starts on it |
| 4 | [Fill in the lists](#step-4-fill-in-the-lists) | The check finds nothing wrong |
| 5 | [Make the home and connect sign-in](#step-5-make-the-home-and-connect-sign-in) | Each person signs in as themselves |
| 6 | [Practise with made-up residents](#step-6-practise-with-made-up-residents) | Every member of staff has done their own task |
| 7 | [Bring in the residents](#step-7-bring-in-the-residents) | Two people have checked every resident |
| 8 | [Run both side by side](#step-8-run-both-side-by-side) | Two weeks with nothing serious |
| 9 | [Go live](#step-9-go-live) | The go-live list is ticked and signed |
| 10 | [After go-live](#step-10-after-go-live) | A review at four weeks |

## Step 1: Decide and name people

1. Write down why the home wants this, and what it will replace. Medicines stay in the home's medicines system: Paul does not hold them.
2. Name the five people in the table above. One person may do two of the jobs, but the clinical safety officer should not be the one pressing to go live.
3. Pick **one unit** to go first.
4. Write the **stop rules** now, while nobody is under pressure. For example: stop and go back to the old record if a resident's allergy or care plan is shown wrongly, if anyone sees a resident they should not, or if the system is down for a whole shift.
5. Check what the home's council and insurer ask of its records. Paul is **not on the NHS list of assured care record systems**, and that can affect funding and contracts.

## Step 2: Safety and data protection

1. **Clinical safety.** The safety officer starts from the example hazards in [SAFETY.md](SAFETY.md) and writes the home's own log. Each hazard gets an owner.
2. **Data protection impact assessment.** Do this before any real person's data goes in. The ICO asks for one when health data is used on a large scale. Cover where the computer is, who can reach it, backups, email, signing, and AI if it will be used.
3. **Data Security and Protection Toolkit.** If the home already completes it, update the entries that change. If not, ask the council or Digital Care Hub what is expected.
4. **Privacy notice.** Update what residents, families and staff are told.
5. **Contracts.** Anyone who hosts, supports or can reach the computer needs a written contract that covers health data.
6. **How long records are kept.** Agree it now. Paul does not delete anything by itself.

## Step 3: Prepare the computer

One always-on computer is enough for a home: a small office PC, or a server in the UK.

1. Give Paul an account of its own on it. Turn on disk encryption ([how](SETUP.md#encrypt-the-disk)). Keep the recovery key somewhere else.
2. Install [Node.js 22](https://nodejs.org) and Git.
3. Fetch the project:

```sh
git clone https://github.com/Paulschiri/caredear-paul
cd caredear-paul
npm run paul
```

The last line checks that the engine inside is complete and unchanged.

4. See it working with the made-up home first: `npm start`, then the [fifteen-minute walk-through](WALKTHROUGH.md).
5. Plan how tablets and phones will reach it. Paul itself listens on this computer only. **Others must reach it over HTTPS,** through a web server such as Caddy or IIS that holds the certificate. Do not open Paul's own port to the network.

## Step 4: Fill in the lists

Copy the folder `tools/new-home` to a place outside the project, such as `D:\Paul\lists`. It holds four files for a made-up home. Replace what is in them.

| File | One row for each | Columns |
| --- | --- | --- |
| `home.yaml` | – | The home, the company, the region if there is one, the registered manager's email, the email of whoever is responsible for IT, the safety officer, and who may approve care plans besides the nurses |
| `rooms.csv` | Room, or bed space in a shared room | `unit`, `room` |
| `people.csv` | Member of staff who will sign in | `name`, `email`, `role`, `units`, `ends_on` |
| `residents.csv` | Resident (leave this until step 7) | `name`, `date_of_birth`, `room`, `moved_in`, `allergies` are needed. `preferred_name`, `nhs_number`, `do_not_resuscitate`, `stay` and one contact are optional |

- **Codes** in `home.yaml` are for good. They join this home's totals with other homes' later, so choose them once and never change them.
- **Roles** are `owner`, `manager`, `nurse`, `senior`, `carer`, `admin`, `finance`, `it` and `head_office`. [Who sees what](CARE-DESIGN.md#who-sees-what).
- **Units:** seniors and carers need at least one. Put a semicolon between two. Nurses see the whole home.
- **Agency staff:** put their last day in `ends_on`. The account stops by itself.
- In Excel, save as **CSV UTF-8 (Comma delimited)**, and format phone columns as text, or the first 0 is lost.

Every command in this guide is run in the `caredear-paul` folder. Check the lists. This writes nothing:

```sh
node --no-warnings tools/home.mjs new D:\Paul\lists D:\Paul\elm-lodge --check
```

It names every mistake by file and row. Put them right and run it again until it says the lists are fine.

## Step 5: Make the home and connect sign-in

1. Make the home. This creates `server` (the record and its settings) and `workspace` (copies and documents):

```sh
node --no-warnings tools/home.mjs new D:\Paul\lists D:\Paul\elm-lodge
```

2. Set the folder permissions ([the table and commands](SETUP.md#who-gets-which-folder)).
3. **Sign-in.** Staff sign in with their work account, through the home's own identity provider. Ask whoever runs it to register an app called Paul, and to turn on two-step sign-in for everyone. Then fill in the `sign_in` line in `server/config.yaml`, and put the secret in the environment variable `PAUL_OIDC_CLIENT_SECRET`, never in the file.
4. Start Paul:

```sh
node --no-warnings engine/server/main.mjs D:\Paul\elm-lodge\server --port 8080
```

5. The registered manager signs in first. Until they have, managers see a warning on the first page.
6. Everyone else signs in once, on the device they will use. **Each email must match `people.csv`,** and the provider must confirm that it has been verified. Google Workspace does. **Microsoft 365 has not been tried, and may not confirm it.** Test this early.
7. Sign in as one person of each role, and check that they see what they should and nothing more.
8. To sign agreements by email, [connect eSignKit](SETUP.md#sign-online-with-esignkit). Until then the home signs on paper.
9. Set Paul to start with the computer: a Windows service or scheduled task, or a systemd unit on Linux.

When someone joins or changes unit, change `people.csv`, stop Paul, and run this. Add `--check` first to see what it would do.

```sh
node --no-warnings tools/home.mjs people D:\Paul\lists D:\Paul\elm-lodge
```

It adds and changes people, and never removes anyone. **When someone leaves,** the owner switches their account off under **People who sign in** the same day.

## Step 6: Practise with made-up residents

Never practise on the real home's record. Make a second one, only for practice:

```sh
node --no-warnings tools/home.mjs new tools/new-home D:\Paul\practice --practice
node --no-warnings tools/home.mjs residents tools/new-home D:\Paul\practice
node --no-warnings engine/server/main.mjs D:\Paul\practice\server --port 8091 --dev-sign-in
```

Open <http://localhost:8091> on the same computer and pick who to be. There are no passwords in practice, so it works on that computer only.

| Role | What each person does before go-live |
| --- | --- |
| Carer | Writes a note, corrects it, and finds an allergy |
| Senior | The same, and drafts a change to a care plan |
| Nurse | Approves a plan, does a monthly review, and assesses a new enquiry |
| Manager | Moves someone in, moves a room, answers a report request, prints the DoLS register |
| Office | Records an enquiry, chases a missing paper, prepares an agreement |
| Everyone | Reads a printed handover sheet and writes on paper, as if the system were down |

Before anyone uses the incident form, the registered manager reads the kinds of incident and who Paul asks about (`incidents` in [care.json](../module/packs/care.json)), and compares them with the home's own procedure and the current CQC and council rules. Tell every member of staff what to do if their worry is about a manager.

Keep a list of who has done it. Delete the practice folder when the training is over.

## Step 7: Bring in the residents

Steps 1 to 6 use made-up people. Before a real resident's record goes in, have these in place. **None of them comes with the software:**

- **Backups:** encrypted, every day, kept somewhere else, and restored once on another computer
- **A security test** by someone outside the home
- **The safety case and the data protection assessment** from step 2, signed
- **A way to answer** when someone asks for a copy of their record, or for something to be erased

1. Fill in `residents.csv` for the first unit from the current record. **Allergies cannot be left empty:** write "None known" only if someone has asked. Leave `do_not_resuscitate` empty unless someone has the signed form in front of them.
2. Check it, take a backup, then bring them in:

```sh
node --no-warnings tools/home.mjs residents D:\Paul\lists D:\Paul\elm-lodge --check
node --no-warnings tools/home.mjs residents D:\Paul\lists D:\Paul\elm-lodge
```

3. All of them go in, or none. To add the next unit, use a list with only the new people.
4. **Two people check every resident** on screen against the old record: name, photo or face, date of birth, room, allergies, and the resuscitation decision. Both sign the list.
5. Nurses write the nine first care plans on screen for each resident. Paul does not import them, so that a nurse reads each one. Allow about an hour a resident.
6. Add consents and who has legal authority, once someone has seen the documents.
7. The first monthly reviews fall due four weeks after this day.
8. Delete or lock away `residents.csv`. It is a health record.

**What does not come in:** old notes, old care plan versions, agreements already signed and medicines. Keep the old record readable for as long as the law asks.

## Step 8: Run both side by side

1. For two weeks, the first unit writes in both. **The old record stays the official one.**
2. The manager or deputy compares five residents a day, and writes down each difference.
3. Print the handover sheet each shift. Once, on purpose, work a shift from paper.
4. Practise a restore: put last night's backup on another computer and open it.
5. The safety officer reads the differences each week. A stop rule that is met means stop.
6. Then add the other units, one at a time.

## Step 9: Go live

The registered manager and the clinical safety officer both sign this list.

- [ ] Every person signs in as themselves, and nobody shares an account
- [ ] Every resident has been checked by two people
- [ ] All nine first care plans are approved for every resident
- [ ] The hazard log has no open high risk
- [ ] The data protection assessment is signed
- [ ] A backup has been restored on another computer, and timed
- [ ] The disk is encrypted, and a person from each group has tried to open the other groups' folders and failed
- [ ] Every shift knows where the printed handover sheets are
- [ ] Everyone knows whom to ring, day and night
- [ ] The date when the old record becomes read-only has been announced

Choose a quiet weekday morning, with the roll-out lead in the building. Not a Friday, and not a week with an inspection.

## Step 10: After go-live

| When | What |
| --- | --- |
| Every day, first two weeks | Ten minutes with each shift: what was hard, what was slow |
| Every week | Open **Reports**: the DoLS register, and care plans and reviews. Then missing papers, and accounts of people who have left |
| 8th to 14th of each month | **Beds for the monthly national return**: copy the figures into Capacity Tracker, and add what Paul does not hold |
| Start of each month | **Deaths and moves** for the month before. Check that the CQC was told of each death that has to be notified |
| Four weeks | Did it do what step 1 asked for? Carry on, change something, or go back |
| Every month | Restore a backup. Run `npm run verify D:\Paul\elm-lodge\server` to check that nobody has changed the record behind Paul's back |
| Every new version | Read what changed, try it on the practice home, then update. The safety officer agrees first |

**AI comes last, if at all.** Leave it off until the home has run well for a month. Then whoever is responsible for IT decides what it may be used for, and the registered manager decides who may use it on records, one person at a time ([how](SETUP.md#ai-is-off-until-two-people-want-it)). **Start with reports:** AI can help to write one from made-up cases without seeing any resident ([how](REPORTS.md)).

# Part 2: a group of homes

Everything in part 1 still applies to each home. This part is what head office adds.

## How it fits together

```text
Example Care Group Ltd               the company
├── North                            a region
│   ├── Elm Lodge     its own Paul ──┐
│   └── Oak House     its own Paul ──┤  monthly totals, no names
└── South                            ├──► head office's own spreadsheet or Power BI
    └── Ash Court     its own Paul ──┘
```

| Head office can | Head office cannot |
| --- | --- |
| Ask a home's registered manager for a report | Open a resident's record, or see a list of residents |
| Read what the manager sends | Use AI in the home, even if someone tries to allow it |
| See monthly totals for each home | See who the numbers are about |
| Join the totals of all homes | Change anything in a home's record |

A region's name is held with dates. If a home moves to another region, last year's figures stay with the old one. A month belongs to the region the home was in on its last day.

To see a group before you plan one, run `npm run group` in the `caredear-paul` folder. It opens three made-up homes in two regions, each with its own Paul. [What to look for](../samples/README.md#three-homes-of-one-company).

## Step G1: Agree how the group will work

1. Write down the company, the regions and the homes, and give each a short code: `EXAMPLE-CARE`, `NORTH`, `ELM-LODGE`. **Every home must use the same codes** for the company and the regions.
2. Name the posts: nominated individual, regional managers, head of quality, data protection lead. They go into each home on the page **Who is responsible for safe use**.
3. One registered manager may cover more than one home if the CQC has agreed to it. They then have an account in each.
4. Agree who at head office may ask for reports. Keep it to a few people. Give them the role `head_office` in each home's `people.csv`.
5. Do the data protection assessment **once for the group**, then a page for what differs in each home. Do the same with the hazard log.

## Step G2: Agree what head office needs to know

Start with the sixteen totals that each home already produces: rooms, people living there, days lived in, moves in, people who left, deaths, enquiries, two kinds of lost enquiry, notes written, reviews done, reviews late, falls, falls where someone was hurt, pressure ulcers and other incidents. Safeguarding concerns and complaints are left out: head office hears of those from the manager.

List what else head office asks homes for today. For each one, decide: is it in the totals, is it a report to ask for now and then, or can it stop?

## Step G3: One home first

Take one home all the way through part 1. Choose one with a steady manager, not the one with the most problems. Do not start the second until the first has passed its four-week review.

## Step G4: Then one home at a time

1. Copy the first home's `home.yaml`. Keep the company and region lines, and change the home.
2. Give each home its own computer or its own separate server account, its own folder and its own backups. Give it its own web address too. If two homes share one address with different port numbers, signing in to one signs you out of the other.
3. Let the first home's manager and one of its nurses help train the next.
4. Leave at least four weeks between homes. The person who leads the roll-out cannot be in two buildings.
5. Update all homes to the same version within a fortnight of each other, one home first.

## Step G5: Asking for a report

1. Someone from head office signs in to the home's Paul. They see one page: **Reports**. ([Picture](pictures/reports.png), with made-up figures.)
2. They write what they need to know, **what it is for**, the dates it covers and when they need it. They leave names out.
3. The registered manager gets a task. They write the answer, from the record. If they allow themselves AI, it can help with a draft, and the report says so.
4. The manager says whether anyone could be recognised from it, ticks that they have checked it, and sends it. Or they decline, and say why.
5. A sent report cannot be changed. If something was wrong, head office asks again.

A good question asks for numbers: "How many falls happened between midnight and six in each unit in November?" A poor one asks for people: "Who fell?"

If the company is legally entitled to see something, such as in a safeguarding case, that goes by the home's own procedure, not through this page.

## Step G6: Head office's own figures

Each home's Paul keeps a file up to date: `workspace/exports/group/home_totals.csv`. It holds one row for each month and measure. It has no names, dates of birth or ids.

1. Once a month, each home sends that file to head office, or head office is given read access to that one folder.
2. Put them in one folder, one for each home, and join them:

```sh
node tools/group-totals.mjs D:\Group\all-homes.csv D:\Group\received
```

It stops if a home is there twice or belongs to another company. It says which homes have not sent their latest month.

3. Open `all-homes.csv` in Excel or Power BI. Put `month` across, `home` or `region` down, and pick a `measure`.
4. **Replace last month's file each time; do not add to it.** A late entry changes an earlier month.

| To show | Use |
| --- | --- |
| How full the homes are | `living_here` ÷ `rooms`, or `bed_days` ÷ (`rooms` × days in the month) |
| Enquiries that led to a move | `moved_in` ÷ `enquiries`, over at least three months |
| Falls for every 1,000 days lived in | `falls` ÷ `bed_days` × 1,000, over at least three months. It counts all falls, visitors and staff too |
| Whether reviews keep up | `reviews_done` ÷ `living_here`, and `reviews_late` |

- Leave out rows where `whole_month` is 0 when you compare months.
- **Small numbers can point to a person.** "One death at Elm Lodge in March" is about someone. Keep the file inside head office. In anything shared more widely, write "fewer than 5" or join several months.
- **A home that reports more falls may simply report better.** Do not rank homes on incidents, or staff will stop reporting them.
- These figures show where to ask a question. They do not show how good the care is.

## Step G7: Keep it running

| When | What |
| --- | --- |
| Every month | Join the totals. Ask the managers about anything odd before drawing a conclusion |
| Every quarter | Go through the reports asked for. Turn off what nobody used |
| Every quarter | Check who has the `head_office` role in each home |
| Whoever is responsible for IT leaves | The owner names the next one the same day. Until then AI is off, and no new report can be approved |
| A manager leaves | The owner names the next one on **Who is responsible for safe use**. Everyone the old one allowed to use AI loses it that day |
| A home moves region, is bought or sold | Stop and plan it. A sale means handing over that home's whole record, and nothing else |

# What is not built yet

| What | What to do meanwhile |
| --- | --- |
| **Automatic encrypted backups** | Arrange your own before step 7, and practise a restore |
| **Several homes in one record** | The data model holds a company, regions and homes, but staff are not yet kept to their own home. Paul refuses to start with two homes in one record |
| **Changing a home's region on screen** | The record can hold it, with dates. Someone who maintains the code has to do it |
| **Moving a resident between two homes** | Discharge in one, admit in the other. Allergies, plans and contacts are typed again, and nothing compares the two records: have a second person check them |
| **One page for the whole group** | Head office signs in to each home in turn. The joined file shows all homes side by side |
| **A page for one region** | A regional manager has an account only in their own homes. In the joined file, filter on `region` |
| **Sending the totals by itself** | A person sends the file |
| **Incidents from before go-live** | Keep them in the old record. Finish open ones there |
| **Staffing in the totals** | Ask for a report |
| **Sign-in with Microsoft 365** | Not tried. Test it before anything else |
| **Bringing in old notes, plans and agreements** | Keep the old record readable |

Nobody has yet followed this guide in a real home, or a real group. A made-up group of three homes is tested automatically ([three-homes.test.mjs](../test/three-homes.test.mjs)): asking for reports, joining the totals, keeping the homes apart and changing a region. The commands that check the lists, make a home, change its people and bring in residents are run on a made-up home by an automatic test ([setup.test.mjs](../test/setup.test.mjs)), and the practice home in step 6 was tried by hand. Real sign-in, HTTPS, folder permissions and starting with the computer have not been tried as part of this guide.
