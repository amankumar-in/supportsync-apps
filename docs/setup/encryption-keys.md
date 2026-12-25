# Keys and secrets

## What is encrypted
| What | How |
| --- | --- |
| Words of records with a sensitive tag, Social Security numbers, stored passwords and tokens of outside services | Value by value in the database, with the agency's own key |
| Medi-Cal, Medicare and health plan member numbers, confidential addresses, answers of forms, claim, eligibility and plan files and their rows, the rows of an import, cards that were read | The same way. A number is found by a keyed hash beside it, so only whole numbers can be searched. The database refuses such a value in clear, whichever code writes it (`api/src/platform/sealed-tables.ts`) |
| The words by which documents are searched (`doc_text`) | Not encrypted, except those of a record with a sensitive tag. Search needs them. Only the encryption of the disk covers them, see below |
| Every kept file: documents, previews, attachments, logos, signatures, recordings, claim and eligibility files, exports, reports, files of a migration | In the file store (`UPLOAD_DIR`), each file with the agency's own key, under its own name. A file moved to another agency or name does not open. None is kept in the database: the row holds a reference that only the server can make (`api/src/db/files.ts`) |
| Authenticator secrets and backup codes | With `BETTER_AUTH_SECRET` |
| Passwords | Not kept. Only a scrypt hash is |
| The disk of the server and the backups | By whoever runs the server. The application cannot see or check this |

Files from before are read as they are and encrypted in the background, a few hundred each hour.

## Files that stood in the database
Until December 25, 2026 logos, signatures, recordings, claim files and some others stood in the database. The first start of a newer version moves each one into the file store, reads it back, and only then takes it out of the database. One that cannot be written or read stays where it is; System health shows the failed step `files_moved`, and the next start goes on from there.

## The keys
| Key | Where it is | What it protects |
| --- | --- | --- |
| `SENSITIVE_RECORDS_KEY` | Only in the server's settings. At least 32 random characters, different from `BETTER_AUTH_SECRET` | The keys of the agencies |
| Key of an agency | Table `data_key`, encrypted with the one above. A new agency gets one by itself | That agency's records and files |
| Key of shared files | Table `shared_key`, encrypted with the first one | Files that belong to no agency: blank forms of health plans, certificates of deletion, the signatures that staff keep for themselves |
| `BETTER_AUTH_SECRET` | Only in the server's settings | Sign-in cookies, links in emails, authenticator secrets, the password of the second database account |

**Keep a copy of `SENSITIVE_RECORDS_KEY` apart from the backups.** A backup without it cannot be read, by nobody. A backup and the key in one place protect nothing.

Make a value with `openssl rand -base64 48`.

## What happens by itself
Every agency gets a new key once a year. What was written before stays readable with its earlier key, so nothing is written again. The new key is used an hour after it was made, so that every running server knows it.
The console shows under System health how many agencies have a key and how old the oldest one in use is.

## When the server does not start
| Message | What to do |
| --- | --- |
| `SENSITIVE_RECORDS_KEY is not set` | Set it. On a database that was used without it, any new value will do |
| `… is shorter than 32 characters` | Take a longer one |
| `… is not the one that protects the records` or `… that sealed the records` | Put the former value back. Nothing was changed or lost |

## Changing `SENSITIVE_RECORDS_KEY`
1. Set the new value as `SENSITIVE_RECORDS_KEY` and the former one as `SENSITIVE_RECORDS_KEY_OLD`.
2. Start the server. It encrypts the agencies' keys again, which takes seconds. Records and files are not touched.
3. Remove `SENSITIVE_RECORDS_KEY_OLD`. Backups from before still need the former value, so keep it with them.

With more than one server, stop all of them for step 2.

## Changing `BETTER_AUTH_SECRET`
The same three steps with `BETTER_AUTH_SECRET_OLD`. Authenticator apps go on working. Everybody signs in again, links in emails sent before stop working, and searches and forms that somebody was typing are forgotten.

## After a key or password may have been seen
Everything below is done within 4 hours of noticing. Start with what was seen, then what depends on it. The incident is recorded in the console under Incidents, with the times.

| What was seen | Replace | Then |
| --- | --- | --- |
| `SENSITIVE_RECORDS_KEY` alone | As above | Who had it could open records only together with the database or a backup. When that is possible, go on with the next line |
| `SENSITIVE_RECORDS_KEY` and the database or a backup, or the key of an agency | As above, then the agencies' keys: `node dist/scripts/replace-keys.js all --running` | Everything is encrypted again with new keys and the earlier ones are deleted. `--running` lets the server go on; it takes about six minutes for each agency and the time to write its files. With the server stopped, leave it out |
| `BETTER_AUTH_SECRET` | As above | The second database account gets a new password by itself at that start |
| Password of the database account in `DATABASE_URL` | In the database and in the settings, then start | |
| A plan's connection (password, SSH key, certificate) | New ones from the plan, on the agency's page of that connection | Tell the plan at once, because it has to refuse the former one |
| Client secret of the calendar or email service | In that service's console and in the settings | People connect their calendars again |
| Sign-in token of the texting, email, video, eligibility or AI service | In that service's console and in the settings | Look at that service's log for use that was not ours |
| A person's password, passkey or device | Admin, Staff, the person: sign out everywhere, then a new password | Sign-in history shows where it was used |

At the end: remove the values with `_OLD`, make a new backup, and delete copies of the former values.

## Going back to an earlier version
A version from before December 25, 2026 looks for some files in the database, and one from before December 24, 2026 reads neither the agencies' keys nor what is encrypted since. Make a backup of the database and of the file store, stop the server, then:

`node dist/scripts/go-back.js --server-is-stopped`

It puts the files back into the database and writes every value and file the way that version reads it; nothing saved in between is lost. It is safe to run again after a stop in the middle. Then start the earlier version. People connect outside calendars and mailboxes again. The next start of the newer version encrypts everything again.

## Where secrets may stand
Only in the hosting's secret settings and in `.env` files that git ignores. The check of the code (`.github/workflows/checks.yml`) searches the code, its history, the images and the logs for secrets. The log of the server leaves out values (`api/src/lib/safe-log.ts`).
