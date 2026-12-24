# Handover: forms, plan forms, documents, signing, consents

Branch `area/forms`, 23 December 2026. Requirements: `docs/requirements/09` (FORM) and the signing and form rows of `15` (PORT). The tracker holds the verdict and proof of each row.

## Done
- **Plan forms:** the 12 CenCal ECM forms and the state's 2 sharing forms on the original PDF, as pages or as a list. Every box has its full printed name (`planforms/maps/names.json`, guarded by `test/planforms/names.test.ts`), "choose one" takes one, date boxes are date fields. Clinical approval, billing readiness and the plan's answer are three statuses.
- **Form builder, packets, responses, private links, forms in the member website,** a device handed over for one form.
- **Documents:** library, sharing, holds, sealing, checking for changes.
- **Signing and consents:** link, in person, on paper, verbal, during a video visit, several signers, English and Spanish.
- **Who signs:** one function, `basisOf` in `documents/who-signs.ts`. The ages and their sources stand only in `documents/minor-rules.ts`. The basis is kept with each signature and never changes.

## State on 24 December 2026, branch `area/member-website`
Forms work moved to a new builder here. 69 FORM rows are still partial or missing in the tracker (FORM-023 and 168 missing, the rest partial). Types pass on every commit.

### Built, not yet looked at on screen
- PDF reader with pages, thumbnails and search (FORM-166): looked at on web and phone with a text file. Not seen: tablet thumbnails, a scanned file.
- "Replace the file" on a signature request (FORM-224): tested on the server, dialog never opened.
- "Everyone on the call agreed to the recording" in the verbal consent dialog and the consent wizard (FORM-219).
- Inbox, "To-do for the member": the new choices Fill in a form and Sign a document (COMM-106).
- Plan forms: finalize checklist and preview (FORM-139), stage filter on the case's Forms tab (FORM-133), "Manual (level 0)" over the steps of a form worked by hand.
- Password link shown instead of an email while email is held (Users, and the console's agency page).

### Built, not yet tested
- The referrer's three boxes on the CenCal ECM form (MEMB-098): not run against a filled form.
- FORM-208 was judged met by reading the code; the parent's to-do list was not opened.
- No copy review, no full test run, no whole-app lint since these changes.

### Not started
FORM-011, 018, 023, 043, 048, 056, 057, 061, 064, 065, 074 (task for the forms steward), 075 to 078, 103, 104, 110 to 115, 120, 124 to 128, 134 to 138, 143 (no virus scanner), 152, 160, 163 (an upload link does not carry the request), 168 (out of scope), 173, 174, 176, 178, 179, 180, 184, 187, 191 to 197, 202, 203, 218, 221, 222, 225, 228, 231, 232, 235, 243, 247, 256 to 259. FORM-144 and 147 look already met: check them and record it. Each row's note in `docs/requirements/tracker.csv` says what is there.

### Also open
- `members` fields: emancipation is now connected (`emancipatedOf` in `documents/who-signs.ts`). Still not connected: `outside_safety_hold` is not selected by the queries that feed `helperProblem`, and `authority_document_id` is not in the words of the basis.
- `ResponsePage.tsx`: show "Confirmed by the member" from `carried.confirmed`; ask for verifying once.
- The member website's own preview is still blank on many phones for some files (`portal/documents.tsx`, `portal/pdf.tsx`).

### Traps
- A screen or query that builds `MemberFacts` must select `emancipated_basis` and `emancipated_on`, or an emancipated minor is treated as a child.
- A new staff route must be listed in the assistant's catalog; then `npm run assistant:inputs` in `api`, and `test/assistant/catalog.test.ts` holds the list of skipped routes.
- `AiWords`, reader bars and other things drawn over the preview must use the product's color names: antd variables are not defined there.

## Faults and risks known
- A member's own permission from 12 to 17 (new, `consents/send.ts`, `test/consents/own-permission.db.test.ts`): it isn't renewed by itself (it ends after a year or at 18), "Record paper consent" doesn't offer it (use Send consents, On paper), and under a safety hold it can't be given yet. The helper's view in the member website follows from tested rules but wasn't opened in a browser. **Check before real use: records requests and exports don't treat this consent as hidden from a parent yet.**
- On a touch screen, typing a date key by key can turn into another date (`platform/pickers.tsx`). Seen only in an emulated phone.
- The lines on California Family Code 6929, 7002 and 6922 come from summaries. Compare them with the state's own text. 42 CFR 2.14 was read at ecfr.gov.
- No virus scanner, fax service, incoming mail or signing certificate is connected; the code waits for each.
- The Spanish names of relationships, and the starter consent wording, still need a translator and a lawyer.

## Decisions and why
- Website access is not authority: a parent, guardian, conservator or agent with checked authority may sign without it.
- Under 12 the parent signs. The child signs too only when substance use treatment information is to be shared (42 CFR 2.14(b)). From 12 to 17 only the member can permit sharing it (2.14(a)), and no page or paper for the parent may hint at it.
- A power of attorney counts only when staff recorded that it covers health care.
- Under a safety hold every helper counts as covered by it until staff say otherwise. If nobody may sign, a supervisor gets a task and care goes on.
- Whether a plan accepts a verbal consent stands on the plan's page, not in an agency setting.
- The question before signing, the body diagram, storage limits, Lock and Check out were taken off the screens by the owner; code and data stay.
- The assistant never fills in coverage, authorization, eligibility, a representative or a consent.
- Parked by the owner: FORM-005, 020, 021, 022, 030, 188, 211, 262, PORT-107 to 109.
