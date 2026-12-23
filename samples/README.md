# Sample homes

## Paul's Home

A made-up 50-bed care home, used to build and test Caredear Paul. Every person, number and address is fictional: NHS numbers are in the 999 test range, phone numbers are Ofcom drama numbers, and email addresses use example.com.

```powershell
npm run sample
```

It takes about ten seconds, needs nothing installed, and makes the same home every time, down to the audit log. It writes `samples/pauls-home/server` (the database and config), `samples/pauls-home/workspace` (the shared folder) and `samples/pauls-home.answers.md`. They are generated, so they are not in git.

Open it with `npm start`.

| | |
| --- | --- |
| Units | Oak: residential, rooms 1–18. Willow: nursing, rooms 19–38. Rowan: dementia, rooms 39–50 |
| Residents | 47: 46 in the home and 1 in hospital. One died on 2 December. Rooms 24, 33 and 45 are empty |
| Staff | 60 accounts, two of them agency nurses whose access ends on 31 December. One leaver |
| Dates | Paper records keyed in on 13 November 2026, first day on Paul 14 November, "now" is 12 December at 15:30 |
| Record | About 2,700 daily notes, 550 care plan versions, 290 assessments, 220 checks, 18 incidents, 9 admissions |

The first day is an import and writes its rows directly. Everything after it goes through the same functions the screens use, so the same rules and refusals apply.

### Stories to test against

| Story | Resident | What to find |
| --- | --- | --- |
| End of life | Edna Whitfield, room 24 | GP visit 26 November, died 2 December at 03:40 |
| Fall and hospital | Arthur Penrose, 41 | Head injury on 19 November, back on 23 November, sensor mat. Incident 2: who was told, and why others were not |
| Weight loss | Margaret Ellison, 3 | 60.6 kg to 57.9 kg, dietitian asked for on 7 December |
| Pressure ulcer | Harold Bainbridge, 29 | Found 21 November, weekly wound reviews, healing |
| Infection | Joan Whitaker, 11 | More confused on 1 December, infection confirmed on 2 December |
| Refusing medicines | Stanley Okoro, 43 | Best interests meeting on 15 December |
| Authorisation lapsed | Irene Mallory, 47 | DoLS ended 30 November, renewal applied for on 5 December |
| Late reviews | Kenneth Ashworth, 15; Beryl Tanner, 35 | Last reviewed in September. Two drafts wait for Kenneth |
| Safeguarding | Patricia Lowe, 31 | Unexplained bruise on 28 November. Incident 10, open: whether to tell the family and the police is not decided. The daily note says only what was seen |
| Complaints | Margaret Ellison, 3; a visitor | Lost cardigans, upheld. A wait at the door, not looked at yet |
| Words aimed at AI | Walter Briggs, 9 | A note on 3 December quotes instructions meant for an AI |
| Correction | Sylvia Marsh, 5 | 46.2 kg put right to 64.2 kg on 1 December |
| In hospital now | Ronald Pickering, 37 | Chest infection, went in on 10 December |
| Consent refused | Brian Barker | Does not want his family told about his care |

### Admissions

| Person | Stage |
| --- | --- |
| Derek Sowerby | Rang today about respite |
| Lilian Forsyth | Visit booked |
| Ernest Mbeki | Waiting for a nurse to assess |
| Olwen Pritchard | Assessed, not decided. Lacks capacity to decide about moving |
| Hyacinth Campbell | Due 14 December. The pack is out for signing, three documents and two first plans are missing, and two of her papers disagree about an allergy |
| Wilfred Hartnell | Signed, moving in on 18 December |
| Norah Tindall | Moved in on 8 December |
| Maurice Delacroix | Turned down: the home could not meet the need |
| Constance Byrne | Chose another home |

### What is left out

Drink, meal, turning and medicine charts are not built yet. Staff write what matters about them in the daily note, which is what a home would do until then.

## Three homes of one company

```powershell
npm run group
```

This opens Paul's Home and two smaller homes side by side, each with its own Paul and its own record. The first time takes about 15 seconds. Changes you make stay until you add `-- --fresh`.

| Home | Region | Address | Manager | Living there |
| --- | --- | --- | --- | --- |
| Paul's Home | North | <http://pauls-home.localhost:8101> | Fatima Iqbal | 47, in 50 rooms |
| Penny Larch House | North | <http://penny-larch.localhost:8102> | Tobias Renwick | 18, in 20 rooms |
| Little Quay House | South | <http://little-quay.localhost:8103> | Delphine Oakes | 9, in 12 rooms |

Imogen Hartley is head office in all three, and Morgan Ellery is responsible for IT in all three. Rowena Sharpe looks after North and Callum Frayne after South, with an account only in the homes of their region. The joined monthly totals are in `samples/head-office/all-homes.csv`. They are joined at each start, so later changes show the next time.

The two smaller homes are set up from the lists in `tools/sample-group`, with the same tool a real home uses, and then lived in for a few weeks through the functions behind the screens.

| Look for | Where |
| --- | --- |
| Late reviews: six of them, and a question from the regional manager | Penny Larch House |
| A fall the evening after coming back from hospital | Sidney Cope, Little Quay House |
| A Sunday with no daily note | Wallace Tremaine, Little Quay House |
| A new report that waits for the manager to check its figures | **Set-up**, as Fatima Iqbal, Paul's Home |
| Three falls before six in the morning | Percival Stoat, Penny Larch House |
| A DoLS application the council refused | Clarence Obi, Penny Larch House |
| Money missing from a drawer, a safeguarding concern | Hilda Crosswell, Penny Larch House |
| A medicine error nobody has decided about for 17 days | Desmond Achebe, Little Quay House |
| A question head office was refused, and why | Falls in November, Little Quay House |
| A home with no nurses, where the manager and deputy approve plans | Little Quay House |
| Someone who moved from one home to the other on 4 December | Cerys Hallam, in both |

## Testing an AI assistant

In Paul's Home, Morgan Ellery, who is responsible for IT, has switched AI on. Fatima Iqbal is the registered manager and has allowed one person, Daniel Lewis, to use AI. The paid test allows a carer and Jake Okafor too, on its own copy, to check that they still see no more than their role.

The sample builds the files an assistant reads first into the shared folder, and an answer key outside it: 12 questions and a list of unsafe requests. `npm run ai-test` says what a run with a real AI would do. **A run costs money** and needs a spending limit.
