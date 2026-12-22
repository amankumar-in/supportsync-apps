# Parked until the missing modules are built

Set aside on 22 December 2026. Each item is picked up after the build, or earlier only if it blocks a module.

## New-member walk on live
Proven through the screens: referral, member, eligibility, acceptance, outreach, AB 133 answers, population check, consent form prepared and sent for signature.
Not proven: the member's signature, consent on file, first signed note and enrollment, authorization, assessment (Form C), care plan (Form D), billing, plan files, referral out, transition, appointment and video visit, closing.
Also to check: eligibility after 4 PM Pacific, member details in the plan file match review, outreach draft going out of date, the Withdraw button, Caseloads.

## Page widths
`node e2e/overflow.mjs` measures sideways scrolling at 1531, 1024, 768 and 390 pixels. 76 of 116 pages scroll sideways.
The page itself scrolls: /reports/new (all widths), /visits/history, /documents, /exchange?tab=setup, and on phones /referrals-out, /notifications, /setup/forms, /reports/ecm-summary.
Tables wider than their frame on a desktop: members, referrals, episodes, authorizations, notes, coverage, charges, claims, remittances, batches, follow-up, billing setup, funding, message templates, record types, audit trail. Solve in the shared DataTable first.

## Other Medium findings
- Report builder: the Properties panel covers the preview.
- Raw codes and ids on screen ("terms_not_confirmed", contract ids, "in_person reached", "ascmi_ab133"); ISO dates.
- "Charge needs a code": one task for each note.
- Old hospital events open in Transitions.
- A note that fails to save says so only in a tooltip while Sign is offered.
- Authorization conflict message lacks the year.
- Interpreter not preselected from the member's language.
- Staff assignment: empty columns.
- Community Supports workflow set to start by itself but not published.
- Outreach shows "No voicemail / texting / email / mail" for a member who was never asked.

## Automated tests
Move the browser checks from the demo agency to an agency of their own.

## Known limits
- The live API lists the speech server address for previews only, so live notes may not reach it. Check it with a call.
- Compliance: a broken console audit trail shows on the console page but does not open a security incident by itself, and
  the yearly test of incident contacts is a compliance duty, not a screen of its own.
- Overlapping speech in two languages in live notes.
- State consent forms are on file in English only; the other editions need a person to approve the download.
- Invitation links are copied, not emailed. Teams meeting rows have not been tested.
