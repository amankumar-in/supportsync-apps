// Authorization for ECM services (flow phase 5: e_packet, e_req, e_timer, e_d1, e_reply, e_d2, e_rec, e_den).
// One place that says what the request needs before it is sent, records how and when it went, keeps the plan's
// decision clock (5 business days, or 72 hours for an urgent request), records a request for more information and the
// reply, and records the decision. The plan's published figures are the defaults; nothing here contacts the plan.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { notify } from '../messaging/notify.js';
import { addBusinessDays, addCalendarDays, makeCalendar, type BusinessCalendar } from '../workflow/calendar.js';

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const OPEN = ['draft', 'submitted', 'pended'];
/** Published by the plan (CenCal Form A, revised 1-01-25): services may run up to 30 days after engagement without an
 *  authorization, and the request is due no later than five working days before that ends. */
const PRESUMPTIVE_DAYS = 30;
const REQUEST_LEAD_WORKDAYS = 5;

async function calendarFor(agencyId: string): Promise<BusinessCalendar> {
  const holidays = await query<{ date: string }>(`select to_char(date, 'YYYY-MM-DD') as date from o_agency_holiday where agency_id = $1 and deleted_at is null`, [agencyId]).catch(() => []);
  return makeCalendar({ holidays });
}
const subtractBusinessDays = (date: string, days: number, calendar: BusinessCalendar) => addBusinessDays(date, -days, calendar);

async function caseOf(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId);
  const [episode] = await query<RecordRow>(
    `select e.* from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and p.type = 'ecm' and coalesce(e.stage, '') <> 'closed' order by e.created_at desc limit 1`, [ctx.agency.id, memberId]);
  const payer = episode?.payer_id ? (await query<RecordRow>(`select * from o_payer where id = $1 and agency_id = $2`, [episode.payer_id, ctx.agency.id]))[0] ?? null : null;
  const auths = episode ? await query<RecordRow>(`select * from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and (episode_id = $3 or episode_id is null) order by created_at desc`, [ctx.agency.id, memberId, episode.id]) : [];
  return { member, episode: episode ?? null, payer, auths };
}

/** What the request needs before it goes, read from the records. Optional items are shown but never block. */
async function checklist(ctx: Ctx, memberId: string, episode: RecordRow, kind: 'initial' | 'reauthorization') {
  const A = ctx.agency.id;
  const today = now().toISOString().slice(0, 10);
  const [referral] = episode.referral_id ? await query<{ origin: string | null }>(`select origin from o_referral where id = $1 and agency_id = $2`, [episode.referral_id, A]) : [];
  const forms = await query<{ form_kind: string; status: string; form_id: string }>(`select form_kind, status, form_id from o_plan_form where agency_id = $1 and deleted_at is null and (episode_id = $2 or member_id = $3) and status not in ('cancelled', 'superseded')`, [A, episode.id, memberId]);
  const [check] = await query<{ active: boolean | null; run_at: Date }>(`select active, run_at from o_eligibility_check where agency_id = $1 and member_id = $2 and deleted_at is null and run_at is not null order by run_at desc limit 1`, [A, memberId]);
  const sentForm = (kind: string) => forms.some((f) => f.form_kind === kind && ['sent', 'acknowledged'].includes(f.status));
  const finalForm = (kind: string) => forms.some((f) => f.form_kind === kind && ['finalized', 'sent', 'acknowledged'].includes(f.status));
  const formsPath = (kind: string) => `/plan-forms/for?episode=${String(episode.id)}&kind=${kind}`;
  const items: Array<{ key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string } }> = [
    { key: 'engaged', label: 'The member was reached and agreed to take part', done: episode.engagement_status === 'accepted', detail: episode.engagement_status === 'accepted' ? `Recorded ${day(episode.engagement_status_date) ?? ''}`.trim() : 'Engagement status is not “Accepted” yet.', fix: { label: 'Open the case', path: `/o/episode/${String(episode.id)}?edit=1` } },
    { key: 'eligible', label: 'Coverage is active with this plan', done: check?.active === true && now().getTime() - new Date(check.run_at).getTime() <= 30 * 86_400_000, detail: check ? `Last checked ${day(check.run_at)}${check.active === true ? '' : ': not active'}` : 'Never checked.', fix: { label: 'Check eligibility', path: `/eligibility?member=${memberId}` } },
    { key: 'pof', label: 'At least one Population of Focus is recorded', done: Array.isArray(episode.populations) && episode.populations.length > 0, fix: { label: 'Open the case', path: `/o/episode/${String(episode.id)}?edit=1` } },
  ];
  if (kind === 'initial' && referral?.origin !== 'plan_assignment_file') items.push({ key: 'referral_form', label: 'The plan’s ECM referral form was sent (the agency found this member)', done: sentForm('referral'), detail: sentForm('referral') ? undefined : finalForm('referral') ? 'Final, not yet recorded as sent.' : 'Not prepared yet.', fix: { label: 'Open the referral form', path: formsPath('referral,screening') } });
  if (kind === 'initial') items.push({ key: 'exclusion', label: 'Exclusionary screening checklist (Form B)', optional: true, done: finalForm('screening'), detail: 'The plan encourages it with the first request; it is not required.', fix: { label: 'Open Form B', path: formsPath('referral,screening') } });
  if (kind === 'reauthorization') items.push({ key: 'care_plan', label: 'An updated care management plan (Form D) goes with the request', done: finalForm('care_plan'), fix: { label: 'Open the care plan form', path: formsPath('care_plan') } });
  return { items, ready: items.every((i) => i.done || i.optional), today };
}

/** Everything the authorization screen shows for one member's ECM case. */
export async function authorizationPanel(ctx: Ctx, memberId: string) {
  if (!ctx.can('authorization.view')) throw forbidden('Your role cannot see authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode) return { episode: null, payer: null, required: null, current: null, history: [], checklist: null, presumptive: null, canEdit: false };
  const service = auths.filter((a) => String(a.type ?? 'initial') !== 'outreach');
  const approved = service.find((a) => ['approved', 'partial'].includes(String(a.status)));
  const open = service.find((a) => OPEN.includes(String(a.status)));
  const today = now().toISOString().slice(0, 10);
  const calendar = await calendarFor(ctx.agency.id);
  // After the approved period nears its end the next request is a reauthorization.
  const kind: 'initial' | 'reauthorization' = open ? (String(open.type) === 'reauthorization' ? 'reauthorization' : 'initial') : approved ? 'reauthorization' : 'initial';
  const engaged = episode.engagement_status === 'accepted' ? day(episode.engagement_status_date) : null;
  const presumptiveEnd = engaged ? addCalendarDays(engaged, PRESUMPTIVE_DAYS) : null;
  const requestBy = presumptiveEnd ? subtractBusinessDays(presumptiveEnd, REQUEST_LEAD_WORKDAYS, calendar) : null;
  const present = (a: RecordRow) => ({
    id: a.id, number: a.number, type: a.type ?? 'initial', status: a.status, plan_reference: a.plan_reference ?? null, requested_on: day(a.requested_on), expedited: a.expedited === true, decision_due: day(a.decision_due), decision_on: day(a.decision_on),
    start_date: day(a.start_date), end_date: day(a.end_date), units_authorized: a.units_authorized ?? null, units_used: a.units_used ?? null, submitted_via: a.submitted_via ?? null, request_reference: a.request_reference ?? null, denial_reason: a.denial_reason ?? null,
    info_requested: a.info_requested ?? null, info_requested_on: day(a.info_requested_on), info_due: day(a.info_due), info_replied_on: day(a.info_replied_on), info_reply_reference: a.info_reply_reference ?? null, renewal_due: day(a.renewal_due),
    decision_late: String(a.status) === 'submitted' && Boolean(a.decision_due) && day(a.decision_due)! < today, info_late: String(a.status) === 'pended' && Boolean(a.info_due) && !a.info_replied_on && day(a.info_due)! < today,
  });
  return {
    episode: { id: episode.id, number: episode.number, stage: episode.stage }, payer: payer ? { id: payer.id, name: payer.name, portal: payer.provider_portal_url ?? null } : null,
    required: payer ? payer.requires_auth_ecm !== false : null, kind,
    current: open ? present(open) : approved ? present(approved) : null, history: service.map(present),
    // A renewal's checklist shows once the approved period is within 60 days of ending, not a year ahead.
    checklist: (open ? String(open.status) === 'draft' : !approved || !approved.end_date || day(approved.end_date)! <= addCalendarDays(today, 60)) ? await checklist(ctx, memberId, episode, kind) : null,
    presumptive: engaged && !approved ? { engaged_on: engaged, ends_on: presumptiveEnd, request_by: requestBy, late: Boolean(requestBy && requestBy < today && !(open && String(open.status) !== 'draft')), source: 'Published by the plan: up to 30 days of services after engagement without an authorization; the request is due five working days before that ends.' } : null,
    rules: { routine: 'The plan decides a complete routine request in 1 to 5 business days.', urgent: 'The plan decides an urgent request in 72 hours.', renewal: 'Ask for a reauthorization at least 10 days before the current one ends.' },
    canEdit: ctx.can('authorization.edit'), today,
  };
}

export interface SubmitInput { route: string; requestedOn?: string | null; expedited?: boolean; unitsRequested?: number | null; startDate?: string | null; endDate?: string | null; reference?: string | null; overrideReason?: string | null }

/** Records that the request went to the plan, and starts the plan's decision clock. */
export async function submitRequest(ctx: Ctx, memberId: string, input: SubmitInput) {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode || !payer) throw badRequest('The member has no open ECM case with a payer.');
  const service = auths.filter((a) => String(a.type ?? 'initial') !== 'outreach');
  const waiting = service.find((a) => ['submitted', 'pended'].includes(String(a.status)));
  if (waiting) throw conflict(`A request is already with the plan (${String(waiting.number)}). Record the plan’s answer to it first.`);
  const draft = service.find((a) => String(a.status) === 'draft');
  const approved = service.find((a) => ['approved', 'partial'].includes(String(a.status)));
  const kind = draft ? (String(draft.type) === 'reauthorization' ? 'reauthorization' : 'initial') : approved ? 'reauthorization' : 'initial';
  const list = await checklist(ctx, memberId, episode, kind);
  const missing = list.items.filter((i) => !i.done && !i.optional);
  // A person may send it anyway (the plan may hold different facts), but says why, and that is kept.
  if (missing.length && !input.overrideReason?.trim()) throw badRequest(`Not ready to send: ${missing.map((i) => i.label.toLowerCase()).join('; ')}. Complete these, or say why the request is going without them.`);
  const today = now().toISOString().slice(0, 10);
  const requestedOn = input.requestedOn ?? today;
  if (requestedOn > today) throw badRequest('The date sent cannot be in the future.');
  const calendar = await calendarFor(ctx.agency.id);
  const decisionDue = input.expedited ? addCalendarDays(requestedOn, 3) : addBusinessDays(requestedOn, 5, calendar);
  const values = {
    status: 'submitted', requested_on: requestedOn, expedited: input.expedited === true, decision_due: decisionDue, submitted_via: input.route, request_reference: input.reference?.trim() || null,
    units_requested: input.unitsRequested ?? null, ...(input.startDate ? { start_date: input.startDate } : {}), ...(input.endDate ? { end_date: input.endDate } : {}),
    info_requested: null, info_requested_on: null, info_due: null, info_replied_on: null, info_reply_reference: null, decision_overdue_flagged_at: null,
    ...(missing.length ? { notes: [String(draft?.notes ?? '').trim(), `Sent without: ${missing.map((i) => i.label.toLowerCase()).join('; ')}. Reason: ${input.overrideReason!.trim()} (${ctx.user.name}, ${today})`].filter(Boolean).join('\n') } : {}),
  };
  const saved = draft
    ? await updateRecord(ctx, 'authorization', String(draft.id), values, { system: true, reason: 'Authorization request sent to the plan' })
    : await createRecord(ctx, 'authorization', { member_id: memberId, episode_id: episode.id, payer_id: payer.id, program_id: episode.program_id, type: kind, ...values }, { system: true });
  return { authorizationId: saved.id, decisionDue };
}

async function openRequest(ctx: Ctx, authorizationId: string, statuses: string[]) {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const a = await getRecord(ctx, 'authorization', authorizationId);
  if (!statuses.includes(String(a.status))) throw conflict(String(a.status) === 'draft' ? 'This request has not been sent yet.' : 'The plan has already decided this request.');
  return a;
}

/** The plan asked for more before deciding (CenCal's Form F). Its decision clock waits for the reply. */
export async function recordInfoRequest(ctx: Ctx, authorizationId: string, input: { what: string; askedOn?: string | null; dueOn: string }) {
  await openRequest(ctx, authorizationId, ['submitted', 'pended']);
  const today = now().toISOString().slice(0, 10);
  const askedOn = input.askedOn ?? today;
  if (!input.what.trim()) throw badRequest('Say what the plan asked for.');
  if (askedOn > today) throw badRequest('The date the plan asked cannot be in the future.');
  if (input.dueOn < askedOn) throw badRequest('The reply cannot be due before the plan asked.');
  await updateRecord(ctx, 'authorization', authorizationId, { status: 'pended', info_requested: input.what.trim(), info_requested_on: askedOn, info_due: input.dueOn, info_replied_on: null, info_reply_reference: null, decision_due: null }, { system: true, reason: 'The plan asked for more information' });
  return { ok: true };
}

/** The reply went to the plan: the decision clock starts again from that day. */
export async function recordInfoReply(ctx: Ctx, authorizationId: string, input: { repliedOn?: string | null; reference?: string | null }) {
  const a = await openRequest(ctx, authorizationId, ['pended']);
  const today = now().toISOString().slice(0, 10);
  const repliedOn = input.repliedOn ?? today;
  if (repliedOn > today) throw badRequest('The date of the reply cannot be in the future.');
  if (a.info_requested_on && repliedOn < day(a.info_requested_on)!) throw badRequest('The reply cannot be before the plan asked.');
  const calendar = await calendarFor(ctx.agency.id);
  const due = a.expedited === true ? addCalendarDays(repliedOn, 3) : addBusinessDays(repliedOn, 5, calendar);
  await updateRecord(ctx, 'authorization', authorizationId, { status: 'submitted', info_replied_on: repliedOn, info_reply_reference: input.reference?.trim() || null, decision_due: due, decision_overdue_flagged_at: null }, { system: true, reason: 'Reply sent to the plan' });
  return { decisionDue: due };
}

export interface DecisionInput { decision: 'approved' | 'partial' | 'denied'; decisionOn?: string | null; planReference?: string | null; startDate?: string | null; endDate?: string | null; unitsAuthorized?: number | null; reason?: string | null }

/** Records the plan's decision from the plan's own notice. An approval needs the plan's number and the period. */
export async function recordDecision(ctx: Ctx, authorizationId: string, input: DecisionInput) {
  const a = await openRequest(ctx, authorizationId, ['submitted', 'pended']);
  const today = now().toISOString().slice(0, 10);
  const decisionOn = input.decisionOn ?? today;
  if (decisionOn > today) throw badRequest('The decision date cannot be in the future.');
  if (a.requested_on && decisionOn < day(a.requested_on)!) throw badRequest('The decision cannot be dated before the request was sent.');
  if (input.decision === 'denied') {
    if (!input.reason?.trim()) throw badRequest('Record the reason the plan gave for the denial.');
    await updateRecord(ctx, 'authorization', authorizationId, { status: 'denied', decision_on: decisionOn, denial_reason: input.reason.trim(), decision_due: null }, { system: true, reason: 'The plan denied the request' });
    // The plan sends the member its own notice. Care records are kept, and a person decides what happens next.
    const owner = String((a.episode_id ? (await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where id = $1`, [a.episode_id]))[0]?.care_manager_id : null) ?? ctx.user.id);
    await createRecord(ctx, 'task', { subject: 'Authorization denied: decide the next step with the member', description: `The plan denied the ECM authorization request (${input.reason.trim()}). The plan sends the member its own notice with appeal rights. Decide with your supervisor: send a new request with what was missing, support the member’s appeal, or start closing. Keep every care record.`, assignee_id: owner, member_id: a.member_id, episode_id: a.episode_id ?? null, due_date: addCalendarDays(today, 2), priority: 'high', status: 'open' }, { system: true });
    return { ok: true };
  }
  if (!input.planReference?.trim()) throw badRequest('Enter the plan’s authorization number from its notice.');
  if (!input.startDate || !input.endDate) throw badRequest('Enter the period the plan approved.');
  if (input.endDate < input.startDate) throw badRequest('The approved period cannot end before it starts.');
  if (input.decision === 'partial' && !input.reason?.trim()) throw badRequest('Say what the plan did not approve.');
  await updateRecord(ctx, 'authorization', authorizationId, {
    status: input.decision, decision_on: decisionOn, plan_reference: input.planReference.trim().toUpperCase(), start_date: input.startDate, end_date: input.endDate, units_authorized: input.unitsAuthorized ?? null, decision_due: null,
    denial_reason: input.decision === 'partial' ? input.reason!.trim() : null, renewal_due: addCalendarDays(input.endDate, -10),
  }, { system: true, reason: 'Approval recorded from the plan’s notice' });
  return { ok: true };
}

/** Tells the case's care manager, once, about each request the plan has not decided by its due date, and each
 *  request for more information that is past its reply date. Run daily. */
export async function flagLateDecisions(): Promise<number> {
  const today = now().toISOString().slice(0, 10);
  const late = await query<{ id: string; agency_id: string; number: string; status: string; owner: string | null }>(
    `select a.id, a.agency_id, a.number, a.status, coalesce(e.care_manager_id, a.owner_id) as owner from o_authorization a left join o_episode e on e.id = a.episode_id
      where a.deleted_at is null and a.decision_overdue_flagged_at is null
        and ((a.status = 'submitted' and a.decision_due < $1::date) or (a.status = 'pended' and a.info_replied_on is null and a.info_due < $1::date))`, [today]);
  for (const a of late) {
    if (a.owner) await notify(a.agency_id, a.owner, a.status === 'submitted'
      ? { event: 'authorization.decision_late', kind: 'warning', title: `The plan’s decision on ${a.number} is overdue`, body: 'Check the plan’s portal and record the decision, or call the plan.', link: `/o/authorization/${a.id}` }
      : { event: 'authorization.reply_late', kind: 'warning', title: `A reply to the plan on ${a.number} is overdue`, body: 'The plan asked for more information and the reply date has passed.', link: `/o/authorization/${a.id}` });
    await query(`update o_authorization set decision_overdue_flagged_at = $2 where id = $1`, [a.id, now()]);
  }
  return late.length;
}
