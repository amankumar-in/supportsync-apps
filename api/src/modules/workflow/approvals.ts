// Approval processes: a record is submitted, the people named by the process approve or reject it
// one step at a time, and chosen fields cannot be changed while it waits. Used for closing an
// episode, write-offs and care plan approval; agencies add their own.
//
// An approval records who agreed and when. It is never a signature on a plan form and never ticks
// an attestation (scope rule CM-R52).
import { assertApprove } from '../../platform/record-rights.js';
import { z } from 'zod';
import { forget, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, logFailure, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, relativeRange } from '../../platform/engine.js';
import { allObjects, getObject } from '../../platform/registry.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { executeActions, supervisorOf, type ActionEnv } from './actions.js';
import { dateInZone } from './calendar.js';
import { actionWords, assigneeWords, type Said } from './describe.js';
import { recordScope } from './scope.js';
import { conditionWords, fieldName, typeName, valueName } from './words.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { evaluate, explain, type Scope } from './conditions.js';
import { agencyPeople, agencySetup, SYSTEM_USER_ID, systemCtxFor } from './store.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { templateProblems } from './messages.js';
import { approvalBodySchema, messageProblems, type Action, type ApprovalBody, type ApproverRule } from './types.js';

// Everybody hears of a request in the app and by a neutral email or browser notice (which carry no details); each person can change that in their own settings (CUST-135).
registerNotificationEvent({ key: 'approval.waiting', group: 'Approvals', label: 'Approval request assigned to me', defaults: { email: 'instant', push: true } });
registerNotificationEvent({ key: 'approval.decided', group: 'Approvals', label: 'My request was approved or rejected', defaults: { push: true } });

/** Approvals whose approver is given by the rules and not by the agency: the module that owns one names the roles that may decide. Nobody can choose other approvers, let the asker decide, or turn it off (CUST-138). */
const fixed = new Map<string, string[]>();
export const fixApprover = (processKey: string, roleKeys: string[]): void => { fixed.set(processKey, roleKeys); };
export const isFixed = (processKey: string): boolean => fixed.has(processKey);

export interface ProcessRow { id: string; agency_id: string; key: string; name: string; description: string | null; object: string; enabled: boolean; body: ApprovalBody & { gate?: Gate }; created_at: Date; updated_at: Date }
/** Optional: a field may only take these values once a request for the record has been approved (for example stage → closed). */
export interface Gate { field: string; values: string[] }

interface RequestStep { index: number; label: string; approverIds: string[]; require: 'any' | 'all'; status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'skipped'; decisions: Array<{ by: string; byName: string; at: string; decision: 'approved' | 'rejected'; comment: string | null }> }
export interface RequestRow {
  id: string; agency_id: string; process_id: string; object: string; record_id: string; record_label: string | null; status: 'pending' | 'approved' | 'rejected' | 'recalled'; current_step: number; steps: RequestStep[];
  lock_fields: string[]; submitted_by: string | null; submitted_by_name: string | null; submitted_at: Date; comment: string | null; completed_at: Date | null;
}

// ---------- Processes ----------

const processCache = new Map<string, { byObject: Map<string, ProcessRow[]>; at: number }>();
export const forgetProcesses = (agencyId: string) => forget(() => processCache.delete(agencyId));

async function processesFor(agencyId: string, object: string, q: typeof query = query): Promise<ProcessRow[]> {
  let hit = processCache.get(agencyId);
  if (!hit || Date.now() - hit.at > 30_000) {
    const rows = await q<ProcessRow>(`select * from approval_process where agency_id = $1 and enabled`, [agencyId]);
    const byObject = new Map<string, ProcessRow[]>();
    for (const row of rows) byObject.set(row.object, [...(byObject.get(row.object) ?? []), row]);
    hit = { byObject, at: Date.now() };
    processCache.set(agencyId, hit);
  }
  return hit.byObject.get(object) ?? [];
}

export async function getProcess(agencyId: string, idOrKey: string): Promise<ProcessRow> {
  const [row] = await query<ProcessRow>(`select * from approval_process where agency_id = $1 and (id::text = $2 or key = $2)`, [agencyId, idOrKey]);
  if (!row) throw notFound('Approval process');
  return row;
}

export function checkProcess(object: string, raw: unknown, gate?: Gate | null): ApprovalBody & { gate?: Gate } {
  const def = getObject(object);
  if (!def) throw badRequest('Choose the record type this approval is for.');
  const body = approvalBodySchema.parse(raw) as ApprovalBody; const missing = messageProblems([...(body.onSubmit ?? []), ...(body.onApprove ?? []), ...(body.onReject ?? [])])[0]; if (missing) throw badRequest(missing);
  const fields = new Set([...def.fields.map((f) => f.key), 'owner_id']);
  for (const field of body.lockFields) if (field !== '*' && !fields.has(field)) throw badRequest(`A field that this approval locks no longer exists on ${def.plural.toLowerCase()}. Choose the fields again.`);
  if (gate && !fields.has(gate.field)) throw badRequest(`The field that needs an approval no longer exists on ${def.plural.toLowerCase()}. Choose it again.`);
  return gate ? { ...body, gate } : body;
}

export async function saveProcess(ctx: Ctx, id: string | null, input: { key?: string; name: string; description?: string | null; object: string; enabled?: boolean; body: unknown; gate?: Gate | null }): Promise<ProcessRow> {
  const body = checkProcess(input.object, input.body, input.gate); const wording = (await templateProblems(ctx.agency.id, input.object, [...(body.onSubmit ?? []), ...(body.onApprove ?? []), ...(body.onReject ?? [])]))[0]; if (wording) throw badRequest(wording);
  const at = now();
  let row: ProcessRow | undefined; let before: Said | null = null;
  if (id) {
    const current = await getProcess(ctx.agency.id, id); before = await processStates(current);
    const asked = (b: ApprovalBody) => JSON.stringify(b.steps.map((s) => [s.approver, s.require ?? 'any']));
    if (isFixed(current.key) && (input.enabled === false || asked(body) !== asked(current.body))) throw badRequest(`Who decides “${current.name}” is a fixed rule. Its approvers can’t be changed and it can’t be turned off.`);
    [row] = await query<ProcessRow>(`update approval_process set name = $3, description = $4, enabled = $5, body = $6, updated_at = $7, updated_by = $8 where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, current.id, input.name, input.description ?? null, input.enabled ?? current.enabled, JSON.stringify(body), at, ctx.user.id]);
  } else {
    const key = (input.key ?? input.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    if (!key) throw badRequest('Give the approval process a name.');
    const exists = await query(`select 1 from approval_process where agency_id = $1 and key = $2`, [ctx.agency.id, key]);
    if (exists.length) throw conflict('An approval process with this name already exists.');
    [row] = await query<ProcessRow>(`insert into approval_process (agency_id, key, name, description, object, enabled, body, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$9) returning *`, [ctx.agency.id, key, input.name, input.description ?? null, input.object, input.enabled ?? true, JSON.stringify(body), at, ctx.user.id]);
  }
  forgetProcesses(ctx.agency.id);
  wrap(input.object);
  await recordSetupChange(ctx, { kind: 'approval', item: row!.id, label: row!.name, before, after: await processStates(row!) });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'approval_process', recordId: row!.id, recordLabel: row!.name, summary: `${id ? 'Changed' : 'Created'} the approval process ${row!.name}`, ip: ctx.ip });
  return row!;
}

/** An approval as its screen says it, for the setup history (PROG-029). */
async function processStates(p: ProcessRow): Promise<Said> {
  const told = { agencyId: p.agency_id, object: p.object }; const { body } = p; const gate = body.gate;
  const who = async (rule: ApproverRule): Promise<string> => {
    switch (rule.type) {
      case 'agency_role': return `everyone with the role ${(await query<{ name: string }>(`select name from role where agency_id = $1 and key = $2`, [p.agency_id, rule.roleKey]))[0]?.name ?? 'that no longer exists'}`;
      case 'user': return assigneeWords(told, rule);
      case 'supervisor_of_submitter': return 'the supervisor of the person who asks';
      case 'supervisor_of_owner': return 'the supervisor of the record’s owner';
      case 'record_field': return `the person in “${await fieldName(p.agency_id, p.object, rule.field)}”`;
      case 'team_lead': return 'the lead of the team of the person who asks';
    }
  };
  const steps = Object.fromEntries(await Promise.all(body.steps.map(async (s, i) => [`Step ${i + 1}`, `${s.label}: ${await who(s.approver)}`] as const)));
  const then = async (actions: Action[] | undefined) => (await Promise.all((actions ?? []).map((a) => actionWords(told, a)))).join('. ');
  return {
    Name: p.name, Description: p.description ?? '', 'Record type': await typeName(p.agency_id, p.object), ...steps,
    'Can be asked for when': await conditionWords(p.agency_id, p.object, body.entry),
    'Locked while it waits': body.lockFields.includes('*') ? 'The whole record' : (await Promise.all(body.lockFields.map((f) => fieldName(p.agency_id, p.object, f)))).join(', '),
    'Needed before': gate ? `${await fieldName(p.agency_id, p.object, gate.field)} can be ${await valueName(p.agency_id, p.object, gate.field, gate.values)}` : '',
    'When somebody asks': await then(body.onSubmit), 'When it is approved': await then(body.onApprove), 'When it is rejected': await then(body.onReject), On: p.enabled ? 'Yes' : 'No',
  };
}

// ---------- Who approves ----------

async function approversFor(agencyId: string, object: string, rule: ApproverRule, record: Record<string, unknown>, submitterId: string, exclude: string | null): Promise<string[]> {
  // Whoever may not approve this record type is not asked: the request would wait for somebody who cannot answer.
  const may = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and held_permissions(agency_id, user_id) && $2::text[]`, [agencyId, [`${object}.approve`, '*']])).map((r) => r.user_id));
  const people = (await agencyPeople(agencyId)).map((p) => ({ ...p, may: may.has(p.user_id) }));
  const active = new Set(people.filter((p) => p.may).map((p) => p.user_id));
  let ids: Array<string | null | undefined> = [];
  switch (rule.type) {
    case 'agency_role': ids = people.filter((p) => p.role_keys.includes(rule.roleKey)).map((p) => p.user_id); break;
    case 'user': ids = [rule.userId]; break;
    case 'supervisor_of_submitter': ids = [await supervisorOf(agencyId, submitterId)]; break;
    case 'supervisor_of_owner': ids = [typeof record.owner_id === 'string' ? await supervisorOf(agencyId, record.owner_id) : null]; break;
    case 'record_field': ids = [typeof record[rule.field] === 'string' ? (record[rule.field] as string) : null]; break;
    case 'team_lead': {
      const team = people.find((p) => p.user_id === submitterId)?.team_id;
      ids = team ? [(await query<{ lead_user_id: string | null }>(`select lead_user_id from team where id = $1 and agency_id = $2`, [team, agencyId]))[0]?.lead_user_id] : [];
      break;
    }
  }
  const clean = (list: Array<string | null | undefined>) => [...new Set(list.filter((id): id is string => Boolean(id) && active.has(id!) && id !== exclude))];
  let found = clean(ids);
  // Nobody fits (no supervisor on the profile, an empty field): fall back to supervisors, then agency admins, so a request is never stuck with no approver.
  if (!found.length) found = clean(people.filter((p) => p.role_keys.includes('supervisor')).map((p) => p.user_id));
  if (!found.length) found = clean(people.filter((p) => p.role_keys.includes('agency_admin')).map((p) => p.user_id));
  return found;
}

// ---------- Requests ----------

/** A module that asked for an approval from its own screen learns how it ended here, once: approved or rejected at the final decision, or recalled (request.status says which). */
type Decided = (ctx: Ctx, request: RequestRow, processKey: string, comment: string | null) => Promise<void>;
const decidedListeners: Decided[] = [];
export const onApprovalDecided = (listener: Decided): void => { decidedListeners.push(listener); };

async function runProcessActions(process: ProcessRow, actions: Action[] | undefined, ctx: Ctx, record: RecordRow, vars: Record<string, unknown>, actorId: string): Promise<void> {
  if (!actions?.length) return;
  const system = systemCtxFor(ctx.agency);
  const setup = await agencySetup(ctx.agency.id);
  const { scope: read, relatedObjects } = await recordScope(system, process.object, record, actions); const scope: Scope = { ...read, vars: { ...read.vars, ...vars } };
  const env: ActionEnv = {
    ctx: system, object: process.object, record: { ...record }, scope, relatedObjects, options: { today: dateInZone(now(), ctx.agency.timezone), relativeRange: (t) => relativeRange(t, ctx.agency.timezone), me: actorId }, calendar: setup.calendar,
    timezone: ctx.agency.timezone, triggeringUserId: actorId, source: { kind: 'approval', key: `approval:${process.id}`, label: `Approval “${process.name}”` },
  };
  const outcome = await executeActions(actions.filter((a) => a.type !== 'wait'), env);
  for (const failed of outcome.results.filter((r) => r.status === 'failed')) console.error('Approval action failed', process.key, failed.detail);
}

export async function submitForApproval(ctx: Ctx, processKey: string, recordId: string, comment?: string | null): Promise<RequestRow> {
  const process = await getProcess(ctx.agency.id, processKey);
  if (!process.enabled) throw badRequest('This approval process is turned off.');
  if (!ctx.can(`${process.object}.edit`)) throw forbidden();
  const record = await getRecord(ctx, process.object, recordId);
  const options = { today: dateInZone(now(), ctx.agency.timezone), relativeRange: (t: string) => relativeRange(t, ctx.agency.timezone), me: ctx.user.id };
  const { scope } = await recordScope(systemCtxFor(ctx.agency), process.object, record, process.body.entry);
  if (process.body.entry && !evaluate(process.body.entry, scope, options)) {
    const failing = [...new Set(await Promise.all(explain(process.body.entry, scope, options).filter((c) => !c.passed).map((c) => fieldName(ctx.agency.id, process.object, c.field))))];
    throw badRequest(`This record cannot be submitted yet. Check: ${failing.join(', ')}.`);
  }
  const steps: RequestStep[] = [];
  for (const [index, step] of process.body.steps.entries()) {
    const approverIds = index === 0 ? await approversFor(ctx.agency.id, process.object, step.approver, record, ctx.user.id, ctx.user.id) : [];
    steps.push({ index, label: step.label, approverIds, require: step.require ?? 'any', status: index === 0 ? 'pending' : 'waiting', decisions: [] });
  }
  if (!steps[0]!.approverIds.length) throw badRequest('No one is set up to approve this. Ask an administrator to check the approval process.');
  const inserted = await query<RequestRow>(
    `insert into approval_request (agency_id, process_id, object, record_id, record_label, status, current_step, steps, lock_fields, submitted_by, submitted_by_name, submitted_at, comment)
     values ($1,$2,$3,$4,$5,'pending',0,$6,$7,$8,$9,$10,$11) on conflict (process_id, record_id) where status = 'pending' do nothing returning *`,
    [ctx.agency.id, process.id, process.object, recordId, String(record._name ?? ''), JSON.stringify(steps), process.body.lockFields, ctx.user.id, ctx.user.name, now(), comment ?? null],
  );
  const request = inserted[0];
  if (!request) throw conflict('This record is already waiting for approval.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'approval_submitted', object: process.object, recordId, recordLabel: String(record._name ?? ''), summary: `Submitted for approval: ${process.name}`, reason: comment ?? null, ip: ctx.ip });
  await tellApprovers(ctx.agency.id, process, request, steps[0]!);
  await runProcessActions(process, process.body.onSubmit, ctx, record, { request_id: request.id, submitter_id: ctx.user.id, submitter_name: ctx.user.name }, ctx.user.id);
  return request;
}

/** A person has a new supervisor: a request of theirs that waits for the old one, because that was their supervisor, goes to the new one. An approver chosen by name, role or team stays, and so does a decision that was made. */
export async function supervisorChanged(agencyId: string, person: string, before: string, next: string): Promise<number> {
  let moved = 0;
  for (const request of await query<RequestRow>(`select * from approval_request where agency_id = $1 and submitted_by = $2 and status = 'pending'`, [agencyId, person])) {
    const step = request.steps[request.current_step]; if (!step || !step.approverIds.includes(before) || step.decisions.some((d) => d.by === before)) continue;
    const process = await getProcess(agencyId, request.process_id); if (process.body.steps[step.index]?.approver.type !== 'supervisor_of_submitter') continue;
    const was = JSON.stringify(request.steps); step.approverIds = [...new Set(step.approverIds.map((id) => (id === before ? next : id)))];
    const [saved] = await query<RequestRow>(`update approval_request set steps = $2 where id = $1 and status = 'pending' and steps = $3::jsonb returning *`, [request.id, JSON.stringify(request.steps), was]);
    if (saved) { moved += 1; await tellApprovers(agencyId, process, saved, { ...step, approverIds: [next] }); }
  }
  return moved;
}

async function tellApprovers(agencyId: string, process: ProcessRow, request: RequestRow, step: RequestStep): Promise<void> {
  // The notice names the kind of approval and the record's number only, never a member.
  const label = /^[A-Z]{1,5}-\d+/.exec(request.record_label ?? '')?.[0];
  for (const id of step.approverIds) await notify(agencyId, id, { title: `Approval needed: ${process.name}${label ? ` (${label})` : ''}`, body: step.label, link: `/tasks?kind=approve&request=${request.id}`, kind: 'approval', event: 'approval.waiting' });
  await (await import('./runtime-approval.js')).followRequest(agencyId, request.object, request.record_id).catch(logFailure('Handing an approval step to its approver'));
}

export async function getRequest(agencyId: string, id: string): Promise<RequestRow> {
  const [row] = await query<RequestRow>(`select * from approval_request where agency_id = $1 and id = $2`, [agencyId, id]);
  if (!row) throw notFound('Approval request');
  return row;
}

export async function decide(ctx: Ctx, requestId: string, decision: 'approve' | 'reject', comment?: string | null): Promise<RequestRow> {
  const request = await getRequest(ctx.agency.id, requestId);
  if (request.status !== 'pending') throw badRequest('This request has already been decided.');
  const process = await getProcess(ctx.agency.id, request.process_id);
  const step = request.steps[request.current_step];
  if (!step) throw badRequest('This request has no open step.');
  if (!step.approverIds.includes(ctx.user.id)) throw forbidden('You are not an approver for this step.');
  if (request.submitted_by === ctx.user.id) throw forbidden('You cannot approve your own request.');
  assertApprove(ctx, request.object);
  if (step.decisions.some((d) => d.by === ctx.user.id)) throw badRequest('You have already decided on this step.');
  if (decision === 'reject' && !comment?.trim()) throw badRequest('Enter why you’re rejecting it, so the requester knows what to change.');
  const system = systemCtxFor(ctx.agency);
  const record = await getRecord(system, request.object, request.record_id, { system: true });
  step.decisions.push({ by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), decision: decision === 'approve' ? 'approved' : 'rejected', comment: comment?.trim() || null });
  let status: RequestRow['status'] = 'pending';
  let current = request.current_step;
  if (decision === 'reject') { step.status = 'rejected'; status = 'rejected'; for (const later of request.steps.slice(current + 1)) later.status = 'skipped'; }
  else if (step.require === 'all' && step.approverIds.some((id) => !step.decisions.some((d) => d.by === id))) { /* others still have to decide */ }
  else {
    step.status = 'approved';
    const next = request.steps[current + 1];
    if (next) {
      next.approverIds = await approversFor(ctx.agency.id, process.object, process.body.steps[next.index]!.approver, record, request.submitted_by ?? '', request.submitted_by);
      next.status = 'pending';
      current += 1;
    } else status = 'approved';
  }
  const updated = await query<RequestRow>(`update approval_request set status = $2, current_step = $3, steps = $4, completed_at = $5 where id = $1 and status = 'pending' returning *`, [request.id, status, current, JSON.stringify(request.steps), status === 'pending' ? null : now()]);
  if (!updated[0]) throw conflict('Someone else decided this request a moment ago. Reload to see it.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: decision === 'approve' ? 'approval_approved' : 'approval_rejected', object: request.object, recordId: request.record_id, recordLabel: request.record_label, summary: `${decision === 'approve' ? 'Approved' : 'Rejected'}: ${process.name} (${step.label})`, reason: comment ?? null, ip: ctx.ip });
  const vars = { request_id: request.id, approver_id: ctx.user.id, approver_name: ctx.user.name, submitter_id: request.submitted_by, submitter_name: request.submitted_by_name, comment: comment ?? '' };
  if (status === 'pending' && current !== request.current_step) await tellApprovers(ctx.agency.id, process, updated[0], request.steps[current]!);
  if (status !== 'pending') {
    // The number and never a name, as for who approves.
    const number = /^[A-Z]{1,5}-\d+/.exec(request.record_label ?? '')?.[0];
    await notify(ctx.agency.id, request.submitted_by, { title: `${status === 'approved' ? 'Approved' : 'Rejected'}: ${process.name}${number && !process.name.includes(number) ? ` (${number})` : ''}`, body: comment?.trim() || null, link: `/o/${request.object}/${request.record_id}`, kind: 'approval', event: 'approval.decided' });
    await runProcessActions(process, status === 'approved' ? process.body.onApprove : process.body.onReject, ctx, record, vars, ctx.user.id);
    for (const listener of decidedListeners) await listener(ctx, updated[0], process.key, comment?.trim() || null);
    // A workflow decision tied to this approval is answered by it.
    const { answerFromApproval } = await import('./runtime-approval.js');
    await answerFromApproval(ctx, process.key, request.object, request.record_id, status === 'approved', comment ?? null).catch((error) => console.error('Workflow could not be answered from approval', error));
  }
  return updated[0];
}

/** Who may take the place of somebody who was asked: the approver themself hands theirs on, an administrator moves anybody's, for example when that person is away. */
export const mayReassign = (ctx: Ctx, request: RequestRow): boolean => { const step = request.steps[request.current_step]; return request.status === 'pending' && Boolean(step) && (ctx.can('setup.customize') || (step!.approverIds.includes(ctx.user.id) && !step!.decisions.some((d) => d.by === ctx.user.id))); };

defineAction({
  name: 'reassign_approval', title: 'Reassign an approval', effect: 'change', permission: [], description: 'Gives an open approval to another person. An approver hands on their own; an administrator can move anybody’s, for example while that person is away.',
  input: z.object({ request_id: z.uuid('Request is required.').describe('The approval request.'), to: z.string().min(1, 'Approver is required.').describe('The person who decides instead.'), from: z.string().nullish().describe('Whose place they take. Leave out for your own, or when only one person is asked.'), reason: z.string().trim().max(500).nullish().describe('Why. Needed when an administrator moves somebody else’s.') }),
  run: async (ctx, i) => {
    const request = await getRequest(ctx.agency.id, i.request_id); if (request.status !== 'pending') throw badRequest('This request has already been decided.');
    const process = await getProcess(ctx.agency.id, request.process_id); const step = request.steps[request.current_step]!; const waiting = step.approverIds.filter((id) => !step.decisions.some((d) => d.by === id));
    const from = i.from ?? (waiting.includes(ctx.user.id) ? ctx.user.id : waiting.length === 1 ? waiting[0]! : null);
    if (!mayReassign(ctx, request) || (from !== ctx.user.id && !ctx.can('setup.customize'))) throw forbidden('Only the approver or an administrator can give this to somebody else.');
    if (!from) throw fieldError('from', 'Say whose place the new approver takes.'); if (!waiting.includes(from)) throw fieldError('from', 'This person is not asked any more.');
    if (from !== ctx.user.id && !i.reason) throw fieldError('reason', 'Reason is required.');
    const people = await agencyPeople(ctx.agency.id); const next = people.find((p) => p.user_id === i.to); if (!next) throw fieldError('to', 'Choose somebody who works here now.');
    if (step.approverIds.includes(i.to)) throw fieldError('to', 'This person is already an approver of this step.');
    if (request.submitted_by === i.to) throw fieldError('to', 'The person who asked can’t approve it.');
    if (isFixed(process.key) && !fixed.get(process.key)!.includes(next.role_key ?? '')) throw fieldError('to', `A person with this role can’t decide “${process.name}”. Choose a supervisor.`);
    const [sees] = await query(`select 1 from role where agency_id = $1 and key = $2 and $3 = any(permissions)`, [ctx.agency.id, next.role_key, `${request.object}.view`]);
    if (!sees) throw fieldError('to', `${next.name} can’t open this kind of record. Choose somebody who can.`);
    const was = JSON.stringify(request.steps); step.approverIds = step.approverIds.map((id) => (id === from ? i.to : id));
    const [saved] = await query<RequestRow>(`update approval_request set steps = $2 where id = $1 and status = 'pending' and steps = $3::jsonb returning *`, [request.id, JSON.stringify(request.steps), was]); if (!saved) throw conflict('This request changed a moment ago. Open it again.');
    const nameOf = (id: string) => people.find((p) => p.user_id === id)?.name ?? 'somebody who left';
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'approval_reassigned', object: request.object, recordId: request.record_id, recordLabel: request.record_label, summary: `Reassigned the approval ${process.name} from ${nameOf(from)} to ${next.name}`, reason: i.reason ?? null, ip: ctx.ip });
    await tellApprovers(ctx.agency.id, process, saved, { ...step, approverIds: [i.to] }); return { approvers: step.approverIds };
  },
});

export async function recall(ctx: Ctx, requestId: string): Promise<RequestRow> {
  const request = await getRequest(ctx.agency.id, requestId);
  if (request.status !== 'pending') throw badRequest('This request has already been decided.');
  if (request.submitted_by !== ctx.user.id && !ctx.can('setup.customize')) throw forbidden('Only the person who submitted it can take it back.');
  const [row] = await query<RequestRow>(`update approval_request set status = 'recalled', completed_at = $2 where id = $1 and status = 'pending' returning *`, [request.id, now()]);
  if (!row) throw conflict('This request was just decided.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'approval_recalled', object: request.object, recordId: request.record_id, recordLabel: request.record_label, summary: 'Took back an approval request', ip: ctx.ip });
  if (decidedListeners.length) { const { key } = await getProcess(ctx.agency.id, row.process_id); for (const listener of decidedListeners) await listener(ctx, row, key, null); }
  return row;
}

// ---------- Locking fields while a request is pending ----------

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a instanceof Date ? a.toISOString() : a ?? null) === JSON.stringify(b instanceof Date ? b.toISOString() : b ?? null);

/** Runs inside every save (see installApprovalLocks). Throws when the save touches a locked field or passes a gate without approval. */
export async function assertNotLocked(hook: HookContext, object: string, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  if (!existing || hook.userId === SYSTEM_USER_ID) return;
  let processes: ProcessRow[];
  // Before the approval tables exist there is nothing that could be locked.
  processes = await processesFor(hook.agencyId, object);
  if (!processes.length) return;
  const changed = Object.keys(next).filter((key) => next[key] !== undefined && !sameValue(next[key], existing[key] ?? (existing.custom as Record<string, unknown> | undefined)?.[key]));
  if (!changed.length) return;
  const requests = await hook.query<{ status: string; lock_fields: string[]; process_id: string }>(`select status, lock_fields, process_id from approval_request where agency_id = $1 and object = $2 and record_id = $3 and status in ('pending', 'approved')`, [hook.agencyId, object, existing.id]);
  const def = getObject(object);
  const label = (key: string) => def?.fields.find((f) => f.key === key)?.label ?? key;
  for (const request of requests.filter((r) => r.status === 'pending')) {
    const locked = request.lock_fields.includes('*') ? changed : changed.filter((key) => request.lock_fields.includes(key));
    if (locked.length) throw badRequest(`This ${def?.label.toLowerCase() ?? 'record'} is waiting for approval, so ${locked.map(label).join(', ')} cannot be changed. Take the request back or wait for the decision.`);
  }
  for (const process of processes) {
    const gate = process.body.gate;
    if (!gate || !changed.includes(gate.field) || !gate.values.includes(String(next[gate.field]))) continue;
    if (!requests.some((r) => r.status === 'approved' && r.process_id === process.id)) throw badRequest(`“${process.name}” has to be approved before ${label(gate.field)} can be set to this. Submit it for approval first.`);
  }
}

const wrapped = new Set<string>();

function wrap(object: string): void {
  const def = getObject(object);
  if (!def || wrapped.has(object)) return;
  wrapped.add(object);
  const own = def.hooks?.beforeSave;
  def.hooks = {
    ...def.hooks,
    beforeSave: async (hook, next, existing) => {
      await assertNotLocked(hook, def.key, next, existing);
      if (own) await own(hook, next, existing);
    },
  };
}

/**
 * Puts the lock check in front of a record type's own save rules. Only record types that have an approval
 * process (in any agency) are touched, plus those that already had save rules, where the check changes nothing else.
 * Called at start-up, whenever a process is saved, and once a minute by the scheduler. Safe to call again.
 */
export async function installApprovalLocks(): Promise<void> {
  for (const def of allObjects()) if (def.hooks?.beforeSave) wrap(def.key);
  const rows = await query<{ object: string }>(`select distinct object from approval_process`);
  for (const row of rows) wrap(row.object);
}

// ---------- Starter processes ----------

export async function installStarterApprovals(agencyId: string): Promise<{ created: string[] }> {
  const starters: Array<{ key: string; name: string; description: string; object: string; body: ApprovalBody }> = [
    {
      key: 'episode_closure', name: 'Case closure', object: 'episode',
      description: 'A supervisor approves the closure before the discontinuation request is prepared. The reason and closing date cannot be changed while it waits.',
      body: {
        entry: { match: 'all', conditions: [{ field: 'stage', op: 'ne', value: 'closed' }, { field: 'closure_reason', op: 'is_not_empty' }] },
        steps: [{ label: 'Supervisor approval', approver: { type: 'record_field', field: 'supervisor_id' } }], lockFields: ['closure_reason', 'closure_notes', 'closed_on'],
        onApprove: [{ type: 'update_fields', values: { closure_approved_by: '{{vars.approver_id}}' } }],
      },
    },
    {
      key: 'care_plan_approval', name: 'Care plan approval', object: 'care_plan',
      description: 'Clinical oversight approves a care plan version. The whole plan is locked while it waits.',
      body: { steps: [{ label: 'Clinical oversight', approver: { type: 'agency_role', roleKey: 'clinician' } }], lockFields: ['*'] },
    },
    {
      key: 'write_off', name: 'Write-off approval', object: 'billing_transaction',
      description: 'A supervisor approves a write-off before it is posted.',
      body: { entry: { match: 'all', conditions: [{ field: 'write_off_reason', op: 'is_not_empty' }] }, steps: [{ label: 'Supervisor approval', approver: { type: 'agency_role', roleKey: 'supervisor' } }], lockFields: ['amount', 'write_off_reason'] },
    },
  ];
  const created: string[] = [];
  for (const starter of starters) {
    const def = getObject(starter.object);
    if (!def) continue;
    const fields = new Set([...def.fields.map((f) => f.key), 'owner_id']);
    const body = { ...starter.body, lockFields: starter.body.lockFields.filter((f) => f === '*' || fields.has(f)) };
    const rows = await query<{ id: string }>(`insert into approval_process (agency_id, key, name, description, object, enabled, body, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,$4,$5,true,$6,$7,$8,$7,$8) on conflict (agency_id, key) do nothing returning id`, [agencyId, starter.key, starter.name, starter.description, starter.object, JSON.stringify(checkProcess(starter.object, body)), now(), SYSTEM_USER_ID]);
    wrap(starter.object);
    if (rows[0]) created.push(starter.key);
  }
  forgetProcesses(agencyId);
  return { created };
}
