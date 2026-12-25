// Grievances and appeals. Two ways: the health plan decides (most Medi-Cal plans keep this work for themselves), and the agency sends the grievance on,
// follows the plan's clock and records its decision; or the agency decides, with an acknowledgment, a review by someone who is not involved, and a letter.
// An appeal of a denied, reduced or ended service goes on through its levels. The product never files with a plan and never infers its decision.
// Precedent: the grievance and appeal case of a case management system (received, sent, decided, next level), and RLDatix for the agency's own review.
import { longDay, phoneText } from '../../lib/words.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, date, pick, ref, text, user } from '../../objects/helpers.js';
import { sysCreate, sysUpdate, said, type Said } from '../clinical/common.js';
import { previewText } from '../documents/templates.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { datesFrom, levelsOf, planIsLate, planOfMember, sourceOf, termsOf, type Level } from './appeals.js';
import { endAllTasks, endTask, giveTask, manages, openActions, tell, type Ask, type Step } from './flow.js';
import { letterAsks, sendLetter } from './letters.js';
import type { PlanRequirement } from './plans.js';
import { reportConcern } from './privacy.js';
import { grievanceClock, type ComplianceSettings } from './rules.js';
import { officerFor, settingsFor } from './settings.js';

const O = 'grievance';
const works = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
export const byPlan = (r: RecordRow) => r.handled_by === 'plan';
const live = (r: RecordRow) => !['resolved', 'closed'].includes(String(r.status));
const word = (r: RecordRow) => (r.kind === 'appeal' ? 'appeal' : 'grievance');
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const told = (key: string, label: string, ctx: Ctx): Ask => ({ ...date(key, label, { required: true, max: 0 }), initial: agencyToday(ctx) });
const file = (key: string, label: string, over: Partial<Ask> = {}): Ask => ({ ...text(key, label), file: true, ...over });
/** An appeal is granted or not; a grievance is found true or not. */
const outcomes = (r: RecordRow) => (r.kind === 'appeal' ? ['overturned', 'partly_overturned', 'upheld', 'dismissed'] : ['substantiated', 'partly_substantiated', 'not_substantiated']);
const lost = (r: RecordRow) => ['upheld', 'partly_overturned', 'dismissed'].includes(String(r.outcome));

// ---------- Letters ----------
async function salutation(ctx: Ctx, r: RecordRow): Promise<string> {
  if (r.member_id) { const m = await getRecord(ctx, 'member', String(r.member_id), { system: true }); return String(m.preferred_name || m.first_name); }
  return String(r.complainant_name ?? '');
}
const callUs = (ctx: Ctx, more: string) => `You can call us${ctx.agency.phone ? ` at ${phoneText(ctx.agency.phone)}` : ''} ${more}`;
type Draft = (ctx: Ctx, r: RecordRow, s: ComplianceSettings, terms: PlanRequirement | null) => Promise<string>;
const received: Draft = async (ctx, r) => `Dear ${await salutation(ctx, r)},\n\nWe received your ${word(r)} on ${longDay(r.received_on)}. Its number is ${r.number}.\n\nA person who was not involved will review it. We will write to you with the result.${r.resolution_due ? ` You will hear from us by ${longDay(r.resolution_due)}.` : ''}\n\n${callUs(ctx, 'if you have questions or more to tell us.')} Filing ${r.kind === 'appeal' ? 'an appeal' : 'a grievance'} does not change your services.`;
const result: Draft = async (ctx, r, s) => `Dear ${await salutation(ctx, r)},\n\nWe finished our review of your ${word(r)} ${r.number}, received ${longDay(r.received_on)}.\n\n## Our decision\n${r.resolution ?? ''}\n\n${s.plan_escalation_text ? `## If you do not agree\n${s.plan_escalation_text}\n\n` : ''}${callUs(ctx, 'with any questions.')}`;
const toPlan: Draft = async (ctx, r, _s, t) => `Dear ${await salutation(ctx, r)},\n\nYour health plan, ${t?.payer ?? (await payerName(ctx, r.payer_id)) ?? '[Health plan]'}, decides your ${word(r)}. ${r.plan_filer === 'member' ? 'We helped you send it' : 'We sent it for you'} on ${longDay(r.plan_filed_on)}.${r.plan_reference ? ` The health plan’s number for it is ${r.plan_reference}.` : ''}\n\nThe health plan will write to you with its decision.${t?.grievance_phone ? ` You can call the health plan at ${phoneText(t.grievance_phone)}.` : ''}\n\n${callUs(ctx, 'if you want help.')} Filing ${r.kind === 'appeal' ? 'an appeal' : 'a grievance'} does not change how we treat you.`;

/** The letter to start from: the agency's own active letter in the member's written language, then its English one, then ours. Our text is never translated by the product. */
async function letterStart(ctx: Ctx, r: RecordRow, use: string, ours: Draft, s: ComplianceSettings): Promise<{ draft: string; help: string | null }> {
  const m = r.member_id ? await getRecord(ctx, 'member', String(r.member_id), { system: true }) : null;
  const code = String((m?.written_language as string | null) ?? r.language ?? 'english');
  const language = (await picklistOptions(ctx.agency.id, 'language')).find((o) => o.value === code)?.label ?? 'English';
  const rows = await query<{ name: string; body: string; language: string | null }>(`select name, body, language from o_document_template where agency_id = $1 and deleted_at is null and kind = 'letter' and status = 'active' and letter_use = $2 and coalesce(body, '') <> '' order by updated_at desc`, [ctx.agency.id, use]);
  const is = (l: string | null, wanted: string) => (l ?? 'English').trim().toLowerCase() === wanted.toLowerCase();
  const found = rows.find((t) => is(t.language, language)) ?? rows.find((t) => is(t.language, 'English'));
  const draft = found ? (await previewText(ctx, found.body, { object: O, recordId: r.id, memberId: r.member_id as string | null })).text : await ours(ctx, r, s, await termsOf(ctx, r.payer_id));
  const english = language === 'English'; const right = english || (found && is(found.language, language));
  return { draft, help: right ? (found ? `From the letter “${found.name}”.` : null) : `The member reads ${language}. No active ${language} letter is on file, so this one starts in English.` };
}
const letter = async (ctx: Ctx, r: RecordRow, use: string, ours: Draft, s: ComplianceSettings, label: string) => {
  const start = await letterStart(ctx, r, use, ours, s);
  const account = r.member_id ? (await query<{ id: string }>(`select id from portal_account where agency_id = $1 and member_id = $2 and kind = 'member' and status = 'active' limit 1`, [ctx.agency.id, r.member_id]))[0]?.id ?? null : null;
  return letterAsks(ctx, { ...r, portal_account_id: account }, label, start.draft, start.help);
};

// ---------- Tasks ----------
/** The one task an open item has: what the person who holds it must do next. */
async function nextTask(ctx: Ctx, r: RecordRow, to: string | null | undefined): Promise<void> {
  const urgent = r.priority === 'expedited' ? 'urgent' : 'normal'; const w = word(r);
  const [step, words, due]: [string, Said, string | null] = r.status === 'next_level' ? ['level_decision', [`Record the outside decision on the ${w}`, 'Record the outside decision'], null]
    : r.status === 'with_plan' ? ['plan_decision', [`Record the health plan’s decision on the ${w}`, 'Record the plan’s decision'], day(r.resolution_due)]
    : byPlan(r) ? ['plan', [`Send the ${w} to the health plan`, `Send the ${w}`], day(r.send_by) ?? (r.priority === 'expedited' ? agencyToday(ctx) : null)]
    : r.status === 'received' ? ['acknowledge', [`Tell the member that the ${w} arrived`, 'Confirm it arrived'], day(r.ack_due)] : ['resolve', [`Resolve the ${w}`, `Resolve the ${w}`], day(r.resolution_due)];
  await giveTask(ctx, O, r, step, words, to, due, urgent);
}

export const grievanceSteps: Step[] = [
  // ----- The health plan decides -----
  {
    key: 'plan', label: 'Record filing with health plan', primary: true, open: (r, ctx) => r.status === 'received' && byPlan(r) && works(r, ctx),
    warning: 'SupportSync does not send it. File it with the health plan first, then record it here.',
    asks: (r, ctx) => [
      { ...ref('payer_id', 'Health plan', 'payer', { required: true }), initial: r.payer_id },
      pick('plan_filer', 'Filed by', 'grievance_filer', { required: true }),
      // 42 CFR 438.402(c)(1)(ii): a provider files for the member only with the member's written consent.
      { ...date('consent_on', 'Date the member signed the consent', { required: true, max: 0, visibleWhen: { field: 'plan_filer', in: ['agency'] } }) },
      file('consent_file_id', 'Member’s written consent', { required: true, visibleWhen: { field: 'plan_filer', in: ['agency'] } }),
      told('plan_filed_on', 'Date sent', ctx), pick('plan_method', 'Method', 'compliance_method', { required: true }),
      { ...text('plan_reference', 'Health plan reference'), either: 'plan_proof_id' }, file('plan_proof_id', 'Proof of sending', { either: 'plan_reference', help: 'The reference or a file is enough.' }),
    ],
    run: async (ctx, r, v) => {
      if (String(v.plan_filed_on) < day(r.received_on)!) throw badRequest('Date sent can’t be before the received date.');
      if (v.consent_on && String(v.consent_on) > String(v.plan_filed_on)) throw badRequest('The member’s consent must be signed before it is sent.');
      const levels: Level[] = r.kind === 'appeal' ? [{ level: 'health_plan', filed_on: String(v.plan_filed_on), reference: (v.plan_reference as string) ?? null }] : [];
      const patch = { ...v, status: 'with_plan', levels, ...(await clocks(ctx, { ...r, ...v, status: 'with_plan' })) };
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, { ...r, ...patch }, r.assigned_to as string);
      return { patch };
    },
  },
  {
    key: 'plan_decision', label: 'Record health plan decision', primary: true, open: (r, ctx) => r.status === 'with_plan' && works(r, ctx),
    asks: (r, ctx) => [told('plan_decided_on', 'Date on the decision', ctx), { ...pick('outcome', 'Outcome', 'grievance_outcome', { required: true }), choices: outcomes(r) }, { ...area('resolution', 'What the health plan decided', { required: true, help: 'The member reads this on the member website.' }), rows: 5 }, file('plan_decision_id', 'Decision letter')],
    run: async (ctx, r, v) => {
      if (String(v.plan_decided_on) < day(r.plan_filed_on)!) throw badRequest('Decision date can’t be before the date sent.');
      const levels = levelsOf(r).map((l) => (l.level === 'health_plan' && !l.decided_on ? { ...l, decided_on: String(v.plan_decided_on), outcome: String(v.outcome), note: String(v.resolution), document_id: (v.plan_decision_id as string) ?? null } : l));
      const patch = { ...v, levels, status: 'resolved', resolved_on: v.plan_decided_on, resolved_by: null, ...(await clocks(ctx, { ...r, ...v, status: 'resolved' })) };
      await endAllTasks(ctx, O, r.id);
      if (r.kind === 'appeal' && lost({ ...r, ...v } as RecordRow)) await giveTask(ctx, O, r, 'level', ['Tell the member about the next level of appeal', 'Explain the next appeal step'], r.assigned_to as string, day((patch as Record<string, unknown>).hearing_by));
      return { patch };
    },
  },
  {
    key: 'level', label: 'Record next appeal level', primary: (r) => lost(r), open: (r, ctx) => r.kind === 'appeal' && byPlan(r) && works(r, ctx) && ((r.status === 'resolved' && lost(r)) || planIsLate(ctx, r)),
    asks: async (r, ctx) => [
      { ...pick('level', 'Level', 'appeal_level', { required: true }), choices: (await termsType(ctx, r.payer_id)) === 'medicare_advantage' ? ['medicare_review', 'state_hearing'] : ['state_hearing', 'independent_medical_review', 'medicare_review'] },
      told('filed_on', 'Date the member asked', ctx), text('reference', 'Case number'),
      // 42 CFR 438.420(c)(2): asked again within 10 days after the plan's answer.
      { ...pick('continue_services', 'Services during the appeal', 'continue_services'), initial: r.continue_services },
    ],
    run: async (ctx, r, v) => {
      const levels = [...levelsOf(r), { level: String(v.level), filed_on: String(v.filed_on), reference: (v.reference as string) ?? null }];
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, { ...r, status: 'next_level' }, r.assigned_to as string);
      return { patch: { levels, continue_services: v.continue_services ?? r.continue_services, status: 'next_level' } };
    },
  },
  {
    key: 'level_decision', label: 'Record decision', primary: true, open: (r, ctx) => r.status === 'next_level' && works(r, ctx),
    asks: (r, ctx) => [told('decided_on', 'Date on the decision', ctx), { ...pick('outcome', 'Outcome', 'grievance_outcome', { required: true }), choices: outcomes(r) }, { ...area('note', 'What was decided', { required: true, help: 'The member reads this on the member website.' }), rows: 5 }, file('document_id', 'Decision letter')],
    run: async (ctx, r, v) => {
      const levels = levelsOf(r); const last = levels.at(-1)!;
      if (String(v.decided_on) < last.filed_on) throw badRequest('Decision date can’t be before the date the member asked.');
      await endAllTasks(ctx, O, r.id);
      return { patch: { levels: [...levels.slice(0, -1), { ...last, decided_on: String(v.decided_on), outcome: String(v.outcome), note: String(v.note), document_id: (v.document_id as string) ?? null }], status: 'resolved', outcome: v.outcome, resolution: v.note, resolved_on: v.decided_on } };
    },
  },
  {
    key: 'plan_letter', label: 'Send letter to the member', open: (r, ctx) => r.status === 'with_plan' && works(r, ctx), asks: (r, ctx, s) => letter(ctx, r, 'grievance_to_plan', toPlan, s, 'Letter'),
    run: async (ctx, r, v) => ({ patch: { letters: (await sendLetter(ctx, O, r, `Your ${word(r)} was sent to your health plan`, v)).letters } }),
  },
  // ----- The agency decides -----
  {
    key: 'acknowledge', label: 'Acknowledge', primary: true, open: (r, ctx) => r.status === 'received' && !byPlan(r) && works(r, ctx),
    asks: async (r, ctx, s) => {
      const asks = await letter(ctx, r, r.kind === 'appeal' ? 'appeal_received' : 'grievance_received', received, s, 'Acknowledgment letter');
      return [told('acknowledged_on', 'Acknowledged date', ctx), { ...text('ack_letter', 'Letter', { required: true }), options: [{ value: 'yes', label: 'Send a letter' }, { value: 'no', label: 'No letter' }], initial: 'yes' }, pick('ack_method', 'Method', 'compliance_method', { required: true, visibleWhen: { field: 'ack_letter', in: ['no'] } }),
        ...asks.map((a) => ({ ...a, visibleWhen: { field: 'ack_letter', in: ['yes'] } }))];
    },
    run: async (ctx, r, v) => {
      if (String(v.acknowledged_on) < day(r.received_on)!) throw badRequest('Acknowledged date is before the received date.');
      const letters = v.letter ? { letters: (await sendLetter(ctx, O, r, `We received your ${word(r)}`, v)).letters } : {};
      const patch = { ...letters, status: 'acknowledged', acknowledged_on: v.acknowledged_on, ack_method: v.ack_method ?? METHOD[String(v.letter_delivery)] ?? 'other', ack_by: ctx.user.id };
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, { ...r, ...patch }, r.assigned_to as string);
      return { patch };
    },
  },
  {
    // Where the plan decides, the agency may still look into what happened in its own house. That review decides nothing for the member.
    key: 'findings', label: 'Record findings', primary: (r) => r.status === 'acknowledged', open: (r, ctx) => (['acknowledged', 'under_review'].includes(String(r.status)) || (byPlan(r) && live(r))) && works(r, ctx),
    asks: (r) => [{ ...area('findings', 'Findings', { required: true }), initial: r.findings, rows: 8 }],
    run: async (_ctx, r, v) => ({ patch: { ...(byPlan(r) ? {} : { status: 'under_review' }), findings: v.findings } }),
  },
  {
    key: 'resolve', label: 'Resolve', primary: true, open: (r, ctx) => r.status === 'under_review' && !byPlan(r) && works(r, ctx),
    asks: (r) => [{ ...pick('outcome', 'Outcome', 'grievance_outcome', { required: true }), choices: outcomes(r).filter((x) => x !== 'dismissed') }, { ...area('resolution', 'Resolution', { required: true, help: 'The member reads this in the letter.' }), rows: 6 }],
    run: async (ctx, r, v) => {
      if (r.original_id) {
        const [first] = await query<{ resolved_by: string | null }>(`select resolved_by from o_grievance where id = $1 and agency_id = $2`, [r.original_id, ctx.agency.id]);
        if (first?.resolved_by === ctx.user.id) throw badRequest('The person who decided the grievance cannot decide its appeal.');
      }
      return { patch: { status: 'resolved', outcome: v.outcome, resolution: v.resolution, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id } };
    },
  },
  {
    key: 'letter', label: 'Send result', primary: true, open: (r, ctx) => r.status === 'resolved' && !byPlan(r) && r.outcome !== 'withdrawn' && !r.notified_on && works(r, ctx),
    asks: (r, ctx, s) => letter(ctx, r, r.kind === 'appeal' ? 'appeal_result' : 'grievance_result', result, s, 'Result letter'),
    run: async (ctx, r, v) => { const { letters } = await sendLetter(ctx, O, r, `The result of your ${word(r)}`, v); await endTask(ctx, O, r.id, 'resolve'); return { patch: { letters, notified_on: v.letter_on, notified_method: METHOD[String(v.letter_delivery)] ?? 'other' } }; },
  },
  // ----- Both -----
  {
    key: 'close', label: 'Close', primary: true, open: (r, ctx) => r.status === 'resolved' && works(r, ctx) && Boolean(byPlan(r) || r.notified_on || r.outcome === 'withdrawn'),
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
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, r, v.assigned_to as string);
      await tell(ctx, v.assigned_to as string, O, r.id);
      return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } };
    },
  },
  {
    key: 'handling', label: 'Change who decides', open: (r, ctx) => ['received', 'acknowledged', 'under_review'].includes(String(r.status)) && manages(ctx),
    asks: (r) => [{ ...pick('handled_by', 'Decided by', 'grievance_handling', { required: true }), initial: byPlan(r) ? 'agency' : 'plan' }, { ...ref('payer_id', 'Health plan', 'payer', { required: true, visibleWhen: { field: 'handled_by', in: ['plan'] } }), initial: r.payer_id }, area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      if (v.handled_by === (r.handled_by ?? 'agency')) throw badRequest(v.handled_by === 'plan' ? 'The health plan is already deciding it.' : 'The agency is already deciding it.');
      const next = { ...r, handled_by: v.handled_by, payer_id: v.payer_id ?? r.payer_id, status: 'received' } as RecordRow; const patch = { handled_by: v.handled_by, payer_id: next.payer_id, status: 'received', ...(await clocks(ctx, next)) };
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, { ...next, ...patch }, r.assigned_to as string);
      return { patch, note: String(v.reason) };
    },
  },
  {
    // Health and Safety Code 123110(d): copies that support a public benefits claim or appeal are free.
    key: 'records', label: 'Request records for the appeal', open: async (r, ctx) => r.kind === 'appeal' && Boolean(r.member_id) && r.status !== 'closed' && works(r, ctx) && ctx.can('records_request.create') && !(await requestFor(ctx, r.id)),
    asks: () => [pick('benefit_program', 'Benefit program', 'benefit_program', { required: true }), area('request_note', 'Records needed')],
    run: async (ctx, r, v) => {
      const made = await sysCreate(ctx, 'records_request', { member_id: r.member_id, kind: 'copies', requester: 'member', received_on: agencyToday(ctx), method: r.method, format: 'electronic', for_benefits: true, benefit_program: v.benefit_program, request_note: v.request_note, grievance_id: r.id, source: 'Appeal' });
      return { note: `Records request ${made.number}`, go: `/compliance/records/${made.id}` };
    },
  },
  {
    key: 'privacy', label: 'Open privacy incident', open: (r, ctx) => r.category === 'privacy' && !r.privacy_incident_id && r.status !== 'closed' && manages(ctx) && ctx.can('privacy_incident.create'),
    asks: () => [pick('category', 'Category', 'privacy_category', { required: true }), { ...area('what_happened', 'What happened', { required: true, help: 'Without names, birth dates or ID numbers.' }), rows: 4 }],
    run: async (ctx, r, v) => { const made = await reportConcern(ctx, { category: String(v.category), what_happened: String(v.what_happened), ...(r.member_id ? { reported_from: 'member', reporter_member_id: String(r.member_id) } : { reported_from: 'outside', reporter_name: r.complainant_name as string }) }, 'Grievance'); return { patch: { privacy_incident_id: made.id }, note: `Privacy incident ${made.number}` }; },
  },
  {
    key: 'appeal', label: 'File appeal', open: async (r, ctx) => ['resolved', 'closed'].includes(String(r.status)) && !byPlan(r) && r.outcome !== 'withdrawn' && works(r, ctx) && !(await query(`select 1 from o_grievance where agency_id = $1 and original_id = $2 and deleted_at is null and status <> 'closed' limit 1`, [ctx.agency.id, r.id])).length,
    asks: (_r, ctx) => [told('received_on', 'Received date', ctx), pick('method', 'Method', 'compliance_method', { required: true }), { ...area('own_words', 'Appeal in the member’s words', { required: true }), rows: 4 }, area('wanted_outcome', 'Outcome requested')],
    run: async (ctx, r, v) => {
      const appeal = await sysCreate(ctx, O, { ...v, ...carried(r), source: 'Appeal' });
      return { note: `Appeal ${appeal.number}`, go: `/compliance/grievances/${appeal.id}` };
    },
  },
  {
    key: 'reopen', label: 'Reopen', open: (r, ctx) => ['resolved', 'closed'].includes(String(r.status)) && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      const status = !byPlan(r) ? 'under_review' : r.plan_filed_on ? 'with_plan' : 'received';
      await endAllTasks(ctx, O, r.id); await nextTask(ctx, { ...r, status }, r.assigned_to as string);
      return { patch: { status, closed_on: null, notified_on: null, notified_method: null, times_reopened: Number(r.times_reopened ?? 0) + 1 }, note: String(v.reason) };
    },
  },
  {
    key: 'withdraw', label: 'Withdraw', open: (r, ctx) => live(r) && works(r, ctx), asks: () => [area('reason', 'What the member said', { required: true })],
    run: async (ctx, r, v) => { await endAllTasks(ctx, O, r.id); return { patch: { status: 'resolved', outcome: 'withdrawn', resolution: v.reason, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id }, note: String(v.reason) }; },
  },
];
/** How a letter went, in the words of the register. */
const METHOD: Record<string, string> = { member_app: 'member_app', mail: 'mail', secure_email: 'email', fax: 'fax', pickup: 'in_person' };
const payerName = async (ctx: Ctx, id: unknown) => (id ? (await query<{ name: string }>(`select name from o_payer where id = $1 and agency_id = $2`, [id, ctx.agency.id]))[0]?.name ?? null : null);
const termsType = async (ctx: Ctx, payerId: unknown) => (payerId ? (await query<{ type: string }>(`select type from o_payer where id = $1 and agency_id = $2`, [payerId, ctx.agency.id]))[0]?.type : undefined);
export const requestFor = async (ctx: Ctx, id: string) => (await query<{ id: string; number: string; status: string }>(`select id, number, status from o_records_request where agency_id = $1 and grievance_id = $2 and deleted_at is null order by created_at limit 1`, [ctx.agency.id, id]))[0] ?? null;
/** What an appeal of our own result takes over from the grievance. */
export const carried = (r: RecordRow): Record<string, unknown> => ({ kind: 'appeal', priority: r.priority, member_id: r.member_id, complainant_name: r.complainant_name, filed_by_name: r.filed_by_name, filed_by_relationship: r.filed_by_relationship, language: r.language, category: r.category, program_id: r.program_id, site_id: r.site_id, subject_user_id: r.subject_user_id, original_id: r.id, handled_by: 'agency', appeal_level: Number(r.appeal_level ?? 0) + 1 });

// ---------- Clocks ----------
/** Every date of the item, from the way it goes, the plan's days and what is on file. A number nobody entered gives no date. */
async function clocks(ctx: Ctx, r: RecordRow): Promise<Record<string, string | null>> {
  const terms = await termsOf(ctx, r.payer_id); const s = await settingsFor(ctx.agency.id);
  const days = terms && (byPlan(r) || terms.grievances === 'agency') ? { ...s, ack_days: terms.ack_days ?? s.ack_days, resolution_days: terms.resolution_days ?? s.resolution_days, expedited_hours: terms.expedited_hours ?? s.expedited_hours } : s;
  const got = day(r.received_on)!; const priority = String(r.priority);
  const own = r.kind === 'appeal' && !r.original_id ? datesFrom(terms, day(r.notice_on), day(r.effective_on), r.decision_type as string | null) : { appeal_by: null, continue_by: null };
  const answer = levelsOf(r).find((l) => l.level === 'health_plan')?.decided_on ?? day(r.plan_decided_on);
  const hearing = r.kind === 'appeal' && byPlan(r) && answer && terms?.hearing_days && (lost(r) || r.status === 'next_level') ? grievanceClock(answer, 'standard', { ...s, ack_days: null, resolution_days: Number(terms.hearing_days) }).resolution : null;
  if (!byPlan(r)) { const c = grievanceClock(got, priority, days); return { send_by: null, ack_due: c.ack, resolution_due: c.resolution, appeal_by: own.appeal_by, continue_by: own.continue_by, hearing_by: null }; }
  const sent = day(r.plan_filed_on);
  return { send_by: terms?.refer_business_days ? addBusinessDays(got, Number(terms.refer_business_days), (await agencySetup(ctx.agency.id)).calendar) : null, ack_due: null, resolution_due: sent ? grievanceClock(sent, priority, days).resolution : null, appeal_by: own.appeal_by, continue_by: own.continue_by, hearing_by: hearing };
}
/** Who decides: what the member's plan says on its requirement. Our own answer is appealed to us, and a complaint about privacy is the agency's to answer (45 CFR 164.530(d)). */
async function wayOf(ctx: Ctx, r: RecordRow): Promise<{ handled_by: 'plan' | 'agency'; payer_id: string | null }> {
  const plan = r.member_id ? await planOfMember(ctx, String(r.member_id), day(r.received_on)!) : null; if (!plan) return { handled_by: 'agency', payer_id: null };
  if (r.original_id || r.category === 'privacy') return { handled_by: 'agency', payer_id: plan.id };
  // A plan's own denial is always appealed to the plan (42 CFR 438.402).
  if (r.kind === 'appeal') return { handled_by: 'plan', payer_id: plan.id };
  return { handled_by: (await termsOf(ctx, plan.id))?.grievances === 'plan' ? 'plan' : 'agency', payer_id: plan.id };
}

/** A new grievance gets its way, its clocks, a reviewer who is not the person it is about, and that reviewer's task. A changed date moves the clocks. */
export async function onGrievance(ctx: Ctx, r: RecordRow, isNew: boolean): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (isNew && !r.handled_by) Object.assign(patch, await wayOf(ctx, r)); else if (isNew && !r.payer_id) patch.payer_id = (await wayOf(ctx, r)).payer_id;
  Object.assign(patch, await clocks(ctx, { ...r, ...patch }));
  if (isNew && !r.assigned_to) {
    let decided: string | null = null;
    if (r.original_id) [decided] = (await query<{ resolved_by: string | null }>(`select resolved_by from o_grievance where id = $1 and agency_id = $2`, [r.original_id, ctx.agency.id])).map((x) => x.resolved_by) as [string | null];
    patch.assigned_to = await officerFor(ctx.agency.id, [r.subject_user_id as string, decided]);
    if (patch.assigned_to) patch.owner_id = patch.assigned_to;
  }
  if (Object.entries(patch).every(([k, v]) => (r[k] ?? null) === (v ?? null))) return;
  await sysUpdate(ctx, O, r.id, patch);
  if (isNew) { const to = (patch.assigned_to ?? r.assigned_to) as string; await nextTask(ctx, { ...r, ...patch }, to); await tell(ctx, to, O, r.id); }
}
/**
 * Open grievances catch up with what is on file now: one whose way was never worked out (an import, a script) gets it, its clocks follow the limits as they
 * stand today, and one without a reviewer gets the privacy officer with the task. Called after the compliance settings change and once an hour.
 */
export async function settleGrievances(ctx: Ctx): Promise<number> {
  const open = await query<RecordRow>(`select * from o_grievance where agency_id = $1 and deleted_at is null and coalesce(status, 'received') <> 'closed' order by received_on limit 500`, [ctx.agency.id]); let moved = 0;
  for (const r of open) {
    const before = JSON.stringify([r.handled_by, r.assigned_to, day(r.ack_due), day(r.resolution_due), day(r.send_by)]);
    if (!r.handled_by) await onGrievance(ctx, r, true);
    else {
      await onGrievance(ctx, r, false);
      if (!r.assigned_to) { const to = await officerFor(ctx.agency.id, [r.subject_user_id as string]); if (to) { await sysUpdate(ctx, O, r.id, { assigned_to: to, owner_id: to }); await tell(ctx, to, O, r.id); } }
    }
    const [now_] = await query<RecordRow>(`select * from o_grievance where id = $1 and agency_id = $2`, [r.id, ctx.agency.id]);
    if (now_ && JSON.stringify([now_.handled_by, now_.assigned_to, day(now_.ack_due), day(now_.resolution_due), day(now_.send_by)]) !== before) { moved += 1; if (now_.assigned_to) { await endAllTasks(ctx, O, r.id); await nextTask(ctx, now_, now_.assigned_to as string); } }
  }
  return moved;
}

/** The changes of a grievance that move its dates. */
export const MOVES_DATES = ['received_on', 'priority', 'notice_on', 'effective_on', 'decision_type', 'kind'];

/** What the page needs beside the record: the plan's terms with their source, the records asked for, and what is in the way. */
export async function grievanceExtras(ctx: Ctx, r: RecordRow) {
  const t = await termsOf(ctx, r.payer_id); const name = t?.payer ?? await payerName(ctx, r.payer_id); const today = agencyToday(ctx);
  const late = planIsLate(ctx, r) && (await termsType(ctx, r.payer_id)) === 'medi_cal_mcp';
  const problem = late ? 'The health plan did not answer in time. The member may ask for a state hearing now (42 CFR 438.408(f)(1)(i)).'
    : byPlan(r) && live(r) && !t ? `What ${name ?? 'the health plan'} asks for is not on file, so no deadline is shown. Add it under Compliance settings.`
    : byPlan(r) && r.kind === 'appeal' && r.status === 'received' && r.appeal_by && day(r.appeal_by)! < today ? `The last day to appeal was ${longDay(r.appeal_by)}. The health plan accepts a late appeal only for good cause.`
    : byPlan(r) && r.kind === 'appeal' && r.status === 'received' && !r.notice_on ? 'The date on the notice is not on file, so the last day to appeal is not shown. Add it with Edit.' : null;
  return { problem, request: ctx.can('records_request.view') ? await requestFor(ctx, r.id) : null,
    terms: t ? { name, source: sourceOf(t), confirmed: t.confirmed, decides: t.grievances, phone: t.grievance_phone, web: t.grievance_web, address: t.grievance_address } : null };
}
