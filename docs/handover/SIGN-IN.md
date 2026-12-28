# Signing in, choosing a place and the lock (Dec 28, 2026)

The owner asked for one flow that says what it wants and why, chose how the lock opens, and asked for a new photograph. Read this before changing anything about signing in.

## The flow
1. **Sign in** (`/sign-in`): the password or a passkey. A browser that used a passkey before shows that button first (`passkeyBefore`). At an address where passkeys cannot work, the page says so and links to the one where they do (`useKeyHome`, `GET /api/public/passkeys-at`).
2. **Where to?** (`/choose`): at every sign-in of an account with more than one place: each agency, the console, the member website. The place of last time is marked, never opened by itself. An account with one place goes straight there, and a link to a page still opens that page (`landing` in `web/src/lib/sign-in.ts`; `/` alone is not such a link).
3. **What is still missing** (`/sign-in/confirm?next=…`): the only page that asks for a passkey or a second step after signing in, for the console, an agency and single sign-on alike. It uses the passkey, or lets a new person add the first one, then goes on to `next`. It always offers a way on: another place, help, signing out.
4. **The account menu** lists the same places under Go to, with a tick at the present one (`shell/places-menu.tsx`, used by the agency app and the console).
5. **The lock** (`shell/ScreenLock.tsx`) says why it locked and what opens it.
6. **Signing out** always ends at `/sign-in?reason=out`.

## The rules, which the server keeps
| Question | Where |
| --- | --- |
| Which places an account opens, and what each still asks this sign-in for | `doorsOf` in `api/src/auth/doors.ts`, `GET /api/session/doors` |
| What is missing before one page | `stepBefore` there, `GET /api/session/confirm` |
| The passkey used after another way of signing in | `POST /api/session/confirm`, `confirmedByPasskey` in `auth/devices.ts` |
| Whether the password opens the lock | `passwordUnlocks` in `auth/devices.ts` |

- **The lock opens with what the person signed in with** (the owner's decision): the password after a password, with or without a code; only the passkey after a passkey, and after one was used at the passkey step; the agency's provider after single sign-on. A passkey also opens the lock of a password sign-in.
- **Unlocking never raises a sign-in.** After a password sign-in the console and strict agencies still ask for the passkey, also when the lock was opened with it.
- **The console is as strict as before**: an Operator who has a passkey gets in only with it (`secondStepLacks`).
- `doors.ts` only tells. `requireMember` and `requireOperator` decide, with the same rules. A new rule for getting in goes into `signInLacks` or `secondStepLacks`, and both the choice and the step follow by themselves.

## Do not bring back
- A page in the console, or anywhere else, with its own passkey cards and a Continue button.
- A remembered choice that skips Where to?.
- Signing somebody out because a passkey is missing: they are asked for it on the spot.
- The words “face or fingerprint” for staff. It is a passkey.

## The photograph
`web/src/pages/auth-photo.ts` names the two files in `web/src/assets/signin` (`partner-meeting-760.webp`, `-1300.webp`): two coworkers with a tablet, from Unsplash under its free license, listed in `site/src/img/SOURCES.md`. Another photograph is these two files and that one line. The public website keeps its own.

## Tests
`api/test/security/sign-in-ways.db.test.ts` holds the places, the passkey step with a wrong, old and foreign passkey, the lock after each kind of sign-in, and the first passkey of a new person. `console-two-step`, `passkey` and `single-sign-on` hold the rest.

These failed on main before this work too, for other reasons: `security/caseload`, `security/caseload-restricted`, `security/non-members`, `platform-console/journey`, `life`, `usage`, `outside` and `keys`, `platform/failed-questions`.

The look check takes no pictures. After a change, send the judge pictures of `/sign-in`, `/choose`, `/sign-in/confirm` and the lock.
