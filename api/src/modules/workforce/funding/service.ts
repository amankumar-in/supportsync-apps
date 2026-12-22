// What the funding screens do beyond plain records: grant status moves, deliverable tasks, linking services,
// the possible-duplicate-funding check, budget figures and settings.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../../platform/engine.js';
import type { RecordRow } from '../../../platform/types.js';
import { sys } from './objects.js';
import {
  acceptsAllocation, budgetSummary, canMove, closeOutProblems, daysUntil, DUPLICATE_FUNDING_MESSAGE, duplicateFundingDecision, fundingSettings, nextDueDate, readExpenseCsv,
  resolutionProblem, shouldStartClosing, type FundingSettings, type GrantStatus,
} from './rules.js';

export function assertFunding(ctx: Ctx, permission?: string): void {
  if (ctx.role.key === 'trainee') throw forbidden('Funding screens are not part of a trainee’s access.');
  if (permission && !ctx.can(permission)) throw forbidden();
}
export const todayIn = (timezone: string, at: Date = now()): string => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const today = (ctx: Ctx) => todayIn(ctx.agency.timezone);
const sysUpdate = (ctx: Ctx, object: string, id: string, patch: Record<string, unknown>, reason?: string) => updateRecord(ctx, object, id, sys(patch), { system: true, reason });
const sysCreate = (ctx: Ctx, object: string, input: Record<string, unknown>) => createRecord(ctx, object, sys(input), { system: true });
const log = (ctx: Ctx, object: string, record: { id: string; _name?: unknown }, action: string, summary: string, reason?: string) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object, recordId: record.id, recordLabel: String(record._name ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
const stamp = (ctx: Ctx, history: unknown, entry: Record<string, unknown>) => [...(Array.isArray(history) ? history : []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, ...entry }];

// ----- Settings -----

export const settingsOf = (ctx: Ctx): FundingSettings => fundingSettings(ctx.agency.settings);
export async function saveSettings(ctx: Ctx, patch: Partial<FundingSettings>): Promise<FundingSettings> {
  const before = settingsOf(ctx);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{funding}', coalesce(settings->'funding', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(patch), now()]);
  const after = { ...before, ...patch };
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'funding_settings', summary: 'Funding settings changed', changes: Object.fromEntries(Object.keys(patch).map((k) => [k, { from: (before as unknown as Record<string, unknown>)[k], to: (patch as Record<string, unknown>)[k] }])), ip: ctx.ip, userAgent: ctx.userAgent });
  return after;
}

// ----- Deliverable tasks -----

const taskKey = (deliverableId: string) => `grant_deliverable:${deliverableId}`;

/** One task per open deliverable of an active or closing grant. Tasks carry the label "Grant" so they stand apart from member care deadlines. */
export async function ensureDeliverableTask(ctx: Ctx, deliverable: RecordRow, grant: { id: string; name: string; status: string }): Promise<void> {
  if (deliverable.status !== 'open' || !['active', 'closing'].includes(grant.status)) return;
  const open = await query<{ id: string; due_date: string | null; assignee_id: string | null }>(`select id, due_date, assignee_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [ctx.agency.id, taskKey(deliverable.id)]);
  const due = String(deliverable.due_date ?? '').slice(0, 10) || null;
  if (open[0]) {
    if (open[0].due_date !== due || open[0].assignee_id !== deliverable.assignee_id) await updateRecord(ctx, 'task', open[0].id, { due_date: due, assignee_id: deliverable.assignee_id }, { system: true });
    if (deliverable.task_id !== open[0].id) await sysUpdate(ctx, 'grant_deliverable', deliverable.id, { task_id: open[0].id });
    return;
  }
  const task = await createRecord(ctx, 'task', {
    subject: `Grant deliverable: ${String(deliverable.title)}`.slice(0, 250), type: 'deadline', status: 'open', priority: 'normal', due_date: due, assignee_id: deliverable.assignee_id ?? ctx.user.id,
    labels: ['Grant'], description: `Grant: ${grant.name}\nOpen it from Funding to record what was delivered.`, source: 'Funding', source_key: taskKey(deliverable.id),
  }, { system: true });
  await sysUpdate(ctx, 'grant_deliverable', deliverable.id, { task_id: task.id });
}
async function closeDeliverableTask(ctx: Ctx, deliverableId: string, status: 'done' | 'cancelled'): Promise<void> {
  const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, taskKey(deliverableId)]);
  // A task cannot be cancelled without a reason (the task rules), so the reason names why the deliverable no longer needs it.
  for (const task of open) await updateRecord(ctx, 'task', task.id, status === 'cancelled' ? { status, cancel_reason: 'The grant deliverable was waived, or the grant was declined or withdrawn.' } : { status }, { system: true });
}

async function deliverablesOf(ctx: Ctx, grantId: string): Promise<RecordRow[]> {
  return query<RecordRow>(`select * from o_grant_deliverable where agency_id = $1 and grant_id = $2 and deleted_at is null order by due_date asc nulls last`, [ctx.agency.id, grantId]);
}
const openReviewFlags = async (ctx: Ctx, grantId: string): Promise<number> =>
  (await query<{ n: number }>(`select count(*)::int as n from o_funding_flag where agency_id = $1 and grant_id = $2 and deleted_at is null and status = 'open' and level = 'review'`, [ctx.agency.id, grantId]))[0]?.n ?? 0;

// ----- Grant status -----

export async function changeGrantStatus(ctx: Ctx, grantId: string, to: GrantStatus, reason?: string | null): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const grant = await getRecord(ctx, 'grant', grantId);
  const from = String(grant.status) as GrantStatus;
  if (from === to) return grant;
  if (!canMove(from, to)) throw badRequest(from === 'closed' ? 'A closed grant stays closed.' : `A grant that is ${from} cannot become ${to}.`);
  if (['withdrawn', 'declined'].includes(to) && !reason?.trim()) throw badRequest('Write the reason.');
  if (to === 'active' && from === 'closing' && !reason?.trim()) throw badRequest('Write why the grant is active again (for example a funder extension).');
  const patch: Record<string, unknown> = { status: to, status_reason: reason?.trim() || null };
  if (to === 'closed') {
    const problems = closeOutProblems({ deliverables: (await deliverablesOf(ctx, grantId)).map((d) => ({ status: String(d.status), waived_reason: d.waived_reason as string | null })), openReviewFlags: await openReviewFlags(ctx, grantId) });
    if (problems.length) throw badRequest(`This grant cannot be closed yet. ${problems.join(' ')}`);
    patch.closed_at = now().toISOString(); patch.closed_by = ctx.user.id;
  }
  if (to === 'active' && from === 'draft') {
    patch.activated_at = now().toISOString(); patch.activated_by = ctx.user.id;
    if (!grant.funding_source_id) {
      const source = await sysCreate(ctx, 'funding_source', { name: `Grant: ${String(grant.name)}`.slice(0, 200), type: 'grant', grant_id: grant.id, active: true, system_created: true });
      patch.funding_source_id = source.id;
    }
  }
  const saved = await sysUpdate(ctx, 'grant', grantId, patch, reason ?? undefined);
  if (to === 'active') for (const d of await deliverablesOf(ctx, grantId)) await ensureDeliverableTask(ctx, d, { id: saved.id, name: String(saved.name), status: 'active' });
  if (['withdrawn', 'declined'].includes(to)) for (const d of await deliverablesOf(ctx, grantId)) await closeDeliverableTask(ctx, d.id, 'cancelled');
  if (['closed', 'withdrawn'].includes(to) && saved.funding_source_id) await sysUpdate(ctx, 'funding_source', String(saved.funding_source_id), { active: false });
  await log(ctx, 'grant', saved, 'status', `Grant status changed from ${from} to ${to}`, reason ?? undefined);
  return saved;
}

/** Active grants whose period has ended become "closing". Returns how many moved. */
export async function startClosingEndedGrants(ctx: Ctx): Promise<number> {
  const rows = await query<{ id: string; status: string; period_end: string | null }>(`select id, status, period_end from o_grant where agency_id = $1 and deleted_at is null and status = 'active'`, [ctx.agency.id]);
  let moved = 0;
  for (const row of rows) {
    if (!shouldStartClosing(row.status, row.period_end, today(ctx))) continue;
    await sysUpdate(ctx, 'grant', row.id, { status: 'closing', status_reason: 'The grant period ended.' });
    moved += 1;
  }
  return moved;
}

// ----- Deliverables -----

async function deliverableAndGrant(ctx: Ctx, id: string) {
  const deliverable = await getRecord(ctx, 'grant_deliverable', id);
  const grant = await getRecord(ctx, 'grant', String(deliverable.grant_id));
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were.');
  return { deliverable, grant };
}

export async function completeDeliverable(ctx: Ctx, id: string, input: { evidence?: string | null; evidence_document_id?: string | null; delivered_on?: string | null; delivery_method?: string | null }): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const { deliverable, grant } = await deliverableAndGrant(ctx, id);
  if (deliverable.status !== 'open') throw badRequest('This deliverable is already finished.');
  if (!['active', 'closing'].includes(String(grant.status))) throw badRequest('Activate the grant before completing its deliverables.');
  const hasEvidence = Boolean(input.evidence?.trim() || input.evidence_document_id);
  const hasDelivery = Boolean(input.delivered_on && input.delivery_method?.trim());
  if (!hasEvidence && !hasDelivery) throw badRequest('Say what shows this was done: describe or attach the evidence, or record the date and how it was delivered to the funder.');
  if (input.delivered_on && input.delivered_on > today(ctx)) throw badRequest('The delivery date cannot be in the future.');
  if (input.evidence_document_id) await getRecord(ctx, 'document', input.evidence_document_id);
  const saved = await sysUpdate(ctx, 'grant_deliverable', id, {
    status: 'completed', evidence: input.evidence?.trim() || null, evidence_document_id: input.evidence_document_id ?? null, delivered_on: input.delivered_on ?? today(ctx), delivery_method: input.delivery_method?.trim() || null,
    completed_by: ctx.user.id, history: stamp(ctx, deliverable.history, { action: 'completed' }),
  });
  await closeDeliverableTask(ctx, id, 'done');
  const next = nextDueDate(String(deliverable.due_date), deliverable.recurrence as string | null);
  const periodEnd = String(grant.period_end ?? '').slice(0, 10);
  if (next && grant.status === 'active' && (!periodEnd || next <= periodEnd)) {
    const again = await sysCreate(ctx, 'grant_deliverable', {
      grant_id: grant.id, title: deliverable.title, type: deliverable.type, due_date: next, assignee_id: deliverable.assignee_id, recurrence: deliverable.recurrence, source_clause: deliverable.source_clause, details: deliverable.details,
      target_value: deliverable.target_value, measure_definition: deliverable.measure_definition, status: 'open', previous_id: id,
    });
    await ensureDeliverableTask(ctx, again, { id: grant.id, name: String(grant.name), status: String(grant.status) });
  }
  return saved;
}

export async function waiveDeliverable(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const { deliverable } = await deliverableAndGrant(ctx, id);
  if (deliverable.status !== 'open') throw badRequest('This deliverable is already finished.');
  if (!reason.trim()) throw badRequest('Write why this deliverable is waived.');
  const saved = await sysUpdate(ctx, 'grant_deliverable', id, { status: 'waived', waived_reason: reason.trim(), completed_by: ctx.user.id, history: stamp(ctx, deliverable.history, { action: 'waived', reason: reason.trim() }) }, reason);
  await closeDeliverableTask(ctx, id, 'cancelled');
  return saved;
}

export async function reopenDeliverable(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const { deliverable, grant } = await deliverableAndGrant(ctx, id);
  if (deliverable.status === 'open') return deliverable;
  if (!reason.trim()) throw badRequest('Write why this deliverable is reopened.');
  const saved = await sysUpdate(ctx, 'grant_deliverable', id, { status: 'open', waived_reason: null, completed_by: null, history: stamp(ctx, deliverable.history, { action: 'reopened', reason: reason.trim(), was: deliverable.status }) }, reason);
  await ensureDeliverableTask(ctx, saved, { id: grant.id, name: String(grant.name), status: String(grant.status) });
  return saved;
}

/** A funder extension: the new date is saved with the reason and the funder's approval, and the original date is kept. */
export async function extendDeliverable(ctx: Ctx, id: string, input: { due_date: string; reason: string; approval: string }): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const { deliverable, grant } = await deliverableAndGrant(ctx, id);
  if (deliverable.status !== 'open') throw badRequest('This deliverable is already finished.');
  if (!input.reason.trim()) throw badRequest('Write why the date changed.');
  if (!input.approval.trim()) throw badRequest('Record the funder’s approval of the new date (who approved it, when and how).');
  const was = String(deliverable.due_date).slice(0, 10);
  if (was === input.due_date) throw badRequest('The new date is the same as the current one.');
  const saved = await sysUpdate(ctx, 'grant_deliverable', id, {
    due_date: input.due_date, original_due_date: deliverable.original_due_date ?? was, extension_reason: input.reason.trim(), extension_approval: input.approval.trim(),
    history: stamp(ctx, deliverable.history, { action: 'date_changed', from: was, to: input.due_date, reason: input.reason.trim(), approval: input.approval.trim() }),
  }, input.reason);
  await ensureDeliverableTask(ctx, saved, { id: grant.id, name: String(grant.name), status: String(grant.status) });
  return saved;
}

// ----- Services linked to a grant, and the possible-duplicate-funding check -----

interface CheckRow {
  allocation_id: string; grant_id: string; kind: 'counts_toward' | 'charged_to'; removed_at: string | null; allows_payer_overlap: boolean | null; service_line_id: string;
  payer_id: string | null; line_voided_at: string | null; claim_id: string | null; claim_status: string | null; claim_voided_at: string | null;
}

/** Runs the check for some or all linked services and raises, upgrades or clears flags. It never touches a claim, an allocation or a figure. */
export async function checkDuplicateFunding(ctx: Ctx, scope: { allocationId?: string; grantId?: string; serviceLineId?: string } = {}): Promise<{ checked: number; raised: number; upgraded: number; cleared: number }> {
  const where = ['a.agency_id = $1', 'a.deleted_at is null'];
  const params: unknown[] = [ctx.agency.id];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (scope.allocationId) add('a.id = ?', scope.allocationId);
  if (scope.grantId) add('a.grant_id = ?', scope.grantId);
  if (scope.serviceLineId) add('a.service_line_id = ?', scope.serviceLineId);
  if (!scope.allocationId && !scope.grantId && !scope.serviceLineId) where.push(`g.status in ('active','closing')`);
  const rows = await query<CheckRow>(
    `select a.id as allocation_id, a.grant_id, a.kind, a.removed_at, g.allows_payer_overlap, a.service_line_id, s.payer_id, s.voided_at as line_voided_at, s.claim_id, c.status as claim_status, c.voided_at as claim_voided_at
       from o_grant_allocation a join o_grant g on g.id = a.grant_id and g.deleted_at is null
       join o_service_line s on s.id = a.service_line_id
       left join o_claim c on c.id = s.claim_id and c.deleted_at is null
      where ${where.join(' and ')} and g.status <> 'closed'`, params);
  const result = { checked: rows.length, raised: 0, upgraded: 0, cleared: 0 };
  for (const row of rows) {
    const decision = duplicateFundingDecision({
      allocationKind: row.kind, allocationRemoved: Boolean(row.removed_at), grantAllowsPayerOverlap: row.allows_payer_overlap === true, serviceVoided: Boolean(row.line_voided_at), hasPayer: Boolean(row.payer_id),
      claim: row.claim_id ? { status: row.claim_status, voided_at: row.claim_voided_at } : null,
    });
    const [flag] = await query<RecordRow>(`select * from o_funding_flag where agency_id = $1 and allocation_id = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, row.allocation_id]);
    const at = now().toISOString();
    if (decision.level === 'none') {
      if (flag && flag.status === 'open') { await sysUpdate(ctx, 'funding_flag', flag.id, { status: 'cleared', history: stamp(ctx, flag.history, { action: 'cleared', detail: decision.reason }) }); result.cleared += 1; }
      continue;
    }
    if (!flag || flag.status === 'cleared') {
      await sysCreate(ctx, 'funding_flag', { grant_id: row.grant_id, allocation_id: row.allocation_id, service_line_id: row.service_line_id, claim_id: row.claim_id, level: decision.level, status: 'open', message: DUPLICATE_FUNDING_MESSAGE, detail: decision.reason, raised_at: at, history: stamp(ctx, [], { action: 'raised', level: decision.level }) });
      result.raised += 1;
    } else if (flag.status === 'open' && (flag.level !== decision.level || (flag.claim_id ?? null) !== (row.claim_id ?? null))) {
      // A flag a person already resolved is never reopened by the sweep; an open one follows the facts.
      await sysUpdate(ctx, 'funding_flag', flag.id, { level: decision.level, claim_id: row.claim_id, detail: decision.reason, history: stamp(ctx, flag.history, { action: 'level_changed', from: flag.level, to: decision.level }) });
      if (decision.level === 'review' && flag.level !== 'review') result.upgraded += 1;
    }
  }
  return result;
}

export async function allocateService(ctx: Ctx, grantId: string, input: { service_line_id: string; kind: 'counts_toward' | 'charged_to'; amount?: number | null; budget_line_id?: string | null; note?: string | null }): Promise<{ allocation: RecordRow; flag: RecordRow | null }> {
  assertFunding(ctx, 'grants.manage');
  const grant = await getRecord(ctx, 'grant', grantId);
  const line = await getRecord(ctx, 'service_line', input.service_line_id); // the person must be allowed to see the charge
  const allowed = acceptsAllocation({ status: String(grant.status), period_start: grant.period_start as string | null, period_end: grant.period_end as string | null }, line.service_date as string | null);
  if (!allowed.ok) throw badRequest(allowed.reason);
  const dup = await query(`select 1 from o_grant_allocation where agency_id = $1 and grant_id = $2 and service_line_id = $3 and deleted_at is null and removed_at is null limit 1`, [ctx.agency.id, grantId, input.service_line_id]);
  if (dup.length) throw badRequest('This service is already linked to this grant.');
  if (input.kind === 'charged_to' && !(Number(input.amount) > 0)) throw badRequest('Enter the amount charged to the grant.');
  if (input.budget_line_id) {
    const ok = await query(`select 1 from o_grant_budget_line where id = $1 and agency_id = $2 and grant_id = $3 and deleted_at is null`, [input.budget_line_id, ctx.agency.id, grantId]);
    if (!ok.length) throw badRequest('Choose a budget line of this grant.');
  }
  const allocation = await sysCreate(ctx, 'grant_allocation', {
    grant_id: grantId, service_line_id: input.service_line_id, kind: input.kind, amount: input.kind === 'charged_to' ? input.amount : null, budget_line_id: input.budget_line_id ?? null, note: input.note?.trim() || null,
    service_date: line.service_date, allocated_by: ctx.user.id,
  });
  await checkDuplicateFunding(ctx, { allocationId: allocation.id });
  const [flag] = await query<{ id: string }>(`select id from o_funding_flag where agency_id = $1 and allocation_id = $2 and status = 'open' and deleted_at is null limit 1`, [ctx.agency.id, allocation.id]);
  return { allocation, flag: flag ? await getRecord(ctx, 'funding_flag', flag.id, { system: true }) : null };
}

async function removeAllocationInternal(ctx: Ctx, allocationId: string, reason: string): Promise<RecordRow> {
  const allocation = await getRecord(ctx, 'grant_allocation', allocationId, { system: true });
  if (allocation.removed_at) return allocation;
  return sysUpdate(ctx, 'grant_allocation', allocationId, { removed_at: now().toISOString(), removed_by: ctx.user.id, removed_reason: reason.trim() }, reason);
}

export async function removeAllocation(ctx: Ctx, allocationId: string, reason: string): Promise<RecordRow> {
  assertFunding(ctx, 'grants.manage');
  const allocation = await getRecord(ctx, 'grant_allocation', allocationId);
  const grant = await getRecord(ctx, 'grant', String(allocation.grant_id));
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were.');
  if (!reason.trim()) throw badRequest('Write why this service is removed from the grant.');
  const saved = await removeAllocationInternal(ctx, allocationId, reason);
  await checkDuplicateFunding(ctx, { allocationId });
  return saved;
}

export async function resolveFlag(ctx: Ctx, flagId: string, input: { resolution: string; note: string; clause?: string | null }): Promise<RecordRow> {
  assertFunding(ctx, 'grants.flag_review');
  const flag = await getRecord(ctx, 'funding_flag', flagId);
  if (flag.status !== 'open') throw badRequest('This flag is already resolved.');
  const grant = await getRecord(ctx, 'grant', String(flag.grant_id));
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were.');
  const problem = resolutionProblem(input);
  if (problem) throw badRequest(problem);
  const at = now().toISOString();
  if (input.resolution === 'escalate') {
    // Escalating keeps the flag open and hands it to the Agency Admins; the decision is theirs.
    const admins = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin'`, [ctx.agency.id]);
    for (const admin of admins) {
      if (admin.user_id === ctx.user.id) continue;
      await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [ctx.agency.id, admin.user_id, 'A funding item needs your review', 'A possible duplicate funding flag was escalated to you.', `/funding?tab=flags&flag=${flag.id}`, now()]);
    }
    const saved = await sysUpdate(ctx, 'funding_flag', flagId, { level: 'review', history: stamp(ctx, flag.history, { action: 'escalated', note: input.note.trim() }) }, input.note);
    await log(ctx, 'funding_flag', saved, 'escalate', 'Possible duplicate funding flag escalated to the Agency Admin', input.note);
    return saved;
  }
  if (input.resolution === 'remove_from_grant' && flag.allocation_id) await removeAllocationInternal(ctx, String(flag.allocation_id), `Removed from the grant count when resolving flag ${String(flag.number ?? '')}: ${input.note.trim()}`);
  const saved = await sysUpdate(ctx, 'funding_flag', flagId, {
    status: 'resolved', resolution: input.resolution, resolution_note: input.note.trim(), clause: input.clause?.trim() || null, resolved_by: ctx.user.id, resolved_at: at,
    history: stamp(ctx, flag.history, { action: 'resolved', resolution: input.resolution, note: input.note.trim(), clause: input.clause?.trim() || null }),
  }, input.note);
  await log(ctx, 'funding_flag', saved, 'resolve', `Possible duplicate funding flag resolved: ${input.resolution}`, input.note);
  return saved;
}

// ----- Reading -----

async function budgetOf(ctx: Ctx, grantId: string) {
  const [lines, expenses] = await Promise.all([
    query<{ id: string; code: string | null; name: string; budgeted: number | null; source_clause: string | null; notes: string | null }>(`select id, code, name, budgeted, source_clause, notes from o_grant_budget_line where agency_id = $1 and grant_id = $2 and deleted_at is null order by position asc nulls last, created_at asc`, [ctx.agency.id, grantId]),
    query<{ budget_line_id: string | null; amount: number | null }>(`select budget_line_id, amount from o_grant_expense where agency_id = $1 and grant_id = $2 and deleted_at is null`, [ctx.agency.id, grantId]),
  ]);
  const summary = budgetSummary(lines, expenses, settingsOf(ctx).budgetAlertPercent);
  return { ...summary, lines: summary.lines.map((l) => ({ ...l, source_clause: lines.find((x) => x.id === l.id)?.source_clause ?? null })) };
}

export async function grantSummary(ctx: Ctx, grantId: string) {
  assertFunding(ctx);
  const grant = await getRecord(ctx, 'grant', grantId, { audit: false });
  const t = today(ctx);
  const [budget, deliverables, flags, counts, checklist] = await Promise.all([
    budgetOf(ctx, grantId),
    query<{ id: string; status: string; due_date: string | null }>(`select id, status, due_date from o_grant_deliverable where agency_id = $1 and grant_id = $2 and deleted_at is null`, [ctx.agency.id, grantId]),
    query<{ level: string; n: number }>(`select level, count(*)::int as n from o_funding_flag where agency_id = $1 and grant_id = $2 and deleted_at is null and status = 'open' group by level`, [ctx.agency.id, grantId]),
    query<{ kind: string; n: number; amount: number | null }>(`select kind, count(*)::int as n, sum(amount) as amount from o_grant_allocation where agency_id = $1 and grant_id = $2 and deleted_at is null and removed_at is null group by kind`, [ctx.agency.id, grantId]),
    query<{ status: string; required: boolean | null; n: number }>(`select status, required, count(*)::int as n from o_grant_document_item where agency_id = $1 and grant_id = $2 and deleted_at is null group by status, required`, [ctx.agency.id, grantId]),
  ]);
  const open = deliverables.filter((d) => d.status === 'open');
  const status = String(grant.status) as GrantStatus;
  return {
    grant, today: t,
    budget,
    deliverables: { total: deliverables.length, open: open.length, overdue: open.filter((d) => d.due_date && d.due_date < t).length, next_due: open.map((d) => d.due_date).filter(Boolean).sort()[0] ?? null },
    flags: { review: flags.find((f) => f.level === 'review')?.n ?? 0, watch: flags.find((f) => f.level === 'watch')?.n ?? 0, message: DUPLICATE_FUNDING_MESSAGE },
    services: { counts_toward: counts.find((c) => c.kind === 'counts_toward')?.n ?? 0, charged_to: counts.find((c) => c.kind === 'charged_to')?.n ?? 0, charged_amount: Number(counts.find((c) => c.kind === 'charged_to')?.amount ?? 0) },
    documents: { total: checklist.reduce((s, c) => s + c.n, 0), outstanding: checklist.filter((c) => c.required !== false && !['submitted', 'ready', 'not_needed'].includes(c.status)).reduce((s, c) => s + c.n, 0) },
    period_ended: shouldStartClosing('active', grant.period_end as string | null, t),
    close_out_problems: status === 'closing' ? closeOutProblems({ deliverables: (await deliverablesOf(ctx, grantId)).map((d) => ({ status: String(d.status), waived_reason: d.waived_reason as string | null })), openReviewFlags: flags.find((f) => f.level === 'review')?.n ?? 0 }) : [],
    can: { manage: ctx.can('grants.manage') && ctx.can('grant.edit'), review_flags: ctx.can('grants.flag_review') },
    settings: settingsOf(ctx),
  };
}

export async function fundingOverview(ctx: Ctx) {
  assertFunding(ctx);
  if (!ctx.can('grant.view')) throw forbidden('Your role does not allow you to see grants.');
  await startClosingEndedGrants(ctx);
  const t = today(ctx);
  const settings = settingsOf(ctx);
  const grants = await query<{ id: string; number: string | null; name: string; status: string; funder_id: string | null; funder_name: string | null; period_start: string | null; period_end: string | null; award_amount: number | null; next_due: string | null; open_deliverables: number; overdue: number; review_flags: number; watch_flags: number; budgeted: number | null; actual: number | null }>(
    `select g.id, g.number, g.name, g.status, g.funder_id, o.name as funder_name, g.period_start, g.period_end, g.award_amount,
            (select min(d.due_date) from o_grant_deliverable d where d.grant_id = g.id and d.deleted_at is null and d.status = 'open') as next_due,
            (select count(*)::int from o_grant_deliverable d where d.grant_id = g.id and d.deleted_at is null and d.status = 'open') as open_deliverables,
            (select count(*)::int from o_grant_deliverable d where d.grant_id = g.id and d.deleted_at is null and d.status = 'open' and d.due_date < $2::date) as overdue,
            (select count(*)::int from o_funding_flag f where f.grant_id = g.id and f.deleted_at is null and f.status = 'open' and f.level = 'review') as review_flags,
            (select count(*)::int from o_funding_flag f where f.grant_id = g.id and f.deleted_at is null and f.status = 'open' and f.level = 'watch') as watch_flags,
            (select sum(b.budgeted) from o_grant_budget_line b where b.grant_id = g.id and b.deleted_at is null) as budgeted,
            (select sum(e.amount) from o_grant_expense e where e.grant_id = g.id and e.deleted_at is null) as actual
       from o_grant g left join o_organization o on o.id = g.funder_id
      where g.agency_id = $1 and g.deleted_at is null order by case g.status when 'active' then 0 when 'closing' then 1 when 'draft' then 2 else 3 end, g.period_end desc nulls last`, [ctx.agency.id, t]);
  const rows = grants.map((g) => {
    const budgeted = Number(g.budgeted ?? 0); const actual = Number(g.actual ?? 0);
    const percent = budgeted > 0 ? Math.round((actual / budgeted) * 1000) / 10 : null;
    return { ...g, budgeted, actual, percent_used: percent, budget_alert: settings.budgetAlertPercent !== null && percent !== null && percent >= settings.budgetAlertPercent, days_to_next_due: daysUntil(g.next_due, t) };
  });
  const live = rows.filter((g) => ['active', 'closing'].includes(g.status));
  const upcoming = await query<{ id: string; title: string; type: string; due_date: string; grant_id: string; grant_name: string; assignee_id: string | null; assignee_name: string | null }>(
    `select d.id, d.title, d.type, d.due_date, d.grant_id, g.name as grant_name, d.assignee_id, u.name as assignee_name
       from o_grant_deliverable d join o_grant g on g.id = d.grant_id and g.deleted_at is null left join "user" u on u.id = d.assignee_id
      where d.agency_id = $1 and d.deleted_at is null and d.status = 'open' and g.status in ('active','closing') order by d.due_date asc limit 12`, [ctx.agency.id]);
  const [pipeline] = await query<{ n: number; amount: number | null }>(`select count(*)::int as n, sum(amount) as amount from o_opportunity where agency_id = $1 and deleted_at is null and type = 'grant' and stage not in ('won','lost')`, [ctx.agency.id]).catch(() => [{ n: 0, amount: null }]);
  return {
    today: t, grants: rows,
    totals: {
      active: live.length, awarded: live.reduce((s, g) => s + Number(g.award_amount ?? 0), 0), spent: live.reduce((s, g) => s + g.actual, 0), budgeted: live.reduce((s, g) => s + g.budgeted, 0),
      open_deliverables: live.reduce((s, g) => s + g.open_deliverables, 0), overdue: live.reduce((s, g) => s + g.overdue, 0), review_flags: rows.reduce((s, g) => s + g.review_flags, 0), watch_flags: rows.reduce((s, g) => s + g.watch_flags, 0),
      budget_alerts: live.filter((g) => g.budget_alert).length, pipeline: pipeline?.n ?? 0, pipeline_amount: Number(pipeline?.amount ?? 0),
    },
    upcoming: upcoming.map((d) => ({ ...d, days: daysUntil(d.due_date, t) })),
    settings, flag_message: DUPLICATE_FUNDING_MESSAGE,
    can: { manage: ctx.can('grants.manage'), create: ctx.can('grants.manage') && ctx.can('grant.create'), review_flags: ctx.can('grants.flag_review') },
  };
}

export async function listFlags(ctx: Ctx, filter: { status?: string; grantId?: string }) {
  assertFunding(ctx);
  if (!ctx.can('funding_flag.view')) throw forbidden('Your role does not allow you to see funding flags.');
  const where = ['f.agency_id = $1', 'f.deleted_at is null']; const params: unknown[] = [ctx.agency.id];
  if (filter.status && filter.status !== 'all') { params.push(filter.status); where.push(`f.status = $${params.length}`); }
  if (filter.grantId) { params.push(filter.grantId); where.push(`f.grant_id = $${params.length}`); }
  // Only what a reviewer needs to recognise the service: no member name is returned here.
  const flags = await query(
    `select f.id, f.number, f.level, f.status, f.message, f.detail, f.raised_at, f.resolution, f.resolution_note, f.clause, f.resolved_at, f.history, f.grant_id, g.name as grant_name, g.allows_payer_overlap, g.overlap_clause,
            f.allocation_id, a.kind as allocation_kind, a.amount as allocation_amount, a.removed_at,
            f.service_line_id, s.number as service_number, s.service_date, s.service_code, s.units, s.charge, s.payer_id, p.name as payer_name,
            f.claim_id, c.number as claim_number, c.status as claim_status, ru.name as resolved_by_name
       from o_funding_flag f join o_grant g on g.id = f.grant_id left join o_grant_allocation a on a.id = f.allocation_id
       left join o_service_line s on s.id = f.service_line_id left join o_payer p on p.id = s.payer_id left join o_claim c on c.id = f.claim_id left join "user" ru on ru.id = f.resolved_by
      where ${where.join(' and ')} order by case f.status when 'open' then 0 else 1 end, case f.level when 'review' then 0 else 1 end, f.raised_at desc limit 500`, params);
  return { flags, message: DUPLICATE_FUNDING_MESSAGE, can_review: ctx.can('grants.flag_review') };
}

export async function grantServices(ctx: Ctx, grantId: string) {
  assertFunding(ctx);
  await getRecord(ctx, 'grant', grantId);
  if (!ctx.can('grant_allocation.view')) throw forbidden('Your role does not allow you to see services linked to grants.');
  const canSeeCharges = ctx.can('service_line.view');
  const rows = await query(
    `select a.id, a.kind, a.amount, a.note, a.service_date, a.removed_at, a.removed_reason, a.created_at, u.name as allocated_by_name, b.name as budget_line_name,
            a.service_line_id, s.number as service_number, s.service_code, s.units, s.charge, s.status as service_status, p.name as payer_name, c.number as claim_number,
            (select f.level from o_funding_flag f where f.allocation_id = a.id and f.deleted_at is null and f.status = 'open' limit 1) as flag_level,
            (select f.id from o_funding_flag f where f.allocation_id = a.id and f.deleted_at is null and f.status = 'open' limit 1) as flag_id
       from o_grant_allocation a left join o_service_line s on s.id = a.service_line_id left join o_payer p on p.id = s.payer_id left join o_claim c on c.id = s.claim_id
       left join "user" u on u.id = a.allocated_by left join o_grant_budget_line b on b.id = a.budget_line_id
      where a.agency_id = $1 and a.grant_id = $2 and a.deleted_at is null order by a.removed_at nulls first, a.service_date desc nulls last limit 1000`, [ctx.agency.id, grantId]);
  return { services: rows, can_link: ctx.can('grants.manage') && canSeeCharges, message: DUPLICATE_FUNDING_MESSAGE };
}

// ----- Spending import -----

export async function importExpenses(ctx: Ctx, grantId: string, csv: string, commit: boolean) {
  assertFunding(ctx, 'grants.manage');
  const grant = await getRecord(ctx, 'grant', grantId);
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were.');
  if (!ctx.can('grant_expense.create')) throw forbidden();
  const lines = await query<{ id: string; code: string | null }>(`select id, code from o_grant_budget_line where agency_id = $1 and grant_id = $2 and deleted_at is null`, [ctx.agency.id, grantId]);
  const parsed = readExpenseCsv(csv, lines);
  if (parsed.problem) throw badRequest(parsed.problem);
  const good = parsed.rows.filter((r) => !r.problem);
  const rejected = parsed.rows.filter((r) => r.problem);
  if (!commit) return { rows: parsed.rows, accepted: good.length, rejected: rejected.length, total: good.reduce((s, r) => s + r.amount, 0), saved: false };
  if (!good.length) throw badRequest('No row in the file can be imported.');
  const batch = `import-${now().toISOString()}`;
  for (const row of good) {
    await createRecord(ctx, 'grant_expense', sys({ grant_id: grantId, budget_line_id: row.budget_line_id, spent_on: row.date, amount: row.amount, description: row.description || `Imported spending (${row.code})`, period: row.period || null, source: 'import', import_batch: batch, entered_by: ctx.user.id }), { system: true });
  }
  await log(ctx, 'grant', grant, 'import', `Imported ${good.length} spending entr${good.length === 1 ? 'y' : 'ies'} (${rejected.length} rejected)`);
  return { rows: parsed.rows, accepted: good.length, rejected: rejected.length, total: good.reduce((s, r) => s + r.amount, 0), saved: true };
}

// ----- Application document checklist -----

/**
 * Names of documents funders commonly ask for. They are a starting list only: the product does not know what any
 * funder requires, so every item starts as "not marked required" and a person edits the list to match the funder's own.
 */
export const STARTER_DOCUMENTS = [
  'Funder’s application form', 'Project budget', 'Organization budget', 'IRS determination letter', 'Most recent audit or financial statements', 'Board of directors list',
  'Letters of support', 'Staff list for the project', 'Certificate of insurance', 'Signed certifications and assurances',
];

export async function startChecklist(ctx: Ctx, target: { opportunityId?: string; grantId?: string }) {
  assertFunding(ctx);
  if (!ctx.can('grant_document_item.create')) throw forbidden();
  if (target.opportunityId) await getRecord(ctx, 'opportunity', target.opportunityId);
  if (target.grantId) await getRecord(ctx, 'grant', target.grantId);
  const column = target.grantId ? 'grant_id' : 'opportunity_id';
  const id = target.grantId ?? target.opportunityId;
  if (!id) throw notFound('Record');
  const existing = await query<{ name: string }>(`select name from o_grant_document_item where agency_id = $1 and ${column} = $2 and deleted_at is null`, [ctx.agency.id, id]);
  const have = new Set(existing.map((e) => e.name.toLowerCase()));
  let added = 0;
  for (const [index, name] of STARTER_DOCUMENTS.entries()) {
    if (have.has(name.toLowerCase())) continue;
    await createRecord(ctx, 'grant_document_item', { name, [column]: id, required: false, status: 'needed', position: existing.length + index + 1 });
    added += 1;
  }
  return { added };
}

export async function checklistSummary(ctx: Ctx, opportunityId: string) {
  assertFunding(ctx);
  await getRecord(ctx, 'opportunity', opportunityId);
  const rows = await query<{ status: string; required: boolean | null; due_date: string | null }>(`select status, required, due_date from o_grant_document_item where agency_id = $1 and opportunity_id = $2 and deleted_at is null`, [ctx.agency.id, opportunityId]);
  const done = (s: string) => ['ready', 'submitted', 'not_needed'].includes(s);
  const t = today(ctx);
  return { total: rows.length, ready: rows.filter((r) => done(r.status)).length, required_outstanding: rows.filter((r) => r.required !== false && !done(r.status)).length, overdue: rows.filter((r) => !done(r.status) && r.due_date && r.due_date < t).length };
}
