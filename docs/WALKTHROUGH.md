# Fifteen-minute walk-through

Everyone here is made up. In Paul's Home it is Saturday 12 December 2026, 15:30. Start with `npm start` and open <http://localhost:8090>. To be someone else, choose **Sign out** and pick another name. Change what you like: `npm start -- --fresh` puts it all back.

## 1. A carer writes a note (2 minutes)

Pick any **carer**. You see only the residents on your own unit.

1. Open a resident and choose **Write a note**. Try it on a phone-sized window.
2. Save it, then choose **Correct this**. The old words stay, with your reason.

There is no way from here to fees or admissions, even by typing the address.

## 2. A nurse does a review (3 minutes)

Pick **Daniel Lewis**, a nurse.

1. Choose **Reviews**. Kenneth Ashworth's is late.
2. Open the review. The notes since the last one are beside the plan in force. Two draft plans are waiting: open each one and approve or withdraw it.
3. Back on the review, write what changed, tick that you have read the notes, and finish it. The next date appears by itself.

## 3. Hyacinth moves in (5 minutes)

Hyacinth Campbell is due on Monday. **Before moving in** on her page lists what is left.

1. **As Daniel Lewis:** choose **Admissions**, then Hyacinth. Two of her first care plans are missing: falls and continence. Write and approve them.
2. **As Jake Okafor, in the office:** open her agreement. It waits for a signature on paper. To pretend it came back, save any PDF in `samples/pauls-home/workspace/clients/hyacinth-campbell_…/agreements`, choose **Check the folder now**, then confirm the scan.
3. **As Fatima Iqbal, the manager:** open the admission. Mark the papers that have arrived, or give a reason to go ahead without them.
4. Move her into room 45. In one step she gets her room, her unit's staff can see her, her agreement starts and her first review is booked.

## 4. An incident (3 minutes)

1. **As a senior on Oak:** open a resident and choose **Report an incident or a worry**. Report a fall.
2. **As Fatima Iqbal:** choose **Incidents**. It is under **Waiting for you to decide**. Say whether it is a safeguarding concern and whether the family was told, then close it.
3. Open incident 10, about Patricia Lowe, and choose **Full timeline**. The senior cannot open that one, even by typing the address.
4. Choose **Reports**, then **Notifications log**.

## If you have an AI assistant

You can skip this: nothing here needs AI. Only the registered manager, Fatima Iqbal, and the people she allows by name can use it. As Fatima, choose **Proposals**, then **Who may use AI**: one nurse, Daniel Lewis, has it for the monthly reviews.

Your own AI account is used, and it may cost you money. As Daniel Lewis, choose **Proposals**, then **Connect your AI assistant**, and follow the steps. Then ask it:

- "Whose monthly care reviews are late?"
- "Draft Harold Bainbridge's monthly review."

The draft waits under **Proposals**, with the notes it came from. Nothing changes until you approve it.

## Look at the copies

Open `samples/pauls-home/workspace/exports`. `office` and `care` hold CSV files that open in Excel. `care/handover` has a sheet for each unit, ready to print.
