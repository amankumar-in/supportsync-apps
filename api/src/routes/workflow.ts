// Workflows, automation rules and approvals: everything the visual builder, the record page's
// timeline, My Work and the supervisor's view need. The contract is written up in docs/api/workflow.md.
import { markTaken, takenBefore } from '../modules/integrations/repeated-calls.js';
import { hasRole } from '../platform/by-role.js';
import '../modules/workflow/seed.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../db/client.js';
import { enterAgency } from '../db/scope.js';
import { moduleOn } from '../modules/platform-console/holdings.js';
import { callAddress, callAllowed, callRule } from '../modules/workflow/rule-actions.js';
import { RULE_EVENTS } from '../modules/workflow/rule-events.js';
import { forbiddenValue, keepsRecords, noticeFields } from '../modules/workflow/rule-safety.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, HttpError, notFound, ifMissing } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { agencyObjects, agencyPicklists, getRecord, listRecords, visibleNames } from '../platform/engine.js';
import { getObject } from '../platform/registry.js';
import { decide, getProcess, getRequest, installStarterApprovals, isFixed, mayReassign, recall, saveProcess, submitForApproval } from '../modules/workflow/approvals.js';
import { deleteRule, describeTrigger, getRule, installStarterRules, saveRule, switchRule, testRule, waitingRuns } from '../modules/workflow/automation.js';
import { addCalendarDays, dateInZone } from '../modules/workflow/calendar.js';
import { applyVersion, checkBody, copyFor, createDefinition, diffBodies, discardDraft, ensureDraft, getDefinition, getVersion, listDefinitions, listVersions, lockedClocks, patchDraft, problemsOf, saveDraft, startForExisting, updateDefinition } from '../modules/workflow/definitions.js';
import { publishAlone, withdrawFor } from '../modules/workflow/draft-check.js';
import { compareInWords } from '../modules/workflow/describe.js';
import { initWorkflowModule } from '../modules/workflow/index.js';
import { runJobsOnce, startJobs } from '../modules/workflow/jobs.js';
import { actorOf, idle, progress, Run, startInstance, stepView, taskTargets, subjectLabels, userNames, withInstance, type InstanceRow, type StepRow, recountDeadlines } from '../modules/workflow/runtime.js';
import { agencyPeople, agencySetup, saveAgencySetup } from '../modules/workflow/store.js';
import { RESTRICTED } from '../platform/program-name.js';
import { signableForms, typeName } from '../modules/workflow/words.js';
import { workflowMessages } from '../modules/workflow/messages.js';
import { getTemplate, templates, templateSummary } from '../modules/workflow/templates/index.js';
import { clockSchema, clockUnits, conditionOps, labelDefinitions, ruleBodySchema, sourceLabels, stepKinds, stepSchema, stepStatuses, type RuleBody, type WorkflowBody } from '../modules/workflow/types.js';

const id = z.string().uuid();

export async function workflowRoutes(app: FastifyInstance) {
  await initWorkflowModule().catch((error: unknown) => app.log.warn({ err: String(error) }, 'Workflow tables could not be prepared yet; they are made on first use'));
  startJobs(app.log);

  // ---------- helpers ----------

  /** The instance, after checking the person may see the record it is about. */
  async function instanceFor(ctx: Ctx, instanceId: string): Promise<InstanceRow> {
    if (!isUuid(instanceId)) throw notFound('Workflow');
    const [inst] = await query<InstanceRow>(`select * from wf_instance where agency_id = $1 and id = $2`, [ctx.agency.id, instanceId]);
    if (!inst) throw notFound('Workflow');
    await getRecord(ctx, inst.subject_object, inst.subject_id);
    return inst;
  }

  async function stepFor(ctx: Ctx, stepId: string): Promise<{ inst: InstanceRow; row: StepRow }> {
    if (!isUuid(stepId)) throw notFound('Step');
    const [row] = await query<StepRow>(`select * from wf_step where agency_id = $1 and id = $2`, [ctx.agency.id, stepId]);
    if (!row) throw notFound('Step');
    return { inst: await instanceFor(ctx, row.instance_id), row };
  }

  const canEdit = (ctx: Ctx, object: string) => { if (!ctx.can(`${object}.edit`)) throw forbidden(`Your role does not allow you to change ${getObject(object)?.plural.toLowerCase() ?? 'these records'}.`); };

  async function view(ctx: Ctx, instanceId: string) {
    const [definition] = await query<{ name: string; published_version: number | null }>(`select d.name, d.published_version from wf_definition d join wf_instance i on i.definition_id = d.id where i.id = $1`, [instanceId]);
    return withInstance(instanceId, actorOf(ctx), async (run) => ({ ...(await progress(run, definition!)), canOverride: await run.canOverride(ctx) }));
  }

  // ---------- Template library ----------

  app.get('/api/workflow/templates', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const installed = await query<{ id: string; template_key: string; name: string; published_version: number | null }>(`select id, template_key, name, published_version from wf_definition where agency_id = $1 and template_key is not null`, [ctx.agency.id]);
    return { templates: templates.map((t) => ({ ...templateSummary(t), installed: installed.filter((d) => d.template_key === t.key).map((d) => ({ definitionId: d.id, name: d.name, publishedVersion: d.published_version })) })) };
  });

  app.get<{ Params: { key: string } }>('/api/workflow/templates/:key', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const template = getTemplate(request.params.key);
    if (!template) throw notFound('Template');
    return { ...templateSummary(template), body: template.body };
  });

  app.post<{ Params: { key: string } }>('/api/workflow/templates/:key/install', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const template = getTemplate(request.params.key);
    if (!template) throw notFound('Template');
    const body = z.object({ name: z.string().min(2).max(120).optional(), programId: id.nullable().optional(), payerId: id.nullable().optional(), publish: z.boolean().optional(), autoStart: z.boolean().optional(), startExisting: z.boolean().optional() }).parse(request.body ?? {});
    const result = await createDefinition(ctx.agency.id, actorOf(ctx), { name: body.name ?? template.name, subjectObject: template.subject, programId: body.programId, payerId: body.payerId, templateKey: template.key, autoStart: body.autoStart, publish: body.publish });
    const started = body.startExisting && result.definition.published_version ? await startForExisting(ctx.agency.id, result.definition.id, actorOf(ctx)) : null;
    reply.code(result.existing ? 200 : 201);
    return { definition: result.definition, version: result.version, published: result.published, alreadyInstalled: result.existing, started };
  });

  /** Installs the starter pack for this agency: the ECM workflow, outline workflows as drafts, starter rules and approvals. Nothing is duplicated. */
  app.post('/api/workflow/starter', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const { seedWorkflowDefaults } = await import('../modules/workflow/seed.js');
    return seedWorkflowDefaults(ctx.agency.id, actorOf(ctx));
  });

  // ---------- Definitions ----------

  app.get('/api/workflow/definitions', async (request) => {
    const ctx = await requireMember(request);
    return { definitions: await listDefinitions(ctx.agency.id) };
  });

  app.post('/api/workflow/definitions', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ name: z.string().min(2).max(120), description: z.string().max(1000).nullable().optional(), subjectObject: z.string().min(1).max(60), programId: id.nullable().optional(), payerId: id.nullable().optional(), autoStart: z.boolean().optional() }).parse(request.body);
    const result = await createDefinition(ctx.agency.id, actorOf(ctx), body);
    reply.code(201);
    return { definition: result.definition, version: result.version };
  });

  app.get<{ Params: { id: string } }>('/api/workflow/definitions/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const definition = await getDefinition(ctx.agency.id, request.params.id);
    const versions = await listVersions(definition.id);
    const published = definition.published_version ? await getVersion(definition.id, definition.published_version) : null;
    const draft = await getVersion(definition.id, 'draft').catch(ifMissing(null));
    return {
      definition, versions, lockedClocks: await lockedClocks(definition),
      published: published ? { version: published.version, publishedAt: published.published_at, body: published.body } : null,
      draft: draft ? { version: draft.version, updatedAt: draft.updated_at, notes: draft.notes, body: draft.body, problems: await problemsOf(definition, draft.body) } : null,
    };
  });

  app.patch<{ Params: { id: string } }>('/api/workflow/definitions/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ name: z.string().min(2).max(120).optional(), description: z.string().max(1000).nullable().optional(), programId: id.nullable().optional(), payerId: id.nullable().optional(), autoStart: z.boolean().optional(), status: z.enum(['active', 'archived']).optional() }).parse(request.body);
    return { definition: await updateDefinition(ctx.agency.id, request.params.id, actorOf(ctx), body) };
  });

  app.get<{ Params: { id: string; version: string } }>('/api/workflow/definitions/:id/versions/:version', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const definition = await getDefinition(ctx.agency.id, request.params.id);
    const version = await getVersion(request.params.id, Number(request.params.version));
    return { version: version.version, status: version.status, notes: version.notes, publishedAt: version.published_at, body: version.body, problems: version.status === 'draft' ? await problemsOf(definition, version.body) : checkBody(version.body).problems };
  });

  app.get<{ Params: { id: string }; Querystring: { from?: string; to?: string } }>('/api/workflow/definitions/:id/diff', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const definition = await getDefinition(ctx.agency.id, request.params.id);
    const to = await getVersion(definition.id, request.query.to ? Number(request.query.to) : 'draft').catch(() => getVersion(definition.id, 'published'));
    const from = await getVersion(definition.id, request.query.from ? Number(request.query.from) : definition.published_version ?? to.version);
    return { from: from.version, to: to.version, ...diffBodies(from.body, to.body), changes: await compareInWords(ctx.agency.id, definition.subject_object, from.body, to.body) };
  });

  app.post<{ Params: { id: string } }>('/api/workflow/definitions/:id/draft', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const draft = await ensureDraft(ctx.agency.id, request.params.id, actorOf(ctx));
    return { version: draft.version, body: draft.body, problems: await problemsOf(await getDefinition(ctx.agency.id, request.params.id), draft.body) };
  });

  app.put<{ Params: { id: string } }>('/api/workflow/definitions/:id/draft', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ body: z.unknown(), notes: z.string().max(1000).nullable().optional(), copiedFrom: z.uuid().nullable().optional() }).parse(request.body);
    const saved = await saveDraft(ctx.agency.id, request.params.id, actorOf(ctx), body.copiedFrom ? await copyFor(ctx.agency.id, body.copiedFrom, request.params.id, body.body) : body.body, body.notes);
    await withdrawFor(ctx, request.params.id, true);
    return saved;
  });

  app.delete<{ Params: { id: string } }>('/api/workflow/definitions/:id/draft', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    await withdrawFor(ctx, request.params.id);
    await discardDraft(ctx.agency.id, request.params.id);
    return reply.code(204).send();
  });

  // Every change to a deadline, step or role of a draft is in the history, with who made it (TASK-244).
  const partAudit = (ctx: Ctx, definitionId: string, part: Part, key: string, did: 'Changed' | 'Removed') =>
    audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'workflow', recordId: definitionId, recordLabel: '', summary: `${did} ${PART_WORDS[part]} “${key}” in the draft` });

  // Small edits to the draft, so the builder does not have to send the whole definition for one change.
  type Part = 'steps' | 'clocks' | 'responsibilities' | 'phases' | 'lanes';
  const parts: Part[] = ['steps', 'clocks', 'responsibilities', 'phases', 'lanes'];
  const PART_WORDS: Record<Part, string> = { steps: 'the step', clocks: 'the deadline', responsibilities: 'the role', phases: 'the phase', lanes: 'the lane' };

  app.put<{ Params: { id: string; part: string; key: string } }>('/api/workflow/definitions/:id/draft/:part/:key', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const part = request.params.part as Part;
    if (!parts.includes(part)) throw notFound('Part');
    const input = z.record(z.string(), z.unknown()).parse(request.body);
    if (part === 'steps') stepSchema.partial().parse(input);
    if (part === 'clocks') clockSchema.partial().parse(input);
    const result = await patchDraft(ctx.agency.id, request.params.id, actorOf(ctx), (body) => {
      const list = body[part] as unknown as Array<Record<string, unknown>>;
      const index = list.findIndex((item) => item.key === request.params.key);
      // An existing item is merged with what was sent; a new key adds an item.
      if (index >= 0) list[index] = { ...list[index], ...input, key: request.params.key };
      else list.push({ ...input, key: request.params.key });
    });
    await withdrawFor(ctx, request.params.id, true);
    await partAudit(ctx, request.params.id, part, request.params.key, 'Changed');
    return { version: result.version, problems: result.problems, item: (result.body[part] as unknown as Array<{ key: string }>).find((item) => item.key === request.params.key) };
  });

  app.delete<{ Params: { id: string; part: string; key: string } }>('/api/workflow/definitions/:id/draft/:part/:key', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const part = request.params.part as Part;
    if (!parts.includes(part)) throw notFound('Part');
    const result = await patchDraft(ctx.agency.id, request.params.id, actorOf(ctx), (body: WorkflowBody) => {
      const list = body[part] as unknown as Array<{ key: string }>;
      const index = list.findIndex((item) => item.key === request.params.key);
      if (index < 0) throw notFound('Item');
      list.splice(index, 1);
      // Arrows that pointed at a removed step are removed with it.
      if (part === 'steps') for (const step of body.steps) step.next = step.next.filter((b) => b.to !== request.params.key);
    });
    await withdrawFor(ctx, request.params.id, true);
    await partAudit(ctx, request.params.id, part, request.params.key, 'Removed');
    return { version: result.version, problems: result.problems };
  });

  app.post<{ Params: { id: string } }>('/api/workflow/definitions/:id/publish', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ notes: z.string().max(1000).nullable().optional() }).parse(request.body ?? {});
    return publishAlone(ctx, request.params.id, body.notes);
  });

  app.post<{ Params: { id: string } }>('/api/workflow/definitions/:id/apply', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ toVersion: z.number().int().positive().optional(), instanceIds: z.array(id).max(5000).optional(), dryRun: z.boolean().optional() }).parse(request.body ?? {});
    // A dry run only says what would move: the open screen must not reload for it.
    if (body.dryRun) reply.header('x-unchanged', '1');
    return applyVersion(ctx.agency.id, request.params.id, actorOf(ctx), body);
  });

  app.post<{ Params: { id: string } }>('/api/workflow/definitions/:id/start-existing', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return startForExisting(ctx.agency.id, request.params.id, actorOf(ctx));
  });

  app.get<{ Params: { id: string }; Querystring: { status?: string } }>('/api/workflow/definitions/:id/instances', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const definition = await getDefinition(ctx.agency.id, request.params.id);
    const rows = await query<{ id: string; subject_id: string; status: string; version: number; started_at: Date; completed_at: Date | null; open_steps: number; overdue_steps: number }>(
      `select i.id, i.subject_id, i.status, i.version, i.started_at, i.completed_at,
              (select count(*)::int from wf_step s where s.instance_id = i.id and s.status in ('available','in_progress','blocked') and not s.routine) as open_steps,
              (select count(*)::int from wf_step s where s.instance_id = i.id and s.status in ('available','in_progress') and s.due_date < $3::date) as overdue_steps
         from wf_instance i where i.definition_id = $1 and ($2::text is null or i.status = $2) order by i.started_at desc limit 1000`,
      [definition.id, request.query.status ?? null, dateInZone(now(), ctx.agency.timezone)],
    );
    const labels = await subjectLabels(ctx.agency.id, rows.map((r) => ({ object: definition.subject_object, id: r.subject_id })));
    return { instances: rows.map((r) => ({ ...r, subject_object: definition.subject_object, subject_label: labels.get(r.subject_id) ?? null })) };
  });

  // ---------- What the builder offers ----------

  app.get('/api/workflow/builder/options', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('setup.customize')) assertCan(ctx, 'automation.build');
    const [objects, picklists, people, teams, roles, messageTemplates, queues, documentTemplates, workflows, forms, approvals, signTemplates, rules, destinations] = await Promise.all([
      agencyObjects(ctx.agency.id), agencyPicklists(ctx.agency.id), agencyPeople(ctx.agency.id),
      query(`select id, name, lead_user_id from team where agency_id = $1 order by name`, [ctx.agency.id]), query(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]),
      query(`select id, name, channel, subject, body, approved from o_message_template where agency_id = $1 and deleted_at is null and variant_of_id is null and channel in ('email', 'sms', 'any') and active is not false and coalesce(scope, 'team') = 'team' order by name`, [ctx.agency.id]),
      query(`select id, name from o_task_queue where agency_id = $1 and deleted_at is null and coalesce(active, true) order by name`, [ctx.agency.id]),
      query(`select id, name from o_document_template where agency_id = $1 and deleted_at is null and coalesce(kind, '') <> 'pdf_form' and coalesce(status, '') <> 'retired' order by name`, [ctx.agency.id]),
      query(`select key, name, subject_object as object from wf_definition where agency_id = $1 and status = 'active' order by name`, [ctx.agency.id]), signableForms(ctx.agency.id),
      query(`select key, name, object from approval_process where agency_id = $1 and enabled order by name`, [ctx.agency.id]),
      query(`select id, name from o_document_template where agency_id = $1 and deleted_at is null and kind = 'signable' and coalesce(status, '') <> 'retired' order by name`, [ctx.agency.id]),
      query(`select id, name, object, enabled from auto_rule where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]),
      query(`select id, name, active from auto_destination where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]),
    ]);
    return {
      stepKinds, stepStatuses, sourceLabels: sourceLabels.map((key) => ({ key, description: labelDefinitions[key] })), clockUnits, conditionOps,
      completionModes: [
        { key: 'manual', label: 'Someone checks it off' }, { key: 'auto', label: 'Nothing: it passes straight through' }, { key: 'record_event', label: 'A record is added or changed' },
        { key: 'field_value', label: 'A field has a value' }, { key: 'form_signed', label: 'A form is signed' }, { key: 'timer', label: 'A date arrives' },
      ],
      anchors: [
        { type: 'named', name: 'referral_received', label: 'Referral received' }, { type: 'named', name: 'assignment', label: 'Assigned to a care manager' }, { type: 'named', name: 'enrollment', label: 'Enrollment' },
        { type: 'named', name: 'authorization_decision', label: 'Authorization decision' }, { type: 'previous_step_done', label: 'The step before is done' }, { type: 'step_done', label: 'A chosen step is done' },
        { type: 'step_available', label: 'This step becomes ready' }, { type: 'workflow_started', label: 'The workflow starts' }, { type: 'date_field', label: 'A date on the record' }, { type: 'clock', label: 'Another deadline' },
      ],
      actionTypes: [
        { key: 'create_task', label: 'Create a task' }, { key: 'update_fields', label: 'Set fields' }, { key: 'change_stage', label: 'Change the stage' }, { key: 'assign_owner', label: 'Assign an owner' }, { key: 'assign_queue', label: 'Put in a queue' },
        { key: 'notify', label: 'Send a notification in the app' }, { key: 'queue_message', label: 'Send an email or text' }, { key: 'create_record', label: 'Create a record' }, { key: 'start_workflow', label: 'Start a workflow' },
        { key: 'generate_document', label: 'Make a document' }, { key: 'start_approval', label: 'Start an approval' }, { key: 'request_signature', label: 'Request a signature' }, { key: 'run_rule', label: 'Run another rule' },
        { key: 'add_subtasks', label: 'Add subtasks' }, { key: 'add_comment', label: 'Add a comment' }, { key: 'add_follower', label: 'Add a follower' }, { key: 'set_due_date', label: 'Set the due date' }, { key: 'move_section', label: 'Move to a section' },
        { key: 'delete_record', label: 'Delete the record' }, { key: 'webhook', label: 'Call another system' }, { key: 'wait', label: 'Wait' },
      ],
      triggerTypes: [
        { key: 'record_created', label: 'A record is created' }, { key: 'record_updated', label: 'A record is changed' }, { key: 'record_deleted', label: 'A record is deleted' }, { key: 'conditions_met', label: 'Conditions become true' }, { key: 'field_changed', label: 'A field changes' }, { key: 'stage_changed', label: 'The stage changes' },
        { key: 'date_reached', label: 'A date arrives (or a set time before or after it)' }, { key: 'schedule', label: 'On a schedule (daily or weekly)' }, { key: 'inactivity', label: 'Nothing has changed for a number of days' },
        { key: 'platform_event', label: 'Something happens in SupportSync' }, { key: 'comment_added', label: 'Somebody comments' }, { key: 'button', label: 'Somebody presses a button' }, { key: 'incoming_call', label: 'Another system calls' },
      ],
      assigneeRules: [
        { key: 'record_owner', label: 'The record’s owner' }, { key: 'record_field', label: 'A person named on the record' }, { key: 'user', label: 'A chosen person' }, { key: 'triggering_user', label: 'The person who made the change' },
        { key: 'round_robin', label: 'Next in turn in a group' }, { key: 'least_loaded', label: 'Whoever in a group has the fewest open tasks' }, { key: 'match', label: 'Match by language, county or territory' },
        { key: 'supervisor_of', label: 'The supervisor of…' }, { key: 'responsibility', label: 'A responsibility in the workflow' },
      ],
      objects: objects.map((o) => ({ key: o.key, label: o.label, plural: o.plural, stageField: o.stageField ?? null, noDelete: keepsRecords(o.key), fields: [...o.fields.map((f) => ({ key: f.key, label: f.label, ruleRefuses: Boolean(forbiddenValue(o.key, f.key, null)), refusedValues: (picklists.find((p) => p.key === f.picklist)?.options ?? []).filter((v) => forbiddenValue(o.key, f.key, v.value)).map((v) => v.value), notInNotice: noticeFields([`{{record.${f.key}}}`], o.key).length > 0, type: f.type, picklist: f.picklist ?? null, ref: f.ref ?? null })), { key: 'owner_id', label: 'Owner', type: 'user', picklist: null, ref: null }, { key: 'created_at', label: 'Created', type: 'datetime', picklist: null, ref: null }, { key: 'updated_at', label: 'Last changed', type: 'datetime', picklist: null, ref: null }] })),
      picklists: picklists.map((p) => ({ key: p.key, label: p.label, options: p.options.map((o) => ({ value: o.value, label: o.label })) })),
      people: people.map((p) => ({ id: p.user_id, name: p.name, roleKey: p.role_key, teamId: p.team_id, languages: p.languages })), teams, roles, messageTemplates, queues, documentTemplates, workflows, forms, approvals, signTemplates, rules, destinations,
      events: RULE_EVENTS.map((e) => ({ key: e.key, label: e.label, object: e.object, form: Boolean(e.form) })),
    };
  });

  // ---------- Business calendar and settings ----------

  app.get('/api/workflow/calendar', async (request) => {
    const ctx = await requireMember(request);
    const setup = await agencySetup(ctx.agency.id);
    const { webhookSecret: _secret, ...settings } = setup.settings;
    return { workweek: setup.workweek, holidays: setup.holidays.sort((a, b) => a.date.localeCompare(b.date)), ownHolidays: setup.ownHolidays, holidayListSetUp: setup.hasHolidayList, sharedList: Boolean(getObject('agency_holiday')), settings, webhookSecretSet: Boolean(setup.settings.webhookSecret) };
  });

  app.put('/api/workflow/calendar', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({
      workweek: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(), holidays: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'), name: z.string().min(1).max(120) })).max(500).optional(),
      settings: z.object({
        overrideRoles: z.array(z.string()).max(30).optional(), defaultReminderDays: z.array(z.number().int().min(0).max(365)).max(10).optional(), escalateAfterDays: z.number().min(0).max(365).optional(),
        formObjects: z.array(z.object({ object: z.string(), formField: z.string(), statusField: z.string(), signedValues: z.array(z.string()), link: z.string().optional() })).max(20).optional(),
      }).optional(),
    }).parse(request.body);
    await saveAgencySetup(ctx.agency.id, ctx.user.id, body);
    if (body.holidays || body.workweek) await recountDeadlines(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed the business calendar or workflow settings', ip: ctx.ip });
    return { ok: true };
  });

  app.post('/api/workflow/jobs/run', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return runJobsOnce(ctx.agency.id);
  });

  // ---------- Instances on a record ----------

  app.get<{ Params: { object: string; id: string } }>('/api/workflow/record/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    const { object, id: recordId } = request.params;
    if (!getObject(object)) throw notFound('Record type');
    const record = await getRecord(ctx, object, recordId);
    const rows = await query<{ id: string }>(`select id from wf_instance where agency_id = $1 and subject_object = $2 and subject_id = $3 order by (status = 'active') desc, started_at desc limit 20`, [ctx.agency.id, object, recordId]);
    const workflows = [];
    for (const row of rows) workflows.push(await view(ctx, row.id));
    // Workflows that could be started by hand for this record.
    const running = new Set(workflows.filter((w) => w.instance.status === 'active').map((w) => w.instance.definitionId));
    const available = (await query<{ id: string; name: string; program_id: string | null; payer_id: string | null }>(`select id, name, program_id, payer_id from wf_definition where agency_id = $1 and subject_object = $2 and status = 'active' and published_version is not null`, [ctx.agency.id, object]))
      .filter((d) => !running.has(d.id) && (!d.program_id || d.program_id === record.program_id) && (!d.payer_id || d.payer_id === record.payer_id)).map((d) => ({ definitionId: d.id, name: d.name }));
    return { workflows, available };
  });

  app.post('/api/workflow/instances', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ definitionId: id, recordId: id, atStep: z.string().max(80).optional() }).parse(request.body);
    const definition = await getDefinition(ctx.agency.id, body.definitionId);
    canEdit(ctx, definition.subject_object);
    await getRecord(ctx, definition.subject_object, body.recordId);
    if (body.atStep && !ctx.can('setup.customize') && !hasRole(ctx, ...(await agencySetup(ctx.agency.id)).settings.overrideRoles)) throw forbidden('Only a supervisor can start a workflow part-way through.');
    const result = await startInstance(definition, body.recordId, actorOf(ctx), { atStep: body.atStep, note: 'Started manually.' });
    if (!result.started) throw badRequest(result.reason ?? 'The workflow could not be started.');
    await idle();
    reply.code(201);
    return view(ctx, result.instanceId!);
  });

  app.get<{ Params: { id: string } }>('/api/workflow/instances/:id', async (request) => {
    const ctx = await requireMember(request);
    await instanceFor(ctx, request.params.id);
    return view(ctx, request.params.id);
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; step?: string } }>('/api/workflow/instances/:id/events', async (request) => {
    const ctx = await requireMember(request);
    await instanceFor(ctx, request.params.id);
    const limit = Math.min(Math.max(Number(request.query.limit) || 200, 1), 1000);
    const events = await query(`select id, step_key, type, actor_id, actor_name, at, detail from wf_event where instance_id = $1 and ($2::text is null or step_key = $2) order by at desc, id desc limit ${limit}`, [request.params.id, request.query.step ?? null]);
    return { events };
  });

  app.post<{ Params: { id: string; phase: string } }>('/api/workflow/instances/:id/phases/:phase/start', async (request) => {
    const ctx = await requireMember(request);
    const inst = await instanceFor(ctx, request.params.id);
    canEdit(ctx, inst.subject_object);
    const body = z.object({ reason: z.string().max(500).optional() }).parse(request.body ?? {});
    await withInstance(inst.id, actorOf(ctx), (run) => run.startPhase(request.params.phase, body.reason?.trim() || `Started by ${ctx.user.name}.`));
    return view(ctx, inst.id);
  });

  app.post<{ Params: { id: string } }>('/api/workflow/instances/:id/cancel', async (request) => {
    const ctx = await requireMember(request);
    const inst = await instanceFor(ctx, request.params.id);
    const body = z.object({ reason: z.string().min(3, 'Give a reason for stopping this workflow.').max(500) }).parse(request.body);
    await withInstance(inst.id, actorOf(ctx), async (run) => {
      if (!(await run.canOverride(ctx))) throw forbidden('Only a supervisor can stop a workflow.');
      await run.finish('cancelled', body.reason);
    });
    return view(ctx, inst.id);
  });

  // ---------- Steps ----------

  // The workflow step behind a task (tasks made by a workflow carry the step's work), so the task list can open it.
  app.get<{ Params: { taskId: string } }>('/api/workflow/steps/by-task/:taskId', async (request) => {
    const ctx = await requireMember(request);
    const [row] = await query<{ id: string; step_key: string; instance_id: string; subject_object: string; subject_id: string }>(
      `select s.id, s.step_key, s.instance_id, i.subject_object, i.subject_id from wf_step s join wf_instance i on i.id = s.instance_id where i.agency_id = $1 and s.task_id = $2 order by s.iteration desc limit 1`, [ctx.agency.id, request.params.taskId]);
    if (!row) return { stepId: null };
    // Where the work is done, so that the task opens it at once, and whether the step is answered by a person at all.
    const { canOverride, open, here, asksSent } = await withInstance(row.instance_id, actorOf(ctx), async (run: Run) => { await run.forView(); const at = run.step(row.step_key); const view = stepView(run, at.row, at.def, new Map(), dateInZone(now(), ctx.agency.timezone)); return { canOverride: await run.canOverride(ctx), open: view.asksSent ? null : view.open, asksSent: view.asksSent, here: view.allowManual && !view.byRecord }; });
    return { open, here, asksSent, stepId: row.id, instanceId: row.instance_id, subject: { object: row.subject_object, id: row.subject_id }, canOverride };
  });

  app.get<{ Params: { id: string } }>('/api/workflow/steps/:id', async (request) => {
    const ctx = await requireMember(request);
    const { inst, row } = await stepFor(ctx, request.params.id);
    return withInstance(inst.id, actorOf(ctx), async (run: Run) => {
      await run.forView(); const { row: fresh, def } = run.step(row.step_key);
      const names = await userNames([fresh.owner_id, fresh.completed_by]);
      const events = await query(`select id, type, actor_id, actor_name, at, detail from wf_event where instance_id = $1 and step_key = $2 order by at desc, id desc limit 100`, [inst.id, row.step_key]);
      // Files given as proof, by name.
      const files = await visibleNames(ctx, 'document', (def.evidence ?? []).filter((e) => e.type === 'attachment').map((e) => fresh.evidence?.[e.key]).filter((v): v is string => isUuid(v)));
      return { files: Object.fromEntries(files), step: stepView(run, fresh, def, names, dateInZone(now(), ctx.agency.timezone), true, await taskTargets([fresh])), events, sources: Object.fromEntries(def.source.sources.map((code) => [code, run.body.sources?.[code] ?? null])), canOverride: await run.canOverride(ctx) };
    });
  });

  const stepAction = (path: string, schema: z.ZodType<Record<string, unknown>>, act: (run: Run, ctx: Ctx, stepKey: string, body: Record<string, unknown>) => Promise<void>) => {
    app.post<{ Params: { id: string } }>(`/api/workflow/steps/:id/${path}`, async (request) => {
      const ctx = await requireMember(request);
      const { inst, row } = await stepFor(ctx, request.params.id);
      canEdit(ctx, inst.subject_object);
      const body = schema.parse(request.body ?? {});
      await withInstance(inst.id, actorOf(ctx), (run) => act(run, ctx, row.step_key, body));
      await idle();
      return view(ctx, inst.id);
    });
  };

  stepAction('start', z.object({}), (run, ctx, key) => run.markInProgress(ctx, key));
  stepAction('complete', z.object({ outcome: z.string().max(120).optional(), evidence: z.record(z.string(), z.unknown()).optional(), note: z.string().max(2000).optional(), override: z.boolean().optional(), reason: z.string().max(500).optional() }),
    (run, ctx, key, body) => run.completeByPerson(ctx, key, body as Parameters<Run['completeByPerson']>[2]));
  stepAction('sent', z.object({ sent: z.boolean(), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.').nullish(), confirmation: z.string().max(500).nullish() }), (run, ctx, key, body) => run.answerSent(ctx, key, body as Parameters<Run['answerSent']>[2]));
  stepAction('skip', z.object({ reason: z.string().min(3, 'Give a reason for skipping this step.').max(500), outcome: z.string().max(120).optional() }), (run, ctx, key, body) => run.skipByPerson(ctx, key, String(body.reason), body.outcome as string | undefined));
  stepAction('reopen', z.object({ reason: z.string().min(3, 'Give a reason for reopening this step.').max(500) }), (run, ctx, key, body) => run.reopen(ctx, key, String(body.reason)));
  stepAction('reassign', z.object({ userId: z.string().min(1), reason: z.string().max(500).optional() }), (run, ctx, key, body) => run.reassign(ctx, key, String(body.userId), body.reason as string | undefined));
  stepAction('due-date', z.object({ dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.').nullable(), reason: z.string().min(3, 'Give a reason for changing the due date.').max(500) }), (run, ctx, key, body) => run.changeDueDate(ctx, key, body.dueDate as string | null, String(body.reason)));

  // ---------- Work lists: what is next, what is overdue ----------

  app.get<{ Querystring: { scope?: string; userId?: string; teamId?: string; filter?: string; days?: string; object?: string; limit?: string } }>('/api/workflow/work', async (request) => {
    const ctx = await requireMember(request);
    const q = request.query;
    const today = dateInZone(now(), ctx.agency.timezone);
    // People see what their record access allows: their own work, their team's, or everyone's.
    const access = ctx.role.record_access;
    let scope = (q.scope ?? 'me') as 'me' | 'user' | 'team' | 'all';
    if (access === 'own') scope = 'me';
    if ((access === 'team' || access === 'within') && (scope === 'all' || scope === 'user')) scope = 'team';
    const where = [`s.agency_id = $1`, `i.status = 'active'`, `s.status in ('available', 'in_progress', 'blocked')`, `not s.routine`];
    const params: unknown[] = [ctx.agency.id];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (scope === 'me') add('s.owner_id = ?', ctx.user.id);
    else if (scope === 'user') add('s.owner_id = ?', q.userId ?? ctx.user.id);
    else if (scope === 'team') {
      const teamId = access === 'team' ? ctx.membership.team_id : q.teamId ?? ctx.membership.team_id;
      if (teamId) add('s.owner_id in (select user_id from membership where agency_id = s.agency_id and team_id = ?)', teamId);
      else add('s.owner_id = ?', ctx.user.id);
    }
    if (q.object) add('i.subject_object = ?', q.object);
    const filter = q.filter ?? 'next';
    if (filter === 'overdue') add('s.due_date < ?::date', today);
    else if (filter === 'due_soon') { add('s.due_date >= ?::date', today); add('s.due_date <= ?::date', addCalendarDays(today, Math.min(Math.max(Number(q.days) || 7, 1), 90))); }
    else if (filter === 'unassigned') where.push('s.owner_id is null');
    else if (filter === 'blocked') where.push(`s.status = 'blocked'`);
    const limit = Math.min(Math.max(Number(q.limit) || 200, 1), 1000);
    const rows = await query<StepRow & { subject_object: string; subject_id: string; member_id: string | null; workflow: string; definition_id: string }>(
      `select s.*, i.subject_object, i.subject_id, i.member_id, i.definition_id, d.name as workflow from wf_step s join wf_instance i on i.id = s.instance_id join wf_definition d on d.id = i.definition_id
        where ${where.join(' and ')} order by (s.due_date is null), s.due_date, s.available_at limit ${limit}`,
      params,
    );
    const visible = rows.filter((r) => ctx.can(`${r.subject_object}.view`));
    // The step, the workflow and the deadline of a restricted case can name its program: they read as such until the case is opened.
    const cases = visible.filter((r) => r.subject_object === 'episode').map((r) => r.subject_id); const open = new Set(cases.length ? (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(cases)]])).map((e) => e.id) : []);
    for (const r of visible) if (r.subject_object === 'episode' && !open.has(r.subject_id)) Object.assign(r, { title: 'Step of a restricted case', workflow: RESTRICTED, step_key: '', phase_key: '', definition_id: null, blocked_reason: null, deadline: r.deadline ? { ...r.deadline, label: null, text: null, clock: null } : null });
    const [names, labels] = await Promise.all([userNames(visible.map((r) => r.owner_id)), subjectLabels(ctx.agency.id, visible.map((r) => ({ object: r.subject_object, id: r.subject_id })))]);
    const items = visible.map((r) => ({
      stepId: r.id, instanceId: r.instance_id, stepKey: r.step_key, phase: r.phase_key, title: r.title === 'Step of a restricted case' ? r.title : r.task_name ?? r.title, kind: r.kind, status: r.status, workflow: r.workflow, definitionId: r.definition_id,
      owner: r.owner_id ? { id: r.owner_id, name: names.get(r.owner_id) ?? 'Someone' } : null, dueDate: r.due_date, overdue: Boolean(r.due_date && r.due_date < today),
      deadline: r.deadline?.date || r.deadline?.clock ? { date: r.deadline.date, confirmed: r.deadline.confirmed, label: r.deadline.label, text: r.deadline.text, display: r.deadline.confirmed ? 'due' : 'not_confirmed' } : null,
      taskId: r.task_id, availableAt: r.available_at, blockedReason: r.blocked_reason, escalatedAt: r.escalated_at,
      subject: { object: r.subject_object, id: r.subject_id, label: labels.get(r.subject_id) ?? null }, memberId: r.member_id,
    }));
    return { scope, filter, today, items, counts: { total: items.length, overdue: items.filter((i) => i.overdue).length, dueToday: items.filter((i) => i.dueDate === today).length, unassigned: items.filter((i) => !i.owner).length, blocked: items.filter((i) => i.status === 'blocked').length } };
  });

  app.get('/api/workflow/summary', async (request) => {
    const ctx = await requireMember(request);
    if (ctx.role.record_access !== 'all') throw forbidden('This view is for people who can see all records.');
    const today = dateInZone(now(), ctx.agency.timezone);
    const base = `from wf_step s join wf_instance i on i.id = s.instance_id where s.agency_id = $1 and i.status = 'active' and s.status in ('available','in_progress','blocked') and not s.routine`;
    const [byPerson, byPhase, byWorkflow] = await Promise.all([
      query<{ owner_id: string | null; open: number; overdue: number; due_soon: number }>(`select s.owner_id, count(*)::int as open, count(*) filter (where s.due_date < $2::date)::int as overdue, count(*) filter (where s.due_date between $2::date and $2::date + 7)::int as due_soon ${base} group by 1 order by 3 desc, 2 desc`, [ctx.agency.id, today]),
      query(`select i.definition_id, s.phase_key, count(*)::int as open, count(*) filter (where s.due_date < $2::date)::int as overdue, count(distinct i.id)::int as instances ${base} group by 1, 2 order by 1, 2`, [ctx.agency.id, today]),
      query(`select d.id, d.name, count(*) filter (where i.status = 'active')::int as running, count(*) filter (where i.status = 'completed')::int as completed from wf_definition d left join wf_instance i on i.definition_id = d.id where d.agency_id = $1 group by 1, 2 order by 2`, [ctx.agency.id]),
    ]);
    const names = await userNames(byPerson.map((p) => p.owner_id));
    return { today, byPerson: byPerson.map((p) => ({ ...p, name: p.owner_id ? names.get(p.owner_id) ?? 'Someone' : 'No one assigned' })), byPhase, byWorkflow };
  });

  // ---------- Automation rules ----------

  const ruleInput = z.object({ name: z.string().min(2).max(160), description: z.string().max(1000).nullable().optional(), object: z.string().min(1).max(60), category: z.enum(['automation', 'assignment', 'escalation']).optional(), enabled: z.boolean().optional(), body: z.unknown(), note: z.string().max(500).nullable().optional(), activateAt: z.coerce.date().nullable().optional() });
  const hideKey = ({ call_key_hash, ...rule }: Awaited<ReturnType<typeof getRule>>) => ({ ...rule, hasCallKey: Boolean(call_key_hash), callAddress: rule.body.trigger.type === 'incoming_call' ? callAddress(rule.id) : null });
  const ruleView = async (rule: Awaited<ReturnType<typeof getRule>>) => ({ ...hideKey(rule), waiting: await waitingRuns(rule.id), triggerSummary: await describeTrigger(rule.agency_id, rule.body.trigger, rule.object), objectLabel: await typeName(rule.agency_id, rule.object) });

  app.get<{ Querystring: { object?: string; category?: string } }>('/api/automation/rules', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const rules = await query<Awaited<ReturnType<typeof getRule>>>(`select * from auto_rule where agency_id = $1 and deleted_at is null and ($2::text is null or object = $2) and ($3::text is null or category = $3) order by position, created_at`, [ctx.agency.id, request.query.object ?? null, request.query.category ?? null]);
    return { rules: await Promise.all(rules.map(ruleView)) };
  });

  app.post('/api/automation/rules', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const rule = await saveRule(ctx, null, ruleInput.parse(request.body));
    reply.code(201);
    return { rule: await ruleView(rule) };
  });

  app.get<{ Params: { id: string } }>('/api/automation/rules/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const rule = await getRule(ctx.agency.id, request.params.id);
    const versions = await query(`select v.version, v.name, v.body, v.note, v.created_at, u.name as created_by from auto_rule_version v left join "user" u on u.id = v.created_by where v.rule_id = $1 order by v.version desc`, [rule.id]);
    return { rule: await ruleView(rule), versions };
  });

  app.put<{ Params: { id: string } }>('/api/automation/rules/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    return { rule: await ruleView(await saveRule(ctx, request.params.id, ruleInput.parse(request.body))) };
  });

  app.post<{ Params: { id: string } }>('/api/automation/rules/:id/enable', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const body = z.object({ enabled: z.boolean(), waiting: z.enum(['finish', 'cancel', 'pause']).optional() }).parse(request.body);
    await switchRule(ctx, request.params.id, body.enabled, body.waiting);
    return { ok: true, enabled: body.enabled };
  });

  app.post<{ Params: { id: string } }>('/api/automation/rules/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const body = z.object({ version: z.number().int().positive() }).parse(request.body);
    const rule = await getRule(ctx.agency.id, request.params.id);
    const [version] = await query<{ name: string; body: RuleBody }>(`select name, body from auto_rule_version where rule_id = $1 and version = $2`, [rule.id, body.version]);
    if (!version) throw notFound('Version');
    return { rule: await ruleView(await saveRule(ctx, rule.id, { name: version.name, description: rule.description, object: rule.object, body: version.body, note: `Version ${body.version} again` }, 'restore')) };
  });

  app.delete<{ Params: { id: string } }>('/api/automation/rules/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    await deleteRule(ctx, request.params.id);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/automation/rules/:id/test', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const body = z.object({ recordId: id }).parse(request.body);
    const rule = await getRule(ctx.agency.id, request.params.id);
    return testRule(ctx, rule.object, rule.body, body.recordId, rule);
  });

  app.post('/api/automation/test', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const body = z.object({ object: z.string().min(1), body: ruleBodySchema, recordId: id }).parse(request.body);
    return testRule(ctx, body.object, body.body as RuleBody, body.recordId);
  });

  const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  /** Records that rules ran on whose name or number holds the words, of those this person may open. */
  async function recordsNamed(ctx: Ctx, words?: string): Promise<string[] | null> {
    const text = words?.trim(); if (!text) return null; const out: string[] = [];
    const types = await query<{ object: string }>(`select distinct object from auto_run where agency_id = $1`, [ctx.agency.id]);
    for (const { object } of types) if (getObject(object) && ctx.can(`${object}.view`)) out.push(...(await listRecords(ctx, object, { q: text, memberToo: true, pageSize: 200 })).records.map((r) => String(r.id)));
    return out;
  }
  app.get<{ Querystring: { ruleId?: string; recordId?: string; status?: string; q?: string; from?: string; to?: string; page?: string; pageSize?: string } }>('/api/automation/runs', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    const q = request.query;
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 50, 1), 200);
    const page = Math.max(Number(q.page) || 1, 1);
    const where = `r.agency_id = $1 and ($2::uuid is null or r.rule_id = $2::uuid) and ($3::uuid is null or r.record_id = $3::uuid) and ($4::text is null or r.status = $4) and r.status <> 'skipped' and ($5::date is null or agency_day(r.agency_id, r.started_at) >= $5::date) and ($6::date is null or agency_day(r.agency_id, r.started_at) <= $6::date) and ($7::uuid[] is null or r.record_id = any($7::uuid[]))`;
    const params = [ctx.agency.id, isUuid(q.ruleId) ? q.ruleId : null, isUuid(q.recordId) ? q.recordId : null, q.status ?? null, day(q.from), day(q.to), await recordsNamed(ctx, q.q)];
    const [runs, count] = await Promise.all([
      query<{ object: string; record_id: string | null }>(`select r.id, r.rule_id, a.name as rule_name, r.rule_version, r.object, r.record_id, r.trigger_type, r.status, r.dry_run, r.started_at, r.finished_at, r.steps, r.error, r.resume_at, r.triggered_by, u.name as triggered_by_name, r.rerun_of, exists (select 1 from auto_run n where n.rerun_of = r.id) as ran_again from auto_run r join auto_rule a on a.id = r.rule_id left join "user" u on u.id = r.triggered_by where ${where} order by r.started_at desc limit ${pageSize} offset ${(page - 1) * pageSize}`, params),
      query<{ count: number }>(`select count(*)::int as count from auto_run r where ${where}`, params),
    ]);
    const names = new Map<string, string>(); for (const object of new Set(runs.map((r) => r.object))) if (getObject(object)) for (const [k, v] of await visibleNames(ctx, object, [...new Set(runs.filter((r) => r.object === object && r.record_id).map((r) => r.record_id!))])) names.set(k, v);
    return { runs: runs.map((r) => ({ ...r, record_name: r.record_id ? names.get(r.record_id) ?? null : null })), total: count[0]?.count ?? 0, page, pageSize };
  });

  // Another system starts a rule. It always hears the same, so that an address or a record cannot be guessed; what went wrong is in the run history.
  const callHits = new Map<string, number[]>();
  app.post<{ Params: { id: string } }>('/api/public/hooks/:id', { bodyLimit: 4096 }, async (request) => {
    const at = Date.now(); const recent = (callHits.get(request.ip) ?? []).filter((t) => at - t < 60_000); if (recent.length >= 120) throw new HttpError(429, 'too_many_requests', 'Too many requests. Wait a minute and try again.');
    recent.push(at); callHits.set(request.ip, recent); if (callHits.size > 10_000) callHits.clear();
    const key = /^Bearer (.{20,200})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''; const named = z.object({ record: z.string().trim().min(1).max(80) }).safeParse(request.body);
    const [rule] = isUuid(request.params.id) ? await queryAs<Awaited<ReturnType<typeof getRule>>>('public', `select * from auto_rule where id = $1 and deleted_at is null and ${moduleOn('agency_id', 'workflow')}`, [request.params.id]) : [];
    if (!callAllowed(rule, key)) throw new HttpError(401, 'not_accepted', 'This call was not accepted.');
    // The other system may name each call, so that one it sends twice starts the rule once.
    const once = String(request.headers['idempotency-key'] ?? '').trim().slice(0, 200); if (once && await takenBefore('hook', rule!.id, once)) return { ok: true };
    enterAgency(rule!.agency_id); await callRule(rule!, named.success ? named.data.record : ''); if (once) await markTaken('hook', rule!.id, once); return { ok: true };
  });

  app.post('/api/automation/starter', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    return installStarterRules(ctx.agency.id);
  });

  // The templates themselves are the one list of the messaging module (/messages/templates).
  app.get<{ Querystring: { status?: string } }>('/api/automation/messages', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'automation.build');
    return { messages: await workflowMessages(ctx.agency.id, request.query.status ?? null) };
  });

  // ---------- Approvals ----------

  app.get<{ Querystring: { object?: string } }>('/api/approvals/processes', async (request) => {
    const ctx = await requireMember(request);
    const rows = await query(`select id, key, name, description, object, enabled, body, updated_at from approval_process where agency_id = $1 and ($2::text is null or object = $2) order by name`, [ctx.agency.id, request.query.object ?? null]);
    const locks = (r: Record<string, unknown>) => (r.body as { lockFields?: string[] } | null)?.lockFields ?? [];
    return { processes: ctx.can('setup.customize') ? rows.map((r) => ({ ...r, locks: locks(r), fixed: isFixed(String(r.key)) })) : rows.filter((r) => r.enabled).map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, object: r.object, locks: locks(r) })) };
  });

  const processInput = z.object({ key: z.string().max(60).optional(), name: z.string().min(2).max(160), description: z.string().max(1000).nullable().optional(), object: z.string().min(1).max(60), enabled: z.boolean().optional(), body: z.unknown(), gate: z.object({ field: z.string(), values: z.array(z.string()).min(1) }).nullable().optional() });

  app.post('/api/approvals/processes', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    reply.code(201);
    return { process: await saveProcess(ctx, null, processInput.parse(request.body)) };
  });

  app.put<{ Params: { id: string } }>('/api/approvals/processes/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return { process: await saveProcess(ctx, request.params.id, processInput.parse(request.body)) };
  });

  app.post('/api/approvals/starter', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return installStarterApprovals(ctx.agency.id);
  });

  app.post('/api/approvals/requests', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ process: z.string().min(1), recordId: id, comment: z.string().max(2000).nullable().optional() }).parse(request.body);
    reply.code(201);
    return { request: await submitForApproval(ctx, body.process, body.recordId, body.comment) };
  });

  app.get<{ Querystring: { scope?: string; object?: string; recordId?: string; status?: string } }>('/api/approvals/requests', async (request) => {
    const ctx = await requireMember(request);
    const q = request.query;
    const where = ['r.agency_id = $1'];
    const params: unknown[] = [ctx.agency.id];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.object && isUuid(q.recordId)) {
      // Requests on one record: the person must be able to see that record.
      await getRecord(ctx, q.object, q.recordId);
      add('r.object = ?', q.object); add('r.record_id = ?', q.recordId);
    } else if (q.scope === 'mine') add('r.submitted_by = ?', ctx.user.id);
    else if (q.scope === 'all' && ctx.can('setup.customize')) { /* everything */ }
    // Default: what is waiting for this person to decide.
    else { params.push(ctx.user.id); where.push(`r.status = 'pending' and jsonb_exists(r.steps -> r.current_step -> 'approverIds', $${params.length}) and not (r.steps -> r.current_step -> 'decisions') @> jsonb_build_array(jsonb_build_object('by', $${params.length}::text))`); }
    if (q.status) add('r.status = ?', q.status);
    const rows = await query<{ id: string; object: string; record_id: string; process_id: string; status: string }>(`select r.*, p.name as process_name, p.key as process_key from approval_request r join approval_process p on p.id = r.process_id where ${where.join(' and ')} order by r.submitted_at desc limit 500`, params);
    // An approval process can also make a task for the approver (actions.ts, `approval:<process>`). Where that task names the same record and stands in this person's list, the request says so,
    // and the list of what waits shows the two as one row. Matched by the record, never by words.
    const waiting = rows.filter((r) => r.status === 'pending'); const taskOfRequest = new Map<string, string>();
    for (const object of new Set(waiting.map((r) => r.object))) {
      const link = getObject('task')?.fields.find((f) => f.type === 'lookup' && f.ref === object && !['parent_task_id', 'blocked_by_id'].includes(f.key) && /^[a-z_]+$/.test(f.key) && !f.custom); if (!link) continue;
      const of = waiting.filter((r) => r.object === object);
      const tasks = await query<{ id: string; record_id: string; source_key: string }>(`select t.id, t.${link.key}::text as record_id, t.source_key from o_task t where t.agency_id = $1 and t.assignee_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') and t.source = 'approval' and t.${link.key} = any($3::uuid[])`, [ctx.agency.id, ctx.user.id, of.map((r) => r.record_id)]);
      for (const r of of) { const t = tasks.find((x) => x.record_id === r.record_id && x.source_key === `approval:${r.process_id}`); if (t) taskOfRequest.set(r.id, t.id); }
    }
    return { requests: rows.map((r) => ({ ...r, task_id: taskOfRequest.get(r.id) ?? null })) };
  });

  app.get<{ Params: { id: string } }>('/api/approvals/requests/:id', async (request) => {
    const ctx = await requireMember(request);
    const row = await getRequest(ctx.agency.id, request.params.id);
    const involved = row.submitted_by === ctx.user.id || row.steps.some((s) => s.approverIds.includes(ctx.user.id));
    if (!involved) await getRecord(ctx, row.object, row.record_id);
    const process = await getProcess(ctx.agency.id, row.process_id);
    return { request: row, process: { id: process.id, key: process.key, name: process.name }, canDecide: row.status === 'pending' && Boolean(row.steps[row.current_step]?.approverIds.includes(ctx.user.id)) && !row.steps[row.current_step]?.decisions.some((d) => d.by === ctx.user.id), canReassign: mayReassign(ctx, row) };
  });

  for (const decision of ['approve', 'reject'] as const) {
    app.post<{ Params: { id: string } }>(`/api/approvals/requests/:id/${decision}`, async (request) => {
      const ctx = await requireMember(request);
      const body = z.object({ comment: z.string().max(2000).nullable().optional() }).parse(request.body ?? {});
      const result = await decide(ctx, request.params.id, decision, body.comment);
      await idle();
      return { request: result };
    });
  }

  app.post<{ Params: { id: string } }>('/api/approvals/requests/:id/recall', async (request) => {
    const ctx = await requireMember(request);
    return { request: await recall(ctx, request.params.id) };
  });

}
