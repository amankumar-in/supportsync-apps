# Reports: handover

Owner: builder 22. Branch `area/reports`. Rows REPT-001 to 265 in `docs/requirements/tracker.csv`. Routes and rules: `docs/api/reports.md`.

## Done
- Library with views, folders with access, versions, favorites, home per role, builder with four formats, filters asked from the reader, search and columns in the result, exports, schedules.
- Dashboards: widgets of every kind, own and shared, per role, runs as the viewer.
- Copies for readers outside: totals under the small-number rule, or named members after a privacy review with one disclosure entry each.
- Required reports: counted figures, guide and edition, second approval, proof of sending.
- Reports of the front desk, the biller, the supervisor and the auditor. Charts in the answers of the assistant.
- Somebody without `rate.view` gets the counts of a money report; the amounts are left out by name.
- Required reports: checks that hold a report back, and a file with the receiver's own columns (`required-file.ts`). Quality results as FHIR or CSV (`quality/submission.ts`).
- Booked time beside open time (`BookedTime.tsx`), and the Practice management dashboard. A dashboard is offered only to people who may read at least one of its reports.

## Left
| Row | What is missing |
| --- | --- |
| REPT-211 | The CenCal member referral file. The same file was cut in plan files (EXCH-017), and no published layout was found. |
| REPT-146 | Separate marks for hidden numbers. They would tell a reader which number was small; `suppress.ts` hides that on purpose. |
| REPT-149 | Required reports go to the plan with exact figures, on purpose, and do not pass through the small-number rule. |

## Not looked at
- In a browser: access of a folder, sharing with names, the answer of a plan form, versions of a dashboard, and the phone after the last change of the filters.
- No real AI provider answered; the chart in an answer was tested with a fixed answer.

## Decisions and why
- A worked-out figure is a `fact` in `reports/sources.ts` with the SQL of the rest of the app, so a report and a screen cannot differ.
- Money is counted on charges, not claims: a corrected or second-payer claim holds the same charge again.
- `BEGINS_ON` (`exchange/contacts.ts`): a case entered late is in the file of the month in which it began.
- What a `useQuery` asks never counts as a change (`web/src/lib/refresh.ts`). Before, a page that asked with a POST reloaded itself without end: dashboards, how a report is counted, who gets a schedule, medication directions, the payment plan text and the Medicare setup.

## For the join
- Shared files changed: `platform/engine.ts` (`accessSql`), `web/src/lib/api.ts` and `refresh.ts`, `ui/Chart`, the assistant (`store`, `run`, `Panel`, `useChat`), `platform/save-rows.ts` in several lists, `billing/charge-extras.ts`, `planforms/steps.ts` and `hand.ts`, `exchange/outbound.ts`, `documents/record-copies.ts`, `test/security/caseload.db.test.ts`.
- `LIBRARY_VERSION` is 17 and not released yet: do not raise it again before the release.
- `casework/supervisor.ts` and `SupervisorHome.tsx`: take this branch. `reports/Approvals.tsx` belongs to programs.
