# Clinical safety

**The home that puts this software to use is responsible for its safe use.** That is so whether it sets it up itself or pays someone to. In law that is the company that runs the home, the registered provider. In a group, one company may answer for several homes, and each home still names its own two people.

Caredear Paul is open source code, published as it is and without warranty ([LICENSE](../LICENSE)). The people who publish it do not run it in any home, check how it is set up, or watch over it. They have not approved it for care, and **no safety case comes with it**. It gives no clinical advice.

Whoever puts it to use must carefully assess their own requirements and local regulations. Automatic backups and an outside security test do not come with it, so the home arranges both.

## What the home takes on

Before a real resident goes in, the home:

1. **Names its registered manager and its clinical safety officer** when it is set up ([how](ROLLOUT.md)). The officer is a registered clinician, such as a nurse, trained in managing clinical risk. Everyone who signs in can see both names under **Who is responsible for safe use**, and managers see a warning until both are there.
2. **Decides whether the software is fit** for its residents, and writes its own hazard log and safety case. The table below is a start, not an answer.
3. **Sets it up safely:** accounts, folder permissions, encryption, backups ([how](SETUP.md)).
4. **Trains its staff,** and practises what to do when the system is down.
5. **Does its own data protection assessment,** and decides who, if anyone, may use AI.
6. **Checks each new version,** and any change it makes, before using it.

## The NHS standards

In England there are two standards for the clinical safety of health software. Each asks for a named clinical safety officer.

| Standard | Who it is for | Here |
| --- | --- | --- |
| DCB0160 | The organisation that uses the software | The home |
| DCB0129 | Whoever makes the software, or supplies it for real use | Nobody has done this work. If a home or its commissioner needs it, whoever supplies the software to that home has to arrange it |

- **Someone who installs, changes, hosts or supports this for a home may count as its supplier,** whatever this page says. They should take advice, and agree in writing with the home who does what.
- NHS England has been reviewing both standards. Check the current ones, and how they apply to a care home, before a pilot.
- This page explains how the project works. It is not legal advice.

## Example hazards for Paul's Home

Paul's Home and its safety officer, Helen Marsh, are made up. **Nobody qualified has reviewed this table.** A real log is longer, and its scores come from the home's safety officer. These show where the design already helps, and where it does not.

| # | What could go wrong | What the software does | What the home still has to do |
| --- | --- | --- | --- |
| H1 | Someone follows an old care plan | One plan in force for each area. The older ones are marked as replaced | Throw away old handover sheets |
| H2 | A note goes on the wrong resident's record | The name is at the top of each page. A correction keeps both versions | Check the name before saving |
| H3 | An allergy is missed | Shown on the resident's page and the handover sheet | Record it before moving in. Keep the medicines record as the authority |
| H4 | An AI draft says something untrue | Off until whoever is responsible for IT switches it on. Then only the registered manager, and people they name, can use it. Each line must name a real record, and a person must approve it | Allow few people. Read the source. The software cannot tell whether a sentence is true |
| H11 | A report the home made gives a wrong figure | Made-up cases have to come out right. Two people who did not write it approve it, one after counting by hand | Count properly, and again now and then. **A wrong rule can pass every check** |
| H5 | A review is missed | A reminder before it is due, and a list of late ones | Someone looks at the list each week |
| H6 | The system is down on a shift | Handover sheets can be printed | Decide when to print them, and practise |
| H7 | A copy of the file is read by someone who should not | Access by unit and role on screen | Folder permissions and disk encryption ([how](SETUP.md)) |
| H8 | The record is lost | **Nothing.** It makes no backups by itself | Back up every day, encrypted, to another place. Practise a restore |
| H9 | Something is not reported to the CQC or the council in time | Asks the manager about each body, and lists what is undecided | Know the rules: **the list of who to ask about is not the law.** Tell them in the usual way. Paul sends nothing |
| H10 | A safeguarding worry reaches the wrong person | Only managers and the owner can open it. The form says what to do if the worry is about a manager | Tell staff not to repeat it in the daily notes. Reading is not logged |
