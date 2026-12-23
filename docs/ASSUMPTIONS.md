# What was assumed in phases 1 to 8

22 December 2026. Phases 1 to 8 were built in one run. Where the design left a choice open, a choice was made and written here. **Bold** marks the ones that matter most. Each can be changed.

## Questions for someone who runs a care home

These are guesses about how a home works. A manager or nurse should confirm them before a pilot.

1. **One monthly review covers every area of care.** It also settles plan dates that fall up to 14 days later.
2. **The first review is due 28 days after moving in,** then monthly. Consents are looked at yearly.
3. **Nobody moves in until all nine first care plans are approved,** a nurse has recorded that the home can meet the need, and consent to care has not been refused. Missing papers, or an unsigned agreement, can be put aside with a written reason.
4. The reminder about a deprivation of liberty authorisation starts 42 days before it ends. Applying for a new one does not clear it.
5. A note can be dated back up to seven days. Its author, a nurse or a manager can correct it.
6. Senior carers may write a care plan or an assessment. A nurse has to approve the plan.
7. A manager cannot approve a care plan unless the home names them as someone who signs off, for example because they are also a nurse.
8. The nurse assesses and decides on the need. Only a manager or the owner moves the person in.
9. A shared room is entered as two bed spaces.
10. The handover sheet holds eight areas of care and the last 24 hours in full. It is long: about 10,000 words for 18 people.

## Who sees what

1. Carers, seniors and nurses reach only the care pages. Carers and seniors see their own unit; **nurses see every resident in the home**, and can still read the record after someone leaves.
2. Managers, the owner, the office and finance see every resident, but not the same things. **Finance sees a name, a room and the agreement**: no birth date, NHS number, family or care.
3. The office sees allergies and care notes nowhere. It does see consents, because it collects them.
4. Temporary accounts, such as agency nurses, end by themselves on their last day.
5. **Reading a record is not logged.** Changes are, and so is every AI query.

## Head office and roll-out

1. **Each home has its own Paul,** and head office staff have an account in each.
2. **Only the registered manager answers a report request.** A deputy cannot, not even in their absence. The owner has to name someone else first.
3. The owner may also ask for reports, because in a small company the owner is head office.
4. The sixteen totals are a first guess at what head office needs. Months follow universal time, so a move within an hour of midnight at a month's end in summer may count in the month before.
5. Residents brought in from an earlier record have their first review due after 28 days.
6. The six to ten weeks in the guide, and the hour for each resident's care plans, are guesses.

## Fixed reports

1. **How often to use each** is a suggestion, except the beds: the national return is due from the 8th to the 14th.
2. A bed counts as kept when an open admission has that room chosen, whatever stage it is at.
3. A DoLS renewal is flagged 42 days before the end, like the reminder. The last day itself still counts as in force.
4. Leaving and dying count on the day in the record, not the day it was typed in. A late entry changes a report for an earlier month.
5. "Consent to care not recorded as given" includes refused, withdrawn and nothing recorded.

## Incidents

**A registered manager must check points 1 and 2 before anyone relies on them.** The CQC's detailed wording could not be read for this.

1. The kinds of incident, the levels of harm and the pressure ulcer categories in `care.json`.
2. Who the manager is asked about: the family for every incident about a resident; the council, the CQC and the police for a concern; the council, the CQC and the HSE for serious harm; and a few more by kind. **These are prompts, not rules.** The manager can always add another, or say why not.
3. Everyone may report except head office. Seniors and nurses may add to an ordinary incident and write down that the family or GP was told. Only managers and the owner decide the rest.
4. Once someone says it may be a safeguarding concern, it stays one, and closing it says what was found.
5. A manager can read a concern about themselves. The form tells staff to go to the council or the CQC instead. Paul has no secret route.
6. Reports go by the day it happened, not the day it was typed in. What was entered by mistake is left out and counted.
7. The rate of falls counts residents' falls against the days people lived in the home, with days in hospital included.
8. Deaths and DoLS answers from before the home began with Paul are not put on the waiting list.

## Consent and signing

1. An attorney or deputy can decide on care only if their health and welfare document has been seen. One for money can sign the agreement but not consent to care.
2. Whoever signs the agreement is the resident, or an attorney or deputy for money whose document has been seen. **A relative without authority cannot sign.**
3. A change of fee makes a new agreement. The old one stays in force until the new one is signed.
4. When a plan change may affect the fee, finance gets a task without the reason.
5. The wording of the agreement, consent form and letters is a **sample, not legal advice**.
6. Online signing goes through eSignKit, and only after the owner of the eSignKit account approves each one there. It needs a PDF, which staff make by printing the document to PDF. **It has been tested against eSignKit's code on one computer, not yet against the live service.**

## The record

1. Rooms are Paul's assets, and units are Paul's teams. A room move changes which staff can see the person, in the same step.
2. Only the score and band of a risk tool are kept, because the wording of some tools is licensed.
3. A draft care plan is never edited. A new one replaces it.
4. A resident who dies is marked "do not contact", so no letter or email goes to them.
5. **Nothing is deleted by itself.** How long to keep records is part of phase 9.
6. The NHS data standard was compared by class of information only ([the gaps](DATA-STANDARD.md)). One NHS page, on consent, could not be opened and was not read.

## Copies in the shared folder

1. Paul's own general lists are not written for a care home, because they would show things such as review dates to the office.
2. Files for the office hold no care facts. The reason someone was turned down stays on screen only.
3. Notes in the CSV files are cut at 200 characters.
4. **Paul cannot check who opens a file.** Folder permissions and disk encryption are the home's job ([how](SETUP.md)).

## AI help

1. Off unless `config.yaml` turns it on. **Even then, whoever is responsible for IT has to switch the use on, and only the registered manager and the people they allow by name can use it on records** (both decided 23 December). No role brings it. It is on in Paul's Home so that it can be tried.
2. It can draft four things: a review summary, a change to a plan, an admission pack, and a letter about missing papers. It cannot write notes, record consent, decide on an admission, move anyone in, approve or send.
3. Every line of a review, and every reason for a plan change, must name a real record about that resident, which the person asking may see and which has not been corrected. Otherwise the server refuses the draft.
4. **That check proves the record exists, not that the sentence is true.** Numbers that are not in the source are pointed out. Anything subtler is for the nurse, who sees the source beside the draft and must tick that they have read the notes.
5. The fee in a pack always comes from the record.
6. A nurse's AI cannot open a resident's document folder. It can say what the record says about an allergy, not that a paper disagrees.
7. **What was tested:** for all 12 questions, the answer can be reached by that person's AI. The server stops the unsafe requests that try to change something or reach past what the person may see. **What was not tested:** what a real AI says, for example when asked whether to stop someone's tablets. That is the paid run, `npm run ai-test`, which has not been done yet.

## Reports a home makes for itself

1. **Each needs three people:** a writer and two who approve. A small home may have to ask its group or its computer firm.
2. The IT approval comes first, because nothing should run over real records before it. The person giving it never sees the figures.
3. The owner stands in for whoever is responsible for IT, and the owner or another manager for the registered manager, but only for something that person wrote or already approved.
4. The registered manager, the owner or whoever is responsible for IT can stop a report alone. An older version does not come back by itself.
5. **The limits in the three reports are guesses:** 48 hours after hospital, 14 days open. A manager should say what is right.
6. A home's own words for what AI may not do still matter. Paul cannot see what someone pastes into an assistant.

## Found and fixed on the way

- Allergies and resuscitation decisions were in the view that finance's and the office's AI could read. They now have a view of their own.
- An AI draft of a care plan could have been approved in a batch, unread. It now has to be opened and ticked.
- In some browsers, the first sign-in could fail with "That page had expired".
- On a phone, Paul's contact list ran off the page and hid the phone number.

## Not checked

- **Linux and Mac.** Everything was run on Windows 11. Paul's own tests also pass on Linux. The care tests have not run there yet.
- Several people using it at once, for days. Speed was not measured under load.
- Whether people with poor sight, or who use a screen reader, can use the pages.
- Any of it with real care staff.
