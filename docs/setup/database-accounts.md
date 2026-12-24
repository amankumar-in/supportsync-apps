# The two database accounts, and how agencies are kept apart

Every table with an agency's rows has a rule in the database (PostgreSQL row-level security) that shows, changes and accepts only the
rows of the agency named for that question. The rule does not count for the account that owns the tables, so requests run on a second,
limited account. Without that account the server does not start.

| Account | Name | Used for |
| --- | --- | --- |
| First | the one in `DATABASE_URL` | Migrations, making tables, functions and views, and putting the rules on them, while the server starts. Its connections are closed before the first request. |
| Second | `<database>_app` | Everything else: every request, job, script and start-up repair. |
| Access over all agencies | `<database>_app_system`, cannot sign in | Taken on by the second account for one question at a time, by a named way (`WAYS` in `api/src/db/scope.ts`). |

A database whose name has capitals or other signs, or more than 50 characters, gets a shortened name with a short code at the end.

## How the second account is made
The server makes it by itself at the first start. Nobody has to enter or keep a password: it is worked out from `BETTER_AUTH_SECRET`
and set again at each start. After the secret changes, the next start sets the new one. Servers that share a database need the same secret.

`DATABASE_URL` needs one of these:
- a superuser, or
- an account that owns the database and its tables and has `CREATEROLE`. Tested over repeated starts.

If the host allows neither, make both accounts by hand and name the second one in `DATABASE_APP_URL`:

```sql
create role app_name login noinherit nosuperuser nobypassrls nocreatedb nocreaterole password '...';
create role app_name_system nologin nosuperuser nobypassrls nocreatedb nocreaterole;
grant app_name_system to app_name;
```

The second name is always the first one with `_system` at the end. The account in `DATABASE_URL` must own the tables, so that it can put the rules on them.

## The second key, for records with a sensitive tag
A row with a sensitive tag is refused by the database to every question that has not opened it by a named way (`TAG_WAYS` in `api/src/db/scope.ts`).
Its words, and the contents of its files, are stored encrypted with a key of their own, so a dump, a backup or a query by hand shows no word of them.

| Setting | What it is |
| --- | --- |
| `SENSITIVE_RECORDS_KEY` | At least 32 random characters, different from `BETTER_AUTH_SECRET`. **Needed at the release.** Without it the server starts, but nobody can add a tag; the reason is shown. |

Keep a copy of this key apart from the backups. If it is lost, the words of tagged records cannot be read again. Do not change it: a change needs every tagged record to be written again, and there is no script for that yet.

Records tagged Sensitive service or Abortion open only in California. The server reads the place from `cf-ipcountry` and `cf-region-code`. The first comes by itself; the second
needs "Add visitor location headers" turned on in Cloudflare (Rules, Settings, Managed Transforms). Without it the place counts as unknown and these two tags stay closed to everybody.

## SupportSync's own staff

A request to the console names itself to the database as an Operator's (`app.operator`). Every table with rows about members has a rule, `no_operator`, that answers such a question with an error instead of rows, whatever agency or
named way the work runs in. Counting for the console, making a demo and deleting a closed agency are named pieces of work (`OPERATOR_WORK` in `db/scope.ts`). When an agency approves a support access for some members, the setting holds
their IDs and the rule shows only their rows.

## What is checked at every start
The server signs in as the second account and stops with the reason when that account
- is the first account, a superuser, or may bypass the rules on rows,
- may make accounts, owns tables, or can take on an account that may do any of this,
- sees a row in any agency's table while no agency is named.

It never goes on with the first account. A table without an agency or without its rule is written to the log at the start and fails
`api/test/platform/isolation.db.test.ts`.

| Message | What to do |
| --- | --- |
| `may not make the second database account` | Give the account in `DATABASE_URL` `CREATEROLE`, or make the accounts by hand as above. |
| `could not sign in` | The server's access list (`pg_hba.conf` or the host's network rules) must let the second account in from where the application runs. |
| `is a superuser`, `may bypass the rules on rows`, `owns … tables` | `DATABASE_APP_URL` names the wrong account. |
| `can take on …` | Take that membership away: `revoke <account> from <second account>`. |

## Work that still runs on the first account
Only `api/src/db/migrate.ts`, `migrate-cli.ts`, `isolation.ts` and `platform/ddl.ts`, all while the server starts. No job, repair, script or
request uses it, and a test refuses other places. Work over all agencies (due jobs, the console, sign-in) uses the second account by a named way.

## First start on an existing database
Nothing is prepared by hand. The start makes the accounts, gives rows under a parent (a line of a claim) their parent's agency, and
puts the rule on each table. No row is deleted. A row whose parent is gone keeps no agency and is shown to nobody.
Tables are locked for a moment while they get their rule, so stop the earlier server first or start when few people work.

A copy of a database under another name gets its own accounts at its first start. Loading a dump on another server may report that the
old accounts are missing; the first start puts the rules there again.

## Going back
**One page is refused its data.** The log says "This work names no agency" with the place in the code. The page fails and nothing leaks.
Correct that place with `inAgency`, `enterAgency` or a named way. Do not give the second account more rights.

**The whole release has to go back.** Do not count on the earlier version starting on a database that a newer one has started: in the
release trial, the version at 942f7a9 did not start on it. Take a backup before every release. To go back, restore that backup and start
the earlier version on it; what was entered after the backup is lost.

Do not switch the rules off in the database: the next start refuses or puts them back.

## PostgreSQL version
15 or later is needed (views that read with the reader's rights). Tested with PostgreSQL 18.0. Not tested with 17.

## Speed
Median time of a request on the server, with and without the rule, on a made-up database with 41 agencies: 20,000 members, 240,000 notes and
160,000 tasks in the measured one (2026-12-23, `api/src` in one process, ten requests each, two rounds).

| Page | Without | With |
| --- | --- | --- |
| Member list, admin | 36 ms | 40 ms |
| Member search, admin | 85 ms | 97 ms |
| Member picker, admin | 65 ms | 90 ms |
| Task list, admin | 87 ms | 105 ms |
| Note list, admin | 92 ms | 144 ms |
| Claim list, admin | 85 ms | 84 ms |
| One member, admin | 4 ms | 5 ms |
| Member timeline, admin | 13 ms | 13 ms |
| New task, admin | 11 ms | 12 ms |
| Member list, care manager | 30 ms | 29 ms |
| Task list, care manager | 76 ms | 71 ms |
| Note list, care manager | 92 ms | 102 ms |
| My tasks, care manager | 65 ms | 80 ms |

With the rule for sensitive tags as well (2026-12-24, 4 agencies, 20,000 members, 240,000 notes, 2,400 of them tagged):

| Question | Without | With |
| --- | --- | --- |
| Newest 50 notes | 138 ms | 142 ms |
| Notes of one member | 0.8 ms | 1 ms |
| Notes counted by type | 78 ms | 77 ms |
| 500 notes with their text | 143 ms | 158 ms |
| First 50 members | 15 ms | 15 ms |

Opening 500 encrypted notes in one answer takes 28 ms more.

The rule names the agency once per question and the database compares it with the indexed column, so it reads no more rows than before. Counting the 240,000 notes took 64 ms without it and 58 ms with it.

## Two-step sign-in for Operators

Operators must set up two-step verification. A test console may set `OPERATOR_TWO_STEP=off`; the console then says so on every page, and the setting is ignored as soon as it holds a real agency.

## Where data is kept

`SERVER_LOCATION` and `BACKUP_LOCATION` are plain words, such as the country and region. The console shows them under Health, Server; while they are empty it says "Not confirmed".
