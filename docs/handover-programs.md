# Handover: programs, reporting, customization (branch area/programs)

Written 2026-12-23. Delete this file when the three areas are merged. Areas in order: `13 Workflows by program and plan`, `14 Reporting and analytics`, `02 Client customisation`.
Only the server side of area 13 is written, and not all of it. Areas 14 and 02 are not started. `tracker.csv` is not updated for any of them.

## Tests run
- `test/programs` 16 of 16, `test/casework/next-step` and `program-rules` 13 of 13, `no-customer-names` and `assistant/catalog` 6 of 6, `npx tsc --noEmit` clean, all on the last code.
- Last run before later edits: `test/casework/closing` passed; the whole `test/casework` folder ran much earlier with one failure, since fixed. Run it again.
- **Not run:** billing, benefits, clinical, planforms, workflow, exchange, reports, platform-console, and the full set on an empty database. The edits listed under "Changed in shared code" touch all of them, so expect failures there.
- `npm run assistant:inputs` has not been run since the new actions were added.

## Done on the server (api/src/modules/programs)
| File | What |
| --- | --- |
| `rule-catalog.ts`, `rules.ts` | The numbers that differ by plan, one record each (`program_rule`): value, source, edition, dates, confirmed or not. `ruleFor` picks plan, then program, then the starting value. `startFor` keeps an ECM starting value out of other programs. |
| `services-list.ts`, `services.ts` | `program_service`: which service the agency may give, per plan, county, site and contract. `serviceOfCase` is the one question everybody asks. A plan's published list is kept apart (`offer`). |
| `deliveries.ts` | `service_delivery` for Community Supports, housing use across the household, end of post-hospital housing on 2027-01-01. |
| `transfers.ts` | `care_transfer` between ECM and Complex Care Management: request, the plan's written answer, the switch in one step on its date. |
| `reentry.ts` | `custody_stay`, `facility_readiness`: meeting dates from the release date, tasks, meetings taken from signed notes. |
| `county.ts` | `county_authorization`: verifying, versions, extension, units per session (`county_session`), domestic violence rules, closing, three monthly outputs as required reports. |
| `limits.ts` | Billing holds by program; wraps `benefitLimits` and is called from `billing/lines.ts`. |
| `case.ts`, `milestones.ts`, `decisions.ts`, `outreach.ts`, `remediation.ts` | Case page facts (`program` in the case overview), tasks at 21, closing after a denial or a transition, outreach minimum, remediation items. |

`casework/amendments.ts`: a closed case refuses edits and takes amendments.

## Changed in shared code
`casework`: gates (contract, qualification and exclusion are asked before enrollment), engine, closing (program checklist, notice days by program, handover facts, restricted detail), due-dates, overview, next-step, contact, upkeep, program-repair, authorization (`renews_id`).
`workflow/runtime.ts`: assessment and care plan steps take the case's own dates; the backup is told of overdue steps; tasks carry `rule_version`. `clinical/forms.ts` and `transitions.ts`; `planforms/forms.ts`: on-screen signing is refused until the plan's acceptance is on file, English edition rule.
`benefits`: CHW warning from the rule, approved remediation counts as spoken for. Program types added: prerelease, maternal, medicare; `street` now reads Field Medicine. Readiness registry record types corrected to match (`bh`, `street`).

## Half done
- Domestic violence groups are enforced (`programs/groups.ts`): `checkGroup` on every save of a calendar entry, `safeContactProblem` in the one check before a message (`messaging/rules.ts`, `safe_contact`) and `unsafeAddress` (`programs/reach.ts`, every place a number can stand) when it leaves. `authorizedFor` says who may be served: a plan authorization or a county referral.
- `dv.roster` reaches the standard roles of existing agencies once through `compliance/role-sync.ts`.
- County referrals are finished: queue and page (`web/src/modules/county`), `county-work.ts` (the one next step, the queue, reading the county's document), `safe-contact.ts` (the check per contact detail).
- `remediation_item.charge_id` is never written, so a delivered item leaves the reservation by its status only.
- `group_size` and `pregnancy_notice_days`, `chw_continuation`, `outreach_days`, `provider_change_days` partly: check each has a user; a rule that nothing reads should be used or removed.
- The county report due date falls back to 15 days after the month when the contract rule is empty. It is marked not confirmed.
- New record types are not yet in `holdings.ts`, the demo data, help, or the timeline list. Tests for holdings may refuse them.
- Demo agencies have no `program_service` rows, so Community Supports, CHW, doula, asthma and Field Medicine cases there cannot be enrolled and their charges are held until rows exist.

## Not started in area 13
CHW, doula and asthma worker qualifications (PROG-152, 164, 171); continuation step (157); doula window and reviewer confirmation (158, 162, 163); Field Medicine from a contact, offline capture (174 to 177); youth hold (184);
maternal (195, 197, 199); case management referral (204); behavioral health records (230 to 235); setting up plans and programs, research status, route ladder, source checks, starters (249 to 262); draft workflows tested before publishing (030); steps required by law (025);
fields per program (024); capacity shown (028); configuration history (029); form choice by one rule (016, 241); plan code differences (244, 245); dual plans (247); goals linked to a finding (078); engagement status confirmed by a person (056).

## Next, as planned
1. Run the untested suites one folder at a time and fix. 2. Screens: program page (tabs Rules, Services, Capacity on `/o/program/:id`), the case page parts, closing page additions, custody and transfer dialogs, amendments.
3. The rest of area 13, tracker with proof, handover to the coordinator. 4. Reporting. 5. Customization.

## Points from others, still open
- Work by hand with a plan's blank form (PROG-002, 003, 137, 143) is built on `onboarding/manual-mode`, whose last commit (23ae58a) is not in this branch. Do not build it again.
- Workflow messages go through `sendToPerson` (`workflow/messages.ts`); the old queue and template tables are read once at start (`moveRuleTemplates`) and never again. From the thread that watches connections, still open:
  reports take overdue tasks from `taskCounts`, open cases from `caseloads`, authorizations from `authState`, open balances from `billing/open-balance.ts`; no second list of statuses, templates, reminders or steps. Its point on the two deadline calculations is done in `runtime.ts`, without a test of its own.
- From the coordinator: follow `docs/design-rules.md`, use `Notice` and `Choose`, check pages with `e2e/open-all.mjs`, list finished pages in `docs/requirements/pages-done.md`. Run only the tests of what changed, the full set once per area. Never deploy or push to main. One commit per area with test numbers, pictures (web, phone, dark) and the tracker.

## Saves reading time
- `transaction()` gives its own `q`; engine calls inside it are not part of it. Use `atOnce()` when several saves belong together.
- Record hooks get `ctx.query`; new tables use `registerDdl` and must be imported from a routes file (`modules/programs/index.ts` is).
- Time in SQL is passed in from `now()`; days come from `agency_day(...)` or `agencyToday`.
- Tests copy the setup of `test/programs/programs.db.test.ts`; run with `--no-file-parallelism` on a database of your own.
- `python3` on `tracker.csv`, filtered by module and verdict, prints each open requirement with the reviewer's evidence and file.
- The local databases `supportsync_programs*` on the owner's Mac hold only made-up data and stay there; a new machine starts with empty ones, `npm run seed` and its own `.env`.
