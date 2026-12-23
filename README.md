# Caredear Paul

**Admissions and care management for care homes, on a record the home owns.** It runs on your own computer. Inside is Paul, a small general engine, with a care module on top.

![An admission: what is left to do before Hyacinth Campbell can move in](docs/pictures/admission.png)

## Try it

You need [Node.js 22](https://nodejs.org) and Git. There is nothing else to install.

```sh
git clone https://github.com/Paulschiri/caredear-paul
cd caredear-paul
npm start
```

The first start builds **Paul's Home**, a made-up home with 47 residents and a month of notes. It takes about ten seconds. Then open <http://localhost:8090>, pick who to be, and follow the [fifteen-minute walk-through](docs/WALKTHROUGH.md).

## What it does

| | |
| --- | --- |
| **Admissions** | From the first call to moving in: assessment, the nurse's decision, papers, agreement, signing, room |
| **Signing** | On paper, or by email with [eSignKit](docs/SETUP.md#sign-online-with-esignkit), a paid service from the same maker |
| **Daily notes** | Written on a phone. A mistake is corrected with a reason, and both versions stay |
| **Care plans** | One for each area of care, with versions, sign-off and assessments |
| **Monthly reviews** | The month's notes beside the plan, and a reminder when the next one is due |
| **Consents** | Who may decide, and whether anyone has seen the document that says so |
| **Incidents** | Falls, injuries, pressure ulcers, complaints and safeguarding concerns, and who was told. AI never sees a concern or a complaint |
| **Fixed reports** | DoLS register, late reviews, deaths and moves, beds for the monthly national return, and what was reported and to whom |
| **Its own reports** | A home can add a report, written with or without AI. Two other people approve it, and it then runs with no AI ([how](docs/REPORTS.md)) |
| **Groups** | Head office asks a home's manager for a report, and gets monthly totals with no names |
| **Copies** | CSV files for Excel, and a handover sheet for each unit to print |

<img src="docs/pictures/phone.png" width="260" alt="A resident's page on a phone"> <img src="docs/pictures/resident.png" width="560" alt="A resident's page, with allergies at the top and the latest notes">

## What it does not do

Medicines, food and drink charts, alerts, staff rotas, billing, NHS connections, family access and working offline. It makes no backups by itself, and has had no outside security test: a home [arranges both](docs/ROLLOUT.md#step-7-bring-in-the-residents). It gives no clinical advice, sends nothing to the CQC or the council, and does not decide what must be reported to them. It has not been checked in full against the NHS data standard ([what we know](docs/DATA-STANDARD.md)).

## How it works

1. **The home owns the record.** One SQLite file on a computer the home controls. Leaving means copying a file.
2. **Always readable.** CSV and text copies are kept up to date beside it.
3. **Nothing is quietly changed.** Notes and plans are added to, never overwritten, and a chained log shows whether anyone altered the file.
4. **Few moving parts.** Plain JavaScript, no dependencies, no build step.

It works fully without AI, and AI is off in a new home. It takes two people to turn it on: whoever is responsible for IT decides what it may be used for, and the registered manager decides who may use it on records, by name ([how](docs/SETUP.md#ai-is-off-until-two-people-want-it)).

## Read more

- [The design](docs/CARE-DESIGN.md) and [the data](docs/CARE-DATA.md)
- [The build plan](docs/BUILD-PLAN.md): what is done and what comes next
- [What we assumed](docs/ASSUMPTIONS.md): please tell us where we are wrong
- [Rolling out](docs/ROLLOUT.md): step by step, for a new home and for a group of homes
- [Setting up a home](docs/SETUP.md): folders, permissions, encryption, online signing, AI
- [Reports a home makes for itself](docs/REPORTS.md)
- [Clinical safety](docs/SAFETY.md): what the home is responsible for, with made-up examples
- [The sample homes](samples/README.md): Paul's Home, and a made-up group of three (`npm run group`)

## Check it

```sh
npm run check
```

It checks that the [engine](engine/README.md) is as it came, then runs every test. They use no AI and no internet.

## Licence and name

Copyright © 2026 Global Digital Enterprise Limited and the authors ([details](COPYRIGHT)).

**Free to use, change and share,** also for a care home that makes a profit, under AGPL-3.0-or-later ([LICENSE](LICENSE)). If you give a changed version to others, or let them use it over a network, you have to offer them its source code.

**Paid licence and help.** A firm that wants to build this into a product without sharing its source code needs a different licence. Global Digital Enterprise Limited also offers paid help with setting it up and changing it, once it is written down who is responsible for what ([why](docs/SAFETY.md)). For either, write to [support@caredear.co.uk](mailto:support@caredear.co.uk). Never send anything about a real resident.

**The names** are not part of the licence. A version of your own needs a name of its own ([NAMES.md](NAMES.md)).

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md). For a security problem, [SECURITY.md](SECURITY.md).

<sub>Whoever puts this software to use must carefully assess their own requirements and local regulations, and is responsible for its safe use, including clinical safety. It comes as it is, without warranty and without a safety case ([who is responsible](docs/SAFETY.md)).</sub>

Named in memory of Paul, the founder's father, who died in 2026.
