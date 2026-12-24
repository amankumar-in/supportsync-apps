# The server: releases, backups, alerts

| What | How |
| --- | --- |
| Every push to main | Goes online by itself. GitHub tells the host (Coolify, automatic deployment), which builds only the part whose folder changed (watch paths `api/**`, `web/**` and, for the public website, `site/**`) and moves the traffic once the new version is healthy; one that does not get healthy never takes over. There is no backup and no waiting for the checks on GitHub. `[skip cd]` in every commit message of a push keeps it offline. A changed `web/server/site.conf` needs `python3 server/release.py settings` before the push |
| Release with a backup | `python3 server/release.py release`. Asks whether the checks of the commit succeeded, makes a backup, restores it beside the original and counts it, then starts the server and the pages. Each step has to succeed before the next one. The host waits until a new version reports healthy before it moves the traffic, so people keep working. The one that is replaced has 40 seconds to finish. The settings for this and those of the web server (`web/server/site.conf`) are sent with each release. Images older than the last three releases are removed |
| Way back | `python3 server/release.py back`. It stays until the next push to main, so take the faulty change out of main first. When the version before does not know the agencies' keys, the server stands still for a few minutes while `go-back.js` undoes the encryption; what was saved in between stays |
| What runs | `python3 server/release.py show`; with `--dry`, a release or a way back names its steps and changes nothing |

## Backups
`backup/` runs on the server itself, from `/opt/supportsync/backup`, with its settings in `/etc/supportsync/backup.env` (`lib.sh` names them).

- `journal.sh` runs all the time and writes every change of the database to the disk as it happens. `daily.sh` makes a full copy of the database and the files once a day and removes what is older than 35 days.
- `restore.sh "2026-12-24 09:15:00+00"` brings that minute back in a container beside the running database, with the files of that day. It needs only the folder of backups. Each run writes the time it took into `drills.log`; a drill is one run of it, compared and then written down in the console under Service levels.
- To set it up: copy the folder, write the settings, copy the `.service` and `.timer` files to `/etc/systemd/system`, then `systemctl enable --now supportsync-journal.service supportsync-daily.timer`. The database is not restarted.
- The folder of backups on the same disk as the database protects against mistakes, not against the loss of the disk. It has to be copied to another place as well.
- `SENSITIVE_RECORDS_KEY` and `BETTER_AUTH_SECRET` are not in the backups and are kept apart from them.

## Alerts
The product opens an alert for a failed or late backup, errors, waiting queues and an address that does not answer, and calls the people on call (console, Service levels).
It hears about backups through `BACKUP_REPORT_TOKEN` and about the public address through `UPTIME_REPORT_TOKEN` (`docs/setup/recovery.md`).

`uptime/worker.js` is the look from outside: a Cloudflare Worker with the schedule `*/5 * * * *`. It asks three times before it calls something down, reports to the product, and sends the email itself, because a
server that is gone cannot raise its own alarm. Its settings stand at the top of the file. Test: `node --test server/uptime/worker.test.mjs`.
