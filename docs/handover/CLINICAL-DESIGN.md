# Handover: design and clinical (2026-12-23)

Branch `redesign/core`. It contains `main` up to b62d1ff7. After that merge: types, lint and style check pass, and the tests of reports, portal, meds,
health-exchange, clinical, help and names pass (503). Scheduling, visits, rx, platform and assistant were not run again after it.

**Tests now need PostgreSQL 15.** `modules/reports/sources.ts` uses `security_invoker`; on version 14 every database test stops at the start, and the server is expected to fail too.

## Done
- Shared look: tokens, theme, shell, `web/src/ui`, dates (`platform/pickers.tsx`), notices in one line under the top bar (`ui/Notices.tsx`), way back (`lib/way-back.ts`). Rules: `docs/design-rules.md`. Finished pages: `docs/requirements/pages-done.md`.
- Clinical: care plan, prescribing, notes and note rules, group sessions, assessments, health record, orders, results, medication administration.
- Notes shared with the member after signing, held only on a legal ground (`portal/release.ts`; `openHold` answers whether a note is held, why and by whom).
- Home for every role. Roles without a dashboard see what waits for them (`home/waiting.ts`).

## Left, in order
1. **Join the supervision page** of branch `area/eligibility-billing` (3ac0767b, 7f7ea7f5). `/supervision` stays the one page.
2. **Review queue and Documentation due** (`web/src/modules/clinical/supervision`), still in the old look. Nothing of this was started. Open rows: CLIN-259, 260, 262, 263, 264, 266, 267, 268, 270, 272, 273.
   - `review_item.checklist` is stored and never shown (CLIN-260). Differences since the last review are missing (260, 263).
   - A reviewer by type and program is set in the care plan settings (`careplan/PlanSettings.tsx`); a role cannot be named (262).
   - Keep the rule of that branch: only the supervisor of record or a recorded substitute of that day may co-sign or approve.
   - "Authorizations ending" in `clinical/supervision.ts` reads the episode's benefit end. It should count authorizations.
3. **Consents as shown in the case** (`clinical/consents`), still in the old look. Signing and the consent register belong to `modules/consents`.
4. **A member asks for a review of a held note**: `askNoteReview` opens a task. It should open the second review for withheld records in compliance, which is now in `main`.
5. Member website with a clinical side: PORT-135, 174, 176, 177, 182. PORT-168, PORT-171 and CLIN-066 need a new look after the note release; their tracker rows are old.
6. Printed output of notes and forms: CLIN-276 to 286.

## Known faults and gaps
- Growth percentiles are empty until the national growth tables are loaded (`src/scripts/load-growth.ts`). The files were not downloaded. `growth_reference` has no agency column because it holds published values.
- Uploading an outside record with restricted entries was reported to fail with "Document not found" for someone who may not see them (`confirmMember`). Not checked.
- The phone card of a medication order was reported to repeat "Member". Diagnosis search shows rare codes first.
- The note hold asks the person to confirm that they treat the member; the chart is not checked. Its list of licenses can be wider now that nurse and assistant types exist.
- `CLIN-098`: the help label "Record billing readiness" has no screen in `main`; look at commit 5b4d3443.
- Not looked at: results above the order details after the last change, signing an order in the browser, printed requisition and labels, group note signature, dialogs inside a video visit, group sessions on a tablet, the "Your role does not include this page" screen for each role. Real phones and a real screen reader were not tried.

## Decisions and why
- Only a verified full license as physician, nurse practitioner or physician assistant may prescribe, with a verified DEA registration in force: an unverified license must not send a prescription. The law was read on a copy of the code, not on the state's site.
- A result is filed by itself only when the order number, the name and the birth date agree. A restricted result is never shared by itself.
- Each member of a shared appointment has their own note (`note.appointment_id`), so no chart shows another member.
- A typed date that is not finished empties the field and says so; before, the old date came back unseen.
- Results stand above the order: they are why the page is opened.
- Parked by the owner, start none and delete none: CLIN-004, 015, 057, 084, 092, 093, 134, 190, 214, 244; TASK-223, 229, 231, 238; CUST-083.
