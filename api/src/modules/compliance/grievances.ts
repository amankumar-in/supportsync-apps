// Grievances and appeals: received, acknowledged, reviewed by someone who is not involved, resolved, told, closed.
import { phoneText } from '../../lib/words.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, date, pick, ref, text, user } from '../../objects/helpers.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { endAllTasks, endTask, fileLetter, giveTask, manages, openActions, tell, type Ask, type Step } from './flow.js';
import { grievanceClock, type ComplianceSettings } from './rules.js';
import { officerFor, settingsFor } from './settings.js';

const O = 'grievance';
const works = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
const live = (r: RecordRow) => ['received', 'acknowledged', 'under_review'].includes(String(r.status));
const today = { max: 0 } as const;

async function salutation(ctx: Ctx, r: RecordRow): Promise<string> {
  if (r.member_id) { const m = await getRecord(ctx, 'member', String(r.member_id), { system: true }); return String(m.preferred_name || m.first_name); }
  return String(r.complainant_name ?? '');
}
const ackDraft = async (ctx: Ctx, r: RecordRow) => `Dear ${await salutation(ctx, r)},\n\nWe received your ${r.kind === 'appeal' ? 'appeal' : 'grievance'} on ${longDay(r.received_on)}. Its number is ${r.number}.\n\nA person who was not involved will review it. We will write to you with the result.${r.resolution_due ? ` You will hear from us by ${longDay(r.resolution_due)}.` : ''}\n\nYou can call us${ctx.agency.phone ? ` at ${phoneText(ctx.agency.phone)}` : ''} if you have questions or more to tell us. Filing a ${r.kind === 'appeal' ? 'appeal' : 'grievance'} does not change your services.`;
const resolvedDraft = async (ctx: Ctx, r: RecordRow, s: ComplianceSettings) => `Dear ${await salutation(ctx, r)},\n\nWe finished our review of your ${r.kind === 'appeal' ? 'appeal' : 'grievance'} ${r.number}, received ${longDay(r.received_on)}.\n\n## What we found\n${r.resolution ?? ''}\n\n${s.plan_escalation_text ? `## If you do not agree\n${s.plan_escalation_text}\n\n` : ''}You can call us${ctx.agency.phone ? ` at ${phoneText(ctx.agency.phone)}` : ''} with any questions.`;
export const longDay = (v: unknown) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

export const grievanceSteps: Step[] = [
  {
    key: 'acknowledge', label: 'Acknowledge', primary: true, open: (r, ctx) => r.status === 'received' && works(r, ctx),
    asks: async (r, ctx) => [date('acknowledged_on', 'Acknowledged date', { required: true, ...today, initial: agencyToday(ctx) } as Partial<Ask>), pick('ack_method', 'Method', 'compliance_method', { required: true }), { ...area('letter', 'Acknowledgment letter', { help: 'Leave empty when no letter was sent.' }), initial: await ackDraft(ctx, r), rows: 12 }],
    run: async (ctx, r, v) => {
      if (String(v.acknowledged_on) < String(r.received_on).slice(0, 10)) throw badRequest('Acknowledged date is before the received date.');
      if (v.letter) await fileLetter(ctx, O, r, 'Acknowledgment letter', String(v.letter));
      await endTask(ctx, O, r.id, 'acknowledge');
      await giveTask(ctx, O, r, 'resolve', 'Resolve grievance', r.assigned_to as string, (r.resolution_due as string) ?? null, r.priority === 'expedited' ? 'urgent' : 'normal');
      return { patch: { status: 'acknowledged', acknowledged_on: v.acknowledged_on, ack_method: v.ack_method, ack_by: ctx.user.id } };
    },
  },
  {
    key: 'findings', label: 'Record findings', primary: (r) => r.status === 'acknowledged', open: (r, ctx) => ['acknowledged', 'under_review'].includes(String(r.status)) && works(r, ctx),
    asks: (r) => [{ ...area('findings', 'Findings', { required: true }), initial: r.findings, rows: 8 }],
    run: async (_ctx, _r, v) => ({ patch: { status: 'under_review', findings: v.findings } }),
  },
  {
    key: 'resolve', label: 'Resolve', primary: true, open: (r, ctx) => r.status === 'under_review' && works(r, ctx),
    asks: () => [pick('outcome', 'Outcome', 'grievance_outcome', { required: true }), { ...area('resolution', 'Resolution', { required: true, help: 'The member reads this in the resolution letter.' }), rows: 6 }],
    run: async (ctx, r, v) => {
      if (r.original_id) {
        const [first] = await query<{ resolved_by: string | null }>(`select resolved_by from o_grievance where id = $1 and agency_id = $2`, [r.original_id, ctx.agency.id]);
        if (first?.resolved_by === ctx.user.id) throw badRequest('The person who decided the grievance cannot decide its appeal.');
      }
      return { patch: { status: 'resolved', outcome: v.outcome, resolution: v.resolution, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id } };
    },
  },
  {
    key: 'letter', label: 'Send resolution letter', primary: true, open: (r, ctx) => r.status === 'resolved' && !r.notified_on && works(r, ctx),
    asks: async (r, ctx, s) => [date('notified_on', 'Date sent', { required: true, ...today, initial: agencyToday(ctx) } as Partial<Ask>), pick('notified_method', 'Method', 'compliance_method', { required: true }), { ...area('letter', 'Resolution letter', { required: true }), initial: await resolvedDraft(ctx, r, s), rows: 14 }],
    run: async (ctx, r, v) => { await fileLetter(ctx, O, r, 'Resolution letter', String(v.letter)); await endTask(ctx, O, r.id, 'resolve'); return { patch: { notified_on: v.notified_on, notified_method: v.notified_method } }; },
  },
  {
    key: 'close', label: 'Close', primary: true, open: (r, ctx) => r.status === 'resolved' && works(r, ctx) && Boolean(r.notified_on || r.outcome === 'withdrawn'),
    run: async (ctx, r) => {
      const left = await openActions(ctx, 'grievance_id', r.id);
      if (left) throw badRequest(`Finish the open corrective actions first (${left}).`);
      await endAllTasks(ctx, O, r.id);
      return { patch: { status: 'closed', closed_on: agencyToday(ctx) } };
    },
  },
  {
    key: 'assign', label: 'Assign reviewer', open: (r, ctx) => live(r) && manages(ctx), asks: (r) => [{ ...user('assigned_to', 'Reviewer', { required: true }), initial: r.assigned_to }],
    run: async (ctx, r, v) => {
      if (v.assigned_to === r.subject_user_id) throw badRequest('The reviewer cannot be the person the grievance is about.');
      await endAllTasks(ctx, O, r.id);
      const first = r.status === 'received';
      await giveTask(ctx, O, r, first ? 'acknowledge' : 'resolve', first ? 'Acknowledge grievance' : 'Resolve grievance', v.assigned_to as string, ((first ? r.ack_due : r.resolution_due) as string) ?? null);
      await tell(ctx, v.assigned_to as string, O, r.id);
      return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } };
    },
  },
  {
    key: 'plan', label: 'Send to health plan', open: (r, ctx) => r.status !== 'closed' && !r.plan_filed_on && manages(ctx), warning: 'Records that you sent it. SupportSync does not send it.',
    asks: (_r, ctx) => [ref('payer_id', 'Health plan', 'payer', { required: true }), date('plan_filed_on', 'Date sent', { required: true, ...today, initial: agencyToday(ctx) } as Partial<Ask>), pick('plan_method', 'Method', 'compliance_method', { required: true }), text('plan_reference', 'Health plan reference')],
    run: async (_ctx, _r, v) => ({ patch: v }),
  },
  {
    key: 'appeal', label: 'File appeal', open: (r, ctx) => ['resolved', 'closed'].includes(String(r.status)) && works(r, ctx),
    asks: (_r, ctx) => [date('received_on', 'Received date', { required: true, ...today, initial: agencyToday(ctx) } as Partial<Ask>), pick('method', 'Method', 'compliance_method', { required: true }), { ...area('own_words', 'Appeal in the member’s words', { required: true }), rows: 4 }, area('wanted_outcome', 'Outcome requested')],
    run: async (ctx, r, v) => {
      const appeal = await sysCreate(ctx, O, { ...v, kind: 'appeal', priority: r.priority, member_id: r.member_id, complainant_name: r.complainant_name, filed_by_name: r.filed_by_name, filed_by_relationship: r.filed_by_relationship, language: r.language, category: r.category, program_id: r.program_id, site_id: r.site_id, subject_user_id: r.subject_user_id, original_id: r.id, appeal_level: Number(r.appeal_level ?? 0) + 1, source: 'Appeal' });
      return { note: `Appeal ${appeal.number}`, go: `/compliance/grievances/${appeal.id}` };
    },
  },
  {
    key: 'reopen', label: 'Reopen', open: (r, ctx) => ['resolved', 'closed'].includes(String(r.status)) && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      await giveTask(ctx, O, r, 'resolve', 'Resolve grievance', r.assigned_to as string, null);
      return { patch: { status: 'under_review', closed_on: null, notified_on: null, notified_method: null, times_reopened: Number(r.times_reopened ?? 0) + 1 }, note: String(v.reason) };
    },
  },
  {
    key: 'withdraw', label: 'Withdraw', open: (r, ctx) => live(r) && works(r, ctx), asks: () => [area('reason', 'What the member said', { required: true })],
    run: async (ctx, r, v) => { await endAllTasks(ctx, O, r.id); return { patch: { status: 'resolved', outcome: 'withdrawn', resolution: v.reason, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id }, note: String(v.reason) }; },
  },
];

/** A new grievance gets its clocks, a reviewer who is not the person it is about, and that reviewer's task. */
export async function onGrievance(ctx: Ctx, r: RecordRow, isNew: boolean): Promise<void> {
  const s = await settingsFor(ctx.agency.id);
  const clock = grievanceClock(String(r.received_on).slice(0, 10), String(r.priority), s);
  const patch: Record<string, unknown> = { ack_due: clock.ack, resolution_due: clock.resolution };
  if (isNew && !r.assigned_to) {
    let decided: string | null = null;
    if (r.original_id) [decided] = (await query<{ resolved_by: string | null }>(`select resolved_by from o_grievance where id = $1 and agency_id = $2`, [r.original_id, ctx.agency.id])).map((x) => x.resolved_by) as [string | null];
    patch.assigned_to = await officerFor(ctx.agency.id, [r.subject_user_id as string, decided]);
    if (patch.assigned_to) patch.owner_id = patch.assigned_to;
  }
  if (Object.entries(patch).every(([k, v]) => (r[k] ?? null) === (v ?? null))) return;
  await sysUpdate(ctx, O, r.id, patch);
  if (isNew) { await giveTask(ctx, O, r, 'acknowledge', r.kind === 'appeal' ? 'Acknowledge appeal' : 'Acknowledge grievance', patch.assigned_to as string, clock.ack, r.priority === 'expedited' ? 'urgent' : 'normal'); await tell(ctx, patch.assigned_to as string, O, r.id); }
}
