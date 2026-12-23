// Member incident reports: reporter, supervisor, compliance, after RLDatix. Privacy incidents are in privacy.ts.
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';
import { area, date, datetime, pick, text, user } from '../../objects/helpers.js';
import { supervisorOf, sysCreate } from '../clinical/common.js';
import { endAllTasks, endTask, giveTask, manages, openActions, tell, type Ask, type Step } from './flow.js';
import { protectedInfoIn } from './rules.js';
import { officerFor } from './settings.js';
import { addAffected } from './affected.js';

const IR = 'incident_report'; const PI = 'privacy_incident';
const past = { max: 0 } as const;
const yes = (key: string, label: string, r: RecordRow, extra = {}): Ask => ({ ...pick(key, label, 'compliance_yes_no', { required: true, ...extra }), initial: r[key] === 'undecided' ? undefined : r[key] });

// ---------- Member incident reports ----------

const compliance = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
const serious = (r: RecordRow) => ['major', 'critical'].includes(String(r.severity)) || r.type === 'death';
const toPrivacy = (object: 'incident_report' | 'grievance'): Step => ({
  key: 'privacy', label: 'Open privacy incident', open: (r, ctx) => manages(ctx) && !r.privacy_incident_id && !['draft'].includes(String(r.status)) && object === 'incident_report',
  asks: (r) => [pick('category', 'Category', 'privacy_category', { required: true }), { ...datetime('discovered_at', 'Discovered', { required: true, ...past }), initial: r.submitted_at ?? r.created_at }, { ...area('what_happened', 'What happened', { required: true, help: 'No names, birth dates or ID numbers.' }), initial: r.description, rows: 5 }, { ...area('done_so_far', 'Action taken so far'), initial: r.immediate_action }],
  run: async (ctx, r, v) => {
    const found = protectedInfoIn(`${v.what_happened} ${v.done_so_far ?? ''}`); if (found) throw badRequest(`Remove the ${found}. Describe what happened without names, birth dates or ID numbers.`);
    const made = await sysCreate(ctx, PI, { ...v, subject_user_id: r.subject_user_id, occurred_on: dayIn(ctx.agency.timezone, new Date(String(r.occurred_at))), phi_involved: 'undecided', source: `From ${r.number}` });
    if (r.member_id) await addAffected(ctx, made.id, [String(r.member_id)], 'reported');
    return { patch: { privacy_incident_id: made.id }, note: String(made.number), go: `/compliance/privacy/${made.id}` };
  },
});

export const incidentSteps: Step[] = [
  {
    key: 'submit', label: 'Submit', primary: true, open: (r, ctx) => ['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || manages(ctx)), warning: 'You cannot change the report after you submit it. You can add an addendum.',
    run: async (ctx, r) => {
      const supervisor = await supervisorOf(ctx, String(r.created_by), r.episode_id as string | null);
      const officer = await officerFor(ctx.agency.id, [r.subject_user_id as string]);
      const direct = !supervisor || supervisor === r.subject_user_id || supervisor === r.created_by;
      const who = direct ? officer : supervisor;
      await endAllTasks(ctx, IR, r.id);
      await giveTask(ctx, IR, r, 'review', 'Review incident report', who, agencyToday(ctx), serious(r) ? 'urgent' : 'high');
      await tell(ctx, who, IR, r.id);
      if (serious(r) && officer !== who) await tell(ctx, officer, IR, r.id);
      return { patch: { status: direct ? 'compliance_review' : 'submitted', submitted_at: now().toISOString(), supervisor_id: direct ? null : supervisor, assigned_to: direct || serious(r) ? officer : null, owner_id: who ?? r.owner_id, return_reason: null } };
    },
  },
  {
    key: 'supervisor', label: 'Complete supervisor review', primary: true, open: (r, ctx) => r.status === 'submitted' && (r.supervisor_id === ctx.user.id || manages(ctx)),
    asks: () => [{ ...area('supervisor_note', 'Supervisor review', { required: true }), rows: 5 }],
    run: async (ctx, r, v) => {
      if (r.created_by === ctx.user.id) throw badRequest('You cannot review your own report.');
      const officer = (r.assigned_to as string) ?? (await officerFor(ctx.agency.id, [r.subject_user_id as string]));
      await endTask(ctx, IR, r.id, 'review');
      await giveTask(ctx, IR, r, 'compliance', 'Complete compliance review of', officer, null, serious(r) ? 'urgent' : 'normal'); await tell(ctx, officer, IR, r.id);
      return { patch: { status: 'compliance_review', supervisor_note: v.supervisor_note, supervisor_at: now().toISOString(), supervisor_id: ctx.user.id, assigned_to: officer, owner_id: officer ?? r.owner_id } };
    },
  },
  {
    key: 'outside', label: 'Decide outside reports', primary: true, open: (r, ctx) => r.status === 'compliance_review' && compliance(r, ctx) && (r.outside_report === 'undecided' || r.mandated_report === 'undecided'),
    asks: (r) => [yes('mandated_report', 'Mandated report required (child, elder or dependent adult abuse)', r), yes('outside_report', 'Outside report required (health plan, county, licensing)', r), text('outside_agency', 'Report to', { visibleWhen: { field: 'outside_report', in: ['yes'] }, required: true }), datetime('outside_due', 'Report due', { visibleWhen: { field: 'outside_report', in: ['yes'] } }), text('outside_due_basis', 'Deadline source', { visibleWhen: { field: 'outside_report', in: ['yes'] }, placeholder: 'Contract section or law' })],
    run: async (ctx, r, v) => {
      if (v.outside_report === 'undecided' || v.mandated_report === 'undecided') throw badRequest('Choose yes or no.');
      if (v.outside_due && !v.outside_due_basis) throw badRequest('Deadline source is required with a due date.');
      if (v.outside_report === 'yes' || v.mandated_report === 'yes') await giveTask(ctx, IR, r, 'outside', 'Make the outside report for', (r.assigned_to as string) ?? ctx.user.id, v.outside_due ? dayIn(ctx.agency.timezone, new Date(String(v.outside_due))) : null, 'urgent');
      return { patch: v };
    },
  },
  {
    key: 'outside_done', label: 'Record outside report', primary: true, open: (r, ctx) => r.status === 'compliance_review' && compliance(r, ctx) && (r.outside_report === 'yes' || r.mandated_report === 'yes') && !r.outside_reported_at,
    asks: (r) => [{ ...text('outside_agency', 'Reported to', { required: true }), initial: r.outside_agency }, datetime('outside_reported_at', 'Date and time', { required: true, ...past }), text('outside_reference', 'Reference number')],
    run: async (ctx, r, v) => { await endTask(ctx, IR, r.id, 'outside'); return { patch: v }; },
  },
  {
    key: 'close', label: 'Close', primary: true, open: (r, ctx) => r.status === 'compliance_review' && r.created_by !== ctx.user.id && compliance(r, ctx) && r.outside_report !== 'undecided' && r.mandated_report !== 'undecided' && (Boolean(r.outside_reported_at) || (r.outside_report === 'no' && r.mandated_report === 'no')),
    asks: () => [{ ...area('compliance_note', 'Compliance review', { required: true }), rows: 5 }],
    run: async (ctx, r, v) => {
      if (r.created_by === ctx.user.id) throw badRequest('You cannot close your own report.');
      const left = await openActions(ctx, 'incident_report_id', r.id); if (left) throw badRequest(`Finish the open corrective actions first (${left}).`);
      await endAllTasks(ctx, IR, r.id);
      return { patch: { status: 'closed', compliance_note: v.compliance_note, closed_on: agencyToday(ctx) } };
    },
  },
  {
    key: 'return', label: 'Return to reporter', open: (r, ctx) => ['submitted', 'compliance_review'].includes(String(r.status)) && (r.supervisor_id === ctx.user.id || compliance(r, ctx)) && r.created_by !== ctx.user.id, asks: () => [area('return_reason', 'What is missing', { required: true })],
    run: async (ctx, r, v) => { await endAllTasks(ctx, IR, r.id); await giveTask(ctx, IR, r, 'complete', 'Complete incident report', String(r.created_by), agencyToday(ctx)); await tell(ctx, String(r.created_by), IR, r.id); return { patch: { status: 'returned', return_reason: v.return_reason }, note: String(v.return_reason) }; },
  },
  {
    key: 'addendum', label: 'Add addendum', open: (r, ctx) => !['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || r.supervisor_id === ctx.user.id || compliance(r, ctx)), asks: () => [{ ...area('text', 'Addendum', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => ({ patch: { addenda: [...((r.addenda as unknown[]) ?? []), { at: now().toISOString(), by_name: ctx.user.name, text: v.text }] } }),
  },
  toPrivacy(IR),
];

export async function onIncident(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.status === 'draft') await giveTask(ctx, IR, r, 'complete', 'Submit incident report', String(r.created_by), agencyToday(ctx));
}
