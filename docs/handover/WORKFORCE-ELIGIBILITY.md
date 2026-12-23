# Handover: workforce, eligibility, authorizations, coverage

Branch `area/eligibility-billing`. Main d34af258 is merged in. Written 2026-12-23.

## Done
- Eligibility, coverage and authorizations: joined to main earlier. New since: the last day of a member's appeal is proposed from `plan_requirement.appeal_days`; cases of type "reentry" count as ECM (`isEcmSql`); confirming an imported authorization asks for the plan's number.
- Time clock, time card, time off, one count of open cases (`workforce/caseloads.ts`).
- Supervision on one page, `/supervision` (`workforce/supervision.ts`, web `workforce/supervision/` and `clinical/supervision/`). The tabs Review queue and Documentation due belong to design.
- One license check: `licenseOf`, `licensesOf` (`workforce/license.ts`), `licenseProblem` (`workforce/logic.ts`). Used by the screening override, prescribing (`rx/rules.ts`) and billing (`billing/store.ts`). Incomplete licenses are listed in Credentials.
- Handing over work: `list_open_work_of_staff`, `hand_over_staff_work`; supervisors for their own team.
- Services by license level (WORK-050): `scopeWarning` in `license.ts`; list per level in Staff settings; warns in the calendar and on charges. Server tested. **Its screens were never looked at**, and the tracker row is not updated.

## Left, in order
1. Look at Staff settings > Services by license level, the calendar warning and the charge form (web, phone, dark). Then tracker WORK-050 and a help line.
2. "Record appeal": take the date from `appealDates` in `compliance/appeals.ts` once it is on main, and remove `get_authorization_appeal_period`. No second calculation.
3. Trainees: WORK-145 to 149 and 154.
4. Staff documents with expiry dates (WORK-011), contracts (329 to 331), recredentialing tasks (048), WORK-257, required training, double funding.
5. Open tracker rows, screen by screen: workforce and eligibility. The coordinator holds the list of cut and parked workforce rows; the tracker does not mark them yet.
6. Restyle of the remaining staff and funding pages.

## Known faults and limits
- Staff overview, Credentials and Staff settings still have the older look.
- Sessions signed before this version get their hours through the start step `supervision_hours`, without checking that the supervisor was of record that day.
- Unverified DEA registrations pass, and the license type is not checked for prescribing. Design takes both.
- The plan-change text in `eligibility/reviews.ts` has no test for "reentry".
- WORK-162 is partial: no trainee disclosures or sensitive-record grants on the supervisee list.
- The limit of six supervisees was read on a law mirror, not on the state's site.

## Decisions and why
- A license without expiration date, verification, type or standing does not count: a check without an answer must stop. Billing and prescribing ask only for dates and verification.
- Missing training and services outside a license level warn and never block, so no member goes without care.
- Approved hours change only by a new version with a reason; approving asks for the password or signing PIN, so the assistant cannot do it.
- Only the supervisor of record, or a substitute recorded for that day, approves what a trainee wrote.
- Weekly supervision figures show only after somebody confirmed them with a source.
- Why somebody is off is private (`privateOf` on the field).
- Org chart, grant budgets, comparing checks and messages sent to payers are off the screen; code, routes and data stay.
