// A service that a health plan is billed for and a grant counts or pays too (BILL-261, 262). The check raises a flag, also when the plan pays after a report
// went to the funder. One person proposes one of four outcomes and a second person decides. The product changes no claim and moves no money by itself: a claim to
// void is voided by billing on its page, and an overpayment is the case that billing already works with.
import { holdersOf } from '../../../platform/by-role.js';
import { isTrainee } from '../../../platform/staff-roles.js';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, forbidden } from '../../../lib/errors.js';
import { fieldError } from '../../../platform/actions.js';
import { audit } from '../../../platform/audit.js';
import { createRecord, getRecord, openSql, updateRecord } from '../../../platform/engine.js';
import type { RecordRow } from '../../../platform/types.js';
import { needSecond } from '../../billing/second-person.js';
import { create as createBilling, twoPeopleRequired } from '../../billing/store.js';
import { closeTask, createTask, notify } from '../../clinical/common.js';
import { sys } from './objects.js';
import { claimIsVoid, DUPLICATE_FUNDING_MESSAGE, duplicateFundingDecision, resolutionProblem, RESOLUTION_WORDS, type FlagResolution } from './rules.js';

type Row = Record<string, unknown>;
export const UNSETTLED = ['open', 'proposed', 'approved'];
/** The kinds of deliverable that tell the funder figures. */
export const REPORTS = `('report', 'financial')`;
/** The reports that told the funder about a service: sent on or after the service, and after it was linked to the grant. */
const TOLD = (d: string, serviceDate: string, linkedAt: string, agency: string) => `${d}.type in ${REPORTS} and ${d}.status = 'completed' and ${d}.deleted_at is null and ${d}.delivered_on >= ${serviceDate} and (${d}.delivered_on > agency_day(${agency}, ${linkedAt}) or (${d}.delivered_on = agency_day(${agency}, ${linkedAt}) and coalesce(${d}.completed_at, ${linkedAt}) >= ${linkedAt}))`;
const sysUpdate = (ctx: Ctx, object: string, id: string, patch: Row, reason?: string) => updateRecord(ctx, object, id, sys(patch), { system: true, reason });
const stamp = (ctx: Ctx, history: unknown, entry: Row) => [...(Array.isArray(history) ? history : []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, ...entry }];
const log = (ctx: Ctx, record: { id: string; _name?: unknown }, action: string, summary: string, reason?: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'funding_flag', recordId: record.id, recordLabel: String(record._name ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
const reviewKey = (id: string) => `funding_flag:${id}:review`; const voidKey = (flag: RecordRow) => `funding_flag:${flag.id}:void:${String(flag.claim_id ?? '')}`; const correctKey = (id: string, grantId: unknown) => `grant_report:${id}:correct:${String(grantId)}`;

// ---------- The check ----------

interface CheckRow {
  allocation_id: string; grant_id: string; grant_status: string; manager_id: string | null; kind: 'counts_toward' | 'charged_to'; removed_at: string | null; allows_payer_overlap: boolean | null; service_line_id: string; payer_id: string | null; line_voided_at: string | null;
  claim_id: string | null; claim_status: string | null; claim_voided_at: string | null; paid_on: string | null; report_id: string | null; report_title: string | null; report_on: string | null; twin: string | null;
}
/** Runs the check for some or all linked services and raises, upgrades or clears flags. It never touches a claim, an allocation or a figure. */
export async function checkDuplicateFunding(ctx: Ctx, scope: { allocationId?: string; grantId?: string; serviceLineId?: string } = {}): Promise<{ checked: number; raised: number; upgraded: number; cleared: number }> {
  const where = ['a.agency_id = $1', 'a.deleted_at is null']; const params: unknown[] = [ctx.agency.id];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (scope.allocationId) add('a.id = ?', scope.allocationId); if (scope.grantId) add('a.grant_id = ?', scope.grantId); if (scope.serviceLineId) add('a.service_line_id = ?', scope.serviceLineId);
  if (!scope.allocationId && !scope.grantId && !scope.serviceLineId) where.push(`g.status in ('active', 'closing', 'closed')`);
  // The report is the first one that went out after the service was linked, so the one that told the funder about it.
  const rows = await query<CheckRow>(
    `select a.id as allocation_id, a.grant_id, g.status as grant_status, g.manager_id, a.kind, a.removed_at, g.allows_payer_overlap, a.service_line_id, s.payer_id, s.voided_at as line_voided_at, s.claim_id, c.status as claim_status, c.voided_at as claim_voided_at,
            case when s.paid > 0 then (select max(t.posted_on)::text from o_billing_transaction t where t.agency_id = a.agency_id and t.service_line_id = s.id and t.type = 'payment' and t.amount > 0 and t.status = 'posted' and t.deleted_at is null) end as paid_on, r.id as report_id, r.title as report_title, r.delivered_on::text as report_on
            , case when s.payer_id is null then (select w.number from o_service_line w where w.agency_id = a.agency_id and w.id <> s.id and w.member_id = s.member_id and w.service_date = s.service_date and w.service_code = s.service_code and w.payer_id is not null and w.funding is null and w.voided_at is null and w.deleted_at is null and coalesce(w.self_pay, false) = false order by w.number limit 1) end as twin
       from o_grant_allocation a join o_grant g on g.id = a.grant_id and g.deleted_at is null join o_service_line s on s.id = a.service_line_id left join o_claim c on c.id = s.claim_id and c.deleted_at is null
       left join lateral (select d.id, d.title, d.delivered_on from o_grant_deliverable d where d.agency_id = a.agency_id and d.grant_id = a.grant_id and ${TOLD('d', 's.service_date', 'a.created_at', 'a.agency_id')} order by d.delivered_on, d.completed_at limit 1) r on true
      where ${where.join(' and ')}`, params);
  const result = { checked: rows.length, raised: 0, upgraded: 0, cleared: 0 };
  for (const row of rows) {
    const late = Boolean(row.paid_on && row.report_on && row.paid_on >= row.report_on);
    const decision = duplicateFundingDecision({
      allocationKind: row.kind, allocationRemoved: Boolean(row.removed_at), grantAllowsPayerOverlap: row.allows_payer_overlap === true, serviceVoided: Boolean(row.line_voided_at), hasPayer: Boolean(row.payer_id),
      twin: row.twin, claim: row.claim_id ? { status: row.claim_status, voided_at: row.claim_voided_at } : null, paidAfterReport: late ? { report: String(row.report_title), sentOn: String(row.report_on), paidOn: String(row.paid_on) } : null,
    });
    const [flag] = await query<RecordRow>(`select * from o_funding_flag where agency_id = $1 and allocation_id = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, row.allocation_id]);
    const report = late ? { report_id: row.report_id, paid_on: row.paid_on } : {};
    if (flag?.status === 'approved') { await finishVoid(ctx, flag); continue; }
    // A closed grant is finished: only money that arrives after its report opens it to a question again.
    if (row.grant_status === 'closed' && !late && !flag) continue;
    if (decision.level === 'none') {
      if (flag && ['open', 'proposed'].includes(String(flag.status))) { await sysUpdate(ctx, 'funding_flag', flag.id, { status: 'cleared', proposed_resolution: null, proposed_by: null, proposed_at: null, history: stamp(ctx, flag.history, { action: 'cleared', detail: decision.reason }) }); await closeTask(ctx, reviewKey(flag.id)); result.cleared += 1; }
      continue;
    }
    // The claim was voided after a decision, and the service is billed again: that is a new question.
    const again = flag?.status === 'resolved' && flag.resolution === 'claim_voided' && decision.level === 'review' && flag.claim_id !== row.claim_id;
    if (!flag || flag.status === 'cleared' || again) {
      const made = await createRecord(ctx, 'funding_flag', sys({ grant_id: row.grant_id, allocation_id: row.allocation_id, service_line_id: row.service_line_id, claim_id: row.claim_id, level: decision.level, status: 'open', message: DUPLICATE_FUNDING_MESSAGE, detail: decision.reason, raised_at: now().toISOString(), ...report, history: stamp(ctx, [], { action: 'raised', level: decision.level }) }), { system: true });
      if (decision.level === 'review') await askReview(ctx, made, row.manager_id); result.raised += 1;
    } else if (['open', 'proposed'].includes(String(flag.status)) && (flag.level !== decision.level || (flag.claim_id ?? null) !== (row.claim_id ?? null) || flag.detail !== decision.reason)) {
      // A flag that two people decided is never reopened by the check; an open one follows the facts.
      await sysUpdate(ctx, 'funding_flag', flag.id, { level: decision.level, claim_id: row.claim_id, detail: decision.reason, ...report, history: stamp(ctx, flag.history, flag.level === decision.level ? { action: 'facts_changed', detail: decision.reason } : { action: 'level_changed', from: flag.level, to: decision.level }) });
      if (decision.level === 'review' && flag.level !== 'review') { await askReview(ctx, flag, row.manager_id); result.upgraded += 1; }
    }
  }
  return result;
}
const askReview = (ctx: Ctx, flag: RecordRow, manager: string | null) => createTask(ctx, { subject: 'Review a service that may be paid for twice', short: 'Review a double payment', lines: [['Funding flag', String(flag.number ?? '')], 'A service is billed to a health plan and linked to a grant. Propose an outcome for a second person to approve.'], assignee_id: manager, source: 'Funding', source_key: reviewKey(flag.id) });

// ---------- What a report said, and what is right now ----------

/** A report that already went to the funder counted this service. It is marked as needing a correction, with the figures it gave and the ones that hold now. */
export async function markReports(ctx: Ctx, allocation: RecordRow, change: { amount: number; counts: boolean }, why: string): Promise<number> {
  const before = Number(allocation.amount ?? 0); if (before === change.amount && change.counts) return 0;
  const reports = await query<RecordRow>(`select d.* from o_grant_deliverable d where d.agency_id = $1 and d.grant_id = $2 and ${TOLD('d', '$3::date', '$4::timestamptz', '$1::uuid')}
    and not exists (select 1 from o_grant_deliverable x where x.agency_id = $1 and x.grant_id = $2 and x.title = d.title and x.delivered_on < d.delivered_on and ${TOLD('x', '$3::date', '$4::timestamptz', '$1::uuid')})`, [ctx.agency.id, allocation.grant_id, allocation.service_date, allocation.created_at]);
  const [grant] = await query<{ manager_id: string | null }>(`select manager_id from o_grant where agency_id = $1 and id = $2`, [ctx.agency.id, allocation.grant_id]);
  for (const r of reports) {
    const open = (Array.isArray(r.corrections) ? r.corrections : []) as Row[];
    // The figures of the whole report: what was charged for the services it told about, before and after.
    const [sum] = await query<{ amount: number; n: number }>(`select coalesce(sum(amount) filter (where kind = 'charged_to'), 0)::float as amount, count(*)::int as n from o_grant_allocation where agency_id = $1 and grant_id = $2 and deleted_at is null and (removed_at is null or id = $4) and service_date <= $3::date`, [ctx.agency.id, allocation.grant_id, r.delivered_on, allocation.id]);
    const entry = { at: now().toISOString(), by_name: ctx.user.name, allocation_id: allocation.id, service_line_id: allocation.service_line_id, why, old_amount: before, new_amount: change.amount, old_total: sum!.amount, new_total: Math.round((sum!.amount - before + change.amount) * 100) / 100, old_services: sum!.n, new_services: sum!.n - (change.counts ? 0 : 1) };
    await sysUpdate(ctx, 'grant_deliverable', r.id, { needs_correction: true, corrections: [...open, entry], history: stamp(ctx, r.history, { action: 'needs_correction', reason: why }) }, why);
    await createTask(ctx, { subject: `Correct a report to a funder: ${String(r.title)}`, short: 'Correct a funder report', about: String(r.title), description: 'A service in this report changed after it was sent. The old and new amounts are on the Deliverables tab of the grant.', assignee_id: (r.assignee_id as string | null) ?? grant?.manager_id ?? null, source: 'Funding', source_key: correctKey(r.id, allocation.grant_id) });
  }
  return reports.length;
}
/** The corrected figures went to the funder. */
export async function recordReportCorrection(ctx: Ctx, id: string, input: { sent_on: string; method: string; note?: string | null }): Promise<RecordRow> {
  const r = await getRecord(ctx, 'grant_deliverable', id); if (r.needs_correction !== true) throw badRequest('This report needs no correction.'); if (input.sent_on < String(r.delivered_on).slice(0, 10)) throw fieldError('sent_on', 'The correction cannot be sent before the report.');
  const saved = await sysUpdate(ctx, 'grant_deliverable', id, { needs_correction: false, corrected_on: input.sent_on, correction_method: input.method.trim(), corrections: ((r.corrections ?? []) as Row[]).map((c) => (c.sent_on ? c : { ...c, sent_on: input.sent_on })), history: stamp(ctx, r.history, { action: 'corrected', date: input.sent_on, method: input.method.trim(), note: input.note?.trim() || null }) });
  await closeTask(ctx, correctKey(id, r.grant_id)); return saved;
}

/** Takes a service off a grant. A report that already told the funder about it is marked for a correction. */
export async function removeAllocationInternal(ctx: Ctx, allocationId: string, reason: string): Promise<RecordRow> {
  const allocation = await getRecord(ctx, 'grant_allocation', allocationId, { system: true }); if (allocation.removed_at) throw badRequest('This service was already removed from the grant.');
  await markReports(ctx, allocation, { amount: 0, counts: false }, reason);
  return sysUpdate(ctx, 'grant_allocation', allocationId, { removed_at: now().toISOString(), removed_by: ctx.user.id, removed_reason: reason.trim() }, reason);
}

// ---------- Two people decide ----------

const reviewers = (ctx: Ctx) => query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'grants.flag_review' = any(held_permissions(m.agency_id, m.user_id)) and m.user_id <> $2`, [ctx.agency.id, ctx.user.id]);
const load = async (ctx: Ctx, id: string) => { if (!ctx.can('grants.flag_review')) throw forbidden(); return getRecord(ctx, 'funding_flag', id); };

export async function proposeOutcome(ctx: Ctx, flagId: string, input: { resolution: FlagResolution; note: string; counsel?: string | null; clause?: string | null }): Promise<RecordRow> {
  const flag = await load(ctx, flagId); if (!['open', 'proposed'].includes(String(flag.status))) throw badRequest('This flag has already been resolved.');
  const problem = resolutionProblem({ ...input, hasClaim: Boolean(flag.claim_id) }); if (problem) throw fieldError(problem.field, problem.message);
  await needSecond(ctx, 'funding_flag');
  const saved = await sysUpdate(ctx, 'funding_flag', flagId, { status: 'proposed', proposed_resolution: input.resolution, proposed_note: input.note.trim(), proposed_by: ctx.user.id, proposed_at: now().toISOString(), counsel_reference: input.counsel?.trim() || null, clause: input.clause?.trim() || null, history: stamp(ctx, flag.history, { action: 'proposed', resolution: input.resolution, note: input.note.trim() }) }, input.note);
  await closeTask(ctx, reviewKey(flagId)); await log(ctx, saved, 'propose', `Outcome proposed: ${RESOLUTION_WORDS[input.resolution]}`, input.note);
  for (const p of await reviewers(ctx)) await notify(ctx, p.user_id, 'Duplicate funding needs a second decision', 'An outcome was proposed. Another person must approve it.', `/funding/flags?flag=${flagId}`);
  return saved;
}
export async function decideOutcome(ctx: Ctx, flagId: string, input: { approve: boolean; note?: string | null }): Promise<RecordRow> {
  const flag = await load(ctx, flagId); if (flag.status !== 'proposed') throw badRequest('No outcome is proposed for this flag.');
  if (input.approve && flag.proposed_by === ctx.user.id && twoPeopleRequired(ctx)) throw forbidden('You proposed this outcome, so someone else must decide it.');
  if (!input.approve) {
    if (!input.note?.trim()) throw fieldError('note', 'Reason is required.');
    const back = await sysUpdate(ctx, 'funding_flag', flagId, { status: 'open', proposed_resolution: null, proposed_note: null, proposed_by: null, proposed_at: null, counsel_reference: null, history: stamp(ctx, flag.history, { action: 'returned', resolution: flag.proposed_resolution, note: input.note.trim() }) }, input.note);
    await log(ctx, back, 'return', 'Proposed outcome not approved', input.note); if (flag.level === 'review') await createTask(ctx, { subject: 'Propose another outcome for a service that may be paid for twice', short: 'Propose another outcome', lines: [['Funding flag', String(flag.number ?? '')]], assignee_id: flag.proposed_by as string, source: 'Funding', source_key: reviewKey(flagId) });
    return back;
  }
  const outcome = flag.proposed_resolution as FlagResolution; const why = `${RESOLUTION_WORDS[outcome]} (${String(flag.number ?? 'flag')}): ${String(flag.proposed_note ?? '')}`;
  if (flag.allocation_id && outcome === 'remove_from_grant') { const a = await getRecord(ctx, 'grant_allocation', String(flag.allocation_id), { system: true }); if (!a.removed_at) await removeAllocationInternal(ctx, a.id, why); }
  if (flag.allocation_id && outcome === 'reporting_only') {
    const a = await getRecord(ctx, 'grant_allocation', String(flag.allocation_id), { system: true });
    if (a.kind === 'charged_to' && !a.removed_at) { await markReports(ctx, a, { amount: 0, counts: true }, why); await sysUpdate(ctx, 'grant_allocation', a.id, { kind: 'counts_toward', amount: null, budget_line_id: null }, why); }
  }
  const done = { resolution: outcome, resolution_note: flag.proposed_note, resolved_by: ctx.user.id, resolved_at: now().toISOString() };
  const saved = await sysUpdate(ctx, 'funding_flag', flagId, { status: outcome === 'claim_voided' ? 'approved' : 'resolved', ...done, history: stamp(ctx, flag.history, { action: 'approved', resolution: outcome, note: input.note?.trim() || null }) }, input.note ?? undefined);
  await log(ctx, saved, 'resolve', `Outcome approved: ${RESOLUTION_WORDS[outcome]}`, String(flag.proposed_note ?? ''));
  return outcome === 'claim_voided' ? finishVoid(ctx, saved, true) : saved;
}
/** An approved "void the claim" is finished when billing has voided it. What the plan paid stands on billing's overpayment case. */
async function finishVoid(ctx: Ctx, flag: RecordRow, ask = false): Promise<RecordRow> {
  const [claim] = await query<{ id: string; number: string; status: string; voided_at: string | null; payer_id: string; member_id: string; paid: number }>(`select c.id, c.number, c.status, c.voided_at, c.payer_id, c.member_id, coalesce(s.paid, 0)::float as paid from o_claim c left join o_service_line s on s.id = $3 where c.agency_id = $1 and c.id = $2`, [ctx.agency.id, flag.claim_id, flag.service_line_id]);
  if (claim && !claimIsVoid(claim)) {
    if (ask) { const [biller] = await holdersOf(ctx.agency.id, 'billing_specialist'); await createTask(ctx, { subject: 'Void the claim: the grant pays for this service', short: 'Void the claim', lines: [['Claim', String(claim.number)], 'Approved: the grant pays for this service, not the health plan. Void the claim on the claim page. The plan’s payment becomes an overpayment case.'], assignee_id: biller?.user_id ?? null, source: 'Funding', source_key: voidKey(flag) }); }
    return flag;
  }
  let [found] = await query<{ id: string }>(`select id from o_overpayment_case where agency_id = $1 and deleted_at is null and (claim_id = $2 or service_line_id = $3) order by created_at desc limit 1`, [ctx.agency.id, flag.claim_id, flag.service_line_id]);
  if (!found && claim && claim.paid > 0) found = await createBilling(ctx, 'overpayment_case', { status: 'open', cause: 'paid_by_another_payer_or_grant', amount: claim.paid, claim_id: claim.id, service_line_id: flag.service_line_id, member_id: claim.member_id, payer_id: claim.payer_id, identified_on: String(flag.resolved_at).slice(0, 10), notes: `A grant paid for this service (${String(flag.number ?? '')}).` });
  await closeTask(ctx, voidKey(flag));
  return sysUpdate(ctx, 'funding_flag', flag.id, { status: 'resolved', overpayment_id: found?.id ?? null, history: stamp(ctx, flag.history, { action: 'claim_voided' }) });
}

// ---------- Reading ----------

/** Services of a tagged case or note, and members outside the person's caseload: their amounts count, and nothing says which service it is. */
export async function closedServices(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set(); const params: unknown[] = [ctx.agency.id, ids]; const own = openSql(ctx, 'service_line', 's.id', (v) => `$${params.push(v)}`);
  // The database hides a tagged case or note from this question, unless the person opened it: a charge that names one we cannot see is closed.
  const open = await query<{ id: string }>(`select s.id from o_service_line s where s.agency_id = $1 and s.id = any($2::uuid[]) and (s.episode_id is null or exists (select 1 from o_episode e where e.id = s.episode_id)) and (s.note_id is null or exists (select 1 from o_note n where n.id = s.note_id)) and ${own}`, params);
  const may = new Set(open.map((o) => o.id)); return new Set(ids.filter((id) => !may.has(id)));
}
/** What stays of a row whose service is closed to this person. */
export const veil = <T extends Row>(row: T): T => ({ ...row, closed: true, service_number: null, service_code: null, service_line_id: null, claim_id: null, claim_number: null, note: null });

export async function listFlags(ctx: Ctx, filter: { status?: string; grantId?: string; flagId?: string; serviceId?: string; claimId?: string }) {
  if (isTrainee(ctx)) throw forbidden('Trainees can’t access funding.'); if (!ctx.can('funding_flag.view')) throw forbidden('You don’t have access to funding flags.');
  const where = ['f.agency_id = $1', 'f.deleted_at is null']; const params: unknown[] = [ctx.agency.id];
  for (const [column, id] of [['grant_id', filter.grantId], ['id', filter.flagId], ['service_line_id', filter.serviceId], ['claim_id', filter.claimId]] as const) if (id) { params.push(id); where.push(`f.${column} = $${params.length}`); }
  const [counts] = await query<Record<string, number>>(`select count(*) filter (where f.status = 'open')::int as open, count(*) filter (where f.status = 'proposed')::int as proposed, count(*) filter (where f.status = 'approved')::int as approved from o_funding_flag f where ${where.join(' and ')}`, params);
  const wanted = filter.status === 'closed' ? ['resolved', 'cleared'] : filter.status && filter.status !== 'all' ? [filter.status] : null; if (wanted) { params.push(wanted); where.push(`f.status = any($${params.length}::text[])`); }
  // Only what a reviewer needs to recognise the service: no member name is returned here.
  const found = await query<Row & { service_line_id: string | null; proposed_by: string | null }>(
    `select f.id, f.number, f.level, f.status, f.message, f.detail, f.raised_at, f.resolution, f.resolution_note, f.clause, f.counsel_reference, f.resolved_at, f.history, f.proposed_resolution, f.proposed_note, f.proposed_by, f.proposed_at, pu.name as proposed_by_name, f.overpayment_id, o.number as overpayment_number, f.paid_on::text as paid_on, d.title as report_title, d.delivered_on::text as report_on,
            f.grant_id, g.name as grant_name, g.allows_payer_overlap, g.overlap_clause, f.allocation_id, a.kind as allocation_kind, a.amount::float as allocation_amount, a.removed_at, f.service_line_id, s.number as service_number, coalesce(a.service_date, s.service_date)::text as service_date, s.service_code, s.units::float as units, s.charge::float as charge, s.paid::float as paid,
            s.payer_id, p.name as payer_name, f.claim_id, c.number as claim_number, c.status as claim_status, ru.name as resolved_by_name
       from o_funding_flag f join o_grant g on g.id = f.grant_id left join o_grant_allocation a on a.id = f.allocation_id left join o_service_line s on s.id = f.service_line_id left join o_payer p on p.id = s.payer_id left join o_claim c on c.id = f.claim_id left join "user" ru on ru.id = f.resolved_by left join "user" pu on pu.id = f.proposed_by
       left join o_overpayment_case o on o.id = f.overpayment_id left join o_grant_deliverable d on d.id = f.report_id
      where ${where.join(' and ')} order by array_position(array['proposed', 'open', 'approved', 'resolved', 'cleared'], f.status), case f.level when 'review' then 0 else 1 end, f.raised_at desc limit 500`, params);
  const closed = await closedServices(ctx, found.map((f) => f.service_line_id).filter((x): x is string => Boolean(x))); const rates = ctx.can('rate.view');
  const flags = found.map((f) => { const seen = rates ? f : { ...f, charge: null, paid: null }; return { ...(f.service_line_id && closed.has(f.service_line_id) ? veil(seen) : seen), mine: f.proposed_by === ctx.user.id }; });
  return { flags, counts, message: DUPLICATE_FUNDING_MESSAGE, can_review: ctx.can('grants.flag_review'), two_people: twoPeopleRequired(ctx), others: (await reviewers(ctx)).length };
}
