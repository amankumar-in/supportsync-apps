# Bringing the product back after a disaster

For the person who runs the server. Times and targets are in the console under Health and Service levels; drills are recorded there too.
What each agency's staff do meanwhile is in their own downtime kit (Compliance program, Downtime).

## What a full recovery needs
| Part | Where it is |
| --- | --- |
| Database backup | Made by the host. Each run reports to `POST /api/public/ops/backup`; the console shows the last one and the last restore test. |
| Uploaded files | The folder in `UPLOAD_DIR`. It is not in the database backup and has to be backed up at the same time: the database holds only references to files, and a record whose file is missing says so. |
| `SENSITIVE_RECORDS_KEY` | Kept apart from the backups. Without it the words and files of restricted records cannot be read again. |
| `BETTER_AUTH_SECRET` and the other settings of the server | Kept with the host's settings, and a copy apart from it. |
| The version that was running | The commit shown in the console under Health, Server. An earlier version may not start on a database of a newer one. |

## First: say that it is down
1. Open an incident in the console (Incidents), severity 1. The public status page and the sign-in page show it, and the incident contacts of every agency get an email.
2. If the server itself is gone, nothing of this works. Call the agencies from the list kept outside the product.
3. If the server still runs but its data is in doubt, turn on **Read-only mode** (console, Controls), for all agencies or for one. Staff and members can read, print and export; nothing is saved and nothing is sent.

## Bringing a backup back
1. Stop the server. Keep the damaged database under another name; do not delete it. What was entered after the backup may still be read from it.
2. Restore the newest backup that passed its check, and the folder of files of the same time or later.
3. Set `READ_ONLY=on` on the server and start the version that was running. The switch in the console is as old as the backup, so this setting is what counts.
4. Run `node dist/scripts/after-restore.js` and read what it lists. Then run it with `--apply`. Texts and emails that were waiting at the time of the backup become "Unknown, check before sending again", because many of them have left since. Everybody has to sign in again.
5. Compare what left between the backup and the failure, before anything is sent again:
   - claims with the acknowledgments of the payer or clearinghouse,
   - files for health plans with the plan's site,
   - payments with the card processor,
   - texts and emails with the log of the service that sends them.
   Record what had left as sent, with its date.
6. Open a member, a signed note, a file and a restricted record at one agency. Look at Health: no failed check of the audit trail.
7. Take `READ_ONLY` away and restart. Write in the incident which hours are missing.

## After it
1. Each agency records the outage (Compliance program, Downtime, **Record outage**) and enters the paper records with the date and time when things took place. They say "Entered after outage" by themselves.
2. A supervisor compares the paper log with the list under the outage and marks it as compared.
3. Resolve the incident in the console, with its cause and whether personal information was affected.

## Watching from outside
A monitor outside our network asks `/api/status` every few minutes and reports to `POST /api/public/ops/uptime` with the header `x-uptime-token` and
`{ "up": true }` or `{ "up": false, "detail": "…" }`. `UPTIME_REPORT_TOKEN` (24 or more random characters) opens that address. While it is empty the console says
"Not connected". A failed report, or an hour without one, opens an alert.

## Practice
Restore the newest backup to a separate server at the interval set in the console, walk steps 2 to 6 there, and record the drill with the time it took.
Turn read-only mode on for a demo agency once at each practice, and check that a change is refused and a chart still opens.
