# Clinical documentation API

Server side of clinical documentation: forms and screening tools, notes, assessments, care plans, the health record, consents and disclosures, referrals out and supervision.

- Routes: `api/src/routes/clinical.ts`. Logic: `api/src/modules/clinical/`. Record types: `api/src/objects/clinical.ts` (and added fields on `note` in `objects/care.ts`).
- Every route needs a signed-in agency member, except the two `/api/public/forms/:token` routes.
- Errors use the platform shape `{ code, message, fields? }`. Messages are written for users and can be shown as they are.
- Dates are `YYYY-MM-DD`. Times are ISO 8601 UTC. "Today" is the agency's time zone.
- Plain create, read, update, list, export and history of every record type below go through the generic record routes (`/api/o/<type>`). The save rules that protect signed and approved records are in the record types themselves, so they hold on the generic routes too.

## Record types

| Type | What it is | Number |
|---|---|---|
| `form_definition`, `form_version` | A form and its published versions | |
| `form_response` | A filled-in form (screening, assessment, consent, intake) | `FR-` |
| `note` (extended), `note_version`, `group_session` | Notes, draft history, group sessions | `N-`, `GS-` |
| `care_plan`, `care_plan_goal`, `care_plan_intervention`, `care_team_member`, `care_plan_template` | Care plans and the goal library | `CP-` |
| `diagnosis`, `medication`, `medication_reconciliation`, `allergy`, `vital_sign`, `immunization`, `transition_event`, `lab_result` | Health record | `TR-` |
| `consent`, `disclosure` | Consent ledger and disclosure log | `CON-`, `DIS-` |
| `referral_out` | Referrals out and the closed loop | `RO-` |
| `review_item`, `supervision_session` | Review queue and supervision notes | `RV-`, `SUP-` |

Fields added to `note`: `encounter_status`, `template_form_id`, `template_version`, `content`, `shared_section`, `group_session_id`, `copied_from_note_id`, `copied_fields`, `goal_links`, `signer_name`, `content_hash`, `cosign_requested`, `cosign_required`, `cosign_reason`, `cosigner_name`, `cosigner_credentials`, `cosign_comment`, `returned_at`, `return_comment`, `entered_at`, `late_entry`, `late_entry_reason`, `sign_due_at`, `restriction_reason`, `author_role`, `author_classification`, `autosaved_at`, `draft_version`.

## Permissions

| Action | Permission |
|---|---|
| Build, publish, retire forms; confirm a licence; clinical settings | `setup.customize` |
| Sign a note or a form | `notes.sign` (people whose notes always go to a supervisor sign as author without it) |
| Co-sign, return, approve, review; see others' unsigned notes and caseloads | `notes.cosign` |
| Amend a signed note or form | `notes.amend_signed` |
| Open restricted notes and forms; see sensitive answers | `phi.sensitive` |
| Import the ICD-10 code set | `data.import` and `setup.customize` |
| Everything else | the record type's `view / create / edit` |

## Settings

`GET /api/clinical/settings` → `{ settings, info, defaults }`. `info[key]` is `{ label, confirmed, source }`; `confirmed: false` means the value is the agency's choice, not a rule from a source.
`PATCH /api/clinical/settings` body: any of the keys → `{ settings }`.

Keys: `noteLateEntryHours` (24), `noteSignDueHours` (72), `cosignRoles` (`["trainee"]`), `cosignNoteTypes`, `copyForwardFields`, `draftVersionMinutes` (5), `carePlanReviewMonths` (6), `carePlanRequiresAssessment` (true), `consentReminderDays` (30), `verbalConsentAccepted` (false), `housingConsentRequired` (true), `transitionFollowUpDays` (7), `referralStaleDays` (31), `referralFollowUpDays` (14), `screeningDesignated` (false), `reassessmentMonths` (null), `consentChecklist`.

`GET /api/clinical/reference` → `{ ascmiForms, carePlanDomains, disclosureCategories, loopClosureReasons, screeningOverride }`.
`POST /api/clinical/upkeep` runs the daily reminders now → `{ ran, today, consents: { reminders, statusChanges }, referrals: { reminders } }`. The same run happens once a day per agency when a work list is opened.

## Form engine

The definition format and all evaluation (show/hide, skip logic, validation, calculated fields, scoring, bands, alerts, early stops, prefill, write-back, print payload, version compare) are in `api/src/modules/clinical/forms-eval.ts`. That file has no server imports: copy it to `web/` unchanged for live evaluation.

```ts
FormDefinition { schema: 1, key, title, description?, languages: ('en'|'es')[], pages: Page[],
  scoring?: ScoreDef[], alerts?: AlertRule[], stops?: StopRule[], skips?: SkipRule[], validations?: CrossValidation[],
  prefill?: { field, source, editable? }[],             // source: "member.first_name", "episode.number", "staff.name", "agency.name", "today"
  writeback?: { field, target, mode }[],                // target: "member.phone"; mode: overwrite | if_empty | review
  settings?: { whoMayFill?: ('staff'|'member')[], requireSignature?, lockedContent?, practiceModeSetting?, resultNote? },
  source?, license?: { status, holder?, attribution?, terms?, confirmBeforeUse? } }
Page { key, title?, showIf?, sections: Section[] }   Section { key, title?, description?, showIf?, fields: Field[] }
Field { key, type, label, number?, help?, note?, required?, requiredIf?, showIf?, readOnly?, sensitive?, default?,
  options?: { value, label, score?, exclusive? }[], scoreMap?, scale?, rows?, columns?, formula?, score?, lookup?, validation?, layout?, wordingPending? }
Condition = { field, op, value? } | { all: Condition[] } | { any: Condition[] } | { not: Condition }
```

- Field types: `short_text, long_text, number, date, time, single_choice, multi_choice, dropdown, yes_no, scale, matrix, table, signature, file, calculated, score, heading, instructions, lookup, address, phone, email`.
- Condition operators: `eq, ne, gt, gte, lt, lte, in, not_in, contains, answered, not_answered`. A condition field is an answer key, `matrixField.rowKey`, `$score.<key>` (also `.band`, `.severity`, `.result`) or `$ctx.<path>` (for example `$ctx.member.age`).
- Text is a string (English) or `{ en, es }`.
- Formulas: numbers, text, field names, `+ - * / %`, comparisons, `&& || !`, `a ? b : c`, and `sum, mean, min, max, count, has, abs, floor, ceil, round, num, if, coalesce, answered, len, concat, today, age, datediff, bmi, score`. No other code runs.
- `evaluateForm(def, answers, { ctx, today, lang })` → `{ values, visible, required, pages[{ key, visible, reachable }], errors[], warnings[], scores{ key: { value, max, band, severity, result, missing[], answered } }, alerts[], stop, progress, complete }`.
- Answers in hidden fields are dropped. A stopped form has no scores.

### Definitions

| Route | Body / query | Returns |
|---|---|---|
| `GET /api/clinical/forms` | `?category&status&noteType&q` | `{ forms[], total }` (without the working copy). First call seeds the standard library. |
| `POST /api/clinical/forms` | `{ key, name, category?, description?, definition?, note_types?, program_id?, copyFromId? }` | `201 FormDetail` |
| `POST /api/clinical/forms/seed-standard` | | `{ created: string[] }` |
| `GET /api/clinical/forms/:id` | | `FormDetail = { form, versions[], problems[], wordingPending[], missingTranslations }` |
| `PUT /api/clinical/forms/:id/draft` | `{ definition, version? }` | `FormDetail` |
| `POST /api/clinical/forms/:id/publish` | `{ changeNote? }` | `FormDetail`; `409` when nothing changed |
| `POST /api/clinical/forms/:id/retire` | `{ retire: boolean }` | `FormDetail` |
| `POST /api/clinical/forms/:id/confirm-license` | `{ reference }` | `FormDetail` |
| `POST /api/clinical/forms/:id/load-wording` | `{ definition }` (text only may differ) | `FormDetail` |
| `GET /api/clinical/forms/:id/compare` | `?from=1&to=2|draft` | `{ from, to, diff: { added[], removed[], changed[{ key, what[] }], other[] } }` |
| `POST /api/clinical/forms/:id/preview` | `{ answers, useDraft?, memberId?, lang? }` | `{ evaluation }` |

Publishing creates an immutable numbered version. A standard form with `locked_content` cannot be edited; copy it (`copyFromId`) to make the agency's own. A form with `wording_pending` cannot be published or started. A form with `license_confirm_needed` cannot be started until `confirm-license`.

### Responses

`ResponseView = { response, definition, evaluation, watermark }` (`watermark` is `"NOT FOR REFERRAL"` in practice mode). Sensitive answers are `"•••••"` without `phi.sensitive`.

| Route | Body | Returns |
|---|---|---|
| `POST /api/clinical/responses` | `{ formId | formKey, memberId, episodeId?, language?, fillSource?, dueDate?, noteId?, sensitive? }` | `201 ResponseView` (prefilled) |
| `GET /api/clinical/responses/:id` | | `ResponseView` |
| `PATCH /api/clinical/responses/:id` | `{ answers, merge?, version? }` (autosave; keeps version history) | `ResponseView` |
| `POST /api/clinical/responses/:id/complete` | `{ answers? }` | `ResponseView & { tasks[], needsSignature }`; `400` with `fields` when answers are missing |
| `POST /api/clinical/responses/:id/verify` | `{ acceptFields: string[] }` (member-sent answers) | `ResponseView & { tasks[] }` |
| `POST /api/clinical/responses/:id/sign` | | `ResponseView` |
| `POST /api/clinical/responses/:id/amend` | `{ reason, text }` | `ResponseView` |
| `GET /api/clinical/responses/:id/signature` | | `{ signed, intact, signedAt, signerName }` |
| `GET /api/clinical/responses/:id/print` | | PDF-ready payload `{ title, version, watermark, header[], pages[{ sections[{ rows[{ number, label, value, note }] }] }], scores[], alerts[], stop, resultNote, signatures[], amendments[], source, license }` |
| `POST /api/clinical/responses/:id/member-link` | `{ days? }` | `{ token, path: "/form/<token>" (a public page, no sign-in), expiresAt }` (token shown once) |
| `POST /api/clinical/responses/:id/submit-for-review` | `{ reviewerId? }` | `{ response, reviewItem }` |
| `POST /api/clinical/responses/:id/review` | `{ decision: approved|returned, comment? }` | `{ response }` |
| `POST /api/clinical/responses/:id/reassess` | | `201 ResponseView & { prior }` (a new record; nothing copied in) |
| `POST /api/clinical/responses/:id/override` | `{ practitionerType, reason: HIGHER|LOWER, rationale }` (DHCS 8765 only) | `{ response, effectiveOutcome }` |
| `GET /api/clinical/assessments/due` | `?withinDays&mine` | `{ today, items[{ episode_id, member_id, due_date, kind, overdue }] }` |
| `GET /api/clinical/members/:memberId/scores/:formKey` | | `{ formKey, points[{ administered_on, total_score, score_band, outcome }] }` |
| `GET /api/public/forms/:token` | no sign-in | `{ title, language, definition, answers, visible, required, expiresAt }`; `410` when used or expired |
| `POST /api/public/forms/:token` | `{ answers, submit }` | `{ saved, submitted }` |

Completing a form stores scores, alerts and flags, creates the follow-up tasks its alerts define, tells the supervisor in neutral words, and applies write-back from verified answers only. Answers a member sends through a link are "member-reported" until staff verify them.

### Standard library

`phq9, phq2, gad7, audit_c, cssrs_screener, ahc_hrsn, cage_aid, dast10, epds, dhcs_8765_a, dhcs_8765_c_youth, dhcs_8765_c_behalf`, note templates `note_soap, note_dap, note_birp, note_progress, note_outreach, note_care_coordination, note_group, note_crisis, note_collateral`, and `ecm_comprehensive_assessment`.

| Form | Licence position |
|---|---|
| PHQ-9, PHQ-2, GAD-7 | Pfizer: free to reproduce and distribute. Shipped with wording. |
| AUDIT-C | From the WHO AUDIT, public domain. Shipped. Threshold 4 (men) / 3 (women); 3 when sex is not recorded. |
| AHC HRSN core 10 | CMS, US government work. Shipped. Used instead of PRAPARE, which needs a licence agreement for software. |
| C-SSRS screener | © Research Foundation for Mental Hygiene; free for clinical use, wording fixed. Shipped, but cannot be started until an administrator confirms the terms. |
| CAGE-AID | Widely reproduced without fee. Shipped, same confirmation step. |
| DAST-10 | © Skinner / CAMH; commercial use needs permission. Structure and scoring only: item wording not shipped. |
| EPDS | © Royal College of Psychiatrists; software distribution needs written permission. Structure and scoring only: item wording not shipped. |
| DHCS 8765 A / C | State forms, wording and points from the digest (`docs/research/07`, B3). English only until DHCS's translation is loaded. Practice mode until `screeningDesignated` is set. |

No Spanish text is shipped: published translations are loaded as a new version.

## Notes

| Route | Body / query | Returns |
|---|---|---|
| `GET /api/clinical/note-templates` | `?noteType` | `{ forms[], total }` |
| `POST /api/clinical/notes` | note fields (`member_id, type, service_date` required) | `201 { note, warnings[] }` |
| `GET /api/clinical/notes/:id` | | `{ note, template, goals[], warnings[], aging, can: { edit, sign, cosign, amend } }` |
| `PATCH /api/clinical/notes/:id/draft` | `{ patch, version?, keepVersion? }` (autosave) | `{ note, warnings[] }` |
| `GET /api/clinical/notes/:id/versions` | | `{ versions[{ id, version, reason, saved_at, saved_by_name, snapshot }] }` |
| `POST /api/clinical/notes/:id/restore` | `{ versionId }` | `{ note }` |
| `POST /api/clinical/notes/copy-forward` | `{ memberId, fromNoteId?, serviceDate? }` | `201 { note, copied[], from }` |
| `POST /api/clinical/notes/:id/sign` | `{ cosignerId?, lateEntryReason? }` | `{ note, cosign: { required, reason, cosigner } }` |
| `POST /api/clinical/notes/:id/cosign` | `{ comment? }` | `{ note }` |
| `POST /api/clinical/notes/:id/return` | `{ comment }` | `{ note }` (back to draft, task to the author) |
| `POST /api/clinical/notes/:id/amend` | `{ kind?: amendment|addendum, reason, text }` | `{ note }` |
| `GET /api/clinical/notes/:id/signature` | | `{ signed, intact, signedAt, signerName, amendments }` |
| `GET /api/clinical/notes/unsigned` | `?scope=mine|team|all&userId` | `{ scope, signDueHours, counts, byAuthor[], notes[{ …, aging: { bucket, hoursLeft, daysOverdue } }] }` |
| `POST /api/clinical/group-sessions/:id/create-notes` | | `{ created, updated, notes[] }` |
| `POST /api/clinical/group-sessions/:id/sign-notes` | | `{ signed, problems[] }` |

- Status: `draft → signed`, or `draft → pending_cosign → signed` (or back to `draft` when returned), then `amended`.
- Signing stores the signer's name, credentials, time and a SHA-256 of the content. Only the author signs. Signed, amended and waiting-for-co-signature notes are locked on every route; changes are amendments with a reason, appended and chained.
- `late_entry` is set when the note was entered more than `noteLateEntryHours` after the service; `service_date` and `entered_at` are both kept. `sign_due_at` is the service time plus `noteSignDueHours`.
- `goal_links: [{ goal_id, intervention_ids?, progress_pct?, status?, progress_note? }]`. When the note is signed (or co-signed), progress is written to those goals.
- `warnings` list overlapping times for the same staff member or the same member. They never block.
- A templated note sends `template_form_id` and `content`; `narrative` is filled from the content. The template's required sections block signing.
- `group_session.attendees: [{ member_id, episode_id?, attendance, individual_narrative?, individual_content?, minutes?, goal_links? }]`. One note per person who came (and a non-billable no-show note); absent and excused get none.
- Restricted notes (`sensitive: true`) open in these routes only with `phi.sensitive`.

## Care plans

`PlanView = { plan, goals[{ …, interventions[] }], team[], versions[], domainCoverage[{ key, label, state: goal|no_need|missing }], problems[], review: { due, overdue }, locked, can: { edit, approve } }`

| Route | Body | Returns |
|---|---|---|
| `GET /api/clinical/episodes/:id/care-plans` | | `{ plans[], current, draft }` |
| `POST /api/clinical/care-plans` | `{ episodeId, assessmentId?, startDate?, reviewCycleMonths? }` | `201 PlanView`; refused without a signed assessment while `carePlanRequiresAssessment` is on |
| `GET /api/clinical/care-plans/:id` | | `PlanView` |
| `POST /api/clinical/care-plans/:id/new-version` | `{ reason }` | `201 PlanView` (goals and actions carried over) |
| `POST /api/clinical/care-plans/:id/apply-template` | `{ templateId, goalId? }` | `PlanView` |
| `POST /api/clinical/care-plans/:id/submit` | `{ reviewerId? }` | `PlanView` |
| `POST /api/clinical/care-plans/:id/review` | `{ decision, comment? }` | `PlanView & { tasksCreated }` |
| `POST /api/clinical/care-plans/:id/member-signature` | `{ signerName, relationship?, method }` or `{ declined: true, note? }` | `PlanView` |
| `POST /api/clinical/care-plans/:id/summary-shared` | `{ how }` | `PlanView` |
| `POST /api/clinical/care-plans/:id/reviewed` | `{ note? }` | `{ plan }` (sets the next review date) |
| `GET /api/clinical/care-plans/:id/compare` | `?with=<planId>` (default: the earlier version) | `{ from, to, diff: { plan[], goals: { added, removed, changed }, interventions: { … }, unchanged } }` |
| `GET /api/clinical/care-plans/reviews-due` | `?withinDays&mine` | `{ today, reviews[], plansDue[] }` |
| `POST /api/clinical/goals/:id/progress` | `{ progress_pct?, status?, note?, noteId? }` | `{ goal }` |
| `POST /api/clinical/interventions/:id/task` | | `201 { task }` |
| `POST /api/clinical/care-plans/library/seed` | | `{ created }` |

Goals, actions, care team members and library entries are created and edited through `/api/o/care_plan_goal`, `/api/o/care_plan_intervention`, `/api/o/care_team_member`, `/api/o/care_plan_template`. Status: `draft → in_review → active` (or `returned`), then `superseded`. A plan waiting for approval or approved is locked, with its goals and actions; progress fields stay open on an approved plan. Approval is by someone other than the author, stores a copy and checksum, sets `review_due`, turns dated staff actions into tasks and sets the episode's `care_plan_done`. An approval is not the member's signature.

## Health record

| Route | Body / query | Returns |
|---|---|---|
| `GET /api/clinical/members/:id/chart` | | `{ member, problems: { active, resolved, primary }, medications: { active, stopped }, allergies, vitals: { latest, recent }, immunizations, transitions[], labs[], consents[], screenings[], flags[], icd10 }` |
| `GET /api/clinical/icd10` | `?q&limit` | `{ results[{ code, description, billable }], source: imported|starter|none }` |
| `GET /api/clinical/icd10/:code` | | `{ code, known: true|false|null, billable, description }` (`null`: full set not loaded) |
| `GET /api/clinical/icd10/status` | | `{ fullSetLoaded, importedCodes, release, starterCodes, message }` |
| `POST /api/clinical/icd10/import` | `{ text, release }` (contents of CMS `icd10cm_order_<year>.txt`) | `{ imported, billable, skipped, release }` |
| `POST /api/clinical/medication-reconciliations` | `{ memberId, transitionEventId? }` | `201 { reconciliation }` (one line per current medication) |
| `POST /api/clinical/medication-reconciliations/:id/complete` | `{ items[{ medication_id?, name, action: continue|change|stop|new|clarify, new_dose?, new_frequency?, note? }], sources?, discrepancies?, actions?, prescriberNotified?, memberHasList? }` | `{ reconciliation, needsPrescriber }` |
| `GET /api/clinical/transitions/worklist` | `?mine&days` | `{ followUpDays, events[{ …, follow_up: { due_on, status, days_left } }], counts }` |
| `POST /api/clinical/transitions/:id/acknowledge` | | `{ event }` |
| `POST /api/clinical/transitions/:id/follow-up` | `{ doneOn?, how?, noteId?, pcpVisitOn? }` | `{ event, follow_up }` |
| `GET /api/clinical/erx/status` | | `{ provider: "DoseSpot", connected: false, message, capabilities }` |
| `POST /api/clinical/erx/prescriptions` | | always `501 not_connected` |

Only a starter list of ICD-10 codes ships (common behavioral health F codes and Z55–Z65). The full code set must be imported from the CMS file. Body mass index is worked out on save. A discharge date sets `follow_up_due` and raises follow-up and medication-review tasks.

## Consents and disclosures

| Route | Body | Returns |
|---|---|---|
| `POST /api/clinical/consents/ascmi-form` | `{ managed_care, bh_services, ji_prerelease }` (all three required) | `{ type, formNumber, edition, permissions[{ key, text, answers }], contactChoices, revocationForm, notes }` |
| `GET /api/clinical/members/:id/consents` | | `{ member, ascmi, checklist[], consents[] }` with live statuses |
| `POST /api/clinical/consents` | consent fields | `201 { consent }` |
| `POST /api/clinical/consents/:id/revoke` | `{ signedOn, receivedOn, method, notes? }` | `{ consent, effectiveOn, note }` |
| `POST /api/clinical/consents/:id/end` | `{ endedOn, reason, guardianshipChanged? }` | `{ consent }` |
| `POST /api/clinical/disclosures/check` | `{ memberId, categories[], recipientName?, recipientOrganizationId?, purpose?, on?, outOfState? }` | `{ allowed, decisions[{ category, allowed, reason, basis, consent_id, next }] }` |
| `POST /api/clinical/disclosures` | `{ memberId, recipientName, purpose, categories[], description, route?, episodeId?, recipientOrganizationId?, careTeamMemberId?, outOfState?, documentRef?, referralOutId?, requiredByLaw? }` | `201 { disclosure, decisions }`; `403` with reasons when it may not be shared |
| `GET /api/clinical/members/:id/disclosures` | `?from&to` | `{ disclosures[] }` |

- Statuses: `not_signed, declined, active, expiring, expired, revoked, superseded, ended`. Sharing is refused on and after the expiry date.
- ASCMI (`ascmi_ab133` = DHCS 0303, `ascmi_non_ab133` = DHCS 0309): expiry is one year from signing, sooner at the 18th birthday or a guardianship change. The record must carry `criteria`, every permission on that form answered `"Yes"` or `"No / Does not apply to me"`, `contact_choice` (a phone number unless `"No"`), `signers`, `determined_by`, `method`, `signed_on`. Under 12 with Part 2 `Yes` needs both signers. Verbal only with `verbalConsentAccepted`, never for Part 2.
- A revocation applies from the later of signed and received, to every permission. A new form replaces the earlier one from the day it is signed. A signed consent is never edited.
- Server function `canDisclose(ctx, { memberId, category, recipientName?, recipientOrganizationId?, purpose?, on?, outOfState? })` in `modules/clinical/consents.ts`: call it before sharing anything.
- Categories: `general_medical, health_insurance, mental_health, sud_part2, sud_other, housing, idd, hiv, genetic, criminal_legal, minor_consent_service, reproductive_health, gender_affirming_care`.
- Disclosure log entries cannot be changed; only `correction` can be added.

## Referrals out

| Route | Body | Returns |
|---|---|---|
| `POST /api/clinical/referrals-out` | referral fields plus `shared_categories?: category[]` | `201 { referral, sharingCheck[] }`; refused when a category may not be shared |
| `GET /api/clinical/referrals-out/worklist` | `?mine&memberId` | `{ staleDays, referrals[{ …, aging: { ageDays, bucket, stale, daysSinceUpdate }, follow_up_overdue, waiting_for_plan_decision }], counts }` |
| `POST /api/clinical/referrals-out/:id/status` | `{ status, on?, closureReason?, note? }` | `{ referral, warnings[], closureReasonLabel }` |
| `POST /api/clinical/referrals-out/:id/outcome` | `{ outcome, date?, notes? }` (not for plan-tracked referrals) | `{ referral }` |
| `POST /api/clinical/referrals-out/:id/follow-up` | `{ note, nextDate? }` | `{ referral }` |
| `POST /api/clinical/referrals-out/:id/re-refer` | | `201 { referral }` linked to the earlier one |

Statuses: `pending, accepted, declined, outreach_initiated, loop_closed`, each a dated entry by a named person. Dates cannot go backwards or into the future. `loop_closed` needs reason 1–6 (7 only with the plan's denial recorded) and is final. A plan-tracked referral takes no status before `authorization_decision_on`. Open referrals get a follow-up task, and a reminder when the date passes or there is no update for more than `referralStaleDays`.

## Supervision

| Route | Body / query | Returns |
|---|---|---|
| `GET /api/clinical/review-queue` | `?scope=mine|all|sent&type&status` | `{ scope, items[{ id, type, object, record_id, summary, round, requested_by_name, days_waiting, … }], counts, total }` |
| `POST /api/clinical/review-queue/:id/decide` | `{ decision, comment? }` | the result of the matching action (co-sign, care plan approval, assessment review) |
| `POST /api/clinical/review-queue/:id/reassign` | `{ reviewerId }` | `{ item }` |
| `GET /api/clinical/caseload` | `?userId&detail` | `{ today, scope, managers[{ care_manager_id, care_manager_name, total, stages, assessments_overdue, care_plans_overdue, no_contact_this_month, contact_overdue, consents_expiring, authorizations_ending, overdue_tasks, unsigned_notes, unsigned_notes_overdue, notes_waiting_cosign, referrals_follow_up_overdue, transitions_follow_up_overdue, cases[] }] }` |
| `POST /api/clinical/supervision-sessions/:id/sign` | | `{ session }` (supervisor only; locks the note) |
| `POST /api/clinical/supervision-sessions/:id/acknowledge` | | `{ session }` (the staff member only) |
| `GET /api/clinical/supervision-log/:userId` | `?from&to` | `{ sessions[], signedSessions, hoursCounted }` |

Review item types: `cosign, assessment, care_plan, screening_override, closure_request, unable_to_reach, reauthorization, other`. Other modules can add items with `openReview` and close them with `closeReview` (`modules/clinical/common.ts`). Nobody reviews their own work. Caseload figures are counts and dates only.

## Not built yet

- Restricted notes and forms are enforced in the routes above. The generic `/api/o/note` and `/api/o/form_response` routes do not filter restricted rows: the record engine needs a row-level rule.
- Signed notes can still be soft-deleted by someone with `note.delete` through the generic route.
- No PDF file is produced: `print` returns the payload for a renderer.
- The member link has no rate limit and no date-of-birth challenge.
- File upload and signature fields store references only; the documents module supplies the files.
- Reminders run when a work list is opened or `POST /api/clinical/upkeep` is called; no scheduler calls them yet.
- CenCal Forms C, D, D II, E and H are not mapped here; they belong to the plan-form engine.
- No status suggestions from coded services for closed-loop referrals (scope CM-114), no chart review sampling (CM-104), no transition tool DHCS 8765 B.
- E-prescribing is an interface with a stub. Lab results are typed in by hand.
