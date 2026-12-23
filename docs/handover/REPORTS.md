# Reports: handover

Owner until now: builder 11. Branch `claude/project-thread-jfa47n`. Rows REPT-001 to 265 in `docs/requirements/tracker.csv`.

## Done
- Library with views (one question is one report), usual reports per role, schedules, sealed copies, small-number rule, audience rule, builder, dashboards.
- Required reports: counted figures, second approval, proof of sending, ECM summary. Signed services come from `exchange/contacts.ts`, as in the return file.
- Supervisor dashboard with program and scope choice (`casework/supervisor.ts`, `SupervisorHome.tsx`).
- Figures compared with a count by hand: money and notes (`test/reports/money-notes.db.test.ts`), contacts, caseload and authorizations that end (`test/casework/standing.db.test.ts`), required reports (`required.db.test.ts`), outreach, units and eligibility (`areas.db.test.ts`).

## Faults fixed in the last commit
- Attempts: a corrected, mass or consent-less attempt still counted in “Members not reached yet”, “Referral to enrollment timing”, the closing check, the “unable to reach” proposal, the supervisor's missed outreach and the referral status suggestion. One rule now: `attemptCountsSql`.
- A mass mailing or a contact without consent moved a case to Outreach. It no longer does.
- “Authorization utilization” counted authorizations that had ended, had not begun, or state no units. It now takes those in effect today, by unit type, with units left.
- “Eligibility verification coverage” used a fixed 30 days and counted ended coverage and inactive members. It now uses the agency's days and says what the eligibility page says.
- “Coverage ending” listed coverage that goes on with the same payer.

## Left, in order
1. Reports with members' names for outside parties: privacy review, one disclosure entry per member through `writeDisclosure`, none for totals (REPT-160, 168, 169).
2. Library report “Telehealth use” (TELE-125, 254): call the action `get_telehealth_use`, do not count again.
3. The shared money functions (open balance, denial rate, first-pass rate, days to payment, days in A/R) when billing names its commit; replace those five in `library*.ts` and `metrics.ts`.
4. Check SCRM-076 and mark it. Not checked yet.
5. Viewer: search in a result, columns, time limit message (REPT-035, 036, 044). Then scope, folders and access, joined format (005, 008, 015, 016), dashboards (048 to 063, 067).
6. The other open rows of the tracker, `docs/api/reports.md`, lines in `pages-done.md` for the remaining report pages, unused `rp-` and `ss-rb` styles.

## Known faults and what was not looked at
- REPT-182: a plan form that the plan rejected has no reason category.
- Not opened in a browser: the lists behind the supervisor's counts, the page with forms, claims and deadlines filled, the Return, Record as sent and format dialogs of required reports, the “Late” tag, and the reports changed in the last commit.
- Units left in the report do not subtract booked visits; the authorization page does. The report says so.
- `billing/reports.ts` `authorizationUtilization` is a second list of the same question, for the billing screens. It keeps those that ended in the last 30 days. Decide on one.
- `exchange/outbound.ts` (outreach file) does not leave mass mailings out; staff see a hint on each such row. `exchange/contacts.ts` and `reconcile.ts` hold the same attempt rule in their own words.

## Decisions and why
- A worked-out figure is a `fact` in `reports/sources.ts` with the SQL of the rest of the app, so a report and a screen cannot differ.
- Money is counted on charges, not claims: a corrected or second-payer claim holds the same charge again.
- `BEGINS_ON` (`exchange/contacts.ts`): a case entered late is in the file of the month in which it began.
- Raise `LIBRARY_VERSION` (now 14) with each change of a ready-made report: untouched copies are brought up to date, changed ones are left alone.

## For the join
- `casework/supervisor.ts` and `SupervisorHome.tsx`: take this branch. `clinical/supervision.ts` and `Caseload.tsx`: both sides are needed.
- `workforce/caseloads.ts` and `ECM_TYPES` in `program-rules.ts` were taken unchanged from their owners' branches.
- The coverage rule in `routes/eligibility.ts` and `eligibility/service.ts` moved to `eligibility/in-use.ts`; the meaning is the same.
- After the join, report rows and the lists behind a number need lines in `test/security/caseload.db.test.ts`.
- `reports/Approvals.tsx` belongs to programs. Keep `GET /api/reports/releases` and `POST /api/reports/releases/:id/decide`.
- Tests run in this round: `test/reports` (areas, library, required, audience, views, run), `test/casework`, `test/programs`, `test/eligibility`, `test/intake/loop`. No full run.
