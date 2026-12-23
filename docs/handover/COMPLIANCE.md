# Handover: compliance (COMP rows)

Written 2026-12-23. Tracker: 116 met, 70 partial, 50 missing of 236; many of the missing ones are cut or belong to other areas.

## Legal holds and retention: what is safe to rely on
**Safe to use, with tests** (`api/test/compliance/keeping.db.test.ts`)
- A hold on a member, an Episode or the whole agency, with or without dates (`api/src/platform/holds.ts`). In doubt a record counts as held.
- It stops: deleting a record through the engine, moving a document to Trash, deleting it or a version for good, taking its member or Episode off, deleting session recordings and dictations (by hand and on schedule), and wiping a note on a partner.
- Other staff are told only that the record cannot be deleted. Releasing a hold and changing or approving a period are refused by the server without a password.
- A member's document cannot be deleted for good before its line of the schedule is approved.

**Not safe to rely on yet**
- The schedule (`compliance/keeping.ts`) is asked only when a document or a version is deleted for good. Recordings, dictations, messages, drafts and migration files follow their own periods. Moving to Trash is not stopped by the schedule, because nothing is erased.
- Not every way of erasing was checked. Still to check against holds: merging two members, member website uploads and messages, plan file rows, and any `delete from` outside the engine.
- Nothing deletes a whole agency by these rules. That job must call `heldIds(agencyId, object, ids)` and `keeping(ctx, object, id)` and report what it left.
- All periods start as "Not confirmed". The start date is worked out from the dates on file: contracts, coverage, notes, audits. Payer contracts that are not entered are not counted. Counsel should confirm the periods before anything is erased by them.
- State law texts were read as published by a legal publisher, because the legislature's site refuses automated reading: Welfare and Institutions Code 14124.1, Health and Safety Code 123145. The federal texts came from the eCFR.
- Typing the password in the browser for these steps was not walked; the server's refusal was checked. Tablet width was not looked at.

## Done
Privacy incidents, disclosure log, records requests, grievances and appeals (staff, letters, report, member website in English and Spanish), Compliance program page (`/compliance/program`), legal holds and retention pages.

## Left, in this order
1. Replace `compliance/license.ts` with `licenseOf` in `workforce/license.ts`, naming the accepted types. A registration or an unverified license must not be enough to withhold records. Used in `requests.ts` and `routes/compliance.ts`.
2. A second review that starts from one held note (`portal_note_hold`), without a records request; the packet shows such a hold to the reviewer.
3. Lines for grievances, incidents and requests in `test/security/caseload.db.test.ts`; member pickers use the lookup route.
4. Check the ways of erasing listed above. Show a member's holds on their Compliance tab (`GET /api/compliance/holds/of/:id` exists, no screen uses it).
5. Member incident reports by type, with clocks, proof and mandated report guidance (COMP-066, 068, 069, 071, 073).
6. Compliance home and Reports on the new page frame, compliance calendar (219), access reviews (107), small counts hidden in reports.
7. Chart review sampling (228, with CLIN-264).
8. Incident contacts (056), a dated plan review with its file, SupportSync's own incidents shown to the agency (026), printable list of the day (062).
9. Settings page with plan requirements (048). Help articles for legal holds and the retention schedule: not written.

## Known faults
- Compliance home, Reports and Settings use the old frame; sections in Reports stand too close.
- No health plan's own layout for the grievance log is confirmed, so the export is general (091 partial).
- The Duties, Policies, Corrective actions and Access reviews tabs only moved to the new page. Their dialogs were not redesigned.

## Decisions and why
- A hold's coverage never changes after it is placed: place a new one and release the old, so nothing drops out unseen.
- After a release, records wait for the next review of the schedule. The comparison is by day, so a review on the day of the release does not count.
- Of the agency's period, a plan's (`plan_requirement.retention_years`) and a contract term, the longest applies, and the answer names it. While a contract runs or an audit is open, nothing is free.
- Whoever changed a line cannot approve it; approval needs the signed page.
- A grievance goes into a records packet only when the Privacy Officer adds it, without the internal findings.
- The last day to appeal comes only from `appealDates` (`compliance/appeals.ts`).
