# Handover: customization (module 02, rows CUST)

Branch `area/customization`. It holds main `07e76be4`; no later main is in it. The last large test runs were on the parts touched (see "Tests").

## Done
- **Object manager** (`modules/setup/fields.ts`, `record-types.ts`; web `ObjectsSetup`, `FieldDrawer`, `LayoutTab`): fields with checks, formulas, totals, access by role; page layout with draft, preview, compare, publish; list columns; labels.
- **Setup history** (`platform/setup-history.ts`, page `/setup/history`): every setup change with old and new value, compare, put back. Secrets are left out.
- **Picklists** (`picklists.ts`, `picklist-actions.ts`): dates, order, colors, where used, deactivate, locked lists.
- **Agency profile and branding** (`setup/brand.ts`, `agency-actions.ts`, `documents/letterhead.ts`, `messaging/email-html.ts`): one logo, color, address line and footer for letters, copies, emails, sign-in, member website and staff app. "The logo shows our name" stops the name from standing twice. Our own addresses in emails are buttons.
- **Names** (`setup/names.ts`, page `/setup/names`): the agency's own words for member, care manager, episode and site.

## How far the agency's own words reach
They reach: menus, page titles, buttons, column headings, messages and help in the staff app (the build wraps the fixed texts, `web/own-words.vite.ts`, `web/src/lib/own-words.ts`); labels of record types, fields, sections and picklists; refusals from the server; **new** tasks and most notifications; English texts and emails with fixed wording; headings and labels of record copies; the assistant's instructions.

They do not reach:
- ready-made reports and dashboards (names, descriptions, chart titles), which are stored per agency;
- notifications written with their own insert (documents, workflow, workforce, reports, platform console, urgent forms);
- message, letter and form templates, consent wording, plan and state forms, and health plan file fields (the last three on purpose);
- Spanish wording, and the member website, whose English hardly uses these words;
- tasks and notifications that already exist.

Any other record type that is renamed changes in the menu, page titles, column titles and generic lists, not inside sentences.

## Setup home and starter packages (branch area/setup-home, 2026-12-24)
Done: setup steps, search for single settings, features, agency defaults, record numbers, hours, protected rules, requests to SupportSync, setup access for SupportSync staff, origin and reset on every list, versions behind a record, starter packages with updates. CLAUDE.md, "Agencies shape it", says where each stands.

Left: the staff app exists only in English (CUST-018). The message templates page has no Origin column, because it is being rebuilt: `useOrigin('message_templates')` and `...origin` in its columns. Tried without a real screen reader. A package has not been updated from a really shipped second version, only from one made in a test.

Speed, measured on the built app with demo data on one machine: setup pages, members and tasks open in 0.6 to 0.8 seconds.

Tests: `test/setup/home.db.test.ts`, `features.test.ts`, `protected.db.test.ts`, `test/security/support-access.db.test.ts`.

## Left, in order
1. Reports: word library rows in `reports/store.ts` (`listReports`, `getReport`, `listDashboards`, `getDashboard`, `homeDashboard`) when `library_key` is set.
2. Send the direct notification inserts through `inOwnWords`.
3. Needed fields: about 17 fields on setup pages that the server refuses when empty are not marked. Look at the other setup pages for stored values on screen (the audit log is not part of this).
4. CUST-101, 103, 104: field checks hold on every way of saving; a built-in check cannot be switched off. A required field must never block a note or a safety record.
5. CUST-085: refuse a layout that hides safety alerts, the confidential address, allergies or consent status, with the reason.
6. CUST-067: labels per language with a list of what needs translation.
7. Open rows not looked at in full: CUST-001, 004, 005, 007, 055, 056, 058, 071.

## Faults known
- The names page was looked at on a desktop in light only, not at 390 pixels or in dark. The scan for left-over words covered the main list pages, not record pages, dialogs or step pages.
- After a change of names, a person who has the app open sees the new words at the next page load.
- The state picker finds "CA" but not "California", because the labels of that list are the codes.
- Not built: browser icon, second color, letterhead per site or program.

## Decisions and why
- Names are changed when the app is built, not on each screen, so every screen follows and nobody has to remember a helper. Only fixed text is touched, never data. A file with `@standard-words` is left out. `nouns.ts` is the same file in `api` and `web`; a test compares them.
- Three of the four nouns are the labels of their record type, so there is one truth; the care manager is a person and stands in the agency's settings.
- In finished sentences, quoted words and capitals in the middle stay, so that a person's name is not changed.
- Emails from an agency with a neutral sender name carry no logo, color or address, for safety.
- The email preview frame allows no scripts.

## Tests
`test/setup` (names, nouns, agency-profile, history-kinds and others), `test/documents`, `test/messaging`, `test/compliance`, `test/portal`, `test/health-exchange`. The full suite was not run on this branch.

Last run on this commit: `test/setup`, `test/tasks`, `test/documents`, `test/messaging`, `test/platform` and the catalog, help, start-up and names tests pass. `test/platform-console/journey.db.test.ts` failed (8 of 11) once when it ran in one database together with `test/messaging` and `test/platform`, and passes alone, with this commit and with the one before. The cause was not looked for; it may be data left by the other tests. `test/portal`, `test/compliance`, `test/health-exchange` and `test/foster` were not run again after the names work.
