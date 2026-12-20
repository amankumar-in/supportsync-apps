# 00 SupportSync master requirements list: index

Prepared 20 December 2026. Status: draft for the owner's review. Nothing here is an approved release commitment. Every requirement row starts with the status "Not assessed".

## Purpose

SupportSync is a health record, customer relationship and claims product for community care agencies that serve Medicaid (Medi-Cal in California) and Medicare members. This folder is the single list of what the product must do. Builders build to it, and independent reviewers test the running product against it, row by row.

The list follows the owner's direction of 20 December 2026:

- Markets are Medicaid, Medicare and California DHCS (the Department of Health Care Services, which runs Medi-Cal). The first health plan is CenCal Health. More plans and their workflows are added over time.
- Client agencies arrive through a sales team or by booking a demo. Each client can reshape the product: workflows, fields, labels, dropdown values, layouts, stages, automation and roles.
- Eligibility checks use the EDI standard (X12 270 inquiry and 271 response).
- The CRM is a full CRM, not a side feature.
- Every module is measured against the best product in its category, with all of its subfeatures.
- The interface uses Ant Design with no inline styles. The product is self-hosted on Coolify.

## How to read the files

Each module file has four parts, in this order:

1. **What this module is.** Plain language. Each domain term is defined the first time it appears.
2. **Walk-through.** The main workflow as numbered steps with a fictional example (fictional names start with ZZTEST).
3. **Requirements.** Tables with six columns:
   - **ID**: a stable ID such as `SCHD-031`. Quote it in tickets, tests and review findings.
   - **Requirement**: one or two sentences a tester can check in the running product.
   - **Benchmark**: the product the row is measured against, with checklist item IDs (for example `CAL-025..033`). "Benchmark EHR" means the leading behavioral-health EHR this product competes with; its parity checks are cited by ID only (`M-…`, `H-…`, `P-…`).
   - **Research sources**: research feature IDs (`CM-`, `FM-`, `BL-`, `MB-`, `PL-`, `AI-`, `TR-`, `GR-`, `MK-`, `BZ-`, `PK-`, `MT-`), rule IDs, workflow step IDs (`step 2.4`) and digest sections, so each row traces back.
   - **Evidence**: one of five labels (below).
   - **Status**: `Not assessed` until a reviewer tests it.
4. **Conflicts and open decisions.** Where sources disagree: both sides, which side the research or the current official source supports, and the default the product uses until someone decides. A default is not an approval.

Range notation: `CAL-025..033` means items CAL-025 through CAL-033.

### Evidence labels

| Label | Meaning | Rows |
|---|---|---|
| Law/DHCS | Federal or state law, or a rule published by DHCS or CMS | 388 |
| Plan (public) | A health plan's published guide or form | 36 |
| SupportSync design | A product design choice from the research | 2,588 |
| Unconfirmed: needs contract or counsel | The research marks it unverified; it needs a plan's written answer, a contract or a lawyer. The product stores such values as settings marked "not confirmed" | 552 |
| Owner direction 20 Dec 2026 | Added because the owner's direction or a best-in-class benchmark requires it and the research lacks it | 1,786 |
| **Total** | | **5,350** |

## Modules

| # | File | ID code | Requirement rows |
|---|---|---|---|
| 01 | [Platform and security](01-platform-and-security.md) | PLAT | 279 |
| 02 | [Client customisation](02-client-customisation.md) | CUST | 239 |
| 03 | [CRM](03-crm.md) | SCRM | 243 |
| 04 | [Members and intake](04-members-and-intake.md) | MEMB | 233 |
| 05 | [Eligibility and authorizations](05-eligibility-and-authorizations.md) | ELIG | 250 |
| 06 | [Calendar and scheduling](06-calendar-and-scheduling.md) | SCHD | 254 |
| 07 | [Tasks and work management](07-tasks-and-work-management.md) | TASK | 248 |
| 08 | [Clinical documentation](08-clinical-documentation.md) | CLIN | 286 |
| 09 | [Forms, documents and e-signature](09-forms-documents-and-e-signature.md) | FORM | 262 |
| 10 | [Messaging and communications](10-messaging-and-communications.md) | COMM | 277 |
| 11 | [Billing and revenue cycle](11-billing-and-revenue-cycle.md) | BILL | 305 |
| 12 | [Plan data exchange](12-plan-data-exchange.md) | EXCH | 218 |
| 13 | [Workflows by program and plan](13-workflows-by-program-and-plan.md) | PROG | 262 |
| 14 | [Reporting and analytics](14-reporting-and-analytics.md) | REPT | 265 |
| 15 | [Member app and portal](15-member-app-and-portal.md) | PORT | 248 |
| 16 | [Telehealth, recording, transcription and AI assistance](16-telehealth-recording-transcription-ai.md) | TELE | 255 |
| 17 | [Compliance](17-compliance.md) | COMP | 236 |
| 18 | [Workforce, grants and marketing tools](18-workforce-grants-and-marketing.md) | WORK | 362 |
| 19 | [Platform console for SupportSync staff](19-platform-console.md) | CONS | 269 |
| 20 | [Migration and data import](20-migration-and-data-import.md) | MIGR | 119 |
| 21 | [Non-functional requirements](21-non-functional.md) | NFR | 240 |
| | **Total** | | **5,350** |

## Traceability summary

Coverage was checked by script on 20 December 2026. The script expands every ID and range in the Research sources column and the Benchmark column of all 21 files and compares them with the full ID lists taken from the research digests.

### Research feature IDs

| Prefix | Area | IDs in research | IDs cited in a requirement row |
|---|---|---|---|
| CM | Case management core | 94 | 94 |
| FM | Forms, documents, e-signature, readiness | 73 | 73 |
| BL | Billing, claims, revenue | 64 | 64 |
| MB | Member app and communications | 94 | 94 |
| PL | Platform, security, compliance, architecture | 206 | 206 |
| AI | AI assistant | 30 | 30 |
| TR | Training and supervised trainees | 27 | 27 |
| GR | Funding and grants | 18 | 18 |
| MK | Marketing tools | 16 | 16 |
| BZ | Business tools | 12 | 12 |
| PK | Packaging and entitlements | 22 | 22 |
| MT | Metrics and analytics | 16 | 16 |
| | **Total** | **672** | **672** |

### Benchmark checklist items (digest 10)

| Prefix | Category | Items | Covered | Owning module |
|---|---|---|---|---|
| CAL | Calendar and scheduling | 159 | 159 | 06 |
| CRM | CRM | 152 | 152 | 03 |
| TSK | Tasks and work management | 100 | 100 | 07 |
| MSG | Email, shared inbox, SMS, secure messaging | 107 | 107 | 10 |
| DOC | Documents and e-signature | 118 | 118 | 09 |
| FRM | Forms builder | 98 | 98 | 09 |
| CLN | Clinical documentation | 98 | 98 | 08 |
| CMG | Case management and care coordination | 89 | 89 | 04, 08, 12, 14 |
| RCM | Billing, revenue cycle and claims | 114 | 114 | 11, 05 |
| RPT | Reporting, analytics and dashboards | 76 | 76 | 14 |
| PRT | Member portal and mobile app | 92 | 92 | 15 |
| TEL | Telehealth, recording, transcription, AI notes | 85 | 85 | 16 |
| ADM | Administration and platform | 103 | 103 | 01, 02 |
| UXG | Global user experience | 122 | 122 | 21 |
| ERX | E-prescribing, medications and labs | 48 | 48 | 08 |
| HRC | HR, credentialing and training | 58 | 58 | 18 |
| | **Total** | **1,619** | **1,619** | |

### Benchmark EHR parity checks (digest 06)

All 286 parity checks are cited: 251 `M-` checks, 24 `H-` checks and 11 `P-` checks.

### IDs that could not be placed

None. Every research feature ID, every benchmark checklist item and every parity check appears in at least one requirement row.

### Limits of this check

- The script proves that each ID is cited. It does not prove that the row's wording captures everything the source says. A reviewer should sample rows against the digests.
- Most benchmark items come from product knowledge up to mid-2026, not from a line-by-line read of current vendor documentation (see the evidence note in digest 10).
- Several module writers reported that they did not complete a final full re-read of their file for plain language. An automated scan for names that must not appear in a public repository passed on every file.
- Some rows go beyond the digests and say so in their file: for example grievances and member incident reports (module 17), Medicare billing details (module 11) and the sales CRM (module 03).

## Top 30 open decisions for the owner

Each module file gives both sides and the default in use. Defaults are not approvals.

**Hosting, security and vendors**

1. **Where real member data may live.** The research assumed a public cloud with a signed business associate agreement (BAA, the contract HIPAA requires with any company that handles health information). The owner's direction is self-hosting on Coolify. Someone must choose the hosting provider and location and sign the agreement. Until then production holds fictional data only. (01, 17, 19, 21)
2. **How far client-defined roles go.** The research fixed 12 roles; the owner's direction lets clients create roles. Confirm which permissions stay locked (privacy officer, operator, trainee limits). Default: clients create and edit roles; a protected list stays locked. (01, 02)
3. **What no client may reconfigure.** Approve the guardrail list: legal steps, state code lists, audit, agency isolation. (02, 13)
4. **Who customizes.** The client's administrator, SupportSync's implementation team, or both; and whether changes need a sandbox and a second approver. (02)
5. **Sign-in policy.** Default: passkey or biometrics first; password plus a second factor is an agency option, off by default; email is never a sign-in factor. (01, 15)
6. **AI, video, speech-to-text and texting vendors.** None is chosen and none has a signed agreement. Until then AI, real video visits and real texting stay off for real members. (01, 10, 16)
7. **Penetration test and SOC 2.** Decide whether a penetration test happens before the first real data, and whether to pursue a SOC 2 report. (01)

**CenCal Health and the first program**

8. **CenCal Health's written answers.** Does it accept software-filled forms and electronic signatures, which routes are approved, and who are the named portal users? Until then staff fill the plan's own blank forms by hand. (09, 13, 19)
9. **Go-live readiness level.** The research demands level 3 for sign-off; the pilot was planned at level 0 to 2. (13, 19)
10. **Eligibility route.** Direct connection to CenCal Health, a clearinghouse, or both; and whether to request the trading partner agreement now. This is the longest lead-time item. (05)
11. **Claim route.** Portal, direct EDI or clearinghouse, and whether SupportSync may act as the agency's EDI agent. (11)
12. **What one ECM unit means for CenCal Health.** Per encounter, any started 15 minutes, or the "rule of eights". Until confirmed in writing, affected charges are held. (11)
13. **Plan file layouts.** The layout, schedule and route for the member file, the monthly return file and the outreach tracker are unconfirmed. Real import and export stay locked. (12, 14)
14. **Contract values.** Authorization periods, outreach period and attempts, renewal lead times and filing deadlines are settings marked "not confirmed" until the contract is read. (05, 07)
15. **Population of Focus criteria.** The 2024 referral standard and the 2026 policy guide differ. Default: keep both and flag differences as "needs review". The agency must also say which roles may tick the checklist. (04)
16. **Closed-loop referral statuses.** Two sources list different status values. Default: the five-value list; someone must read the final DHCS guidance. (12)

**Scope and money**

17. **Medicare timing.** Build Medicare eligibility and billing now (owner's markets) or defer (the newest research recommends a later phase). Default: build, keep routes off until an agency enrolls. (05, 11)
18. **Member billing.** Statements, copays and online payments. Default: built but off, and always refused for Medi-Cal covered services. (11, 15)
19. **Billing automation.** May scheduled batches, automatic posting and automatic secondary claims run? Default: a person releases every claim. (11)
20. **Pricing and packaging.** Prices, seat types and the definition of an "active member" are undecided. The price book and quotes ship with no amounts. (03, 19)
21. **Grants, marketing and business tools.** Core or add-ons, and in what order; the research places most of them in later releases. (18)
22. **Later programs.** Which programs the pilot agency delivers beyond ECM (Community Supports, community health worker, doula, reentry, foster care, county classes). All are defined but off. (13)
23. **E-prescribing, labs and certification.** Which vendors to contract, whether controlled substances are in scope, and whether to pursue health IT certification. (08, 14, 17)
24. **E-signature: build or buy.** And the budget for a certificate-based seal. (09)

**Privacy, law and member experience**

25. **Marketing to prospective members.** A lawyer must say where intake follow-up ends and marketing begins. Until then bulk sends and sequences to prospective members are off. (03)
26. **Recording and AI notes.** Does the pilot agency record visits or use AI notes at all? Consent wording needs a lawyer; the California all-party consent rule is enforced strictly meanwhile. The AI drafts only what was said, never clinical judgment. (16)
27. **Texting rules.** Staff free-text SMS to members is not offered; reminders carry no date or time unless the member opts in to details. Confirm or overturn. (10)
28. **Self-scheduling and calendar sync.** Online booking is built but off. Only neutral titles go to Google or Microsoft calendars. (06, 15)
29. **Retention, grievances and incidents.** Each agency's retention schedule needs written approval with counsel; grievance deadlines and reportable incident types must come from the plan contract. Until then nothing is disposed of. (17)
30. **Migration.** Who approves the migration in writing, what the agency's current system can export, and whether there is a parallel-run period. No real data can be uploaded until these are answered. (20)
