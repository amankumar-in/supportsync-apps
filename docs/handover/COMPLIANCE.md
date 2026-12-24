# Handover: clinical documentation and compliance (CLIN and COMP rows)

Updated 2026-12-24, branch `area/clinical`. The tracker says row by row what is met and where.

## Where things are
| Work | Code |
| --- | --- |
| Notes, signing, supervision, corrections, plan reviews | `api/src/modules/clinical`, `web/src/modules/clinical` |
| Printing a chart, trainees | `clinical/chart-paper.ts`, `clinical/trainees.ts` |
| Vital signs, ranges, growth percentiles | `clinical/health-record.ts`, `vital-ranges.ts`, `growth.ts` |
| Consents an agency asks for, by program, plan and county | `consents/policy.ts` |
| Privacy incidents, their evidence, notices | `compliance/incidents.ts`, `evidence.ts`, `notices.ts` |
| Records requests, packets, second reviews, corrections | `compliance/requests.ts`, `packet.ts`, `packet-sources.ts`, `note-review.ts`, `amendments.ts` |
| Grievances and appeals | `compliance/grievances.ts`, `appeals.ts`, `letters.ts` |
| Legal holds and retention | `platform/holds.ts`, `compliance/keeping.ts` |
| Duties, policies, access reviews, chart audits, compliance calendar | `compliance/program.ts`, `chart-audits.ts`, `clocks.ts`, `work.ts` |
| Outside auditors | `compliance/auditors.ts`, `platform/auditor-scope.ts` |
| Working while the system is down, SupportSync's own incidents | `compliance/downtime.ts`, `compliance/service-incidents.ts` |
| Confidential addresses | `platform/confidential-address.ts` |
| End of an agreement, export, deletion with proof | `platform-console/tenants/closing.ts`, `export/agency-export.ts` |
| Working offline | `modules/offline`, `web/src/lib/offline`, `web/src/modules/offline` |
| Location of a community visit | `scheduling/visit-location.ts` |

## Legal holds and retention: what is safe to rely on
- A hold on a member, an Episode or the whole agency, with or without dates. In doubt a record counts as held. It stops every deletion by the engine, and code that deletes by itself asks `refuseHeld` or `heldIds`.
- Erasing for good also asks the retention schedule (`refuseKept`). All periods start as "Not confirmed", and nothing is erased by a period nobody confirmed.
- The longest of the agency's period, a plan's and a contract term applies, and the answer names it. While a contract runs or an audit is open, nothing is free.

## Open, and why
- COMP-001: the compliance pages stand under one tab. A menu area of their own needs the owner's decision.
- COMP-091: no health plan's own layout for the grievance log is confirmed, so the export is the general one.
- COMP-188: a Social Security number can be stored when an agency turns the field on; the retention schedule says so.
- CLIN-041: the browser's spell check only. Dictation comes from the phone's or computer's own keyboard; dictation inside the product needs a speech service with an agreement.
- CLIN-211: under 2 years the percentiles need the World Health Organization's tables, which have their own terms of use (`api/src/scripts/load-growth.ts` loads them).
- CLIN-218, 222, 225, 227, 228, 232: built up to the connection; a prescribing network and drug data are outside services.

## Decisions and why
- A hold's coverage never changes after it is placed: place a new one and release the old, so nothing drops out unseen.
- Whoever changed a line of the schedule cannot approve it; approval needs the signed page.
- A grievance goes into a records packet only when the Privacy Officer adds it, without the internal findings.
- The last day to appeal comes only from `appealDates` (`compliance/appeals.ts`).
- Offline a person may open the device with a password that counts only there, because a passkey cannot unlock a page that was reloaded without a connection on every phone. It ends 24 hours after the last sign-in.
