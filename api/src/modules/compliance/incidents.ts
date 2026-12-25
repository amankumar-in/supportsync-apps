// Member incident reports: reporter, supervisor, compliance, after RLDatix. Privacy incidents are in privacy.ts.
import { randomUUID } from 'node:crypto';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';
import { area, datetime, multi, pick, ref, text } from '../../objects/helpers.js';
import { getRecord } from '../../platform/engine.js';
import { supervisorOf, sysCreate } from '../clinical/common.js';
import { endAllTasks, endTask, giveTask, manages, openActions, tell, type Ask, type Step } from './flow.js';
import { protectedInfoIn } from './rules.js';
import { officerFor } from './settings.js';
import { incidentType, MANDATED, missingFacts, openReports, plannedReports, reportFields, reportsOf, type OutsideReport } from './incident-types.js';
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

/** The task for the outside reports still to make, due with the first of them. */
async function askForReports(ctx: Ctx, r: RecordRow, list: OutsideReport[], who: string | null): Promise<void> {
  const open = openReports({ ...r, outside_reports: list }); if (!open.length) { await endTask(ctx, IR, r.id, 'outside'); return; }
  await giveTask(ctx, IR, r, 'outside', [open.length > 1 ? 'Report the incident to the outside agencies' : 'Report the incident to the outside agency', 'Report the incident outside'], who, open[0]!.due ? dayIn(ctx.agency.timezone, new Date(open[0]!.due)) : null, 'urgent');
}
const nameOf = (x: OutsideReport) => x.to ?? 'Mandated report';

export const incidentSteps: Step[] = [
  {
    key: 'submit', label: 'Submit', primary: true, open: (r, ctx) => ['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || manages(ctx)), warning: 'You cannot change the report after you submit it. You can add an addendum.',
    intro: async (r, ctx) => { const t = await incidentType(ctx.agency.id, r.type); return t.mandated ? t.guidance ?? 'Your agency has no written guidance on mandated reports here yet. Ask your supervisor or the privacy officer if you are not sure.' : null; },
    asks: async (r, ctx) => {
      const t = await incidentType(ctx.agency.id, r.type); if (!t.mandated) return []; const made = { visibleWhen: { field: 'mandated_answer', in: ['made'] }, required: true };
      return [
        ...(t.checklist.length ? [{ ...multi('mandated_checked', 'Before you answer', 'mandated_answer'), options: t.checklist.map((x) => ({ value: x, label: x })), ticks: true, initial: r.mandated_checked ?? [] } as Ask] : []),
        { ...pick('mandated_answer', 'Did you make a mandated report?', 'mandated_answer', { required: true }), initial: r.mandated_answer },
        text('mandated_to', 'Reported to', made), datetime('mandated_at', 'Date and time', { ...made, ...past }), text('mandated_reference', 'Reference number', { visibleWhen: made.visibleWhen }),
      ];
    },
    run: async (ctx, r, v) => {
      const t = await incidentType(ctx.agency.id, r.type); const missing = await missingFacts(ctx, r, t); if (missing.length) throw badRequest(`This type of report also needs: ${missing.join(', ')}. Edit the report first.`);
      const had = (r.outside_reports as OutsideReport[] | null) ?? []; const at = now(); const planned = await plannedReports(ctx, t, new Date(String(r.occurred_at)), at);
      const list = [...planned.map((x) => had.find((h) => h.key === x.key) ?? x), ...had.filter((h) => h.made_at && !planned.some((x) => x.key === h.key) && h.key !== MANDATED)];
      const mandated = v.mandated_answer === 'made' ? { key: MANDATED, to: String(v.mandated_to), contact: null, due: null, basis: null, confirmed: true, needed: true, made_at: String(v.mandated_at), reference: (v.mandated_reference as string) ?? null, by_name: ctx.user.name } : had.find((h) => h.key === MANDATED); if (mandated) list.push(mandated);
      const supervisor = t.supervisor ? await supervisorOf(ctx, String(r.created_by), r.episode_id as string | null) : null;
      const officer = await officerFor(ctx.agency.id, [r.subject_user_id as string]);
      const direct = !supervisor || supervisor === r.subject_user_id || supervisor === r.created_by;
      const who = direct ? officer : supervisor; const outside = openReports({ ...r, outside_reports: list }).length > 0;
      await endAllTasks(ctx, IR, r.id);
      await giveTask(ctx, IR, r, 'review', ['Review the incident report', 'Review the incident report'], who, agencyToday(ctx), serious(r) ? 'urgent' : 'high');
      await tell(ctx, who, IR, r.id);
      // Whoever makes the outside reports hears of them at once: their clocks do not wait for the review.
      if (outside) await askForReports(ctx, r, list, officer);
      if ((serious(r) || outside) && officer !== who) await tell(ctx, officer, IR, r.id);
      return { patch: { status: direct ? 'compliance_review' : 'submitted', submitted_at: at.toISOString(), supervisor_id: direct ? null : supervisor, assigned_to: direct || serious(r) || outside ? officer : null, owner_id: who ?? r.owner_id, return_reason: null, ...reportFields(list), ...(t.mandated ? { mandated_answer: v.mandated_answer, mandated_checked: v.mandated_checked ?? [] } : {}) } };
    },
  },
  {
    key: 'supervisor', label: 'Complete supervisor review', primary: true, open: (r, ctx) => r.status === 'submitted' && (r.supervisor_id === ctx.user.id || manages(ctx)),
    asks: () => [{ ...area('supervisor_note', 'Supervisor review', { required: true }), rows: 5 }],
    run: async (ctx, r, v) => {
      if (r.created_by === ctx.user.id) throw badRequest('You cannot review your own report.');
      const officer = (r.assigned_to as string) ?? (await officerFor(ctx.agency.id, [r.subject_user_id as string]));
      await endTask(ctx, IR, r.id, 'review');
      await giveTask(ctx, IR, r, 'compliance', ['Complete the compliance review of the incident', 'Do the compliance review'], officer, null, serious(r) ? 'urgent' : 'normal'); await tell(ctx, officer, IR, r.id);
      return { patch: { status: 'compliance_review', supervisor_note: v.supervisor_note, supervisor_at: now().toISOString(), supervisor_id: ctx.user.id, assigned_to: officer, owner_id: officer ?? r.owner_id } };
    },
  },
  {
    key: 'outside', label: 'Decide outside reports', primary: true, open: (r, ctx) => r.status === 'compliance_review' && compliance(r, ctx) && (r.outside_report === 'undecided' || r.mandated_report === 'undecided'),
    asks: (r) => {
      const made = reportsOf(r).some((x) => x.key === MANDATED && x.made_at); const planned = reportsOf(r).filter((x) => x.key !== MANDATED); const needed = { field: 'outside_report', in: ['yes'] };
      return [
        { ...yes('mandated_report', 'Mandated report required (child, elder or dependent adult abuse)', r), choices: ['yes', 'no'], ...(made ? { initial: 'yes' } : {}) }, { ...yes('outside_report', 'Outside report required (health plan, county, licensing)', r), choices: ['yes', 'no'], ...(planned.length ? { initial: 'yes' } : {}) },
        ...(planned.length ? [{ ...multi('reports_needed', 'Report to', 'mandated_answer', { visibleWhen: needed }), options: planned.map((x) => ({ value: x.key, label: nameOf(x) })), initial: planned.map((x) => x.key) } as Ask, area('outside_no_reason', 'Why no outside report is needed', { visibleWhen: { field: 'outside_report', in: ['no'] }, required: true })] : []),
        text('outside_agency', planned.length ? 'Someone else to report to' : 'Report to', { visibleWhen: needed, required: !planned.length }), datetime('outside_due', planned.length ? 'Due, for someone else' : 'Report due', { visibleWhen: needed }), text('outside_due_basis', 'Deadline source', { visibleWhen: needed, placeholder: 'Contract section or law' }),
      ];
    },
    run: async (ctx, r, v) => {
      if (v.outside_due && !v.outside_due_basis) throw badRequest('Deadline source is required with a due date.'); if (v.outside_due && !v.outside_agency) throw badRequest('Name who the report with this due date goes to.');
      const wanted = (v.reports_needed as string[] | null) ?? []; const had = reportsOf(r); const planned = had.filter((x) => x.key !== MANDATED);
      const list: OutsideReport[] = planned.map((x) => ({ ...x, needed: Boolean(x.made_at) || (v.outside_report === 'yes' && wanted.includes(x.key)) }));
      if (v.outside_agency) list.push({ key: randomUUID(), to: String(v.outside_agency), contact: null, due: (v.outside_due as string) ?? null, basis: (v.outside_due_basis as string) ?? null, confirmed: Boolean(v.outside_due_basis), needed: true });
      if (v.outside_report === 'yes' && !list.some((x) => x.needed)) throw badRequest('Choose who must get the report.');
      const mandated = had.find((x) => x.key === MANDATED); if (mandated?.made_at || v.mandated_report === 'yes') list.push(mandated ?? { key: MANDATED, to: null, contact: null, due: null, basis: null, confirmed: true, needed: true });
      await askForReports(ctx, r, list, (r.assigned_to as string) ?? ctx.user.id);
      return { patch: { mandated_report: v.mandated_report, outside_report: v.outside_report, outside_no_reason: v.outside_no_reason ?? null, ...reportFields(list) } };
    },
  },
  {
    key: 'outside_done', label: 'Record outside report', primary: true, open: (r, ctx) => ['submitted', 'compliance_review'].includes(String(r.status)) && compliance(r, ctx) && openReports(r).length > 0, warning: 'Records that you made it. SupportSync does not send it.',
    asks: (r) => {
      const open = openReports(r); const many = open.length > 1; const nameless = open.filter((x) => !x.to);
      return [
        ...(many ? [{ ...text('report', 'Report', { required: true }), options: open.map((x) => ({ value: x.key, label: nameOf(x) })), initial: open[0]!.key } as Ask] : []),
        ...(nameless.length ? [text('outside_agency', 'Reported to', { required: true, ...(many ? { visibleWhen: { field: 'report', in: nameless.map((x) => x.key) } } : {}) })] : []),
        datetime('outside_reported_at', 'Date and time', { required: true, ...past }), pick('method', 'Method', 'outside_method', { required: true }), text('person', 'Person you spoke to'),
        { ...text('outside_reference', 'Reference or confirmation number'), either: 'proof' }, { ...text('proof', 'File, such as the receipt'), file: true, either: 'outside_reference' },
      ];
    },
    run: async (ctx, r, v) => {
      const open = openReports(r); const line = open.length > 1 ? open.find((x) => x.key === v.report) : open[0]; if (!line) throw badRequest('Choose the report you made.');
      const list = reportsOf(r).map((x) => (x.key === line.key ? { ...x, to: x.to ?? String(v.outside_agency), made_at: String(v.outside_reported_at), method: v.method as string, person: (v.person as string) ?? null, reference: (v.outside_reference as string) ?? null, proof_id: (v.proof as string) ?? null, by_name: ctx.user.name } : x));
      await endTask(ctx, IR, r.id, 'outside'); await askForReports(ctx, r, list, (r.assigned_to as string) ?? ctx.user.id);
      return { patch: reportFields(list), note: nameOf(list.find((x) => x.key === line.key)!) };
    },
  },
  {
    key: 'close', label: 'Close', primary: true, open: (r, ctx) => r.status === 'compliance_review' && r.created_by !== ctx.user.id && compliance(r, ctx) && r.outside_report !== 'undecided' && r.mandated_report !== 'undecided' && !openReports(r).length,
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
    run: async (ctx, r, v) => { await endAllTasks(ctx, IR, r.id); await giveTask(ctx, IR, r, 'complete', ['Complete the incident report', 'Complete the incident report'], String(r.created_by), agencyToday(ctx)); await tell(ctx, String(r.created_by), IR, r.id); return { patch: { status: 'returned', return_reason: v.return_reason }, note: String(v.return_reason) }; },
  },
  {
    key: 'addendum', label: 'Add addendum', open: (r, ctx) => !['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || r.supervisor_id === ctx.user.id || compliance(r, ctx)), asks: () => [{ ...area('text', 'Addendum', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => ({ patch: { addenda: [...((r.addenda as unknown[]) ?? []), { at: now().toISOString(), by_name: ctx.user.name, text: v.text }] } }),
  },
  toPrivacy(IR),
  {
    key: 'link_privacy', label: 'Link privacy incident', open: (r, ctx) => manages(ctx) && !r.privacy_incident_id && r.status !== 'draft', asks: () => [ref('privacy_incident_id', 'Privacy incident', PI, { required: true })],
    run: async (ctx, r, v) => { const found = await getRecord(ctx, PI, String(v.privacy_incident_id)); if (r.member_id) await addAffected(ctx, found.id, [String(r.member_id)], 'reported'); return { patch: v, note: String(found.number) }; },
  },
];

export async function onIncident(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.status === 'draft') await giveTask(ctx, IR, r, 'complete', ['Submit the incident report', 'Submit the incident report'], String(r.created_by), agencyToday(ctx));
}
