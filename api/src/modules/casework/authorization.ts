// Authorization for ECM services (flow phase 5: e_packet, e_req, e_timer, e_d1, e_reply, e_d2, e_rec, e_den).
// One place that says what the request needs before it is sent, records how and when it went, keeps the plan's
// decision clock (5 business days, or 72 hours for an urgent request), records a request for more information and the
// reply, and records the decision. The plan's published figures are the defaults; nothing here contacts the plan.
import { usDays } from '../../lib/words.js';
import { answersForSql, finishedSql, currentSql } from '../eligibility/latest.js';
import { holdersOf } from '../../platform/by-role.js';
import { taskLines } from '../../platform/task-lines.js';
import { publish } from '../developer/events.js';
import { rulesOf, ruleStates, type Tick } from './renewal-rules.js';
import { hasAgreed } from './engagement.js';
import { isEcmSql } from './program-rules.js';
import { fieldError } from '../../platform/actions.js';
import { agencyDay, agencyToday } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, needs } from '../../lib/errors.js';
import { createRecord, getRecord, registerPresenter, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { todayOf } from '../clinical/common.js';
import { notify } from '../messaging/notify.js';
import { addBusinessDays, addCalendarDays, type BusinessCalendar } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { assertPlanMayKnow } from '../compliance/limits.js';

/** Kinds that are no decision of the plan on the service itself. */
const OUTSIDE = ['outreach', 'presumptive'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const OPEN = ['draft', 'submitted', 'pended'];
/** Published by the plan (CenCal Form A, revised 1-01-25): services may run up to 30 days after engagement without an
 *  authorization, and the request is due no later than five working days before that ends. */
const PRESUMPTIVE_DAYS = 30;
const REQUEST_LEAD_WORKDAYS = 5;

const calendarFor = async (agencyId: string): Promise<BusinessCalendar> => (await agencySetup(agencyId)).calendar;
const subtractBusinessDays = (date: string, days: number, calendar: BusinessCalendar) => addBusinessDays(date, -days, calendar);

async function caseOf(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId);
  const [episode] = await query<RecordRow>(
    `select e.* from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and ${isEcmSql('p')} and coalesce(e.stage, '') <> 'closed' order by e.created_at desc limit 1`, [ctx.agency.id, memberId]);
  const payer = episode?.payer_id ? (await query<RecordRow>(`select * from o_payer where id = $1 and agency_id = $2`, [episode.payer_id, ctx.agency.id]))[0] ?? null : null;
  const auths = episode ? await query<RecordRow>(`select * from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and (episode_id = $3 or episode_id is null) order by created_at desc`, [ctx.agency.id, memberId, episode.id]) : [];
  return { member, episode: episode ?? null, payer, auths };
}

/** What the request needs before it goes, read from the records. Optional items are shown but never block. */
async function checklist(ctx: Ctx, memberId: string, episode: RecordRow, kind: 'initial' | 'reauthorization') {
  const A = ctx.agency.id;
  const today = todayOf(ctx);
  const [referral] = episode.referral_id ? await query<{ origin: string | null }>(`select origin from o_referral where id = $1 and agency_id = $2`, [episode.referral_id, A]) : [];
  const forms = await query<{ form_kind: string; status: string; form_id: string }>(`select form_kind, status, form_id from o_plan_form where agency_id = $1 and deleted_at is null and (episode_id = $2 or member_id = $3) and status not in ('cancelled', 'superseded', 'rejected')`, [A, episode.id, memberId]);
  const [check] = await query<{ active: boolean | null; run_at: Date }>(`select active, run_at from o_eligibility_check c where agency_id = $1 and member_id = $2 and ${finishedSql('c')} and ${answersForSql('c', '$3::uuid')} order by ${currentSql('c')} limit 1`, [A, memberId, episode.payer_id ?? null]);
  const sentForm = (kind: string) => forms.some((f) => f.form_kind === kind && ['sent', 'acknowledged'].includes(f.status));
  const finalForm = (kind: string) => forms.some((f) => f.form_kind === kind && ['finalized', 'sent', 'acknowledged'].includes(f.status));
  const formsPath = (kind: string) => `/plan-forms/for?episode=${String(episode.id)}&kind=${kind}`;
  const items: Array<{ key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string }; state?: 'ready' | 'missing' | 'out_of_date' | 'to_confirm'; tickable?: boolean }> = [
    { key: 'engaged', label: 'The member was reached and agreed to take part', done: hasAgreed(episode), detail: hasAgreed(episode) ? usDays(`Recorded ${day(episode.engagement_status_date) ?? ''}`.trim()) : 'Engagement status is not “Accepted” yet.', fix: { label: 'Open the case', path: `/o/episode/${String(episode.id)}?edit=1` } },
    { key: 'eligible', label: 'Coverage is active with this plan', done: check?.active === true && now().getTime() - new Date(check.run_at).getTime() <= 30 * 86_400_000, detail: check ? `Last checked ${usDays(agencyDay(ctx, check.run_at) ?? '')}${check.active === true ? '' : ': not active'}` : 'Never checked.', fix: { label: 'Check eligibility', path: `/eligibility?member=${memberId}` } },
    { key: 'pof', label: 'A qualified reviewer confirmed at least one Population of Focus', done: Array.isArray(episode.populations_confirmed) && episode.populations_confirmed.length > 0, fix: { label: 'Open the case', path: `/o/episode/${String(episode.id)}?edit=1` } },
  ];
  if (kind === 'initial' && referral?.origin !== 'plan_assignment_file') items.push({ key: 'referral_form', label: 'The plan’s ECM referral form was sent (the agency found this member)', done: sentForm('referral'), detail: sentForm('referral') ? undefined : finalForm('referral') ? 'Final, not yet recorded as sent.' : 'Not prepared yet.', fix: { label: 'Open the referral form', path: formsPath('referral,screening') } });
  if (kind === 'initial') items.push({ key: 'exclusion', label: 'Exclusionary screening checklist (Form B)', optional: true, done: finalForm('screening'), detail: 'The plan encourages it with the first request; it is not required.', fix: { label: 'Open Form B', path: formsPath('referral,screening') } });
  if (kind === 'reauthorization') {
    // What a renewal adds. The period being renewed is the latest approved one; anything dated before it began is out of date.
    const [current] = await query<{ start_date: string | null; end_date: string | null }>(
      `select to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial') and coalesce(type, 'initial') <> 'outreach' order by end_date desc nulls last limit 1`, [A, memberId]);
    const since = current?.start_date ?? null;
    const [plan] = await query<{ id: string; number: string; reviewed: string | null; participated: boolean | null }>(
      `select id, number, to_char(greatest(last_reviewed_on, agency_day(agency_id, approved_at), participation_date), 'YYYY-MM-DD') as reviewed, member_participated as participated from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('active', 'approved') order by version desc limit 1`, [A, episode.id]);
    const planFresh = Boolean(plan?.reviewed && (!since || plan.reviewed >= since));
    items.push({ key: 'plan_reviewed', label: 'The care plan was reviewed with the member during this authorization', done: planFresh, state: planFresh ? 'ready' : plan ? 'out_of_date' : 'missing',
      detail: plan ? (plan.reviewed ? `Last reviewed ${plan.reviewed}${planFresh ? '' : `, before this authorization began (${since}).`}` : 'No review is recorded.') : 'There is no approved care plan on this case.', fix: plan ? { label: `Open care plan ${plan.number}`, path: `/care-plans/${plan.id}` } : { label: 'Open the case', path: `/o/episode/${String(episode.id)}` } });
    const finals = await query<{ id: string; at: string | null }>(
      `select id, to_char(agency_day(agency_id, coalesce(finalized_at, updated_at)), 'YYYY-MM-DD') as at from o_plan_form where agency_id = $1 and deleted_at is null and (episode_id = $2 or member_id = $3) and form_kind = 'care_plan' and status in ('finalized', 'sent', 'acknowledged') order by coalesce(finalized_at, updated_at) desc limit 1`, [A, episode.id, memberId]);
    const formFresh = Boolean(finals[0]?.at && (!since || finals[0].at >= since));
    items.push({ key: 'care_plan', label: 'An updated care management plan (Form D) goes with the request', done: formFresh, state: formFresh ? 'ready' : finals[0] ? 'out_of_date' : 'missing',
      detail: finals[0] ? (formFresh ? `Final ${finals[0].at}.` : `The final Form D is dated ${finals[0].at}, before this authorization began (${since}). Start a new version.`) : forms.some((f) => f.form_kind === 'care_plan' && f.status === 'draft') ? 'A draft is started and not final yet.' : 'Not prepared yet.', fix: { label: 'Open the care plan form', path: formsPath('care_plan') } });
    const [draft] = await query<{ continue_decision: string | null; continue_decided_on: string | null }>(
      `select continue_decision, to_char(continue_decided_on, 'YYYY-MM-DD') as continue_decided_on from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and type = 'reauthorization' and status = 'draft' order by created_at desc limit 1`, [A, memberId]);
    items.push({ key: 'still_needs', label: 'Someone recorded that the member still needs the service', done: draft?.continue_decision === 'continue', state: draft?.continue_decision === 'continue' ? 'ready' : 'missing',
      detail: draft?.continue_decision === 'continue' ? usDays(`Recorded ${draft.continue_decided_on ?? ''}`.trim()) : 'Look at goal progress below and record the decision.' });
    // Anything else the plan wants is shown as not confirmed until the plan's written answer is on the payer record. It never blocks.
    const [extra] = await query<{ items: string | null; ref: string | null }>(`select renewal_items as items, renewal_items_confirmed_ref as ref from o_payer where agency_id = $1 and id = $2`, [A, episode.payer_id ?? null]);
    for (const [index, line] of String(extra?.items ?? '').split('\n').map((l) => l.trim()).filter(Boolean).entries()) {
      items.push({ key: `extra_${index}`, label: line, done: false, optional: true, state: extra?.ref ? 'missing' : 'to_confirm', detail: extra?.ref ? `The plan confirmed this list: ${extra.ref}. Attach it to the request.` : 'Confirm with the plan: it hasn’t said in writing that a renewal needs this.', fix: { label: 'Open the payer', path: `/o/payer/${String(episode.payer_id)}` } });
    }
    if (!String(extra?.items ?? '').trim() && !extra?.ref) items.push({ key: 'extra_unknown', label: 'Anything else the plan wants with a renewal', done: false, optional: true, state: 'to_confirm', detail: 'To confirm with the plan. Only the care management plan is published as required; record the plan’s answer on the payer.', fix: { label: 'Open the payer', path: `/o/payer/${String(episode.payer_id)}` } });
  }
  if (kind === 'reauthorization') {
    const [own] = await query<{ ticks: Record<string, Tick> | null }>(`select packet_ticks as ticks from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and type = 'reauthorization' and status = 'draft' order by created_at desc limit 1`, [A, memberId]);
    items.push(...ruleStates(await rulesOf(A, (episode.payer_id as string | null) ?? null), own?.ticks ?? {}, today));
  }
  for (const item of items) if (!item.state) item.state = item.done ? 'ready' : 'missing';
  return { items, ready: items.every((i) => i.done || i.optional), today };
}

/** Everything the authorization screen shows for one member's ECM case. */
export async function authorizationPanel(ctx: Ctx, memberId: string) {
  if (!ctx.can('authorization.view')) throw forbidden('Your role cannot see authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode) return { episode: null, payer: null, required: null, current: null, history: [], checklist: null, presumptive: null, canEdit: false };
  // A streamlined period is not the plan's decision: it is shown on its own.
  const service = auths.filter((a) => !OUTSIDE.includes(String(a.type ?? 'initial')));
  const today = todayOf(ctx);
  // The approved period shown is the one that covers today; when none does, the one that ends last. Whether a renewal is
  // due is judged from the period that ends last, so a renewal already approved is not asked for again.
  const approvedAll = service.filter((a) => ['approved', 'partial'].includes(String(a.status))).sort((x, y) => String(day(y.end_date) ?? '9999').localeCompare(String(day(x.end_date) ?? '9999')));
  const latest = approvedAll[0];
  const approved = approvedAll.find((a) => (!a.start_date || day(a.start_date)! <= today) && (!a.end_date || day(a.end_date)! >= today)) ?? latest;
  const open = service.find((a) => OPEN.includes(String(a.status)));
  const calendar = await calendarFor(ctx.agency.id);
  // After the approved period nears its end the next request is a reauthorization.
  const kind: 'initial' | 'reauthorization' = open ? (String(open.type) === 'reauthorization' ? 'reauthorization' : 'initial') : approved ? 'reauthorization' : 'initial';
  const engaged = hasAgreed(episode) ? day(episode.engagement_status_date) : null;
  const presumptiveEnd = engaged ? addCalendarDays(engaged, PRESUMPTIVE_DAYS) : null;
  // One piece of work has one last day: that of its open task, and never later than the plan's own day. The other day stands beside it when it is another one.
  const planBy = presumptiveEnd ? subtractBusinessDays(presumptiveEnd, REQUEST_LEAD_WORKDAYS, calendar) : null;
  const taskBy = planBy ? await (await import('../tasks/same-work.js')).dayOfWork(ctx, 'authorization_request', String(episode.id)) : null; const requestBy = taskBy && planBy && taskBy > planBy ? planBy : taskBy ?? planBy;
  const present = (a: RecordRow) => ({
    id: a.id, number: a.number, type: a.type ?? 'initial', status: a.status, plan_reference: a.plan_reference ?? null, requested_on: day(a.requested_on), expedited: a.expedited === true, decision_due: day(a.decision_due), decision_on: day(a.decision_on),
    start_date: day(a.start_date), end_date: day(a.end_date), units_authorized: a.units_authorized ?? null, units_used: a.units_used ?? null, submitted_via: a.submitted_via ?? null, request_reference: a.request_reference ?? null, denial_reason: a.denial_reason ?? null,
    info_requested: a.info_requested ?? null, info_requested_on: day(a.info_requested_on), info_due: day(a.info_due), info_replied_on: day(a.info_replied_on), info_reply_reference: a.info_reply_reference ?? null, renewal_due: day(a.renewal_due),
    decision_late: String(a.status) === 'submitted' && Boolean(a.decision_due) && day(a.decision_due)! < today, info_late: String(a.status) === 'pended' && Boolean(a.info_due) && !a.info_replied_on && day(a.info_due)! < today,
  });
  return {
    episode: { id: episode.id, number: episode.number, stage: episode.stage }, payer: payer ? { id: payer.id, name: payer.name, portal: payer.provider_portal_url ?? null, route: await (await import('../planforms/hand.js')).requestRoute(ctx.agency.id, String(payer.id)), portal_people: [...new Set(await portalPeople(ctx.agency.id, String(payer.id)))] } : null,
    // The plan's form for this request was already sent by hand: its date, method and number are offered, so that nobody types them twice.
    sent_form: payer && !(open && ['submitted', 'pended'].includes(String(open.status))) ? await (await import('../planforms/hand.js')).sentRequestForm(ctx.agency.id, String(episode.id)) : null,
    required: payer ? payer.requires_auth_ecm !== false : null, kind,
    streamlined: auths.filter((a) => String(a.type) === 'presumptive' && String(a.status) === 'approved').map((a) => ({ id: a.id, number: a.number, end_date: day(a.end_date) }))[0] ?? null,
    // A renewal that is still a draft does not hide the approved period it renews.
    current: open && (String(open.status) !== 'draft' || !approved) ? present(open) : approved ? present(approved) : null, history: service.map(present),
    // A renewal's checklist shows once the approved period is within 60 days of ending, not a year ahead.
    checklist: (open ? String(open.status) === 'draft' : !latest || !latest.end_date || day(latest.end_date)! <= addCalendarDays(today, 60)) ? await checklist(ctx, memberId, episode, kind) : null,
    presumptive: engaged && !approved ? { engaged_on: engaged, ends_on: presumptiveEnd, request_by: requestBy, plan_by: planBy !== requestBy ? planBy : null, task_by: taskBy && taskBy !== requestBy ? taskBy : null, requested: Boolean(open && String(open.status) !== 'draft'), late: Boolean(requestBy && requestBy < today && !(open && String(open.status) !== 'draft')), source: 'Published by the plan: up to 30 days of services after engagement without an authorization; the request is due five working days before that ends.' } : null,
    rules: { routine: 'The plan decides a complete routine request in 1 to 5 business days.', urgent: 'The plan decides an urgent request in 72 hours.', renewal: `Ask for a reauthorization at least ${payer?.renewal_lead_days ?? 10} days before the current one ends.${payer?.renewal_items_confirmed_ref ? '' : ' Not confirmed by the plan.'}`,
      // Hints only: the dates and units saved are the ones on the plan's decision (ELIG-166, ELIG-183, ELIG-241).
      expected: `Expected period: ${kind === 'initial' ? '12 months for a first authorization' : '6 months for a reauthorization'} (state policy).`,
      public_guide: `From the plan's public guide, not confirmed by contract: ${kind === 'initial' ? 'ask for at least 144 units for each code; outreach within six weeks and up to 10 units need no outreach authorization' : 'ask for at least 144 units for each code'}.` },
    canEdit: ctx.can('authorization.edit'), today,
    renewal: await renewalState(ctx, memberId, episode, service, approved ?? null, open ?? null, today),
  };
}

/** What a renewal shows beyond the request itself: goal progress for the "still needed?" question, the packet's review, and a lapse. */
async function renewalState(ctx: Ctx, memberId: string, episode: RecordRow, service: RecordRow[], approved: RecordRow | null, open: RecordRow | null, today: string) {
  const draft = service.find((a) => String(a.type) === 'reauthorization' && String(a.status) === 'draft') ?? null;
  const latestEnd = service.filter((a) => ['approved', 'partial'].includes(String(a.status)) && a.end_date).map((a) => day(a.end_date)!).sort().pop() ?? null;
  const settings = alertSettings(ctx);
  const due = Boolean(latestEnd && latestEnd <= addCalendarDays(today, settings.days[0] ?? 30));
  if (!approved && !draft) return null;
  const goals = await query<{ id: string; goal: string; status: string; progress_pct: number | null; target_date: string | null }>(
    `select g.id, g.goal, g.status, g.progress_pct::float as progress_pct, to_char(g.target_date, 'YYYY-MM-DD') as target_date from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id
      where g.agency_id = $1 and g.deleted_at is null and p.episode_id = $2 and p.deleted_at is null and p.status in ('active', 'approved') order by g.position nulls last, g.created_at`, [ctx.agency.id, episode.id]);
  const lapsed = Boolean(latestEnd && latestEnd < today);
  const [after] = lapsed ? await query<{ notes: number; held: number }>(
    `select (select count(*)::int from o_note where agency_id = $1 and deleted_at is null and member_id = $2 and service_date > $3::date and coalesce(status, 'draft') not in ('draft', 'superseded', 'entered_in_error', 'closed_unsigned')) as notes,
            (select count(*)::int from o_service_line where agency_id = $1 and deleted_at is null and member_id = $2 and service_date > $3::date and status = 'held') as held`, [ctx.agency.id, memberId, latestEnd]) : [];
  return {
    due, ends_on: latestEnd, alert_days: settings.days, unit_percent: Number(((ctx.agency.settings as { casework?: { authorizationUnitPercent?: unknown } } | null)?.casework?.authorizationUnitPercent) ?? 80), draft_id: draft?.id ?? null,
    continue: draft?.continue_decision ? { decision: draft.continue_decision, on: day(draft.continue_decided_on), note: draft.continue_note ?? null } : null,
    review: draft ? { status: draft.packet_review_status ?? null, comment: draft.packet_review_comment ?? null, reviewed_at: draft.packet_reviewed_at ?? null, yours: draft.packet_review_requested_by === ctx.user.id } : null,
    canReview: ctx.can('notes.cosign'),
    goals: { total: goals.length, met: goals.filter((g) => g.status === 'met').length, list: goals.slice(0, 20) },
    lapse: lapsed ? { since: latestEnd, with_plan: Boolean(open && ['submitted', 'pended'].includes(String(open.status))), notes_after: after?.notes ?? 0, charges_held: after?.held ?? 0 } : null,
  };
}

/** Days before the end date at which people are told. These are the agency's own settings, not a plan or state deadline. */
function alertSettings(ctx: Ctx): { days: number[] } {
  const raw = ((ctx.agency.settings as { casework?: { authorizationAlertDays?: unknown } } | null)?.casework?.authorizationAlertDays);
  const days = Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 180) : [];
  return { days: (days.length ? days : [30, 14, 7]).sort((a, b) => b - a) };
}

async function renewalDraft(ctx: Ctx, memberId: string): Promise<{ draft: RecordRow; episode: RecordRow }> {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode || !payer) throw badRequest('The member has no open ECM case with a payer.');
  const service = auths.filter((a) => !OUTSIDE.includes(String(a.type ?? 'initial')));
  const existing = service.find((a) => String(a.type) === 'reauthorization' && String(a.status) === 'draft');
  if (existing) return { draft: existing, episode };
  if (service.some((a) => ['submitted', 'pended'].includes(String(a.status)))) throw conflict('A request is already with the plan. Record the plan’s answer to it first.');
  const current = service.filter((a) => ['approved', 'partial'].includes(String(a.status)) && a.end_date).sort((a, b) => day(b.end_date)!.localeCompare(day(a.end_date)!))[0];
  if (!current) throw badRequest('There is no approved authorization to renew. Send a first request instead.');
  // The next period starts the day after the current one ends. Its length is the plan's to decide; the dates are entered when the request goes.
  const draft = await createRecord(ctx, 'authorization', { member_id: memberId, episode_id: episode.id, payer_id: payer.id, program_id: episode.program_id, type: 'reauthorization', status: 'draft', start_date: addCalendarDays(day(current.end_date)!, 1), renews_id: current.id, notes: `Renews ${String(current.number)}${current.plan_reference ? ` (${String(current.plan_reference)})` : ''}.` }, { system: true });
  return { draft, episode };
}

/** Starts the renewal: one draft request that the checklist, the decision and the review hang on. */
export async function startRenewal(ctx: Ctx, memberId: string) {
  const { draft } = await renewalDraft(ctx, memberId);
  return { authorizationId: draft.id };
}

/**
 * Renewal is also the moment to ask whether the member still needs the service. A person answers, with a reason.
 * "Continue" lets the packet go for review. "Ready to step down" stops the renewal and makes a task to start closing;
 * the plan is told through the closing steps, never from here.
 */
export async function decideContinue(ctx: Ctx, memberId: string, input: { decision: 'continue' | 'step_down'; note: string }) {
  const { draft, episode } = await renewalDraft(ctx, memberId);
  if (input.note.trim().length < 10) throw fieldError('note', 'Enter the reason in a sentence: what the goals and the member’s situation show.');
  const today = todayOf(ctx);
  if (draft.packet_review_status === 'pending') throw conflict('The packet is with the reviewer. Ask them to return it before changing this.');
  await updateRecord(ctx, 'authorization', String(draft.id), { continue_decision: input.decision, continue_decided_by: ctx.user.id, continue_decided_on: today, continue_note: input.note.trim(), packet_review_status: null }, { system: true, reason: input.decision === 'continue' ? 'Recorded: the member still needs the service' : 'Recorded: the member is ready to step down' });
  if (input.decision === 'step_down') {
    await updateRecord(ctx, 'authorization', String(draft.id), { status: 'cancelled' }, { system: true, reason: 'Renewal not sent: the member is ready to step down' });
    // The graduation review opens with where it came from, so that nobody types it again.
    await (await import('./closing.js')).startReview(ctx, String(episode.id), `Renewal ${String(draft.number)}: ${input.note.trim()}`);
    const task = await createRecord(ctx, 'task', { subject: 'Finish the graduation review: the member is ready to step down from ECM', description_rich: taskLines([['Recorded at renewal', input.note.trim()], 'Notify the plan with its discontinuation form. The current authorization doesn’t change.']), assignee_id: String(episode.care_manager_id ?? ctx.user.id), member_id: memberId, episode_id: episode.id, type: 'follow_up', priority: 'normal', due_date: today, status: 'open', source: 'Authorization', source_key: `step-down:${String(draft.id)}` }, { system: true });
    return { decision: 'step_down', taskId: task.id };
  }
  return { decision: 'continue', taskId: null };
}

/** Sends the renewal packet to a supervisor. The checklist must be complete and the "still needed" decision recorded. */
export async function requestPacketReview(ctx: Ctx, memberId: string, reviewerId?: string | null) {
  const { draft, episode } = await renewalDraft(ctx, memberId);
  if (draft.packet_review_status === 'pending') throw conflict('The packet is already waiting for its reviewer.');
  const list = await checklist(ctx, memberId, episode, 'reauthorization');
  const missing = list.items.filter((i) => !i.done && !i.optional);
  if (missing.length) throw badRequest(`The packet is not ready for review: ${missing.map((i) => inText(i.label)).join('; ')}.`);
  const { openReview } = await import('../clinical/common.js');
  const member = await getRecord(ctx, 'member', memberId);
  await openReview(ctx, { type: 'reauthorization', object: 'authorization', record_id: String(draft.id), summary: `Renewal packet ${String(draft.number)} for ${String(member._name ?? '')}`.trim(), member_id: memberId, episode_id: String(episode.id), reviewer_id: reviewerId });
  await updateRecord(ctx, 'authorization', String(draft.id), { packet_review_status: 'pending', packet_review_requested_by: ctx.user.id, packet_reviewed_by: null, packet_reviewed_at: null, packet_review_comment: null }, { system: true, reason: 'Renewal packet sent for review' });
  return { ok: true };
}

/** Sends a ready packet to the member's supervisor by itself. Says whether it did. */
export async function reviewWhenReady(ctx: Ctx, memberId: string): Promise<boolean> {
  const { draft, episode } = await renewalDraft(ctx, memberId);
  if (draft.packet_review_status) return false;
  if ((await checklist(ctx, memberId, episode, 'reauthorization')).items.some((i) => !i.done && !i.optional)) return false;
  const { supervisorOf } = await import('../clinical/common.js'); const reviewer = await supervisorOf(ctx, ctx.user.id, String(episode.id));
  if (!reviewer || reviewer === ctx.user.id) return false;
  await requestPacketReview(ctx, memberId, reviewer); return true;
}
/** The supervisor's decision on a renewal packet. Approving sends nothing to the plan. */
export async function decidePacketReview(ctx: Ctx, authorizationId: string, decision: 'approved' | 'returned', comment?: string | null) {
  if (!ctx.can('notes.cosign')) throw forbidden('Your role cannot review a renewal packet.');
  const a = await getRecord(ctx, 'authorization', authorizationId);
  if (a.packet_review_status !== 'pending') throw badRequest('This packet is not waiting for review.');
  if (a.packet_review_requested_by === ctx.user.id) throw forbidden('You cannot review your own work.');
  if (decision === 'approved') await (await import('../workforce/supervision.js')).assertSupervises(ctx, a.packet_review_requested_by as string | null);
  if (decision === 'returned' && !(comment ?? '').trim()) throw fieldError('comment', 'Enter what needs to change.');
  await updateRecord(ctx, 'authorization', authorizationId, { packet_review_status: decision, packet_reviewed_by: ctx.user.id, packet_reviewed_at: now().toISOString(), packet_review_comment: comment ?? null }, { system: true, reason: decision === 'approved' ? 'Renewal packet approved' : 'Renewal packet returned for changes' });
  const { closeReview, createTask } = await import('../clinical/common.js');
  await closeReview(ctx, 'authorization', authorizationId, 'reauthorization', decision, comment);
  if (decision === 'returned') await createTask(ctx, { subject: 'Change the renewal packet and send it for approval again', description: comment ?? null, assignee_id: String(a.packet_review_requested_by ?? a.created_by), member_id: String(a.member_id), episode_id: (a.episode_id as string | null) ?? null, type: 'review', priority: 'high', due_date: agencyToday(ctx), source: 'Review', source_key: `renewal-returned:${authorizationId}` });
  return { ok: true };
}

/** A label inside a sentence: its first letter small, ECM and DHCS as they are. */
const inText = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1);
export interface SubmitInput { /** HH:mm on the agency's clock (ELIG-181). */ requestedTime?: string | null; /** The plan's form, worked by hand, that carried this request. */ planFormId?: string | null; proofDocumentId?: string | null; /** Who put it into the plan's portal, by name (PROG-095). */ portalUser?: string | null; route: string; requestedOn?: string | null; expedited?: boolean; unitsRequested?: number | null; startDate?: string | null; endDate?: string | null; reference?: string | null; overrideReason?: string | null }

/** Staff send it themselves, so what was sent has proof: a number, who took the call, or a file. The plan's own form brings its proof with it. */
export function requireProof(i: { planFormId?: string | null; reference?: string | null; proofDocumentId?: string | null }): void { if (!i.planFormId && !i.reference?.trim() && !i.proofDocumentId) throw fieldError('reference', 'Proof is required: a confirmation number, who took the call, or a file such as the fax report.'); }
async function proofOf(ctx: Ctx, memberId: string, id: string): Promise<string> { const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, id, { viaRecord: true }); const [linked] = await query(`select 1 from doc_link where document_id = $1 and object = 'member' and record_id = $2`, [id, memberId]); if (!linked) throw badRequest('Upload the file on this member.'); return id; }

/** The people who use the plan's portal, as its route names them. */
const portalPeople = async (agencyId: string, payerId: string): Promise<string[]> => (await query<{ users: unknown }>(`select portal_users as users from o_billing_route where agency_id = $1 and payer_id = $2 and deleted_at is null and route_type = 'portal' and transaction in ('authorization', 'plan_forms') and status = 'approved' order by (transaction = 'authorization') desc`, [agencyId, payerId])).flatMap((r) => (Array.isArray(r.users) ? r.users.map(String) : []));
async function portalPerson(ctx: Ctx, payerId: string, input: SubmitInput): Promise<string> {
  const people = [...new Set(await portalPeople(ctx.agency.id, payerId))]; const named = input.portalUser?.trim() || (people.length && !people.includes(ctx.user.name) ? null : ctx.user.name);
  if (!named) throw fieldError('portalUser', 'Submitted by is required.'); if (people.length && !people.includes(named)) throw fieldError('portalUser', 'Choose a person who has an account on the plan’s portal.'); return named;
}
/** Records that the request went to the plan, and starts the plan's decision clock. */
export async function submitRequest(ctx: Ctx, memberId: string, input: SubmitInput) {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode || !payer) throw badRequest('The member has no open ECM case with a payer.');
  await assertPlanMayKnow(ctx, memberId, String(payer.id));
  const service = auths.filter((a) => !OUTSIDE.includes(String(a.type ?? 'initial')));
  const waiting = service.find((a) => ['submitted', 'pended'].includes(String(a.status)));
  if (waiting) throw conflict(`A request is already with the plan (${String(waiting.number)}). Record the plan’s answer to it first.`);
  const draft = service.find((a) => String(a.status) === 'draft');
  const approved = service.find((a) => ['approved', 'partial'].includes(String(a.status)));
  const kind = draft ? (String(draft.type) === 'reauthorization' ? 'reauthorization' : 'initial') : approved ? 'reauthorization' : 'initial';
  const list = await checklist(ctx, memberId, episode, kind);
  const missing = list.items.filter((i) => !i.done && !i.optional);
  // A renewal goes only after a supervisor approved the packet. Changing the packet after approval is a new review.
  if (kind === 'reauthorization' && draft?.packet_review_status !== 'approved') throw badRequest(draft?.packet_review_status === 'pending' ? 'The packet is waiting for its reviewer.' : draft?.packet_review_status === 'returned' ? 'The reviewer returned the packet. Make the changes and send it for review again.' : 'Send the packet to a supervisor for review before it goes to the plan.');
  // A person may send it anyway (the plan may hold different facts), but says why, and that is kept.
  if (missing.length && !input.overrideReason?.trim()) throw badRequest(`Not ready to send: ${missing.map((i) => inText(i.label)).join('; ')}. Complete these, or explain why you’re sending without them.`);
  const today = todayOf(ctx);
  const requestedOn = input.requestedOn ?? today;
  if (requestedOn > today) throw fieldError('requestedOn', 'The date sent cannot be in the future.');
  const calendar = await calendarFor(ctx.agency.id);
  const decisionDue = input.expedited ? addCalendarDays(requestedOn, 3) : addBusinessDays(requestedOn, 5, calendar);
  const by = input.route === 'portal' ? await portalPerson(ctx, String(payer.id), input) : null;
  const values = {
    ...sentValues({ on: requestedOn, via: input.route, due: decisionDue }), submitted_by_name: by, requested_time: input.requestedTime ?? null, expedited: input.expedited === true, request_reference: input.reference?.trim() || null, request_proof_id: input.proofDocumentId ? await proofOf(ctx, memberId, input.proofDocumentId) : null,
    units_requested: input.unitsRequested ?? null, ...(input.startDate ? { start_date: input.startDate } : {}), ...(input.endDate ? { end_date: input.endDate } : {}),
    ...(missing.length ? { notes: [String(draft?.notes ?? '').trim(), `Sent without: ${missing.map((i) => inText(i.label)).join('; ')}. Reason: ${input.overrideReason!.trim()} (${ctx.user.name}, ${today})`].filter(Boolean).join('\n') } : {}),
  };
  const saved = draft
    ? await updateRecord(ctx, 'authorization', String(draft.id), values, { system: true, reason: 'Authorization request sent to the plan' })
    : await createRecord(ctx, 'authorization', { member_id: memberId, episode_id: episode.id, payer_id: payer.id, program_id: episode.program_id, type: kind, ...values }, { system: true });
  if (input.planFormId) await (await import('../planforms/hand.js')).linkAuthorization(ctx, input.planFormId, String(saved.id), String(episode.id));
  const { closeTask } = await import('../clinical/common.js'); for (const a of auths) { await closeTask(ctx, `authorization:${String(a.id)}:renew`); await closeTask(ctx, `authorization:${String(a.id)}:request`); }
  return { authorizationId: saved.id, decisionDue };
}

/** An electronic request left for the plan. It starts the same decision clock as a request that staff sent themselves. */
export async function markSentElectronically(ctx: Ctx, authorizationId: string, i: { units: number; diagnosis: string | null }): Promise<RecordRow> {
  const today = todayOf(ctx);
  return updateRecord(ctx, 'authorization', authorizationId, {
    ...sentValues({ on: today, via: 'Electronic request (278)', due: addBusinessDays(today, 5, await calendarFor(ctx.agency.id)) }), units_requested: i.units, ...(i.diagnosis ? { diagnosis_code: i.diagnosis } : {}),
  }, { system: true, reason: 'Authorization request sent to the plan' });
}
/** A request that left on a plan's own form. The day by which the plan answers is the one kept with the form. */
export async function markSentOnForm(ctx: Ctx, i: { draftId: string | null; member_id: unknown; episode_id: unknown; payer_id: unknown; program_id: unknown; on: string; via: unknown; reference: unknown; due: string | null }): Promise<RecordRow> {
  const values = { ...sentValues({ on: i.on, via: i.via, due: i.due }), request_reference: i.reference ?? null };
  return i.draftId ? updateRecord(ctx, 'authorization', i.draftId, values, { system: true, reason: 'Authorization request sent to the plan' })
    : createRecord(ctx, 'authorization', { member_id: i.member_id, episode_id: i.episode_id, payer_id: i.payer_id, program_id: i.program_id, type: 'initial', ...values }, { system: true, incomplete: true });
}
/** What an authorization holds from the moment its request is with the plan: the day, the way, the day of the answer, and nothing left of an earlier answer. */
const sentValues = (i: { on: string; via: unknown; due: string | null }): Record<string, unknown> => ({
  status: 'submitted', requested_on: i.on, submitted_via: i.via, decision_due: i.due, decision_on: null, decision_overdue_flagged_at: null, info_requested: null, info_requested_on: null, info_due: null, info_replied_on: null, info_reply_reference: null, info_reply_proof_id: null,
});
/** The plan has the request and has not decided. */
export const markPended = (ctx: Ctx, authorizationId: string, words: string) => updateRecord(ctx, 'authorization', authorizationId, { status: 'pended', info_replied_on: null }, { system: true, reason: `Plan’s answer to the 278: ${words}` });

async function openRequest(ctx: Ctx, authorizationId: string, statuses: string[]) {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const a = await getRecord(ctx, 'authorization', authorizationId);
  if (!statuses.includes(String(a.status))) throw conflict(String(a.status) === 'draft' ? 'This request has not been sent yet.' : 'The plan has already decided this request.');
  return a;
}

/** The case behind an authorization, and who works on it. */
async function ownerOf(ctx: Ctx, a: RecordRow): Promise<{ assignee_id: string; member_id: string; episode_id: string | null }> { const [e] = a.episode_id ? await query<{ cm: string | null }>(`select care_manager_id as cm from o_episode where id = $1 and agency_id = $2`, [a.episode_id, ctx.agency.id]) : []; return { assignee_id: e?.cm ?? (a.owner_id as string | null) ?? ctx.user.id, member_id: String(a.member_id), episode_id: (a.episode_id as string | null) ?? null }; }
const WITH_PLAN = ['submitted', 'pended', 'approved', 'partial', 'denied'];
/** Open tasks that ask to send this request: its own, the renewal of the one it follows, and the one after the first service, a streamlined period or a new plan of the same case. */
const askingFor = (agencyId: string, authorizationId: string | null) => query<{ agency_id: string; source_key: string }>(
  `select distinct t.agency_id, t.source_key from o_authorization a join o_task t on t.agency_id = a.agency_id and t.member_id = a.member_id and t.deleted_at is null and t.status not in ('done', 'cancelled')
    where a.agency_id = $1 and a.deleted_at is null and a.status = any($3::text[]) and ($2::uuid is null or a.id = $2::uuid)
      and (t.source_key in ('authorization:' || a.id || ':request', 'authorization:' || a.renews_id || ':renew') or (a.status in ('submitted', 'pended') and t.source_key = 'authorization:' || a.id || ':renew')
        or (coalesce(a.type, 'initial') <> all($4::text[]) and a.created_at >= t.created_at - interval '1 day' and (t.source_key = 'authorization:episode:' || a.episode_id || ':request' or (t.episode_id = a.episode_id and (t.source_key like 'coverage_change:%:authorization'
          or exists (select 1 from o_authorization p where p.id::text = split_part(t.source_key, ':', 2) and t.source_key = 'authorization:' || p.id || ':request' and p.type = 'presumptive'))))))`, [agencyId, authorizationId, WITH_PLAN, OUTSIDE]);
/** At the start: tasks that still ask for a request the plan already has or decided. Finds nothing afterwards. */
export async function endAskedTasks(): Promise<void> {
  const { closeTask } = await import('../clinical/common.js'); const { systemCtx } = await import('../workflow/store.js');
  for (const g of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(g.id, async () => { const open = await askingFor(g.id, null); if (!open.length) return; const ctx = await systemCtx(g.id); for (const t of open) await closeTask(ctx, t.source_key); });
}
/** What always goes with a status, whoever set it and wherever (a person, the plan's electronic answer, its file, a form that was sent). A request that went out ends the tasks that asked for it; a decision ends the wait:
 *  the streamlined period, the clock and the tasks about it (ELIG-237), and an approval has its renewal date. */
export async function followStatus(ctx: Ctx, a: RecordRow, to: unknown): Promise<void> {
  const { closeTask } = await import('../clinical/common.js'); const end = async (...steps: string[]) => { for (const s of steps) await closeTask(ctx, `authorization:${String(a.id)}:${s}`); };
  if (!WITH_PLAN.includes(String(to))) return;
  // The request is out, or was decided before anybody recorded that it went: nothing asks for it any more.
  for (const t of await askingFor(ctx.agency.id, String(a.id))) await closeTask(ctx, t.source_key);
  if (to === 'submitted' || to === 'pended' || OUTSIDE.includes(String(a.type ?? 'initial'))) return;
  await end('late', 'reply'); const on = day(a.decision_on) ?? todayOf(ctx); const patch: Record<string, unknown> = {};
  if (a.decision_due) patch.decision_due = null; if (to !== 'denied' && a.end_date && !a.renewal_due) patch.renewal_due = addCalendarDays(day(a.end_date)!, -(await leadDays(ctx, String(a.payer_id))));
  if (Object.keys(patch).length) await updateRecord(ctx, 'authorization', String(a.id), patch, { system: true, reason: 'The plan decided' });
  for (const p of await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and type = 'presumptive' and status = 'approved' and start_date <= $4::date and end_date > $4::date`, [ctx.agency.id, a.member_id, a.payer_id, on])) await updateRecord(ctx, 'authorization', p.id, { end_date: on }, { system: true, reason: 'The plan decided' });
}

/** The plan asked for more before deciding (CenCal's Form F). Its decision clock waits for the reply. */
export async function recordInfoRequest(ctx: Ctx, authorizationId: string, input: { what: string; askedOn?: string | null; dueOn: string }) {
  await openRequest(ctx, authorizationId, ['submitted', 'pended']);
  const today = todayOf(ctx);
  const askedOn = input.askedOn ?? today;
  if (!input.what.trim()) throw fieldError('what', 'Enter what the plan asked for.');
  if (askedOn > today) throw fieldError('askedOn', 'The date the plan asked cannot be in the future.');
  if (input.dueOn < askedOn) throw fieldError('dueOn', 'The reply cannot be due before the plan asked.');
  const owner = await ownerOf(ctx, await getRecord(ctx, 'authorization', authorizationId, { audit: false })); const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: 'Send the plan what it asked for', description: input.what.trim(), ...owner, due_date: input.dueOn, priority: 'high', source: 'Authorization', source_key: `authorization:${authorizationId}:reply` });
  await updateRecord(ctx, 'authorization', authorizationId, { status: 'pended', info_requested: input.what.trim(), info_requested_on: askedOn, info_due: input.dueOn, info_replied_on: null, info_reply_reference: null, decision_due: null }, { system: true, reason: 'The plan asked for more information' });
  return { ok: true };
}

/** The reply went to the plan: the decision clock starts again from that day. */
export async function recordInfoReply(ctx: Ctx, authorizationId: string, input: { repliedOn?: string | null; reference?: string | null; proofDocumentId?: string | null }) {
  const a = await openRequest(ctx, authorizationId, ['pended']);
  const today = todayOf(ctx);
  const repliedOn = input.repliedOn ?? today;
  if (repliedOn > today) throw fieldError('repliedOn', 'The date of the reply cannot be in the future.');
  if (a.info_requested_on && repliedOn < day(a.info_requested_on)!) throw fieldError('repliedOn', 'The reply cannot be before the plan asked.');
  const calendar = await calendarFor(ctx.agency.id);
  const due = a.expedited === true ? addCalendarDays(repliedOn, 3) : addBusinessDays(repliedOn, 5, calendar);
  await updateRecord(ctx, 'authorization', authorizationId, { status: 'submitted', info_replied_on: repliedOn, info_reply_reference: input.reference?.trim() || null, info_reply_proof_id: input.proofDocumentId ? await proofOf(ctx, String(a.member_id), input.proofDocumentId) : null, decision_due: due, decision_overdue_flagged_at: null }, { system: true, reason: 'Reply sent to the plan' });
  await (await import('../clinical/common.js')).closeTask(ctx, `authorization:${authorizationId}:reply`);
  return { decisionDue: due };
}

/** Days before the end by which this payer wants a renewal. */
const leadDays = async (ctx: Ctx, payerId: string): Promise<number> => (await query<{ n: number | null }>(`select renewal_lead_days::int as n from o_payer where id = $1 and agency_id = $2`, [payerId, ctx.agency.id]))[0]?.n ?? 10;

/**
 * Starts the short period in which a qualifying provider may serve before the plan decides (ELIG-237 to 239). Refused without an
 * arrangement the plan confirmed. It makes one task: send the request before the period runs out.
 */
export async function startStreamlined(ctx: Ctx, memberId: string, startedOn?: string | null) {
  if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
  const { episode, payer, auths } = await caseOf(ctx, memberId); if (!episode || !payer) throw badRequest('The member has no open ECM case with a payer.');
  if (!hasAgreed(episode)) throw needs('Record that the member agreed to take part first.', { to: `/o/episode/${episode.id}?record=1`, label: 'Open the case' });
  if (auths.some((a) => String(a.type) === 'presumptive' && String(a.status) === 'approved')) throw conflict('A streamlined period is already recorded for this case.');
  const start = startedOn ?? day(episode.engagement_status_date) ?? todayOf(ctx); if (start > todayOf(ctx)) throw badRequest('Start date cannot be in the future.');
  const { arrangementFor } = await import('./auth-use.js'); const populations = (episode.populations_confirmed as string[] | null) ?? []; const arrangement = await arrangementFor(ctx, String(payer.id), populations, start);
  if (!arrangement) throw badRequest(`No confirmed streamlined arrangement is on file for ${String(payer.name)}${populations.length ? ' and this population of focus' : '. Confirm the member’s population of focus first'}. An administrator adds it under Streamlined arrangements, with the plan’s confirmation.`);
  const end = addCalendarDays(start, Number(arrangement.days ?? PRESUMPTIVE_DAYS) - 1); const requestBy = subtractBusinessDays(end, REQUEST_LEAD_WORKDAYS, await calendarFor(ctx.agency.id));
  const made = await createRecord(ctx, 'authorization', { member_id: memberId, episode_id: episode.id, payer_id: payer.id, program_id: episode.program_id, type: 'presumptive', status: 'approved', start_date: start, end_date: end, notes: `Under the arrangement for ${String(arrangement.provider_type)}, confirmed ${usDays(day(arrangement.confirmed_on) ?? '')}.` }, { system: true });
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: `Send the ECM request to ${String(payer.short_name ?? payer.name)}`, assignee_id: String(episode.care_manager_id ?? ctx.user.id), member_id: memberId, episode_id: String(episode.id), due_date: requestBy, priority: 'high', source: 'Authorization', source_key: `authorization:${made.id}:request`, description: `The streamlined period ends on ${end.slice(5, 7)}/${end.slice(8, 10)}/${end.slice(0, 4)}. Without the plan’s decision by then, later services are outside an authorization.` });
  return { authorizationId: made.id, ends_on: end, request_by: requestBy };
}
/** The first billable service of an ECM case with nothing asked of the plan makes one task, due 30 days later (ELIG-183). */
export async function askAfterFirstService(ctx: Ctx, line: RecordRow): Promise<void> {
  const memberId = String(line.member_id ?? ''); if (!memberId) return;
  const { episode, payer, auths } = await caseOf(ctx, memberId);
  if (!episode || !payer || payer.requires_auth_ecm === false || auths.some((a) => String(a.type ?? 'initial') !== 'outreach')) return;
  if (line.program_id && line.program_id !== episode.program_id) return;
  const served = day(line.service_date) ?? todayOf(ctx);
  const blockers = await import('../billing/blockers.js'); const problem = [`authorization:${String(episode.id)}:${String(payer.id)}`];
  // The referral form goes to the plan first: that task says what waits, and the request is asked for when it is done.
  if (await (await import('../tasks/same-work.js')).referralToSend(ctx.agency.id, String(episode.id))) return blockers.syncBlockers(ctx, problem);
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: `Send the ECM request to ${String(payer.short_name ?? payer.name)}`, assignee_id: String(episode.care_manager_id ?? ctx.user.id), member_id: memberId, episode_id: String(episode.id), due_date: addCalendarDays(served, 30), source: 'Authorization', source_key: `authorization:episode:${String(episode.id)}:request`, description: 'A billable service is on file and no authorization has been asked for.' });
  // Charges that wait for it say so on this task, not on a second one.
  await blockers.syncBlockers(ctx, problem);
}
/** The referral form went to the plan, or a supervisor skipped that step, and a service was given before that: now the request is asked for. Not on a case that is being closed. */
export async function askAfterReferral(ctx: Ctx, task: RecordRow): Promise<void> {
  if (!task.episode_id || !(await query(`select 1 from wf_step where agency_id = $1 and task_id = $2 and step_key = $3`, [ctx.agency.id, task.id, (await import('../tasks/same-work.js')).REFERRAL_STEP])).length) return;
  if ((await query(`select 1 from o_episode where agency_id = $1 and id = $2 and stage in ('closing', 'closed')`, [ctx.agency.id, task.episode_id])).length) return;
  const [first] = await query<{ id: string }>(`select id from o_service_line where agency_id = $1 and episode_id = $2 and deleted_at is null and status <> 'void' order by service_date, created_at limit 1`, [ctx.agency.id, task.episode_id]);
  if (first) await askAfterFirstService(ctx, await getRecord(ctx, 'service_line', first.id, { system: true }));
}
/** A request was withdrawn and nothing else is with the plan: the work is there again, with the date it had. */
export async function askAgain(ctx: Ctx, gone: RecordRow): Promise<void> {
  if (OUTSIDE.includes(String(gone.type ?? 'initial')) || !gone.member_id) return; const { episode, payer, auths } = await caseOf(ctx, String(gone.member_id));
  if (!episode || !payer || payer.requires_auth_ecm === false || (gone.episode_id && gone.episode_id !== episode.id) || auths.some((a) => a.id !== gone.id && !['outreach', 'presumptive'].includes(String(a.type ?? 'initial')) && ['draft', 'proposed', ...WITH_PLAN].includes(String(a.status)))) return;
  const [before] = await query<{ due: string | null }>(`select to_char(t.due_date, 'YYYY-MM-DD') as due from o_task t left join wf_step s on s.task_id = t.id and s.work = 'authorization_request' where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and (s.id is not null or t.source_key = 'authorization:episode:' || $2 || ':request') order by t.created_at desc limit 1`, [ctx.agency.id, episode.id]);
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: `Send the ECM request to ${String(payer.short_name ?? payer.name)}`, assignee_id: String(episode.care_manager_id ?? ctx.user.id), member_id: String(gone.member_id), episode_id: String(episode.id), due_date: before?.due ?? todayOf(ctx), source: 'Authorization', source_key: `authorization:episode:${String(episode.id)}:request`, description: `Request ${String(gone.number)} was withdrawn, and no other one is with the plan.` });
  await (await import('../billing/blockers.js')).syncBlockers(ctx, [`authorization:${String(episode.id)}:${String(payer.id)}`]);
}
/** Streamlined periods that ended with no decision: the care manager and the supervisor are told once (ELIG-243). */
export async function flagStreamlinedEnds(): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; number: string; member_id: string; owner: string | null; supervisor: string | null }>(`select a.id, a.agency_id, a.number, a.member_id, e.care_manager_id as owner, e.supervisor_id as supervisor from o_authorization a join o_episode e on e.id = a.episode_id where a.deleted_at is null and a.type = 'presumptive' and a.status = 'approved' and a.plan_reference is null and a.expiry_alert_days is null and a.end_date < agency_day(a.agency_id, $1::timestamptz)
    and not exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.member_id = a.member_id and n.payer_id = a.payer_id and n.deleted_at is null and n.type <> 'presumptive' and coalesce(n.type, '') <> 'outreach' and n.status in ('approved', 'partial', 'denied'))`, [now()]);
  for (const a of rows) await inAgency(a.agency_id, async () => {
    const supervisors = a.supervisor ? [a.supervisor] : (await holdersOf(a.agency_id, 'supervisor')).map((r) => r.user_id);
    for (const id of new Set([a.owner, ...supervisors].filter(Boolean) as string[])) await notify(a.agency_id, id, { event: 'authorization.expiring', kind: 'warning', title: `The streamlined period ${a.number} ended with no decision from the plan`, body: 'Later services are outside an authorization. Ask the plan for its decision.', link: `/o/member/${a.member_id}?tab=case-authorization` });
    await query(`update o_authorization set expiry_alert_days = 0 where id = $1`, [a.id]);
  });
  return rows.length;
}

export interface DecisionInput { decision: 'approved' | 'partial' | 'denied'; decisionOn?: string | null; planReference?: string | null; startDate?: string | null; endDate?: string | null; unitsAuthorized?: number | null; reason?: string | null; evidenceSource?: string | null; evidenceDocumentId?: string | null }

/** Records the plan's decision from the plan's own notice. An approval needs the plan's number and the period. */
export async function recordDecision(ctx: Ctx, authorizationId: string, input: DecisionInput) {
  const a = await openRequest(ctx, authorizationId, ['submitted', 'pended']);
  const today = todayOf(ctx);
  const decisionOn = input.decisionOn ?? today;
  if (decisionOn > today) throw fieldError('decisionOn', 'The decision date cannot be in the future.');
  if (a.requested_on && decisionOn < day(a.requested_on)!) throw fieldError('decisionOn', 'The decision cannot be dated before the request was sent.');
  if (input.decision === 'denied') {
    if (!input.reason?.trim()) throw fieldError('reason', 'Record the reason the plan gave for the denial.');
    const denied = await updateRecord(ctx, 'authorization', authorizationId, { status: 'denied', decision_on: decisionOn, denial_reason: input.reason.trim(), decision_due: null }, { system: true, reason: 'The plan denied the request' });
    await followStatus(ctx, denied, 'denied');
    // The plan sends the member its own notice. Care records are kept, and a person decides what happens next.
    const owner = String((a.episode_id ? (await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where id = $1`, [a.episode_id]))[0]?.care_manager_id : null) ?? ctx.user.id);
    await (await import('../clinical/common.js')).createTask(ctx, { subject: 'Authorization denied: decide the next step with the member', description: `The plan denied the authorization request (${input.reason.trim()}). The plan sends the member its own notice with appeal rights. Decide with your supervisor: send a new request with what was missing, support the member’s appeal, or start closing. Keep every care record.`, assignee_id: owner, member_id: String(a.member_id), episode_id: (a.episode_id as string | null) ?? null, due_date: addCalendarDays(today, 2), priority: 'high', type: 'to_do', source: 'Authorization', source_key: `authorization:${authorizationId}:${['reauthorization', 'extension'].includes(String(a.type)) ? 'renewal_denied' : 'denied'}` });
    return { ok: true };
  }
  if (!input.planReference?.trim()) throw fieldError('planReference', 'Enter the plan’s authorization number from its notice.');
  if (!input.startDate || !input.endDate) throw fieldError(input.startDate ? 'endDate' : 'startDate', 'Enter the period the plan approved.');
  if (input.endDate < input.startDate) throw fieldError('endDate', 'The approved period cannot end before it starts.');
  if (!input.evidenceSource) throw fieldError('evidenceSource', 'Evidence source is required: say where the plan’s approval came from.');
  if (input.evidenceDocumentId) await getRecord(ctx, 'document', input.evidenceDocumentId);
  if (input.decision === 'partial' && !input.reason?.trim()) throw fieldError('reason', 'Enter what the plan didn’t approve.');
  const approved = await updateRecord(ctx, 'authorization', authorizationId, {
    status: input.decision, decision_on: decisionOn, plan_reference: input.planReference.trim().toUpperCase(), start_date: input.startDate, end_date: input.endDate, units_authorized: input.unitsAuthorized ?? null, decision_due: null,
    denial_reason: input.decision === 'partial' ? input.reason!.trim() : null, renewal_due: addCalendarDays(input.endDate, -(await leadDays(ctx, String(a.payer_id)))),
    evidence_source: input.evidenceSource, evidence_document_id: input.evidenceDocumentId ?? null,
  }, { system: true, reason: 'Approval recorded from the plan’s notice' });
  await followStatus(ctx, approved, input.decision);
  return { ok: true };
}

/** Tells the case's care manager, once, about each request the plan has not decided by its due date, and each
 *  request for more information that is past its reply date. Run daily. */
export async function flagLateDecisions(): Promise<number> {
  const late = await query<{ id: string; agency_id: string; number: string; status: string; owner: string | null; member_id: string; episode_id: string | null; missed: string }>(
    `select a.id, a.agency_id, a.number, a.status, a.member_id, a.episode_id, to_char(a.decision_due, 'YYYY-MM-DD') as missed, to_char(agency_day(a.agency_id, $1::timestamptz), 'YYYY-MM-DD') as today, coalesce(e.care_manager_id, a.owner_id) as owner from o_authorization a left join o_episode e on e.id = a.episode_id
      where a.deleted_at is null and a.decision_overdue_flagged_at is null
        and ((a.status = 'submitted' and a.decision_due < agency_day(a.agency_id, $1::timestamptz)) or (a.status = 'pended' and a.info_replied_on is null and a.info_due < agency_day(a.agency_id, $1::timestamptz)))`, [now()]);
  for (const a of late) await inAgency(a.agency_id, async () => {
    if (a.owner) await notify(a.agency_id, a.owner, a.status === 'submitted'
      ? { event: 'authorization.decision_late', kind: 'warning', title: `The plan’s decision on ${a.number} is overdue`, body: 'Check the plan’s portal and record the decision, or call the plan.', link: `/o/authorization/${a.id}` }
      : { event: 'authorization.reply_late', kind: 'warning', title: `A reply to the plan on ${a.number} is overdue`, body: 'The plan asked for more information and the reply date has passed.', link: `/o/authorization/${a.id}` });
    // Late is the plan's fault and the agency's work: somebody has to ask (ELIG-185).
    if (a.owner && a.status === 'submitted') { const { systemCtx } = await import('../workflow/store.js'); const { createTask } = await import('../clinical/common.js'); await createTask(await systemCtx(a.agency_id), { subject: 'Ask the plan for its decision on the authorization', lines: [['Authorization', String(a.number)]], assignee_id: a.owner, member_id: a.member_id, episode_id: a.episode_id, due_date: a.missed, priority: 'high', source: 'Authorization', source_key: `authorization:${a.id}:late` }); }
    await query(`update o_authorization set decision_overdue_flagged_at = $2 where id = $1`, [a.id, now()]);
  });
  return late.length;
}

/**
 * Tells people before an authorization ends: at each of the agency's own lead times (30, 14 and 7 days unless the
 * agency set others), once each, to the case's care manager, the supervisors and the billing specialists. Nothing is
 * sent once a later approved period exists. When the end date passes with nothing approved, one more notice says the
 * authorization has lapsed. Run daily.
 */
export async function flagExpiring(): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; today: string; number: string; member_id: string; end_date: string; sent: number | null; owner: string | null; settings: { casework?: { authorizationAlertDays?: unknown } } | null }>(
    `select a.id, a.agency_id, to_char(agency_day(a.agency_id, $1::timestamptz), 'YYYY-MM-DD') as today, a.number, a.member_id, to_char(a.end_date, 'YYYY-MM-DD') as end_date, a.expiry_alert_days as sent, coalesce(e.care_manager_id, a.owner_id) as owner, g.settings
       from o_authorization a join agency g on g.id = a.agency_id left join o_episode e on e.id = a.episode_id
      where a.deleted_at is null and a.status in ('approved', 'partial') and coalesce(a.type, 'initial') not in ('outreach', 'presumptive') and a.end_date is not null and a.end_date <= (agency_day(a.agency_id, $1::timestamptz) + 180) and a.end_date >= (agency_day(a.agency_id, $1::timestamptz) - 30)
        and (e.id is null or coalesce(e.stage, '') <> 'closed')
        and not exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.member_id = a.member_id and n.deleted_at is null and n.status in ('approved', 'partial') and coalesce(n.type, 'initial') <> 'outreach' and n.end_date > a.end_date)
        -- Somebody decided, with a reason, that no renewal is sought (ELIG-216).
        and not exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.member_id = a.member_id and n.deleted_at is null and n.type = 'reauthorization' and n.status = 'draft' and n.continue_decision is not null and n.continue_decision <> 'continue')`, [now()]);
  let told = 0;
  for (const a of rows) await inAgency(a.agency_id, async () => {
    const raw = a.settings?.casework?.authorizationAlertDays;
    const custom = Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 180) : [];
    const stages = (custom.length ? custom : [30, 14, 7]).sort((x, y) => y - x);
    const left = Math.round((Date.parse(`${a.end_date}T00:00:00Z`) - Date.parse(`${a.today}T00:00:00Z`)) / 86_400_000);
    // The stage reached now: the smallest lead time the remaining days are within; 0 means the end date has passed.
    const stage = left < 0 ? 0 : stages.filter((d) => left <= d).pop();
    if (stage === undefined || (a.sent !== null && a.sent <= stage)) return;
    const people = await holdersOf(a.agency_id, ['supervisor', 'billing_specialist']);
    const title = left < 0 ? `Authorization ${a.number} has ended with no renewal approved` : `Authorization ${a.number} ends in ${left} ${left === 1 ? 'day' : 'days'}`;
    const body = left < 0 ? 'Care continues. Record services after the end date; their charges are held until the plan approves a new period.' : `It ends on ${usDays(String(a.end_date))}. Start or finish the renewal on the member’s case. This reminder follows your agency’s own setting (${stages.join(', ')} days).`;
    for (const userId of new Set([a.owner, ...people.map((p) => p.user_id)].filter(Boolean) as string[])) await notify(a.agency_id, userId, { event: 'authorization.expiring', kind: left < 0 || left <= 7 ? 'warning' : 'info', title, body, link: `/o/member/${a.member_id}?tab=case-authorization` });
    if (a.sent === null && left >= 0) await (await import('./auth-use.js')).renewalTask(a.agency_id, a);
    await query(`update o_authorization set expiry_alert_days = $2 where id = $1`, [a.id, stage]);
    await publish(a.agency_id, stage === 0 ? 'authorization.lapsed' : 'authorization.alert_sent', { object: 'authorization', id: a.id });
    told += 1;
  });
  return told;
}

/** The agency's own lead times for the reminders before an authorization ends. Not a plan or state deadline. */
export async function saveAlertDays(ctx: Ctx, days: number[], unitPercent?: number): Promise<{ days: number[] }> {
  if (!ctx.can('setup.agency')) throw forbidden('Only an agency administrator can change these reminders.');
  const clean = [...new Set(days.filter((n) => Number.isInteger(n) && n > 0 && n <= 180))].sort((a, b) => b - a).slice(0, 6);
  if (!clean.length) throw badRequest('Enter at least one number of days between 1 and 180.');
  await query(`update agency set settings = jsonb_set(jsonb_set(coalesce(settings, '{}'::jsonb), '{casework}', coalesce(settings->'casework', '{}'::jsonb)), '{casework,authorizationAlertDays}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(clean)]);
  if (unitPercent !== undefined) await query(`update agency set settings = jsonb_set(settings, '{casework,authorizationUnitPercent}', to_jsonb($2::int)) where id = $1`, [ctx.agency.id, unitPercent]);
  const { audit } = await import('../../platform/audit.js');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, recordLabel: 'Authorization reminders', summary: `Reminders before an authorization ends set to ${clean.join(', ')} days`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { days: clean };
}

/** How it was sent is shown as the words it was chosen by. A plan file says its own. */
const SENT_BY: Record<string, string> = { portal: 'Plan portal', x12_278: 'Electronic (278)', fax: 'Fax', secure_email: 'Secure email', phone: 'Phone', mail: 'Mail', in_person: 'In person' };
registerPresenter('authorization', async (_ctx, rows) => { for (const row of rows) { const said = SENT_BY[String(row.submitted_via)]; if (said) row._labels = { ...(row._labels as Record<string, string> | undefined), submitted_via: said }; } });
