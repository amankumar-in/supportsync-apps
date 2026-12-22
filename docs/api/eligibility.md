# Eligibility API

Insurance eligibility checks with the X12 270 (question) and 271 (answer), version 005010X279A1.
Code: `api/src/modules/eligibility/`, routes in `api/src/routes/eligibility.ts`, tests in `api/test/eligibility/`.

Plain-language terms used below:
- **Eligibility check**: asking a payer "is this person covered on this date, and for what?".
- **270 / 271**: the standard electronic question and answer. **999** and **TA1** are replies that say "your message was badly formed", with no answer about the member.
- **Share of cost**: the amount a Medi-Cal member must pay each month before Medi-Cal pays (the 271 calls it spend-down).
- **Aid code**: the two-character Medi-Cal code for the program a member qualifies under.
- **Transport**: how the question reaches the payer.

All routes need a signed-in user and the `x-agency-id` header. Errors are `{ code, message, fields? }`; `message` is written to be shown as it is.

## What is real and what is simulated

| Part | State |
|---|---|
| 270 builder, 271 / 999 / TA1 reader, change detection, retry | Real, our own code, unit tested (52 tests). No vendor library. |
| `simulator` transport (the default) | Real 270 in, real 271 text out, **fictional answers**. Nothing leaves the server. |
| `stedi` transport | Real HTTPS call to Stedi's raw X12 endpoint with `STEDI_API_KEY`. Tested against a fake server only; **not yet run against Stedi** (no key on this machine). |
| `caqh_core` transport | Real CAQH CORE vC2.2.0 SOAP 1.2 real-time envelope with a WS-Security username token. Tested against a fake server only; **not run against CenCal** (needs their Trading Partner Agreement, address and sign-in). HTTP MIME multipart is not built. |
| `manual` | Staff record what the payer's portal showed, with an evidence note. |
| Medi-Cal aid code and county | Read from the subscriber's county (N4), reference segments and message text. The text patterns are our own reading; they have **not been checked against a real Medi-Cal or CenCal 271**. |

## Which transport is used

1. The payer's `eligibility_transport` field (`simulator`, `stedi`, `caqh_core`, `manual`), unless it is `default` or empty.
2. Else the agency setting `settings.eligibility.transport`.
3. Else the server's `ELIGIBILITY_TRANSPORT` (default `simulator`).

Server environment (never stored in the database):

| Variable | Purpose |
|---|---|
| `ELIGIBILITY_TRANSPORT` | Server default. |
| `STEDI_API_KEY` | Stedi key (a test key gives Stedi's mock answers). `STEDI_ELIGIBILITY_URL` overrides the address. |
| `ELIGIBILITY_CAQH_<KEY>_USERNAME`, `_PASSWORD`, `_URL` | Sign-in and address for a direct payer connection. `<KEY>` is the payer's `eligibility_credential_key` in capitals, for example `CENCAL`. |
| `ELIGIBILITY_ALLOWED_HOSTS` | Comma-separated hosts a payer record's `eligibility_endpoint` may point to. Without a `_URL` variable or an entry here, a direct connection is refused, so editing a payer can never send a password somewhere else. |
| `ELIGIBILITY_SENDER_ID` | Submitter ID (ISA06) when the billing provider has none. Falls back to the billing NPI. |
| `ELIGIBILITY_USAGE` | `T` or `P` (ISA15). Default: `P` only in production with a real transport. |
| `ELIGIBILITY_TIMEOUT_MS` (45000), `ELIGIBILITY_ATTEMPTS` (3; 4 in batches), `ELIGIBILITY_RETRY_MS` (1000; 2000 in batches), `ELIGIBILITY_BATCH_CONCURRENCY` (3) | Timing. |
| `DISABLE_JOBS` | Turns off the monthly re-check and the resuming of unfinished batches. |

Agency settings an agency can change (`PATCH /api/setup/agency` with `settings.eligibility`): `transport`, `recheckDays` (30), `monthlyRecheck` (true), `defaultServiceTypes` (`["30"]`), `fallbackAssigneeId`, `submitterId`.

Payer fields added: `eligibility_transport`, `eligibility_endpoint`, `eligibility_credential_key`, `eligibility_recheck_days`. Coverage field added: `subscriber_date_of_birth`.

## Simulator: which member gives which answer

Decided by the member ID sent (digits only, ignoring a trailing letter) or by a word in the last name. Also returned by `GET /api/eligibility/options`.

| Member ID ends in | Or last name contains | Answer |
|---|---|---|
| 5, 6, 7, 8, 9 | `ACTIVE` | Active managed care, PCP, $0 copay |
| 0 | `INACTIVE` | Coverage ended last month |
| 1 | `SHAREOFCOST` | Active, share of cost $250 |
| 2 | `OTHERCOVERAGE` | Active, other commercial insurance is primary |
| 3 | `MEDICARE` | Active, also Medicare Part A and B |
| 4 | `NOTFOUND` | Member not found (AAA 75) |
| 95 | `PAYERDOWN` | Payer unavailable on every try (AAA 42) |
| 96 | `RETRY` | Unavailable on the first try, active on the second |
| 97 | `DOBMISMATCH` | Date of birth does not match (AAA 71) |
| 98 | `TIMEOUT` | No reply |
| 99 | `BADFORMAT` | 999 rejection |

A payer whose eligibility payer ID is `CMS`, or whose name contains "Medicare", gets a Medicare-style answer.

## Endpoints

### `GET /api/eligibility/options`
Everything needed to draw the controls. No special permission.

```json
{
  "canRun": true, "today": "2026-12-20",
  "settings": { "recheckDays": 30, "monthlyRecheck": true, "defaultServiceTypes": ["30"], "transport": "simulator" },
  "statuses": [{ "value": "active", "label": "Active" }],
  "serviceTypes": [{ "value": "30", "label": "Health benefit plan coverage" }],
  "benefitCodes": [{ "value": "B", "label": "Copay" }],
  "rejectReasons": [{ "code": "75", "meaning": "The payer could not find this member.", "fix": "Compare the member ID…" }],
  "payers": [{ "id": "…", "name": "CenCal Health", "shortName": "CenCal", "type": "medi_cal_mcp", "transport": "simulator", "manual": false, "simulated": true, "portalUrl": null }],
  "simulator": { "notice": "Answers come from the built-in simulator…", "guide": [{ "scenario": "inactive", "label": "Coverage ended", "memberIdEnding": "0", "lastNameContains": "INACTIVE" }] }
}
```
`simulator` is `null` when no payer uses the simulator.

### `GET /api/eligibility/overview`
Permission `eligibility_check.view`. Counts for a dashboard:
`{ recheckDays, coverages, verified, not_verified, never_checked, problems, changes_30_days, unanswered_7_days }`.

### `POST /api/eligibility/checks` — run one check
Permission `eligibility.run`.

| Body field | Notes |
|---|---|
| `memberId` | Required. |
| `coverageId` | Optional. Without it the member's active coverage for the date is used (lowest "order billed" first). |
| `payerId` | Optional; narrows the coverage, or lets a check run for a member with no coverage record yet. |
| `serviceDate` | `YYYY-MM-DD`. Default: today in the agency's time zone. |
| `serviceType` or `serviceTypes` | Service type codes. Default: the agency's default (`30`). |
| `idempotencyKey` | 8–120 characters, made once per click (a UUID). Also accepted as the `Idempotency-Key` header. Sending the same key again returns the first check. |
| `force` | `true` runs again even if the same question was asked seconds ago. |

Without a key, the same question from the same person within 15 seconds, or while the first is still running, returns the first check.

Response `201` (or `200` with `"duplicate": true`):

```json
{
  "check": { "id": "…", "number": "ELG-000123", "status": "active", "…": "the eligibility_check record" },
  "statusLabel": "Active",
  "summary": { "…": "see below; null when no 271 came back" },
  "changes": [{ "type": "lost_coverage", "importance": "important", "message": "Coverage was active at the last check and is not active now (ended 2026-11-30).", "from": "Active", "to": "Not active" }],
  "duplicate": false,
  "taskId": "… or null"
}
```

`check.status` is one of `pending` (still running; poll `GET /checks/:id`), `active`, `inactive`, `not_found`, `rejected` (the payer refused the question; see `reject_reason` and `reject_fix`), `payer_unavailable` (nothing is known; try again), `error`, `unknown`.

Errors: `400` with a plain message when something is missing (no coverage, no member ID, invalid NPI…); `403` without permission; `409` with `code: "manual_check"` when the payer is checked by hand (open the manual form).

A check takes up to about 2.5 minutes in the worst case (three tries of 45 seconds); the simulator answers at once.

`summary`:

```json
{
  "status": "active", "headline": "Coverage is active with CENCAL HEALTH MEDI-CAL.", "active": true,
  "planName": "CENCAL HEALTH MEDI-CAL", "insuranceType": "Health maintenance organization (HMO)", "groupNumber": "",
  "coverageStart": "2026-01-01", "coverageEnd": null,
  "memberId": "90000005A", "memberName": "ALEX ZZTESTRIVERA", "dateOfBirth": "1980-01-15",
  "aidCode": "M1", "countyCode": "42", "shareOfCost": 0, "shareOfCostRemaining": null,
  "managedCarePlan": "CENCAL HEALTH", "primaryCareProvider": "PAT ZZTESTPCP", "primaryCareProviderPhone": "8055550111",
  "otherPayers": [{ "name": "", "id": "", "rank": "primary", "insuranceType": "Commercial", "policyNumber": "", "groupNumber": "", "from": null, "to": null, "notes": [] }],
  "medicare": { "partA": true, "partB": true, "partAStart": "2010-07-01", "partBStart": "2010-07-01", "advantagePlan": "" },
  "costShares": [{ "kind": "copay", "label": "Copay", "serviceTypes": ["Professional (physician) visit, office"], "serviceTypeCodes": ["98"], "amount": 0, "percent": null, "period": "Visit", "coverageLevel": "Individual", "inNetwork": "", "authorizationRequired": "", "notes": [] }],
  "serviceTypes": [{ "code": "MH", "label": "Mental health", "status": "active" }],
  "messages": ["…free text from the payer…"],
  "rejections": [{ "level": "subscriber", "code": "75", "meaning": "…", "fix": "…", "retry": false, "followUpCode": "C", "followUp": "Correct the information and send again", "requestValid": false }],
  "payerName": "CENCAL HEALTH", "payerId": "95386", "traceNumber": "ELG-000123", "payerTraceNumber": "…", "retryable": false
}
```
`costShares[].kind`: `copay`, `coinsurance` (`percent` 0.2 = 20%), `deductible`, `out_of_pocket`, `share_of_cost`, `limitation`. `shareOfCost` is `0` when the payer says there is none and `null` when it says nothing.

Fields on the stored `eligibility_check` record: `number, member_id, payer_id, coverage_id, service_date, service_type, status, method` (transport, or `manual_portal` etc.), `active, headline, plan_name, managed_care_plan, coverage_start, coverage_end, aid_code, county_code, share_of_cost, pcp, other_coverage, medicare, trace_number, reject_code, reject_reason, reject_fix, request_x12, response_x12, benefits` (every benefit line), `parsed` (the whole 271 as data), `summary, changes, has_changes, change_summary, previous_check_id, task_id, batch_id, run_by, run_at, run_reason` (`on_demand`, `recheck`, `batch`, `monthly`, `manual`), `attempts, duration_ms, subscriber_id_sent, transport_reference, evidence_note, evidence_reference`. It is also reachable through the generic record routes (`/api/o/eligibility_check/...`).

What a completed check does:
- Stores the 270 and 271 exactly as sent and received.
- When the answer is definite (active, not active, not found), sets the coverage's `last_verified_on`, `last_verified_result`, `last_check_id`; when active it also copies aid code, share of cost, "has other coverage" and "also has Medicare" where the payer sent them. It never changes the coverage's status or dates: a person decides.
- Compares with the last definite answer for the same member and payer. For an important change it creates a task (`source: "eligibility"`) for the member's lead care manager (then backup, then the agency's fallback, then the person who ran it) and a notification (`kind: "eligibility"`, link `/eligibility?check=<id>`). An open task for the same change is reused, not duplicated.

Change types: `lost_coverage`, `not_active`, `not_found`, `regained_coverage`, `plan_changed`, `managed_care_plan_changed`, `new_other_coverage`, `medicare_started`, `share_of_cost`, `coverage_end_date` (important); `other_coverage_ended`, `aid_code_changed`, `pcp_changed` (worth knowing). "Payer did not answer" is never a change.

### `POST /api/eligibility/checks/:id/recheck`
Permission `eligibility.run`. Body `{ serviceDate?, idempotencyKey? }`. Asks the same question again (default date: today). Same response as above.

### `GET /api/eligibility/checks/:id`
Permission `eligibility_check.view` (the view is audited).
`{ check, statusLabel, summary, changes, previous }` where `previous` is the earlier check it was compared with (list columns only) or `null`.

### `GET /api/eligibility/members/:memberId/history?limit=50&payerId=`
Permission `eligibility_check.view` and access to the member.

```json
{
  "memberId": "…",
  "coverage": [{ "id": "…", "payer_id": "…", "payer_name": "CenCal Health", "plan_name": null, "member_number_text": "90000005A", "rank": 1, "effective_date": "2026-01-01", "end_date": null, "status": "active", "last_verified_on": "2026-12-20", "last_verified_result": "Active", "last_check_id": "…" }],
  "checks": [{ "id": "…", "number": "ELG-000123", "status": "active", "status_label": "Active", "headline": "…", "payer_name": "CenCal Health", "run_by_name": "Jordan Intake", "run_at": "…", "has_changes": false, "change_summary": null, "…": "list columns, newest first; no raw messages" }]
}
```

### `POST /api/eligibility/manual` — record a check made by hand
Permission `eligibility.run`.
Body: `memberId` (required), `coverageId?`, `payerId?`, `serviceDate?`, `result` (`active` | `inactive` | `not_found`, required), `source?` (`portal` | `phone` | `letter` | `other`), `planName?`, `managedCarePlan?`, `coverageStart?`, `coverageEnd?`, `aidCode?`, `countyCode?`, `shareOfCost?` (number), `primaryCareProvider?`, `otherCoverage?` (names separated by `;`), `medicare?` (boolean), `evidenceNote` (required: what was looked at and what it said), `evidenceReference?` (document ID or link to the screenshot).
Response `201`, same shape as a run (`summary` is `null`). Updates the coverage and raises changes the same way.

### `POST /api/eligibility/parse`
Permission `eligibility.run`. Body `{ x12 }` (a pasted 271, 999 or TA1). Returns `{ kind, parsed, summary }`. Stores nothing.

### `POST /api/eligibility/batches` — check many members
Permission `eligibility.run`. Response `202` `{ batch }`; the work continues in the background.

| `kind` | Other fields | Members chosen |
|---|---|---|
| `members` | `memberIds: string[]` | The ones listed. |
| `appointments` | `days` (1–60, default 1) | Everyone with a calendar entry in the next N days (cancelled and no-show left out). Returns `400` until the calendar is installed. |
| `unverified` | `days` (default: agency `recheckDays`), `payerId?` | Active members with active coverage not verified in N days. |
| `monthly` | `payerId?` | Every active member with active coverage. |

Common fields: `serviceDate?`, `serviceTypes?`, `title?`. Up to 5,000 members. Members the person may not see are left out.

`batch`: `id, number (ELB-…), title, kind, status` (`queued`, `running`, `completed`, `completed_with_problems`, `cancelled`), `service_date, service_type, payer_id, criteria, total, done, active_count, inactive_count, not_found_count, failed_count, skipped_count, changed_count, requested_by, started_at, finished_at` and `items`:

```json
[{ "member_id": "…", "member_name": "Zztestrivera, Alex", "state": "done", "check_id": "…", "result": "active", "result_label": "Active", "message": "Coverage is active with …", "changed": false }]
```
`state`: `queued`, `done` (a definite answer), `failed` (payer did not answer or an error; can be retried), `skipped` (cannot be checked: no coverage, no member ID, payer checked by hand; `message` says why).

### `GET /api/eligibility/batches?page=&pageSize=`
`{ records, total, page, pageSize }`, newest first, without `items`.

### `GET /api/eligibility/batches/:id`
`{ batch, progress: { total, done, percent, finished } }`. Poll every few seconds while `finished` is false.

### `POST /api/eligibility/batches/:id/cancel`
Stops after the checks already in flight. `{ batch }`.

### `POST /api/eligibility/batches/:id/retry`
Runs the `failed` members again. `202` `{ batch }`.

## Automatic monthly re-check

Medi-Cal eligibility is decided month by month. On the 1st to the 3rd of each month (agency time zone) the server starts one `monthly` batch per agency, once. Turn it off per agency with `settings.eligibility.monthlyRecheck = false`, or for the whole server with `DISABLE_JOBS=true`. Batches cut short by a restart are picked up again at start-up. Checks made by the job have no `run_by`; their record history shows "SupportSync (automatic)".

## What a screen must show

- The headline, then plan, dates, share of cost, other coverage, Medicare, PCP, managed care plan; the benefit table from `summary.costShares` and `summary.serviceTypes`; the payer's free-text `messages`.
- For `rejected`, `not_found`, `payer_unavailable`, `error`: `reject_reason` and `reject_fix`, and a "Try again" button. Never show "not active" for a check the payer did not answer.
- A clear "Simulated — not a real result" banner whenever `options.simulator` is not null or `check.method` is `simulator`.
- Who ran it and when, the date of service asked about, and how it was checked (`method`).
- Changes since the last check, with a link to the follow-up task.
- The raw 270 and 271 behind a "Messages exchanged" expander (they contain the member's ID and date of birth).
- For manual payers: the portal link and the manual form with a required evidence note.
- A fresh `idempotencyKey` per click, and the button disabled while the request is running.

## Card scanning
Photos of an insurance card or ID card are read on our own server (tesseract.js for text, zxing for the barcode on an ID); no photo leaves it.
| Call | What it does |
| --- | --- |
| `POST /api/cards/scans` | Multipart `kind` (`insurance`, `id`), optional `member_id` and `coverage_id`, `front`, `back`; JPG or PNG, 15 MB. Returns `scan_id` |
| `POST /api/actions/read_card` | Reads the photos and returns each value with what is on file, a confidence, warnings and members that match |
| `POST /api/actions/save_insurance_card` | Saves only the values sent, files the photos on the member and links them to the coverage |
| `POST /api/actions/save_id_card` | The same for an ID card, on the member |
| `POST /api/actions/discard_card_scan` | Deletes the photos of a scan that was not saved |
| `GET /api/cards/members/:id` | Card photos on the member's coverage |
| `GET /api/portal/coverage`, `POST /api/portal/coverage/card` | The member app's Insurance page; a sent card makes a review task and never changes the coverage |
