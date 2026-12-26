// What happens to an authorization besides asking and deciding: take it back, copy it to another coverage, confirm an imported one, appeal a denial, and
// see every step with its date and person. A record is never deleted once the plan or a charge knows it.
import { withWords } from '../../platform/audit-words.js';
import { readableChanges } from '../../platform/change-gate.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, resolveObject, updateRecord } from '../../platform/engine.js';
import { hiddenFields } from '../../platform/fields.js';
import type { RecordRow } from '../../platform/types.js';
import { askAgain } from './authorization.js';
import { closeTask, createTask, todayOf } from '../clinical/common.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';

const id = z.uuid('Authorization is required.').describe('The authorization.');
const edit = (ctx: Ctx) => { if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.'); };
const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const STEPS = ['renew', 'request', 'units', 'late', 'reply'];
async function closeAll(ctx: Ctx, authId: string): Promise<void> { for (const s of STEPS) await closeTask(ctx, `authorization:${authId}:${s}`); }

defineAction({
  name: 'withdraw_authorization', title: 'Withdraw an authorization', effect: 'change', permission: ['authorization.edit'], description: 'Takes back a request, or stops using an approved authorization, with the reason. It stays on file. Charges that used it are checked again. The plan is told by staff, not by SupportSync.',
  input: z.object({ authorization_id: id, reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it is withdrawn.') }),
  run: async (ctx, i) => {
    edit(ctx); const a = await getRecord(ctx, 'authorization', i.authorization_id); if (['withdrawn', 'cancelled', 'denied', 'expired', 'replaced'].includes(String(a.status))) throw conflict('This authorization is already closed.');
    if ((await query(`select 1 from o_service_line l where l.agency_id = $1 and l.authorization_id = $2 and l.deleted_at is null and l.claim_id is not null and coalesce(l.auth_counted, false) limit 1`, [ctx.agency.id, a.id])).length) throw conflict('Claims were sent under this authorization, so it cannot be withdrawn. Record its end date instead.');
    await updateRecord(ctx, 'authorization', a.id, { status: 'withdrawn', withdrawn_on: todayOf(ctx), withdrawn_reason: i.reason, decision_due: null, info_due: null }, { system: true, reason: i.reason }); await closeAll(ctx, a.id); await askAgain(ctx, a); return { authorization_id: a.id, status: 'withdrawn' };
  },
});

/** The copy carries the service, never the plan's answer: no number, no dates, no units, no evidence (ELIG-173). */
defineAction({
  name: 'copy_authorization', title: 'Copy an authorization to another coverage', effect: 'change', permission: ['authorization.create'], description: 'Makes a draft for another coverage of the same member, with the service filled in. The plan’s number, period, units and evidence stay empty.',
  input: z.object({ authorization_id: id, coverage_id: z.uuid('Coverage is required.').describe('The other coverage of the member.') }),
  run: async (ctx, i) => {
    const a = await getRecord(ctx, 'authorization', i.authorization_id); const c = await getRecord(ctx, 'coverage', i.coverage_id, { audit: false }); if (c.member_id !== a.member_id) throw fieldError('coverage_id', 'Choose a coverage of the same member.');
    const made = await createRecord(ctx, 'authorization', { member_id: a.member_id, episode_id: a.episode_id ?? null, program_id: a.program_id ?? null, payer_id: c.payer_id, coverage_id: c.id, type: a.type === 'outreach' ? 'outreach' : 'initial', status: 'draft', service_code: a.service_code ?? null, modifiers: a.modifiers ?? null, diagnosis_code: a.diagnosis_code ?? null, unit_type: a.unit_type ?? null, notes: `Copied from ${String(a.number)}.` });
    return { authorization_id: made.id };
  },
});

defineAction({
  name: 'confirm_imported_authorizations', title: 'Confirm imported authorizations', effect: 'change', permission: ['authorization.edit'], description: 'Authorizations brought from a prior system cover no charge until somebody compared them with the plan’s record. This confirms the chosen ones, with where they were checked.',
  input: z.object({ authorization_ids: z.array(z.uuid()).min(1, 'Choose at least one authorization.').max(500).describe('The imported authorizations.'), source: z.enum(['portal', 'letter', 'plan_file', 'electronic', 'phone'], { error: 'Evidence source is required.' }).describe('Where the plan’s record was seen.'), plan_reference: z.string().trim().max(80).nullish().describe('The plan’s authorization number, when one authorization is confirmed and its number is not on file.'), reference: z.string().trim().max(200).nullish().describe('Reference number, or who at the plan said so.') }),
  run: async (ctx, i) => { edit(ctx); let confirmed = 0; for (const x of new Set(i.authorization_ids)) { const a = await getRecord(ctx, 'authorization', x); if (!a.imported_unverified) continue; const number = a.plan_reference ?? (i.authorization_ids.length === 1 ? i.plan_reference : null); if (!number) throw fieldError('plan_reference', `Enter the plan’s authorization number of ${String(a.number)}.`); await updateRecord(ctx, 'authorization', x, { imported_unverified: false, plan_reference: number, evidence_source: i.source, evidence_reference: i.reference ?? null }, { system: true, reason: 'Compared with the plan’s record' }); confirmed += 1; } return { confirmed }; },
});

/** How long a member has to appeal, from what the agency set up for the plan. There is no such period for a reconsideration by the agency: that day is read from the notice. */
defineAction({
  name: 'get_authorization_appeal_period', title: 'Get the appeal period of an authorization', effect: 'read', permission: ['authorization.view'], description: 'The days a member has to appeal a decision of this plan, counted from the date of its notice, with the source and whether the agency confirmed it in its contract. Empty when nothing is set up for the plan.', input: z.object({ authorization_id: id }),
  run: async (ctx, i) => {
    const a = await getRecord(ctx, 'authorization', i.authorization_id, { audit: false }); const { planRequirements } = await import('../compliance/plans.js'); const [r] = a.payer_id ? await planRequirements(ctx, [String(a.payer_id)]) : [];
    return { notice_on: a.decision_on ? String(a.decision_on).slice(0, 10) : null, days: r?.appeal_days == null ? null : Number(r.appeal_days), source: [r?.grievance_source ?? r?.source, r?.source_edition].filter(Boolean).join(', ') || null, confirmed: r?.confirmed ?? false };
  },
});

/** The appeal is the member's right, and a reconsideration is the agency's. Either is one follow-up item tied to the denial (ELIG-193). */
defineAction({
  name: 'record_authorization_appeal', title: 'Record an appeal of a denied authorization', effect: 'change', permission: ['authorization.edit'], description: 'Opens one follow-up task for a reconsideration or an appeal of a denial, with its due date. The plan, not the agency, sends the member the notice with appeal rights.',
  input: z.object({ authorization_id: id, kind: z.enum(['reconsideration', 'member_appeal'], { error: 'Type is required.' }).describe('reconsideration: the agency asks the plan again. member_appeal: the member appeals and the agency helps.'), due_on: z.iso.date('Due date is required.').describe('The last day, from the plan’s notice.'), note: z.string().trim().max(2000).nullish().describe('What is argued, or what was missing.'), assignee_id: z.string().max(80).nullish().describe('Who works on it. The care manager when left out.') }),
  run: async (ctx, i) => {
    edit(ctx); const a = await getRecord(ctx, 'authorization', i.authorization_id); if (!['denied', 'partial'].includes(String(a.status))) throw badRequest('Only a denied or partly approved request can be appealed.'); const [e] = a.episode_id ? await query<{ cm: string | null }>(`select care_manager_id as cm from o_episode where id = $1 and agency_id = $2`, [a.episode_id, ctx.agency.id]) : [];
    const task = await createTask(ctx, { subject: i.kind === 'reconsideration' ? `Ask the plan to reconsider ${String(a.number)}` : `Help the member appeal the decision on ${String(a.number)}`, description: i.note ?? undefined, assignee_id: i.assignee_id ?? e?.cm ?? ctx.user.id, member_id: String(a.member_id), episode_id: (a.episode_id as string | null) ?? null, due_date: i.due_on, priority: 'high', type: 'follow_up', source: 'Authorization', source_key: `authorization:${a.id}:appeal:${i.kind}` });
    await updateRecord(ctx, 'authorization', a.id, { appeal_kind: i.kind, appeal_due: i.due_on, appeal_recorded_on: todayOf(ctx) }, { system: true, reason: 'Appeal recorded' }); return { task_id: task.id };
  },
});

defineAction({
  name: 'assign_authorization_work', title: 'Add tasks for authorizations', effect: 'change', permission: ['authorization.view', 'task.create'], description: 'One task for each chosen authorization, for the person named or the member’s care manager.',
  input: z.object({ authorization_ids: z.array(z.uuid()).min(1, 'Choose at least one authorization.').max(200).describe('The authorizations.'), subject: z.string().trim().min(3, 'Task is required.').max(160).describe('What is to be done. Starts with a verb. No member name.'), assignee_id: z.string().max(80).nullish().describe('Who gets the tasks. Each care manager when left out.'), due_on: z.iso.date().nullish().describe('Due date. Today when left out.') }),
  run: async (ctx, i) => {
    if (i.assignee_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assignee_id])).length) throw fieldError('assignee_id', 'Choose a staff member.'); let made = 0;
    for (const x of new Set(i.authorization_ids)) { const a = await getRecord(ctx, 'authorization', x, { audit: false }); const [e] = a.episode_id ? await query<{ cm: string | null }>(`select care_manager_id as cm from o_episode where id = $1 and agency_id = $2`, [a.episode_id, ctx.agency.id]) : []; await createTask(ctx, { subject: i.subject, lines: [['Authorization', String(a.number)]], assignee_id: i.assignee_id ?? e?.cm ?? ctx.user.id, member_id: String(a.member_id), episode_id: (a.episode_id as string | null) ?? null, due_date: i.due_on ?? todayOf(ctx), source: 'Authorization', source_key: `authorization:${x}:work:${i.subject.toLowerCase()}` }); made += 1; }
    return { made };
  },
});

export interface AuthStep { step: string; on: string | null; at: string | null; by: string | null; detail: string | null; expected?: boolean }
/** Every step from the audit trail and the dates on the record, with what the plan still owes (ELIG-186, ELIG-192). */
export async function authSteps(ctx: Ctx, authId: string): Promise<{ steps: AuthStep[]; expected: AuthStep[] }> {
  const a = await getRecord(ctx, 'authorization', authId, { audit: false }); const log = await readableChanges(ctx, await withWords(ctx.agency.id, await query<{ at: Date; by: string | null; action: string; changes: Record<string, { to: unknown }> | null; reason: string | null }>(`select at, user_name as by, action, changes, reason from audit_log where agency_id = $1 and object = 'authorization' and record_id = $2 and action in ('create', 'update') order by at`, [ctx.agency.id, authId])), () => ({ object: 'authorization', id: authId }));
  const NAMES: Record<string, (r: RecordRow) => { step: string; on: string | null; detail: string | null }> = {
    draft: () => ({ step: 'Prepared', on: null, detail: null }), proposed: () => ({ step: 'Received in a plan file', on: null, detail: null }), submitted: (r) => ({ step: 'Sent to the plan', on: day(r.requested_on), detail: (r.request_reference as string | null) ?? null }), pended: (r) => ({ step: 'The plan requested more information', on: day(r.info_requested_on), detail: (r.info_requested as string | null) ?? null }),
    approved: (r) => ({ step: 'Approved', on: day(r.decision_on), detail: (r.plan_reference as string | null) ?? null }), partial: (r) => ({ step: 'Partly approved', on: day(r.decision_on), detail: (r.denial_reason as string | null) ?? null }), denied: (r) => ({ step: 'Denied', on: day(r.decision_on), detail: (r.denial_reason as string | null) ?? null }), withdrawn: (r) => ({ step: 'Withdrawn', on: day(r.withdrawn_on), detail: (r.withdrawn_reason as string | null) ?? null }), replaced: () => ({ step: 'Replaced', on: null, detail: null }), expired: (r) => ({ step: 'Expired', on: day(r.end_date), detail: null }), cancelled: () => ({ step: 'Canceled', on: null, detail: null }),
  };
  // What a step says beside its name comes from fields of the record: one that is closed to this person's role is left out, as on the page.
  const hidden = hiddenFields(ctx, await resolveObject(ctx.agency.id, 'authorization')); const shown = Object.fromEntries(Object.entries(a).filter(([k]) => !hidden.includes(k))) as RecordRow;
  // The entry of the creation does not name the status; the first change tells what it was until then.
  const steps: AuthStep[] = []; let status = ''; const first = (log.find((l) => l.changes?.status) as { changes: Record<string, { from?: unknown }> } | undefined)?.changes.status?.from ?? a.status;
  for (const l of log) {
    const to = l.action === 'create' ? String(first ?? 'draft') : (l.changes?.status?.to as string | undefined); const reply = l.changes?.info_replied_on?.to;
    if (reply) { steps.push({ step: 'Reply sent to the plan', on: day(reply), at: l.at.toISOString(), by: l.by, detail: (l.changes?.info_reply_reference?.to as string | undefined) ?? null }); status = 'submitted'; continue; }
    if (to && to !== status && NAMES[to]) { steps.push({ ...NAMES[to]!(shown), at: l.at.toISOString(), by: l.by }); status = to; }
  }
  const [received] = await query<{ on: string | null; ref: string | null }>(`select to_char(agency_day(agency_id, acknowledged_at), 'YYYY-MM-DD') as "on", ack_reference as ref from o_plan_form where agency_id = $1 and authorization_id = $2 and deleted_at is null and acknowledged_at is not null order by acknowledged_at limit 1`, [ctx.agency.id, authId]);
  if (received) { const at = steps.findIndex((s) => s.step === 'Sent to the plan'); steps.splice(at + 1, 0, { step: 'Received by the plan', on: received.on, at: null, by: null, detail: received.ref }); }
  const decided = ['approved', 'partial', 'denied'].includes(String(a.status)) ? day(a.decision_on) : null; const expected: AuthStep[] = [];
  if (['submitted'].includes(String(a.status)) && a.decision_due) expected.push({ step: 'The plan decides', on: day(a.decision_due), at: null, by: null, detail: 'The plan’s responsibility, not an agency deadline.', expected: true });
  if (decided) { const cal = (await agencySetup(ctx.agency.id)).calendar; const next = new Date(Date.parse(`${decided}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10); expected.push({ step: 'The plan tells who referred the member', on: next, at: null, by: null, detail: 'Within 24 hours of the decision (state law)', expected: true }, { step: 'The plan tells the member', on: addBusinessDays(decided, 2, cal), at: null, by: null, detail: 'Within two business days, with appeal rights when denied (state law)', expected: true }); }
  return { steps, expected };
}
defineAction({ name: 'get_authorization_steps', title: 'See the steps of an authorization', effect: 'read', permission: ['authorization.view'], description: 'Prepared, sent, received, more information, replied and decided, each with its date, time and person, and the plan’s expected dates.', input: z.object({ authorization_id: id }), run: (ctx, i) => authSteps(ctx, i.authorization_id) });

/** Nobody opened the reminder by the next lead time: the supervisor hears of it (ELIG-215). */
export async function resendUnopened(): Promise<number> {
  const { notifyMany } = await import('../messaging/notify.js'); const { supervisorFor } = await import('../workforce/supervisor.js'); const { now } = await import('../../lib/clock.js'); let n = 0;
  const rows = await query<{ id: string; agency_id: string; number: string; member_id: string; owner: string }>(`select a.id, a.agency_id, a.number, a.member_id, coalesce(e.care_manager_id, a.owner_id) as owner from o_authorization a left join o_episode e on e.id = a.episode_id where a.deleted_at is null and a.status in ('approved', 'partial') and a.expiry_alert_days is not null and a.expiry_resent_on is null and coalesce(e.care_manager_id, a.owner_id) is not null
      and (select count(*) from notification n where n.agency_id = a.agency_id and n.user_id = coalesce(e.care_manager_id, a.owner_id) and concat_ws(' ', n.title, n.body) like '%' || a.number || '%' and n.read_at is null and n.created_at < $1::timestamptz - interval '5 days') > 0 and not exists (select 1 from notification n where n.agency_id = a.agency_id and n.user_id = coalesce(e.care_manager_id, a.owner_id) and concat_ws(' ', n.title, n.body) like '%' || a.number || '%' and n.read_at is not null)`, [now()]);
  for (const a of rows) { const boss = await supervisorFor(a.agency_id, a.owner, null); if (boss) { await notifyMany(a.agency_id, [boss], { kind: 'warning', event: 'authorization.expiring', title: `No one has opened the reminder about ${a.number}`, body: 'The authorization ends soon. Open the case to see who works on it.', link: `/o/member/${a.member_id}?tab=case-authorization` }); n += 1; } await query(`update o_authorization set expiry_resent_on = agency_day(agency_id, $2::timestamptz) where id = $1`, [a.id, now()]); }
  return n;
}
