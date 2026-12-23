# Programs, workflows, automation and approvals: handover (2026-12-23)

Branch `area/programs`. The commit that adds this page is the one to join. Main is not joined since `7f5b39b7`; expect conflicts in
`casework/closing.ts`, `programs/case-work.ts` and `programs/overlap.ts`. `casework/program-rules.ts` was already taken from `e5999342`.

## Done
- County referrals, program page, case and closing page, program rules, overlap of services, care after release treated as ECM.
- Workflow server: draft checked and tested on made-up cases, approval by a second person, history in words, exact conditions (`changed to` with several values, linked records, `owner`).
- Workflow builder, written new (`web/src/modules/workflow/builder`): chart, phases and list of steps, deadlines, people, start, review, cases, versions, library, settings.
- Workflow on a case, written new (`WorkflowTab`, `runtime/`): to do, phases, deadlines, history; one step panel with its form, dialogs for reassign, date, skip, reopen and completing without the record.
- A file given as proof of a step is now a document of the same member, checked by the server.

## Tested and not tested
Tested: `test/workflow`, action catalog, help, date and name tests; typecheck and lint. Pictures looked at: builder and case at web, phone, tablet and dark (not every panel in every size).
Clicked in a browser: testing a draft; a refused decision on a case.

**Not tested in the builder:**
- Saving, adding, moving and deleting steps, phases, deadlines, people and starting points on the new screens.
- Publish, ask for approval, approve, send back and withdraw by click. The dialogs were only looked at, with made-up answers; the server side has tests.
- Moving cases to another version, comparing versions that differ, export and import of a file, creating a workflow, installing from the library, saving settings.

**Not tested on a case:** a successful completion from the panel, the five dialogs' saves, starting a phase, starting or stopping a workflow, document proof (new server check, no test), the step panel opened from a task.
The approvals drawer got a small change (its facts) and was not opened with a real request.

## Left, in order
1. Click through the lists above and fix what fails. Add server tests: approval entry on a linked record, `changed_to` with several values, `owner` in a workflow, document of another member refused.
2. Help entry for the builder and the case tab, `pages-done.md`, tracker proof (PROG-025, 029, 030). None of it is written.
3. Automation: a page per rule with one Save (it has Save and Cancel twice), order of rules on screen (SCRM-019; `auto_rule.position` exists), SCRM-188 to 197: run on delete, start an approval, approved web addresses, visual canvas, guided questions, once or repeat with a preview, suggested next steps.
4. Approvals: `ApprovalsInbox`, `RecordApproval`, `ApprovalProcesses` and `reports/Approvals.tsx` in the new design with quiet row buttons; reassign, and decide from an emailed link after sign-in (SCRM-194).
5. Required marks for rule and approval forms (name, record type, one action, trigger field and date; step label and approver).
6. Programs: PROG-152, 157, 158, 162-164, 171, 174-177, 195, 197, 199, 204, 230-235, 249, 253-256, 258-262, 016, 024, 056, 078, 241, 244, 245, 247. Partly open: 033-035, 038, 039, 121-123, 127, 169, 170, 178, 179, 185, 200, 202, 203.
7. `ConsentBasisPanel` (from the forms area) in the details of the case page.

Parked until the owner decides (start none, delete none): CUST-107, 111, 115, 121-124, 132, 133, 136, 139; PROG-014, 015, 026, 180, 250-252, 257; the readiness level on each case (PROG-001).

## Known faults
- `tracked` in `intake/loop.ts` lists only `ecm` and `cs`, so care after release (`reentry`) has no referral status for the plan. Ask `isEcmType` there.
- Charges after a release stay on hold until a billing source is found.
- In the CenCal template nothing leads to "CenCal assigns a member" and "Alternative entry"; two deadlines have the same name.
- The approvals and automation screens still have refresh buttons, solid buttons on every row, and some raw codes (step type, trigger type, status, approver type). `RecordApproval` reads a failed question as "no approvals" (`.catch(() => [])`).
- Two older tests fail on Windows only or on wording: `clinical/note-rules.db.test.ts` (path separators), `clinical/workflow.db.test.ts` (one sentence).

## Decisions and why
- A step is finished in its panel, not in a second dialog; other actions close the panel first, because a dialog never stands on a panel.
- A step that a record proves has no Complete button. A supervisor can complete it without the record, with a reason.
- A deadline nobody confirmed shows as "Not confirmed", never as a due date.
- A draft that a second person can approve is not published by its author; only where nobody else may approve can the author publish.
- Template notes and label definitions are no longer shown to staff: they were written for the makers of the template.
- Setup history registers the items `workflow`, `automation` and `approval`; do not build a second history page.
- Shared parts changed: `FilterBuilder` exports `OPS` and `ValueInput`, `MergeEditor` has `plain`, `lib/format` has `count`, and in `app.css` a phone row leaves room for its menu. `Ask` and `FormPanel` in programs now mark optional fields.
