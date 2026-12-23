# Handover: forms, plan forms, documents, signing, consents

Branch `area/forms`, 23 December 2026. Requirements: `docs/requirements/09` (FORM) and the signing and form rows of `15` (PORT). The tracker holds the verdict and proof of each row.

## Done
- **Plan forms:** the 12 CenCal ECM forms and the state's 2 sharing forms on the original PDF, as pages or as a list. Every box has its full printed name (`planforms/maps/names.json`, guarded by `test/planforms/names.test.ts`), "choose one" takes one, date boxes are date fields. Clinical approval, billing readiness and the plan's answer are three statuses.
- **Form builder, packets, responses, private links, forms in the member website,** a device handed over for one form.
- **Documents:** library, sharing, holds, sealing, checking for changes.
- **Signing and consents:** link, in person, on paper, verbal, during a video visit, several signers, English and Spanish.
- **Who signs:** one function, `basisOf` in `documents/who-signs.ts`. The ages and their sources stand only in `documents/minor-rules.ts`. The basis is kept with each signature and never changes.

## Left, in this order
1. Join `area/members` and connect its fields: `emancipated_basis` and `emancipated_on` in `emancipatedOf` (`documents/basis.ts`; a parent then stops counting in `authorityFor`), `outside_safety_hold` (same name in `who-signs.ts`; add it to the queries that feed `helperProblem`), `authority_document_id` in the words of the basis. Until then nobody is emancipated and nobody is outside a hold.
2. Put `ConsentBasisPanel` (`web/src/modules/consents/ConsentBasis.tsx`, takes `memberId`) on the case page.
3. Member website, `portal/wired.ts`, `listForms`: hide forms marked sensitive from helpers; Spanish titles for Spanish readers.
4. `ResponsePage.tsx`: show "Confirmed by the member" from `carried.confirmed`; no "Not signed" on a form without a signature; ask for verifying once.
5. PDF viewer with page thumbnails and search (FORM-166): written on branch `area/forms-pdf-reader`, types clean, never run. It needs a look, tests (above all the right to `GET /api/documents/:id/text`), and then its use in the member website, where the preview is blank on many phones (`portal/documents.tsx`).
6. Signing: replace the document of a sent request (FORM-224), "must read before signing" (FORM-200), fields that share one value (FORM-198).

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
