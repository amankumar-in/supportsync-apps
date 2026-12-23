# Workflows, automation rules and approvals: API contract

Server code: `api/src/modules/workflow/` and `api/src/routes/workflow.ts`. Tests: `api/test/workflow/`.
Every route needs a signed-in member of the agency (`x-agency-id` header). Errors are `{ code, message }`; messages are plain language and safe to show. "Builder" routes need the permission `setup.customize`.

## 1. Ideas

| Term | Meaning |
|---|---|
| **Template** | A ready-made workflow in the library (`templates/`). Installing one copies it into the agency, where it can be reshaped. |
| **Definition** | An agency's workflow: a name, the record type it runs on (`subject_object`, usually `episode`), an optional program and payer, and versions. |
| **Version** | `draft` → `published` → `retired`. One draft at a time. A running instance keeps the version it started on until someone applies a newer one to it. |
| **Instance** | One run of a definition for one record. At most one active instance per definition and record. |
| **Step** | One row per step per instance. Status: `not_started`, `available`, `in_progress`, `done`, `skipped` (with a reason), `blocked`. |
| **Phase** | A group of steps. `once` runs through once; `ongoing` is a standing routine (its steps are listed, not ticked off, no tasks); `repeatable` can be started again (reauthorization, transitions, closure). |
| **Responsibility** | Who owns a step ("Lead Care Manager"), turned into a person by resolvers tried in order: a field on the record, an agency role (least loaded / in turn), a team, named people, "supervisor of", or another responsibility as a fallback. |
| **Clock** | A named deadline with its source label and a `confirmed` flag. |

### Source labels and "not confirmed"
`LAW`, `PLAN`, `SS` (SupportSync design choice), `TV` (to verify), `AGENCY` (set by the agency). Definitions are in `labelDefinitions` on every timeline.
A clock with `confirmed: false` (every `TV` clock, and any marked "proposed") **never becomes a due date**: the step shows `deadline.display = "not_confirmed"` with the source text and a suggested date, its task gets a reminder instead of a due date, and it is never counted as overdue or escalated. Show these as "Not confirmed", never as a rule. An agency confirms a clock by editing it in a draft (`confirmed: true` plus `confirmationNote`).

### What completes a step (`completion.mode`)
`manual` (a person checks it off) · `auto` (passes straight through) · `record_event` (`event: { object, on: created|updated|any, link?, conditions? }`) · `field_value` (`field`: a condition group) · `form_signed` (`form`: key; matched against the record types in settings `formObjects`) · `timer` (its date arrives). `allowManual` lets a person check it off as well. `approval: "<process key>"` lets an approval decision answer a decision step. A supervisor can always override with a reason.

### Tasks
An available step that has a responsibility and is not `auto`/`timer`/routine gets a task (`task.source = "workflow"`, `task.source_key = "wf:<instanceId>:<stepKey>"`). Task → step: `in_progress` starts the step, `done` completes it (a decision, or a step with required evidence, stays open and asks for the outcome or evidence on the workflow), `cancelled` skips it with the reason on record, a new assignee becomes the step owner. Step → task: completing closes the task, skipping cancels it, reassigning and due-date changes are copied.

### Conditions, merge fields
A condition group is `{ match: "all" | "any", conditions: [ { field, op, value } | group ] }`. Operators: the list-filter ones (`eq ne contains not_contains starts_with in not_in gt gte lt lte between is_empty is_not_empty relative`) plus `changed`, `changed_to`, `changed_from`. Fields: `stage` or `subject.stage` (the record), `member.date_of_birth`, `referral.origin` (lookups on the record, by field name without `_id`), and aliases the definition declares in `context` (`authorization.status` = latest authorization for the episode). Values `$today`, `$me`.
Merge fields in text and values: `{{field}}`, `{{member.first_name}}`, `{{owner.name}}`, `{{today}}`, `{{vars.clock.<clock key>}}` (confirmed clocks only), `{{vars.approver_name}}`.

## 2. Definition body (what the builder edits)

```ts
WorkflowBody {
  lanes: [{ key, name, description?, type: 'agency'|'system'|'payer'|'regulator'|'member'|'partner' }]
  responsibilities: [{ key, label, description?, needsSetup?, resolve: Resolver[] }]
  phases: [{ key, n, title, summary?, mode: 'once'|'ongoing'|'repeatable', entry: stepKey[], startsWith?, startTriggers?: [{ type: 'record_event', event } | { type: 'date_field', path, clock?, offsetDays?, conditions? }], leadsTo? }]
  steps: StepDef[]
  clocks: [{ key, name, amount: number|null, unit: 'calendar_days'|'business_days'|'working_days'|'hours'|'weeks'|'months'|'attempts',
             direction: 'after'|'before', anchor: Anchor|null, label, text, sources?, confirmed, confirmationNote?, party?: 'agency'|'plan'|'state', leadTimes?: number[], roll? }]
  anchors: { referral_received: 'referral.received_at', assignment: 'subject.assigned_on', enrollment: 'subject.enrolled_on', authorization_decision: 'authorization.decision_on' }
  context: [{ alias, object, linkField?, sort?, filters? }]
  start: [{ when?: ConditionGroup, step?: stepKey, skip?: boolean, note? }]   // first match wins; lets a case already under way start in the middle
  sources?, labelDefinitions?, notes?, meta?
}
StepDef {
  key, phase, title, description, kind: 'action'|'decision'|'document'|'timer'|'milestone', lane, role?, alsoInvolves?, roleLabel?,
  informational?, routine?, exclusive?, entryConditions?: ConditionGroup,
  completion: { mode, allowManual?, event?, field?, form?, approval? },
  evidence?: [{ key, label, type: 'text'|'date'|'attachment'|'record'|'checkbox', required }],
  deadline?: { clock? | amount+unit+direction+anchor+label+text+confirmed, variants?: [{ when, clock }] },
  reminders?: number[] /* days before */, escalation?: { afterDays, to: responsibilityKey },
  source: { labels[], confirmed, citations: [{ label, by?, text }], sources: code[], bestPractice?, humanSignature?, openItems? },
  next: [{ to, label?, kind: 'flow'|'loop_back'|'reference', when?: ConditionGroup, default? }],
  onEnter?: Action[], onComplete?: Action[], task?: { create, subject?, taskType?, priority? }, ends?: 'instance'|'phase', clock?, guidance?, layout?: { col, row }
}
Anchor = { type: 'workflow_started' | 'step_available' | 'previous_step_done' } | { type: 'step_done', step } | { type: 'named', name } | { type: 'date_field', path } | { type: 'clock', clock }
```
A decision (or an `exclusive` step) takes the branch whose `label` is the chosen outcome. With no outcome given it takes the first branch whose `when` holds, then the `default` branch if every other branch had a condition; otherwise it waits for a person. Any other step follows every `flow`/`loop_back` branch whose `when` holds. `reference` branches are drawn, never followed. Business days skip weekends and the agency's holidays (the scheduling module's Holidays list when present, plus `PUT /api/workflow/calendar`); with no holiday list, views say `weekendsOnly: true`.

**Actions** (steps, rules and approvals share them; every action takes `onlyIf?: ConditionGroup`):
`create_task { subject, description?, assignTo?: AssigneeRule, dueIn?: { amount, unit: minutes|hours|calendar_days|business_days|weeks }, priority?, taskType? }` · `update_fields { target?: alias, values }` · `change_stage { stage, target? }` · `assign_owner { field?, rule }` · `notify { to, title, body? }` · `queue_message { channel: email|sms, to: 'member'|'record'|alias|address or field, templateId, templateName? }` (an approved message template, sent through `sendToPerson`; a colleague gets `notify`) · `create_record { object, values }` · `start_workflow { definitionKey }` · `generate_document { templateKey, title? }` · `webhook { url, event? }` · `wait { duration }` (rules only).
**AssigneeRule:** `record_owner` · `record_field { field }` · `user { userId }` · `triggering_user` · `responsibility { role }` (workflows) · `round_robin { pool }` · `least_loaded { pool }` · `match { pool, on: language|county|territory, recordField, then?, fallback? }` · `supervisor_of { of, fallback? }`. `pool = { teamId?, roleKey?, userIds? }`. Territory and county matching read `preferences.territories` / `preferences.counties` on the person.

## 3. Builder routes (`setup.customize`)

| Route | Body → Result |
|---|---|
| `GET /api/workflow/templates` | → `{ templates: [{ key, name, description, subject, programType, payerName, version, status: full|skeleton, phases, steps, clocks, unconfirmedSteps, unconfirmedClocks, installed: [{ definitionId, name, publishedVersion }] }] }` |
| `GET /api/workflow/templates/:key` | → summary + `body` |
| `POST /api/workflow/templates/:key/install` | `{ name?, programId?, payerId?, publish?, autoStart?, startExisting? }` → `{ definition, version, published, alreadyInstalled, started: { started, skipped[] } | null }` (201; 200 when already installed for that program and payer) |
| `POST /api/workflow/starter` | → installs the ECM workflow (published, started for existing episodes), outline workflows as drafts, starter rules and approvals. Safe to repeat. |
| `GET /api/workflow/definitions` | → `{ definitions: [{ id, key, name, subject_object, program_id, program_name, payer_id, payer_name, template_key, status, auto_start, published_version, draft_version, running, running_on_older_version }] }` (any member) |
| `POST /api/workflow/definitions` | `{ name, subjectObject, description?, programId?, payerId?, autoStart? }` → `{ definition, version }` (a one-step draft) |
| `GET /api/workflow/definitions/:id` | → `{ definition, versions[], published: { version, publishedAt, body } | null, draft: { version, updatedAt, notes, body, problems[] } | null }` |
| `PATCH /api/workflow/definitions/:id` | `{ name?, description?, programId?, payerId?, autoStart?, status?: active|archived }` |
| `GET /api/workflow/definitions/:id/versions/:version` | → `{ version, status, notes, publishedAt, body, problems[] }` |
| `POST /api/workflow/definitions/:id/draft` | → opens (or creates from the latest version) the draft: `{ version, body, problems[] }` |
| `PUT /api/workflow/definitions/:id/draft` | `{ body, notes? }` → `{ version, problems[] }` (a draft may be saved with problems) |
| `PUT /api/workflow/definitions/:id/draft/:part/:key` | `part` = `steps|clocks|responsibilities|phases|lanes`; body = fields to merge (or a whole new item) → `{ version, problems[], item }` |
| `DELETE /api/workflow/definitions/:id/draft/:part/:key` | → `{ version, problems[] }` (arrows to a removed step go with it) |
| `DELETE /api/workflow/definitions/:id/draft` | discards the draft (204) |
| `POST /api/workflow/definitions/:id/publish` | `{ notes? }` → `{ version, runningOnOlder }`. Refused with the list of problems if any. |
| `GET /api/workflow/definitions/:id/diff?from=&to=` | → `{ from, to, addedSteps[], removedSteps[], changedSteps[], changedClocks[], removedClocks[] }` (defaults: published → draft) |
| `POST /api/workflow/definitions/:id/apply` | `{ toVersion?, instanceIds?, dryRun? }` → `{ toVersion, dryRun, instances: [{ instanceId, subjectId, fromVersion, toVersion, openStepsClosed[], stepsAdded, stepsRenamed }] }`. The only way a published change reaches running instances. |
| `POST /api/workflow/definitions/:id/start-existing` | → `{ started, skipped: [{ id, reason }] }` |
| `GET /api/workflow/definitions/:id/instances?status=` | → `{ instances: [{ id, subject_id, subject_label, status, version, started_at, open_steps, overdue_steps }] }` |
| `GET /api/workflow/builder/options` | → everything the builder offers: `stepKinds, stepStatuses, sourceLabels, clockUnits, conditionOps, completionModes, anchors, actionTypes, triggerTypes, assigneeRules, objects (with fields), picklists, people, teams, roles, messageTemplates, mergeFields` |
| `GET /api/workflow/calendar` (any member) / `PUT` | `{ workweek?: number[], holidays?: [{ date, name }], settings?: { overrideRoles?, defaultReminderDays?, escalateAfterDays?, formObjects? } }` |
| `POST /api/workflow/jobs/run` | runs the scheduler once for this agency → counts |

## 4. Working a case

| Route | Body → Result |
|---|---|
| `GET /api/workflow/record/:object/:id` | → `{ workflows: Timeline[], available: [{ definitionId, name }] }` for the record page |
| `POST /api/workflow/instances` | `{ definitionId, recordId, atStep? }` → Timeline (201). `atStep` needs override rights. |
| `GET /api/workflow/instances/:id` | → Timeline |
| `GET /api/workflow/instances/:id/events?limit=&step=` | → `{ events: [{ id, step_key, type, actor_id, actor_name, at, detail }] }` (who did what, when) |
| `POST /api/workflow/instances/:id/phases/:phase/start` | `{ reason? }` → Timeline (repeatable phases) |
| `POST /api/workflow/instances/:id/cancel` | `{ reason }` → Timeline (override) |
| `GET /api/workflow/steps/:id` | → `{ step: StepView + description, source, guidance, completion, deadlineRule, onEnter, onComplete; events[]; sources; canOverride }` |
| `POST /api/workflow/steps/:id/start` | → Timeline |
| `POST /api/workflow/steps/:id/complete` | `{ outcome?, evidence?: { [key]: value }, note?, override?, reason? }` → Timeline |
| `POST /api/workflow/steps/:id/skip` | `{ reason, outcome? }` → Timeline (override) |
| `POST /api/workflow/steps/:id/reopen` | `{ reason }` → Timeline (override) |
| `POST /api/workflow/steps/:id/reassign` | `{ userId, reason? }` → Timeline (owner or override) |
| `POST /api/workflow/steps/:id/due-date` | `{ dueDate: 'YYYY-MM-DD' | null, reason }` → Timeline (override) |
| `GET /api/workflow/work?scope=me|team|user|all&userId=&teamId=&filter=next|overdue|due_soon|unassigned|blocked&days=&object=&limit=` | → `{ scope, filter, today, items: [{ stepId, instanceId, stepKey, phase, title, kind, status, workflow, owner, dueDate, overdue, deadline, taskId, subject: { object, id, label }, memberId }], counts: { total, overdue, dueToday, unassigned, blocked } }`. Scope is narrowed to the person's record access. |
| `GET /api/workflow/summary` | → `{ today, byPerson: [{ owner_id, name, open, overdue, due_soon }], byPhase[], byWorkflow[] }` (people who see all records) |

Changing a step needs `<object>.edit` and sight of the record. **Override rights:** `setup.customize`, a role listed in settings `overrideRoles` (default Agency Admin, Supervisor), or being the episode's supervisor.

```ts
Timeline {
  instance: { id, status: active|completed|cancelled, definitionId, definitionName, version, latestVersion, newerVersionAvailable, subject: { object, id }, memberId, startedAt, completedAt, cancelledReason, startedAtStep, percent },
  phases: [{ key, n, title, summary, mode, status: not_started|active|done, run, percent /* null for ongoing */, counts: { total, done, skipped, open, overdue }, canStart, leadsTo[], steps: StepView[] }],
  current: StepView[], overdue: StepView[],
  upcoming:     [{ stepId, stepKey, title, date, confirmed: true,  label, text, party, overdue, daysLeft, owner }],
  notConfirmed: [{ … same, confirmed: false }],        // show as "not confirmed", never as a deadline
  clocks: [{ key, name, label, text, confirmed, amount, unit, direction, party, step, date /* confirmed only */, display: 'rule'|'not_confirmed' }],
  lanes, responsibilities: [{ key, label, needsSetup }], labelDefinitions, notes[], holidayListSetUp, canOverride
}
StepView { id, key, phase, title, kind, lane, laneName, laneType, role, roleLabel, status, iteration, outcome, outcomes[], owner: { id, name } | null, ownerNote,
  dueDate, dueAt, overdue, daysLeft, deadline: { clock, name, date, confirmed, label, text, party, weekendsOnly, overridden, display: 'due'|'not_confirmed' } | null,
  taskId, routine, informational, labels[], confirmed, humanSignature, bestPractice, evidence[], evidenceGiven, allowManual, completionMode, waitingFor,
  availableAt, startedAt, completedAt, completedBy, completedVia, skipReason, blockedReason, note, next: [{ to, label, kind }], layout }
```

## 5. Automation rules (`setup.customize`)

```ts
Rule { id, name, description, object, category: 'automation'|'assignment'|'escalation', enabled, version, body, run_count, last_run_at, last_status, triggerSummary, objectLabel }
body { trigger, conditions?: ConditionGroup, actions: Action[] }
trigger = { type: 'record_created' } | { type: 'record_updated' } | { type: 'field_changed', field, to?, from? } | { type: 'stage_changed', to?, from? }
        | { type: 'date_reached', field, offset?: { amount, unit: calendar_days|business_days|hours, direction: before|after } }
        | { type: 'schedule', frequency: daily|weekly, time: 'HH:MM', weekday? } | { type: 'inactivity', days }
```

| Route | Body → Result |
|---|---|
| `GET /api/automation/rules?object=&category=` | → `{ rules }` |
| `POST /api/automation/rules` · `PUT /api/automation/rules/:id` | `{ name, description?, object, category?, enabled?, body }` → `{ rule }`. A change to the name or body makes a new version. |
| `GET /api/automation/rules/:id` | → `{ rule, versions: [{ version, name, body, created_at, created_by }] }` |
| `POST /api/automation/rules/:id/enable` | `{ enabled }` |
| `POST /api/automation/rules/:id/restore` | `{ version }` → `{ rule }` |
| `DELETE /api/automation/rules/:id` | 204 |
| `POST /api/automation/rules/:id/test` · `POST /api/automation/test` | `{ recordId }` (or `{ object, body, recordId }` for an unsaved rule) → `{ status: dry_run|conditions_not_met, conditionsMet, conditions: [{ field, op, expected, actual, passed }], results: [{ index, type, status: would_do|skipped|failed, detail, data? }], triggerNote }`. Nothing is changed. |
| `GET /api/automation/runs?ruleId=&recordId=&status=&page=&pageSize=` | → `{ runs: [{ id, rule_id, rule_name, rule_version, object, record_id, trigger_type, status, dry_run, started_at, finished_at, steps: ActionResult[], error, resume_at }], total, page, pageSize }` |
| `POST /api/automation/starter` | → `{ created: seedKey[] }` |
| `GET /api/automation/messages?status=queued|sent|not_sent` | texts and emails of rules and workflows, with the reason when one was not sent (no wording, to keep member details out of the list) |

Run statuses: `success`, `partial`, `failed`, `waiting` (a `wait` action; resumes on the version it started with), `stopped_loop`, `dry_run`, `cancelled`, `skipped`.
**Loop protection:** a rule never runs twice on the same record in one chain of changes; a chain stops at 5 levels; one rule on one record runs at most 20 times a minute. Stopped runs are logged with the reason.
**Timed triggers** are checked by the scheduler (schedules every minute, dates and inactivity every five). Each record and date runs once (`dedupe_key`). A date more than 7 days past does not fire when a rule is first switched on.
**Messages** are queued in `wf_message_queue`, never sent from here. A message to a person who has not agreed to that channel, has no address or is under a safety hold is stored as `held` with the reason.
**Webhooks** carry identifiers only (`event, agency_id, object, record_id, changed_fields, source, sent_at`), never member details. Header `x-supportsync-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body" with the agency's webhook secret>`.

Starter rules: new website lead → next intake coordinator in turn + task "Call … " due in 1 business day (on); referral not acknowledged 2 business days after it arrived → notify the owner's supervisor (on; the 2 days is an agency setting, not a plan rule); new referral → least busy intake coordinator + review task (off).

## 6. Approvals

```ts
Process { id, key, name, description, object, enabled, body: { entry?: ConditionGroup, steps: [{ label, approver, require?: 'any'|'all' }], lockFields: string[] /* ['*'] = whole record */, onSubmit?, onApprove?, onReject?, noSelfApproval?, gate?: { field, values[] } } }
approver = { type: 'agency_role', roleKey } | { type: 'user', userId } | { type: 'supervisor_of_submitter' } | { type: 'supervisor_of_owner' } | { type: 'record_field', field } | { type: 'team_lead' }
Request { id, process_id, object, record_id, record_label, status: pending|approved|rejected|recalled, current_step, steps: [{ index, label, approverIds[], require, status, decisions: [{ by, byName, at, decision, comment }] }], lock_fields[], submitted_by, submitted_by_name, submitted_at, comment, completed_at }
```

| Route | Body → Result |
|---|---|
| `GET /api/approvals/processes?object=` | → `{ processes }` (names only without `setup.customize`) |
| `POST /api/approvals/processes` · `PUT /api/approvals/processes/:id` | `{ key?, name, description?, object, enabled?, body, gate? }` → `{ process }` |
| `POST /api/approvals/starter` | → `{ created }`: closing an episode, care plan approval, write-off approval (each only if its record type exists) |
| `POST /api/approvals/requests` | `{ process: key or id, recordId, comment? }` → `{ request }` (needs `<object>.edit`) |
| `GET /api/approvals/requests?scope=to_me|mine|all&object=&recordId=&status=` | → `{ requests }` (default: waiting for me) |
| `GET /api/approvals/requests/:id` | → `{ request, process, canDecide }` |
| `POST /api/approvals/requests/:id/approve` · `/reject` | `{ comment? }` (a comment is required to reject) → `{ request }` |
| `POST /api/approvals/requests/:id/recall` | → `{ request }` (the submitter) |

While a request is pending, a save that changes a locked field is refused with a plain message. With a `gate`, the field cannot take the listed values until a request for that record has been approved. If nobody fits an approver rule, supervisors, then agency admins, are asked. An approval is a record of agreement; it is never a signature on a plan form.

## 7. Scheduler
One loop per server, once a minute, off with `DISABLE_JOBS=true` (and in tests). It completes timer steps, sends due reminders, escalates overdue steps to the supervisor, starts date-based phases (for example reauthorization as an authorization nears its end) and runs timed rules and waiting runs. Each part marks what it has done before acting, and a database lock stops two servers running it together. Reminder and escalation notices name the step and the record number only.

## 8. Tables
`wf_agency_settings, wf_definition, wf_definition_version, wf_instance, wf_step, wf_event, wf_message_template, wf_message_queue, wf_document_request, auto_rule, auto_rule_version, auto_run, auto_rotation, approval_process, approval_request` (created on start-up by `store.ts`, additive only). The system actor is the user row `system-automation` (no password, no membership).
