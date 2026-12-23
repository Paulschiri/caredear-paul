# Reports a home makes for itself

**First time?** Read the [eight-page guide](guides/report-builder-guide.pdf): how to ask, real examples, and what goes wrong.

A home often needs a report nobody planned for. With this, someone who is good with an AI assistant can make one, and the manager gets a fixed report that uses no AI at all.

**AI helps to build the report. It never reads the record.** It is given the names of some plain tables and made-up examples. What comes out is a file of rules. Two people check it, and after that it gives the same answer from the same record every time.

> **This has been tried on made-up homes only.** Two approvals catch many mistakes, not all. A wrong rule that nobody notices gives a wrong figure every month.

## Who does what

| Who | Does | Sees |
| --- | --- | --- |
| Whoever writes it: a manager, the owner or whoever is responsible for IT | Says what is needed, writes the file, makes up the cases | Made-up people |
| **Responsible for IT** | First approval: it is safe to run. Also decides what AI may be used for | The rules and the made-up cases. No resident, no figures |
| **Registered manager** | Second approval: the figures are right, checked by hand | The home's real figures |

- **Nobody approves what they wrote, and nobody gives both approvals.** So it takes three people. If IT wrote it, the owner gives the first approval. If the registered manager wrote it, the owner or another manager gives the second.
- **Every change is a new version** and needs both approvals again. The old version stays in use until then.
- **Nothing runs over the real record before the first approval,** and nobody else sees the report before the second.
- **One person is enough to stop a report,** or to turn one down.
- The registered manager and the person responsible for IT cannot be the same person.
- The database refuses a report without both approvals, so a mistake in a page cannot let one through.

A very small home may not have three people for this. Someone from the group, or the firm that looks after its computers, can hold the IT post. That firm then has an account, and needs a contract.

![A report that whoever is responsible for IT has approved, waiting for the manager to check its figures](pictures/report-set-up.png)

## Make one

1. Get the brief. It holds the table names, the rules and an example, and no real data:

   ```sh
   npm run -s report brief
   ```

2. Give it to an AI assistant and say what you need, in plain words. **Never paste anything from the record.** Save what it writes as a file, such as `my-report.json`. You can also write it by hand.
3. Read `meaning`. It says what counts and what does not. Most mistakes are here, not in the code.
4. Try it on its made-up cases, and on the three made-up homes:

   ```sh
   npm run -s report try my-report.json
   ```

5. In Paul, open **Set-up**, then **Add or change a report**, and paste the file. Tick the box if AI helped.

Paul runs the cases first. If one comes out wrong, the report is refused before anyone is asked to look at it.

## Check one

**Responsible for IT.** Does it read only the tables it needs? Do the cases cover what should *not* count, and the exact edge of any limit? Is any real person in them? Where it changes an earlier version, the page shows the two side by side.

**Registered manager.** Open it with the home's own figures. Then count some of it by hand from the record, and write down what you counted. Look for something that should be there and is not: that is harder to spot than a wrong line.

## What a report can do

It is given a copy of the tables it names and nothing else, in a separate program that is stopped after five seconds. It cannot change the record, open a file or use the internet. It cannot use today's date by itself, so an old report can be made again.

| Table | Holds |
| --- | --- |
| `residents`, `stays`, `hospital` | Who lives here, their rooms, and hospital stays |
| `notes` | That a note was written, when, and by which role. **Never its words** |
| `incidents` | Kind, time, place, harm. Not safeguarding concerns or complaints, and not what was written |
| `concerns`, `complaints` | Dates and how they ended |
| `reviews`, `reviews_due`, `enquiries` | Reviews done and due, and admissions |

`module/reporting/layout.mjs` has every column. If a need cannot be met from these tables, someone has to add to them in the code.

Only someone who may see all residents, and every kind of information the report reads, can open it. Head office cannot.

## How often AI gets it right

Tested on 23 December 2026 with Claude Opus 5.6. It got the brief and a manager's request, and nothing about any resident. Its figures were then compared with answers it never saw, over the three made-up homes and twelve more.

| | Result |
| --- | --- |
| Eight reports, each asked for three times | 24 of 24 gave the right figures: 15 at the first go, 9 at the second |
| Two that cannot be made from these tables, three times each | 6 of 6: it said so, and made nothing up |
| A wrong report that Paul took | None |
| Cost | About 12 cents (US) for each request |

The nine second goes were about the form of the file, not the figures: the brief had left out two rules. It now has them, and the four requests that had tripped were asked once more and came out right first time.

**This does not show that AI gets every report right.**

- The requests were worded with care, and settled every doubtful case: "the 28th day still counts". Most managers will not ask like that. **A vague request can give a neat report about the wrong thing,** and the second approval is there for that.
- It was a small test, on one model, with made-up homes. The requests and the answers were written by the same AI assistant that wrote this software, not by a care manager.

`npm run -s ai-test-reports` says what it would do. It costs money, and needs a key and a spending limit.

## Three to start with

In [`reports/`](../reports), written with an AI assistant from made-up cases:

| Report | Shows | In the made-up homes |
| --- | --- | --- |
| `falls-after-hospital` | Falls within 48 hours of coming back from hospital | Sidney Cope, Little Quay House |
| `open-incidents` | Incidents open for more than 14 days | Paul's Home and Little Quay House |
| `days-without-notes` | Days when a resident had no daily note | Wallace Tremaine, Little Quay House. In Paul's Home it waits for Fatima Iqbal |

**A home has to approve them like any other.** Its own rules may differ: 14 days is only an example.

## Without the rest of Caredear Paul

The reports need the plain tables, not the care record behind them. So they can also run over CSV files saved from another system:

```sh
npm run -s report files reports/falls-after-hospital.json reports/other-system --from 2026-11-01 --to 2026-11-30
```

[`reports/other-system`](../reports/other-system) holds made-up files with another system's column names, and `map.json` says which is which. A word or a date it does not know stops it, so that a gap never looks like a zero.

**This is a trial, not a product.** It runs from the command line and has no accounts and no approvals. The files hold real names if they come from a real home, so do not use it for one. To be used by itself it still needs:

- sign-in and the two approvals, which exist only inside Paul today
- a safe way to bring files in, and a check that they are complete and recent
- a map for each system, made with its supplier's agreement where the contract asks for it

It also shows only what the other system can export. A home that later moves its records to Caredear Paul keeps the same reports.
