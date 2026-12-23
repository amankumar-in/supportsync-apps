# Setting up a Windows computer

For a second builder on the same computer, start at "A new builder". Everything lives in one folder (`D:\WebDev\supportsync` below): `app` is the
main checkout, each builder has a worktree beside it, `db` is the database, `browsers` is the test browser. Commands are for Git Bash.
Made-up data and newly made local secrets only. Never copy an `.env` from another computer.

## Once per computer
Needs Git, Node 22 or newer and the PostgreSQL 18 programs (`C:\Program Files\PostgreSQL\18\bin`). WSL and Docker are not needed.

1. Code. Line endings stay as they are in the repository, and the GitHub sign-in is kept for this project only:
   ```
   git -c core.autocrlf=false -c core.longpaths=true clone https://github.com/amankumar-in/supportsync-apps.git app
   cd app && git config core.autocrlf false && git config core.longpaths true && git config credential.namespace supportsync
   ```
   The first push opens GitHub's sign-in page in the browser.
2. Database: a cluster of its own on port 5440, so that a PostgreSQL that is already installed is not touched. It trusts every program on this
   computer and does not wait for the disk, which is right for made-up data only.
   ```
   PG="/c/Program Files/PostgreSQL/18/bin"; ROOT=D:/WebDev/supportsync
   "$PG/initdb.exe" -D $ROOT/db/data -U postgres --encoding=UTF8 --locale=C --locale-provider=icu --icu-locale=en-US --auth=trust
   printf "listen_addresses='127.0.0.1'\nport=5440\nmax_connections=400\nshared_buffers=1GB\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\n" >> $ROOT/db/data/postgresql.conf
   ```
3. Test browser: `cd e2e && npm ci && PLAYWRIGHT_BROWSERS_PATH=D:/WebDev/supportsync/browsers npx playwright install chromium`

## After a restart of the computer
```
"/c/Program Files/PostgreSQL/18/bin/pg_ctl.exe" -D D:/WebDev/supportsync/db/data -l D:/WebDev/supportsync/db/server.log -w start
```

## A new builder
1. `cd app && git fetch origin main && git worktree add ../<area> -b area/<area> origin/main`
2. In `../<area>`: `npm ci --prefer-offline` in `api`, `web` and `e2e`.
3. Create the builder's own database: `"$PG/createdb.exe" -h 127.0.0.1 -p 5440 -U postgres supportsync_<area>`
4. Copy `api/.env.example` to `api/.env`. Set `DATABASE_URL=postgres://postgres@127.0.0.1:5440/supportsync_<area>`, a new random `BETTER_AUTH_SECRET`,
   and `SEED_ADMIN_EMAIL` and a new random `SEED_ADMIN_PASSWORD` for the made-up administrator. Then `npm run seed` in `api`.
5. Two builders at once need their own ports: `PORT` and `BETTER_AUTH_URL` in `api/.env`, `WEB_ORIGINS` for the web address, and
   `API_PROXY=http://127.0.0.1:<port> npx vite --port <web port>` in `web`.

## Tests
All server tests, in parts that run at the same time, each on new, empty databases:
```
cd api && TEST_SERVER_URL=postgres://postgres@127.0.0.1:5440 node scripts/test-parts.mjs 6 <area>
```
Takes about a minute and a half with 6 parts on 6 cores. 15 tests in `test/planforms/forms.db.test.ts` are skipped without the plans' blank forms, which are not in
the repository. Use another name than the other builders, or two runs empty each other's databases. Logs are in `api/test-results`.

## Pictures
Git Bash turns `/leads` into a Windows path unless it is told not to:
```
cd e2e && MSYS_NO_PATHCONV=1 PLAYWRIGHT_BROWSERS_PATH=D:/WebDev/supportsync/browsers node --env-file=../api/.env look.mjs /o/lead
```
