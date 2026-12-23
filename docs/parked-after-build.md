# Parked until the missing modules are built

Set aside on 22 December 2026. Each item is picked up after the build, or earlier only if it blocks a module.

## New-member walk on live
Proven through the screens: referral, member, eligibility, acceptance, outreach, AB 133 answers, population check, consent form prepared and sent for signature.
Not proven: the member's signature, consent on file, first signed note and enrollment, authorization, assessment (Form C), care plan (Form D), billing, plan files, referral out, transition, appointment and video visit, closing.
Also to check: eligibility after 4 PM Pacific, member details in the plan file match review, outreach draft going out of date, the Withdraw button, Caseloads.

## Page widths
`node e2e/overflow.mjs` measures sideways scrolling. No page scrolls as a whole any more. Wide tables scroll inside their frame and keep their first column in view.

## Still open
- Diagnosis search uses a starter list until the ICD-10-CM file is loaded (needs the owner's yes to the download).

## Automated tests
Move the browser checks from the demo agency to an agency of their own.

## Known limits
- The live API lists the speech server address for previews only, so live notes may not reach it. Check it with a call.
- Compliance: a broken console audit trail shows on the console page but does not open a security incident by itself, and
  the yearly test of incident contacts is a compliance duty, not a screen of its own.
- Overlapping speech in two languages in live notes.
- State consent forms are on file in English only; the other editions need a person to approve the download.
- Invitation links are copied, not emailed. Teams meeting rows have not been tested.

## Before the first real client
- Take Operator access off the builder's demo account.
- Change the shared password of the demo accounts, or close those accounts.
