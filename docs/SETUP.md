# Setting up a home

> **Test software. Not for real residents yet.** This guide is for trying Caredear Paul with made-up people, and for reviewing how a real set-up would work. Backups, access requests, the home's clinical safety case and an outside security test come first (phase 9 of the [build plan](BUILD-PLAN.md)).

To set up a home from start to finish, follow [ROLLOUT.md](ROLLOUT.md). This page is the detail behind it.

## Name who is responsible

**The company that runs the home is responsible for the safe use of this software** ([what that means](SAFETY.md)). Two people have to be named: the **registered manager**, who has an account here, and the **clinical safety officer**, by name. A third should be: whoever is **responsible for IT**, with an account of their own. They decide what AI may be used for and check every new report. Until they are named, AI stays off and no new report can be approved. They come from `home.yaml` when the home is made.

To change one of them, the owner opens **Who is responsible for safe use** at the foot of the first page, then **Change who holds a post**. The one before stays in the history. Until the first two are named, and the registered manager has signed in, managers see a warning on the first page.

## The two folders

| Folder | Holds | Who can open it |
| --- | --- | --- |
| `server/` | `crm.db` (the record) and `config.yaml` | Only the account Paul runs as |
| `workspace/` | Copies, and each resident's documents | Staff, by folder, as below |

Keep `server/` on the computer that runs Paul, never on a shared drive or a sync service: SQLite needs a local disk.

## Who gets which folder

Inside Paul, the server checks every page. **It cannot check who opens a file in the shared folder.** Only the folder's permissions do that.

| Folder in `workspace/` | Manager | Nurses | Office | Finance | Senior and care staff | Head office |
| --- | --- | --- | --- | --- | --- | --- |
| `exports/group/` | Read | | | | | Read |
| `exports/office/` | Read | | Read | Read | | |
| `exports/care/` | Read | Read | | | | |
| `exports/care/handover/` | Read | Read | | | Read | |
| `clients/` | Change | Read | Change | | | |

- `exports/group/` holds monthly totals with no names. Head office gets this folder and no other.
- `exports/care/` holds **health records**. If nobody needs the files, turn them off (below).
- `clients/<name>/` holds agreements and papers such as the GP summary. Finance works on screen.
- Give rights to groups, not people, so that someone who leaves loses them in one step.

### On Windows

Start Paul once, so that the folders exist. Make the groups (`Care Manager`, `Care Nurses`, `Care Office`, `Care Finance`, `Care Staff`) and an account for Paul (`paul-service`). Then, in PowerShell as an administrator, with your own paths:

```powershell
icacls "D:\Paul\server" /inheritance:r /grant "paul-service:(OI)(CI)M" "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F"
icacls "D:\Paul\workspace" /inheritance:r /grant "paul-service:(OI)(CI)M" "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F"
icacls "D:\Paul\workspace\exports\office" /grant "Care Manager:(OI)(CI)R" "Care Office:(OI)(CI)R" "Care Finance:(OI)(CI)R"
icacls "D:\Paul\workspace\exports\care" /grant "Care Manager:(OI)(CI)R" "Care Nurses:(OI)(CI)R"
icacls "D:\Paul\workspace\exports\care\handover" /grant "Care Staff:(OI)(CI)R"
icacls "D:\Paul\workspace\clients" /grant "Care Manager:(OI)(CI)M" "Care Office:(OI)(CI)M" "Care Nurses:(OI)(CI)R"
```

Share each folder on its own, so that people see only the ones that are theirs. Then sign in to Windows as one person from each group and try to open the others. That is the only proof that counts.

### On Linux

Run Paul as its own user, and give each group its folder with `setfacl`, with a default rule so that new files follow:

```sh
chmod 700 /srv/paul/server
setfacl -R -m g:care-office:rX,d:g:care-office:rX /srv/paul/workspace/exports/office
setfacl -R -m g:care-nurses:rX,d:g:care-nurses:rX /srv/paul/workspace/exports/care
```

Repeat for the other groups. Remove the rights of "other" (`chmod -R o= /srv/paul`), and let each group pass through the folders above its own (`setfacl -m g:care-office:x /srv/paul/workspace /srv/paul/workspace/exports`).

## Encrypt the disk

A stolen computer must not be a stolen care record. Encrypt the disk before the first resident goes in.

- **Windows:** BitLocker on the drive that holds both folders. Check with `manage-bde -status`: it must say "Protection On".
- **Linux:** LUKS, chosen when the system is installed.
- Keep the recovery key somewhere that is not this computer.
- Backups and memory sticks need the same.
- Encryption protects a computer that is off. Lock the screen, and give everyone their own account.

## Turn the care copies off

In `config.yaml`:

```yaml
copies: { off: [care] }
```

Restart Paul. It stops writing `exports/care/`, including the handover sheets, and removes the ones it made. Copies that people saved elsewhere, or that are in a backup, are not removed.

**Without the handover sheets there is nothing to read when the power or the network is down.** Decide what the home will do instead.

## Sign online with eSignKit

Signing on paper always works and needs nothing. To send agreements by email instead, use [eSignKit](https://esignkit.co.uk). It is run by the people who make Caredear Paul, and it is a paid service. A new home is already set to use it, and stays on paper until it has a key.

1. **Open an account.** Homes on the Caredear plan already have eSignKit in it. Otherwise ask support@caredear.co.uk.
2. **Make a key.** The account's owner signs in at [esignkit.co.uk/account](https://esignkit.co.uk/account/), finds **Developer access**, and makes a token with the permissions read, draft and request, and a daily limit of 1,000. It is shown once.
3. **Give it to Paul.** Put it in the environment variable `PAUL_ESIGN_API_KEY` for the account that Paul runs under. Never put it in a file in the shared folder, or in an email.
4. **Check it.** This sends nothing. It says whose account it is, or what is wrong:

```sh
npm run signing-check D:\Paul\elm-lodge
```

5. Restart Paul. An agreement's page now has **Send to the signing service**.

**Nothing is emailed until the eSignKit account's owner approves it there.** Paul looks for answers every 15 minutes, checks that the signed PDF matches its fingerprint, and files it with the evidence.

The agreement and the signer's name and email go to eSignKit, so the home needs a contract with it that covers personal data. Do not send a real person's agreement from this test version.

- **To sign on paper only,** take the `plugins` line out of `server/config.yaml`.
- **A home made before this** needs the line added: `plugins: { esign: { adapter: esignkit } }`
- **To use another signing service,** someone has to write an adapter for it in `engine/server/plugins/esign.mjs`. That file is part of the engine, so open an issue first.

## AI is off until two people want it

Everything works without AI. To make it possible, whoever looks after the server adds this and restarts Paul:

```yaml
ai: { enabled: true }
```

Even then, **no role brings AI with it**, not even the owner's. It takes two people, who cannot be the same:

1. Whoever is **responsible for IT** opens **Set-up** and switches on a use, with a reason. *Writing reports from made-up cases* sends no resident's information anywhere. *Asking about residents' records* does. They see no resident themselves, and cannot use AI on records.
2. For records, the **registered manager** then opens **Proposals**, then **Who may use AI**. Only they can use it, and only they decide who else may. They choose one person, what it is for, and how long: a year at most. The person may **ask questions and make reports**, or **also draft changes** for someone to approve.
3. That person makes their own key under **Connect your AI assistant**. It ends when the permission ends.

- Being allowed never shows anyone more than they could already see.
- **Head office can never be allowed.** Paul refuses the role `head_office`.
- **Withdraw** stops the person's assistant at once. If IT switches the use off, it stops for everyone, the registered manager too. If the home names another registered manager, every permission stops until the new one gives it again.
- Everything an assistant asks is logged, and managers can read the log.
- **What an assistant reads goes to the company that runs it.** The home needs a contract that covers health records, and a data protection assessment, before using it with real people.
- Paul cannot stop someone copying words or files into another AI tool. The home's own rules have to cover that.

## If the system is down

1. Print the handover sheet for each unit, or open it from a computer that still works. It says when it was made. A sheet is long, because it holds the plans and the last day's notes in full.
2. Write notes on paper, with the time and a name.
3. When Paul is back, put the paper notes in with the time they happened. Notes can be dated up to 7 days back.
4. Shred the sheets.

## Excel

The copies open in Excel. NHS and phone numbers stay as they are. Excel shows dates in its own way, so do not save a copy and use it as a source for something else. Nothing typed into a copy goes back into Paul: the next change writes over it. While someone has a file open, Paul keeps the old one and tries again.
