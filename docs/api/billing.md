# Billing and revenue cycle API

Server side of billing: charges from signed notes, checks and holds, claims, the 837P file and other outputs, answers from payers (999, 277CA, 835), posting, corrections, write-offs and reports. The screens come later; this is the contract they build on.

Code: `api/src/modules/billing/`, routes in `api/src/routes/billing.ts`, record types in `api/src/objects/billing.ts`. Tests: `api/test/billing/`.

## How billing works, in order

1. **A note is signed.** If it is billable and the contact took place, a **charge** (`service_line`) is created at once. The code and modifiers come from the contract's rates, chosen by the staff member's classification (clinical or non-clinical), the contact method (phone, video, text or email adds `GQ`) and whether it was an outreach attempt (`U8`). Units come from the contract's unit rule and the rule used is written on the charge. The price comes from the rate.
2. **The charge is checked.** Anything missing puts it **on hold** with the reason in plain words. When the missing fact is supplied (the rate is entered, coverage is verified, an authorization arrives, the note is signed) the charge is checked again without anyone touching it.
3. **Ready charges are built into claims**, one per member, payer, billing provider and month unless the contract says otherwise, at most 50 lines each.
4. **A person approves each claim.** The claim is checked first; errors block approval and warnings must be accepted. With "two people" switched on, the person who prepared a claim cannot approve it. Approval freezes a copy of the claim.
5. **Approved claims go into a batch**, which makes the exact 837P file, stores it with its SHA-256 and sends it once (download, Stedi, or recorded portal, paper or invoice submission).
6. **The payer answers.** A 999 says the file was readable. A 277CA says each claim was accepted for processing or rejected. An 835 says what was paid, adjusted and denied. Each is imported once, matched and applied; denials, underpayments and rejections become follow-up items with a deadline and a suggested next step.
7. **Corrections never rewrite history.** A sent claim is corrected with a replacement (frequency 7) or cancelled with a void (frequency 8); the original stays as sent. Postings are undone with reversing entries. Write-offs need a second person.

Terms: a *charge* is one billable service line. A *hold* stops a charge from being billed until something is fixed. *CARC* and *RARC* are the payer's reason and remark codes on a remittance. *Frequency code* marks a claim as original (1), replacement (7) or void (8).

## Conventions

- All routes are under `/api/billing`, need a signed-in member and the `x-agency-id` header, and return JSON. Errors are `{ code, message }` with a message that can be shown to the user as written.
- Lists (charges, claims, remittances, follow-up items, overpayments, batches) come from the general record routes, for example `POST /api/o/service_line/query` with filters. The routes below are the actions and the composed views.
- Money is a number with two decimals. Dates are `YYYY-MM-DD`.
- Records the billing engine owns cannot be created or have their status, amounts or links changed through the general record routes. That includes `service_line` status, `claim` status, `billing_transaction`, `remittance`, `remittance_line`, `claim_submission`, `billing_batch`, `edi_file` and `billing_period`. Use the routes here.

Permissions used (existing ones only): record permissions such as `service_line.view|create|edit`, `claim.view|create|edit`, `remittance.view`; `billing.submit` (approve, send, replace, void, accept a check); `billing.post` (import payer files, post, request a write-off); `billing.write_off` (approve write-offs, close or reopen a month); `reports.view` with `claim.view` for reports; `setup.agency` for billing settings.

## Record types

Existing types gained fields; new types are marked **new**.

| Type | What it is | Fields added or worth knowing |
|---|---|---|
| `payer_contract` | Terms with a payer for a program | `unit_rule`, `filing_rule` (`days_from_service` or `months_after_service_month`), `filing_months`, `timely_filing_days`, `reduction_tiers` (`[{ through, reduce_percent }]`), `claim_grouping` (`member_month`, `member_day`, `member_authorization`, `per_line`), `max_lines_per_claim`, `auth_required`, `auth_exempt_outreach`, `claim_filing_indicator`, `correction_days`, `dispute_days`, `terms_confirmed` |
| `rate` | Price of a code and modifiers under a contract | `staff_classification`, `telehealth`, `outreach`, `payment_basis`, `amount`, `charge_amount`, `max_units_per_day`, `max_units_per_month`, effective dates |
| `service_line` | Charge | `status` (`ready`, `held`, `non_billable`, `encounter_only`, `on_claim`, `paid`, `denied`, `written_off`), `hold_reason`, `hold_reasons`, `hold_detail`, `check_status` (`accepted`, `warn`, `review`, `refused`), `check_results.findings[]`, `unit_rule_used`, `overrides`, `auth_counted`, `encounter_only`, `is_outreach`, `telehealth`, `charge`, `expected`, `allowed`, `paid`, `adjusted`, `patient_responsibility`, `written_off`, `balance`, `result`, `filing_deadline`, `voided_at` |
| `claim` | Bill to a payer | `status` (`draft`, `approved`, `submitted`, `accepted`, `rejected`, `adjudicated`, `closed`, `voided`, `superseded`), `frequency` (`1`, `7`, `8`), `original_claim_id`, `primary_claim_id`, `payer_rank`, `prior_payments`, `snapshot`, `scrub_results`, `scrub_passed`, `prepared_by`, `approved_by`, `warnings_acknowledged`, `payer_claim_number`, `delay_reason`, totals |
| `claim_submission` | Each time a claim left | `route`, `transport`, `status` (`drafted`, `transmitted`, `received`, `accepted`, `rejected`), `file_content`, `file_sha256`, `interchange_control`, `group_control`, `set_control`, `ack_999_result`, `ack_277_result`, `errors` |
| `billing_batch` **new** | Claims sent together | `status` (`prepared`, `transmitted`, `acknowledged`, `rejected`, `failed`), `transport`, `file_content`, `file_sha256`, `idempotency_key`, `usage_indicator`, `ack_999_result` |
| `remittance`, `remittance_line` | Payment advice and its lines | `source` (`835`, `manual`), `total_paid`, `claims_paid`, `provider_adjustment_total`, `posted`, `unposted`, `balanced`, `issues`, deposit fields; per line `adjustments[] { group, reason, amount, meaning }`, `remark_codes`, `result`, `is_denial`, `is_reversal`, `posted`, `reversed`, `match_note` |
| `billing_transaction` **new** | Ledger entry | `type` (`payment`, `adjustment`, `other_adjustment`, `patient_responsibility`, `denial`, `write_off`, `patient_payment`, `refund`, `interest`, `provider_adjustment`, `recoupment`), `status` (`posted`, `pending_approval`, `rejected`, `reversed`), `amount`, `posted_on`, `group_code`, `reason_code`, `reverses_id` |
| `work_item` | Follow-up | `type` (`rejection`, `denial`, `underpayment`, `overpayment`, ...), `payer_reason_codes`, `payer_reason_text`, `root_cause`, `suggestion`, `amount`, `deadline` |
| `overpayment_case` **new** | Money that may have to go back | `status`, `cause`, `amount`, `identified_on`, `return_by` (filled in from the agency's return window, 60 days unless set shorter), `recouped` |
| `service_code` **new** | Code library | The 51 DHCS combinations for ECM and Community Supports are loaded the first time billing runs for an agency; agencies add, change or retire rows |
| `edi_file` **new** | Payer file as received | `kind` (`999`, `277ca`, `835`), `file_sha256`, `content`, `summary`, `exception_count` |
| `billing_period` **new** | A month, open or closed | `period` (`YYYY-MM`), `status`, `checklist`, `accepted_exceptions` |

A charge's balance is `charge - paid - adjusted - written_off`. Denied amounts and member responsibility stay in the balance until a person corrects, disputes, bills the next payer or writes them off.

## Settings and reference data

| Route | Returns |
|---|---|
| `GET /settings` | `{ settings, transports[], unitRules[] }` |
| `PATCH /settings` | Any part of the settings; returns `{ settings }` |
| `GET /reference/:list?q=` | `{ list, count, codes: [{ code, description }] }`. Lists: `carc`, `rarc`, `claim-status`, `claim-status-category`, `claim-payment-status`, `provider-adjustment`, `place-of-service`, `adjustment-group` |
| `POST /reference/service-codes/seed` | `{ added, source }` (adds the DHCS table if the library is empty) |
| `POST /units/preview` | Body `{ rule, minutes?, rate?, chargeRate?, basis? }`. Returns `{ units, rule, explanation, needsMinutes, notReportable, price }` |

Settings (stored on the agency): `separationOfDuty` (true), `documenterCannotApprove` (false), `writeOffSecondPerson` (true), `telehealthMethods`, `outreachNoteTypes`, `eligibilityWindow` (`same_month` or `same_day`), `billUnreachedAttempts` (false), `filingWarnDays` (30), `maxLinesPerClaim` (50), `underpaymentTolerance`, `contractualCarcs` (`45`, `253`), `caseRateCarcs` (empty), `autoPost`, `autoSecondary`, `overpaymentReturnDays` (60), `noResponseDays` (30), `claimsPerBatch` (100), and `edi { senderId, senderQualifier, submitterName, submitterId, contactName, contactPhone, contactEmail, usageIndicator, transport }`. `usageIndicator` starts as `T`: every file is marked as a test until an administrator changes it to `P`.

## Unit rules

| Rule | Result |
|---|---|
| `encounter`, `per_day`, `per_month` | 1 unit |
| `per_15_any` | Any part of 15 minutes counts: 1 to 15 = 1, 16 to 30 = 2 |
| `per_15_rule_of_8` | 8-minute rule: under 8 = 0 (not billable), 8 to 22 = 1, 23 to 37 = 2, 38 to 52 = 3 |
| `per_hour` | Whole hours; 30 minutes or more rounds up |

A rate with basis `per_encounter` or `per_diem` overrides the contract's rule. A `case_rate_month` rate carries the expected amount on the first service of the member's month; later services are `encounter_only` (billed, nothing expected). A missing or zero rate holds the charge as "Rate not set"; no amount is ever filled in.

## Charges

| Route | Body | Returns |
|---|---|---|
| `POST /charges` | `{ member_id, service_date, service_code, modifiers?, units?, minutes?, payer_id?, program_id?, episode_id?, place_of_service?, diagnoses?, rendering_user_id?, charge?, is_outreach?, telehealth?, start_time?, end_time? }` | `201 { charge }`. Refused when the code or the code and modifier combination is not in the code library |
| `POST /charges/from-note/:noteId` | | `{ created, line?, reason? }` (same as the automatic capture; safe to repeat) |
| `POST /charges/:id/recheck` | | `{ charge }` |
| `POST /charges/recheck` | `{ memberId?, payerId?, status? }` | `{ checked, ready, held }` |
| `POST /charges/:id/override` | `{ code, reason }` | `{ charge }`. Only `possible_duplicate`, `possible_overlap`, `past_timely_filing`, `daily_maximum`, `monthly_maximum` can be accepted by a person |
| `POST /charges/:id/non-billable` | `{ reason, void? }` | `{ charge }` (gives authorization units back) |
| `POST /charges/:id/restore` | | `{ charge }` |
| `PATCH /charges/:id/correct` | `{ reason, service_date?, service_code?, modifier_1..4?, units?, minutes?, charge?, place_of_service?, diagnosis_1..4?, authorization_id? }` | `{ charge }`. Only before the claim is approved, or inside a draft replacement |
| `GET /queue` | | `{ asOf, charges: { ready, encounter_only, held, deadline_risk, ready_amount, held_amount }, claims[], holds[] }` |

Each finding in `check_results.findings` is `{ code, level, reason, message, owner, overridable?, overridden? }`. Levels: `refuse` and `hold` stop the charge, `warning` must be accepted when the claim is approved, `info` records a check a person accepted.

| Finding | Hold reason | When |
|---|---|---|
| `unknown_code`, `unlisted_modifiers` | Other | Code or combination not in the code library (refused) |
| `note_not_signed` | Note not signed | |
| `missing_staff_classification` | Missing staff classification | |
| `missing_diagnosis` | Missing diagnosis | |
| `coverage_inactive` | Coverage inactive on date of service | No active coverage, or the latest eligibility check says inactive |
| `coverage_not_verified` | Coverage not verified | No eligibility check (or verification on the coverage) in the window |
| `no_authorization`, `outside_authorization_dates`, `authorization_units_used_up` | The matching reason | Contract requires authorization. `authorization.units_used` is the sum of units on charges counted against it and is released when a charge is held for units, marked not billable or voided |
| `rate_not_set`, `no_contract` | Rate not set | |
| `possible_duplicate` | Possible duplicate | Same member, date, code and modifiers; the later charge is held |
| `possible_overlap` | Possible overlap with another program | Same member, overlapping times, different programs |
| `daily_maximum`, `monthly_maximum` | Other | Rate's unit limits |
| `past_timely_filing` | Past timely filing | Past the last date the payer accepts the claim |
| `late_filing_reduction`, `filing_due_soon`, `no_filing_rule`, `terms_not_confirmed`, `other_coverage` | (warnings) | |
| `minutes_missing`, `unit_rule_missing`, `no_code`, `no_payer` | Other / Coverage not verified | |

## Claims

| Route | Body | Returns |
|---|---|---|
| `POST /claims/build` | `{ lineIds?, payerId?, programId?, memberId?, through? }` | `201 { claims[], skipped: [{ line, reason }] }` |
| `GET /claims/:id` | | `{ claim, document, lines[], submissions[], ledger[], workItems[], remittanceLines[], related[] }`. `document` is the claim as it would be sent |
| `POST /claims/:id/scrub` | | `{ claim, result: { passed, errors[], warnings[], checked_at } }`, each issue `{ code, message, field?, line? }` |
| `POST /claims/:id/approve` | `{ acknowledgeWarnings? }` | `{ claim }`. 403 when the same person prepared it and two people are required |
| `POST /claims/:id/return-to-draft` | `{ reason }` | `{ claim }` (approved and not sent, or rejected) |
| `POST /claims/:id/remove-line` | `{ lineId }` | `{ claim }` |
| `POST /claims/:id/replace` | `{ reason }` | `{ claim }`: a draft with frequency 7; the original becomes `superseded` |
| `POST /claims/:id/void` | `{ reason }` | `{ claim, voidClaim, overpayment }`. Not sent: charges go back to the queue. Sent: a draft void claim (frequency 8) is made, charges are voided, authorization units are released, and an overpayment case opens if the payer had paid |
| `POST /claims/:id/secondary` | | `{ claim, message }`: the claim to the member's next payer, carrying the first payer's decision |
| `GET /claims/:id/837` | `?download=1` for the text | `{ text, valid, errors[], note }` (preview with placeholder control numbers) |
| `GET /claims/:id/cms1500` | | `{ form, carrier, boxes: [{ box, label, value, note? }], lines[], pages }`, all 33 boxes; signature boxes are left empty |
| `GET /claims/:id/ub04` | | `{ form, boxes, lines[], pages, sheets }` for an institutional claim; `sheets` are the print cells of each page |
| `GET /claims/:id/print` | | `{ kind: 'ub04' | 'cms1500', data }`, the form this claim prints on |
| `PATCH /claims/:id/facility` | `{ form?, facility?, reset? }` | `{ claim }`: billing type and institutional details of a draft. Only values that differ from the standing ones are stored; `reset` clears them |
| `GET /claims/:id/worksheet` | | `{ claimNumber, payer, notice, fields: [{ item, label, value }], lines[], total }` for typing into a payer portal |
| `GET /claims/:id/invoice` | | DHCS minimum data elements under their printed labels (`provider`, `member`, `services[]`, `Invoice Amount`, `administrative`) plus `print` for a printable invoice |
| `POST /claims/:id/record-submission` | `{ route: 'portal'|'paper'|'invoice', payerClaimNumber?, sentAt?, confirmation? }` | `201 { claim, submission }`. Stores what was entered or mailed with its SHA-256 |
| `GET /claims/:id/filing` | | `{ terms, status: { deadline, finalDeadline, daysLeft, reducePercent, state, message }, submittedAt }` |

### The 837P file

Version 005010X222A1. One transaction set per claim, so a 999 can accept or reject each claim on its own.

- Envelope: `ISA`/`IEA`, `GS`/`GE`, `ST`/`SE` with control numbers kept per agency; `ISA15` is `T` or `P` from settings.
- 1000A submitter, 1000B receiver; 2000A (`PRV*BI` taxonomy) and 2010AA billing provider with `REF*EI`; 2010AB pay-to address when different; 2000B, 2010BA subscriber, 2010BB payer.
- 2300: `CLM` (place of service, `B`, frequency), `REF*G1` authorization, `REF*F8` original payer claim number for frequency 7 and 8, `HI` diagnoses without decimal points.
- 2310B rendering provider when every line has the same one; otherwise 2420A on each line that has an NPI.
- 2320, 2330A, 2330B and 2430 (`SVD`, `CAS`, `DTP*573`) on a claim to a later payer.
- 2400: `LX`, `SV1` with up to four modifiers, units and diagnosis pointers, `DTP*472`, `REF*6R` carrying the charge number (returned on the 835).

Every file passes a structure check before it is stored: ISA length, control numbers matching, segment and set counts, required loops, and the claim total equal to its lines.

## Batches and sending

| Route | Body | Returns |
|---|---|---|
| `POST /batches` | `{ claimIds[], transport?: 'download'|'stedi'|'sftp', idempotencyKey? }` | `201 { batch }`. One payer per batch. Repeating the call with the same claims returns the same batch |
| `GET /batches/:id` | | `{ batch, submissions[] }` |
| `GET /batches/:id/file` | | The 837P as a download, with `X-File-SHA256` |
| `POST /batches/:id/transmit` | `{ reference? }` | `{ batch, results: [{ file, ok, message }] }`. 409 if the batch was already sent |
| `GET /submissions/:id/file` | | The exact file or payload stored for one submission |

A claim can be in one open submission only; a file with the same SHA-256 is never sent twice. Transports: `download` (a person uploads the file, then calls transmit to record it), `stedi` (one claim per request to Stedi's raw X12 route, the file's SHA-256 sent as `Idempotency-Key`, needs `STEDI_API_KEY`), `sftp` (placeholder that reports it is not set up).

## Files from payers

| Route | Body | Returns |
|---|---|---|
| `POST /edi/parse` | `{ content }` | `{ kind, parsed }`. Reads only; nothing is stored |
| `POST /edi/import` | `{ content, fileName?, payerId?, post? }` | `201 { file, kind, summary }`. 409 when the same file was already imported |

- **999**: matched by group control number (`AK102`) and transaction control number (`AK202`). Accepted: submission `received`. Rejected: submission `rejected`, claim `rejected`, a `rejection` follow-up item with the segment and value at fault in plain words. `summary = { results: [{ claimId, setControl, accepted, message }], exceptions[], accepted, rejected }`.
- **277CA**: matched by claim number. Categories A3, A4, A6, A7, A8 or action `U` reject; otherwise the claim becomes `accepted` and the payer's claim number (`REF*1K`) is saved. `summary.results[] = { claimId, claimNumber, accepted, payerClaimNumber, codes, message }`.
- **835**: one `remittance` per transaction set. Claims are matched by our claim number (`CLP01`) then the payer's (`CLP07`); lines by `REF*6R`, then code, modifiers and date. Unmatched lines wait in the remittance's `unmatched` list. A file that does not add up (payment not equal to claims paid less provider-level adjustments) is stored but not posted. A payment with the same trace number for the same payer is refused. `summary.remittances[] = { remittanceId, number, payment, claims, unmatched, balanced, issues[], posted, denials, underpayments, message }`.

How an 835 line is posted:

| Payer decision | Ledger | Charge | Follow-up |
|---|---|---|---|
| Paid, at or above the expected amount | `payment`; `adjustment` for `CO-45` and other "paid as agreed" codes; `other_adjustment` for the rest | `paid` when the balance is zero | `overpayment` item if paid above the rate |
| Paid less than expected | Same | `paid` or `on_claim` | `underpayment` for the difference |
| Paid nothing with a denial reason, or claim status 4 | `denial` (does not reduce the balance) | `denied` | `denial` with root cause and next step from the reason code |
| Paid nothing, whole amount on the member (`PR`) | `patient_responsibility` | `on_claim` | `denial` item for a person to decide |
| Paid nothing, reported-only line or a reason in `caseRateCarcs` | `adjustment` | `paid`, result `zero_pay_encounter` | None |
| Reversal (claim status 22) | Negative `payment` and adjustments | Balance restored | Settles an open overpayment on the claim |
| `PLB` | `recoupment` (`WO`), `interest` (`L6`) or `provider_adjustment`, not tied to a claim | | `WO` settles or opens an overpayment case |

## Remittances and posting

| Route | Body | Returns |
|---|---|---|
| `POST /remittances` | `{ payerId, paymentDate, paymentReference?, paymentMethod?, totalPaid, notes?, post?, lines: [{ claimId, serviceLineId?, paid, allowed?, adjustments?: [{ group, reason, amount }], remarkCodes?, payerClaimNumber?, denied?, reversal? }] }` | `201 { remittance, problems[], posting }`. A line without `serviceLineId` is split across the claim's charges by size |
| `GET /remittances/:id` | | `{ remittance, hasFile, lines[], unmatched[], ledger[] }` with code meanings attached |
| `POST /remittances/:id/post` | `{ postingDate?, lineIds? }` | `{ remittance, posted, unmatched, denials, underpayments }` |
| `POST /remittances/:id/deposit` | `{ date, amount, reference? }` | `{ remittance }` with status `reconciled` or `variance` |
| `POST /remittance-lines/:id/match` | `{ claimId, serviceLineId }` | `{ line }` |
| `POST /remittance-lines/:id/reverse` | `{ reason }` | `{ line }` (opposite ledger entries; originals stay) |

`unposted = total_paid + provider_adjustment_total - posted`. A remittance is `reconciled` when the deposit equals `total_paid` and nothing is unposted. Nothing can be posted with a date in a closed month.

## Write-offs

| Route | Body | Returns |
|---|---|---|
| `POST /write-offs` | `{ claimId? | serviceLineId?, amount?, reason, notes? }` | `201 { requests[], message }` (waiting for approval) |
| `GET /write-offs/pending` | | `{ requests[], canApprove }` |
| `POST /write-offs/:id/approve` | `{ note? }` | `{ entry }`. Needs `billing.write_off`; not the person who asked when two people are required |
| `POST /write-offs/:id/reject` | `{ note }` | `{ entry }` |

## Member balance and statement (low priority)

| Route | Returns |
|---|---|
| `GET /members/:id/balance` | `{ memberId, balance, owed, paid, notice }` |
| `GET /members/:id/statement` | `{ member, statementDate, balance, owed, paid, lines[], payments[], notice }` |
| `POST /members/:id/payments` | Body `{ amount, date, reference?, serviceLineId?, refund? }`; returns `201 { entry }` |

The notice reminds staff that members with Medi-Cal cannot be billed for covered services.

## Reports

All under `/reports`, with `from` and `to` where a period applies (default: the last six months).

| Route | Returns |
|---|---|
| `GET /dashboard` | Charges and claims by status, follow-up by type, filing risk, no response, aging totals, days in AR, days to payment, clean claim rate, denial rate, top denial reasons, `ediMode` |
| `GET /ar-aging?by=payer|program&basis=submission|service&asOf=` | `{ buckets[], rows: [{ id, name, 0_30, 31_60, 61_90, 91_120, over_120, total, claims, charges }], totals }` |
| `GET /denials` | `{ linesAdjudicated, linesDenied, denialRate, amountDenied, denialRateByAmount, topReasons: [{ code, meaning, lines, amount }], byPayer[], rootCauses[], rejections }` |
| `GET /days-in-ar?asOf=` | `{ outstanding, chargesLast90Days, averageDailyCharges, daysInAr, daysToPayment: { median, p90, claims } }` |
| `GET /clean-claim-rate` | `{ submitted, decided, clean, cleanClaimRate, firstPassAcceptanceRate }` |
| `GET /activity` | `{ rows: [{ period, services, charges, expected, payments, memberPayments, adjustments, writeOffs, interest, providerAdjustments }], totals }` |
| `GET /unbilled` | `{ summary[], deadlineRisk, signedNotesWithoutCharge[], charges[] }` |
| `GET /holds` | `{ total, amount, byFirstReason[], byAnyReason[] }` |
| `GET /authorization-utilization?warnPercent=&warnDays=` | `{ rows: [{ ..., units_authorized, units_used, units_remaining, units_held, percent_used, days_left, flags[] }] }` |
| `GET /period-close?period=YYYY-MM` | `{ period, status, ready, items: [{ key, label, count, done }], totals }` |

`POST /periods/:period/close` with `{ acceptedExceptions? }` closes a month (open items must be worked or explained). `POST /periods/:period/reopen` with `{ reason }` reopens it; not by the person who closed it when two people are required.

## Setting up a payer's filing terms

Nothing about any payer is built in. For a contract that says "six months following the month of service, 25 percent less in months 7 to 9, 50 percent less in months 10 to 12, denied after month 12", enter: `filing_rule = months_after_service_month`, `filing_months = 6`, `reduction_tiers = [{ "through": 9, "reduce_percent": 25 }, { "through": 12, "reduce_percent": 50 }]`. Months are never turned into days. Leave `terms_confirmed` off until the signed contract has been checked; every claim then carries a warning.

## Events other modules can listen for

Billing changes its records through the record engine, so every change below sends the engine's normal record event (`onRecordEvent`, with `changes.<field>.from/to`). Workflows hook into these rather than into billing code. These transitions are kept stable.

| What happened | Record and change |
|---|---|
| A charge is ready to bill (queued) | `service_line.status` becomes `ready` (or `encounter_only` for a reported-only line) |
| A hold is released | `service_line.status` goes from `held` to `ready` or `encounter_only` |
| A charge is put on hold | `service_line.status` becomes `held`; `hold_reason` and `hold_reasons` say why |
| A claim is built | a `claim` is created with `status` `draft` |
| A claim is approved | `claim.status` goes from `draft` to `approved` |
| A claim is submitted | `claim.status` becomes `submitted` (batch sent, or a portal, paper or invoice submission recorded) |
| A claim is accepted for processing or rejected | `claim.status` becomes `accepted` or `rejected` (from a 999 or 277CA) |
| A remittance is posted | `remittance_line.posted` becomes true; `remittance.status` moves to `posting` and then `reconciled` |
| Paid compared with expected | after posting, `service_line.result` is set and `service_line.status` becomes `paid`, `denied` or `written_off`; an underpayment opens a `work_item` of type `underpayment` |
| The payer has decided a claim | `claim.status` becomes `adjudicated`, then `closed` when the balance reaches zero |

## Screens and the links they accept

Other screens can link straight into billing with these addresses.

- `/billing/charges?show=ready|held|encounter_only|deadline|on_claim|non_billable|all`, plus `member`, `payer`, `program`, `staff`, `hold`, `authorization`, `from`, `to`, `state` (a charge status, on the All tab), `charge=<id>` (opens the charge drawer) and `add=1` (opens charge entry). `status=` is read as `show=`.
- `/billing/claims?show=draft|approved|submitted|rejected|no_response|balance|all`, plus `member`, `payer`, `prepared`, `frequency` (1, 7 or 8), `batch` (a batch number), `from`, `to`, `state` (a claim status, on the All tab) and `q`. `status=` is read as `show=`.
- `/billing/claims/<id>?tab=lines|checks|forms|submissions|payments|follow-up|related|history`.
- `/billing/batches?show=prepared|waiting|acknowledged|problems|all` and `/billing/batches/<id>`.

## Work queues, claim status, authorization requests and bank deposits

- `GET /api/billing/work-queues`: every billing work queue with `count`, `amount` (dollars at stake), `oldest` (date of the oldest item; for the deadline queue, the earliest deadline), `dueSoon`, `overdue` and, for holds, one child row per hold reason.
- `POST /api/billing/status-inquiry` `{ claimIds }`: sends a 276 for sent claims to one payer and stores each 277 answer as a `claim_status_inquiry` record. It also sets `claim.last_status`. A "not found" or "returned" answer opens a `no_response` follow-up item. `POST /api/billing/status-inquiry/no-response` asks about every claim with no answer after the follow-up days. Answers come from a simulator until a connection is set up (see docs/billing-connections-plan.md).
- `POST /api/billing/authorizations/:id/request` `{ units, startDate, endDate, serviceCode?, diagnosis?, note? }`: sends a 278. It stores an `authorization_request` record and writes the plan's decision, number, dates and units back to the authorization. Answers come from a plan simulator for now.
- `POST /api/billing/deposits/import` `{ content, fileName? }` takes a bank CSV. `POST /api/billing/deposits` enters one deposit by hand. `POST /api/billing/deposits/:id/match` takes `{ remittanceId }` or `{ notPayer: true }`. `POST /api/billing/deposits/:id/unmatch` undoes a match. Deposits are matched automatically by trace number, then by a unique amount paid within five days.
- Remittance status `posted` means nothing is left to post and the remittance is waiting for its bank deposit.

## What is real and what is not yet

- Real and tested against a database: capture, checks and holds, the authorization units ledger, claim building, scrubbing, approval, batches, the 837P, 999, 277CA and 835 import and posting, manual remittances, reversals, replacements, voids, write-offs, claims to a later payer, month close and every report.
- Written but never run against the live service: the Stedi transport (no key on this machine).
- Placeholder: SFTP.
- Not built: 837I, 276/277 status inquiry, 275 attachments, appeal packets, card payments, statement printing and mailing, the DHCS invoice as a spreadsheet file.
