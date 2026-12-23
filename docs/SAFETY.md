# Clinical safety

**This is a worked example with made-up people. It is not a safety case, and nobody qualified has reviewed it.** Do not use Caredear Paul with real residents until phase 9 of the [build plan](BUILD-PLAN.md) is done.

## Who is responsible

In England there are two NHS standards for software used in care. Each needs a named clinical safety officer: a registered clinician, such as a nurse, trained in managing clinical risk.

| Standard | Who it is for | Who names the officer | In Paul's Home (made up) |
| --- | --- | --- | --- |
| DCB0160 | The organisation that uses the software | **The home** | Helen Marsh, registered nurse |
| DCB0129 | Whoever makes the software, or supplies it for real use | **The maker or supplier** | Dr Owen Tate, GP |

- A home cannot cover both by naming its own officer. One person may do both jobs, if both sides agree.
- NHS England has been reviewing both standards. Check the current ones, and how they apply to a care home, before a pilot.
- Whoever puts a changed version of this code into real use should take advice on whether they have become its maker.

## Example hazards for Paul's Home

A real log is longer, and its scores come from the safety officers. These show where the design already helps, and where it does not.

| # | What could go wrong | What the software does | What the home still has to do |
| --- | --- | --- | --- |
| H1 | Someone follows an old care plan | One plan in force for each area. The older ones are marked as replaced | Throw away old handover sheets |
| H2 | A note goes on the wrong resident's record | The name is at the top of each page. A correction keeps both versions | Check the name before saving |
| H3 | An allergy is missed | Shown on the resident's page and the handover sheet | Record it before moving in. Keep the medicines record as the authority |
| H4 | An AI draft says something untrue | Each line must name a real record, and a nurse must approve it | Read the source. The software cannot tell whether a sentence is true |
| H5 | A review is missed | A reminder before it is due, and a list of late ones | Someone looks at the list each week |
| H6 | The system is down on a shift | Handover sheets can be printed | Decide when to print them, and practise |
| H7 | A copy of the file is read by someone who should not | Access by unit and role on screen | Folder permissions and disk encryption ([how](SETUP.md)) |
| H8 | The record is lost | **Nothing yet.** Backups come in phase 9 | Do not use it for real |
