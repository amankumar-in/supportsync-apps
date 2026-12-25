// Closing a case (flow phase 14). One closing record per attempt carries the whole path: the graduation review and
// its decision (continue with a reason, or discontinue); the reasons, each in its own vocabulary (the state's
// discontinuation code for the return file, the closed-loop referral reason while the loop is open, and the reasons a
// person writes on the plan's own form); the discussion with the member; the warm handoff with every open task and
// referral given an outcome; a second person's approval; the plan's discontinuation request with its notice clock;
// the plan's response, recorded by a named person; and the close itself, which sets the dates, closes the loop,
// cancels the member's to-dos and leaves the record read-only. Nothing here tells a plan anything or prefills a reason.
import { notTakingPart } from './engagement.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { count, usDay } from '../../lib/words.js';
import { atOnce, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound, fits } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { onRecordEvent, createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeReview, closeTask, createTask, openReview, supervisorOf, todayOf } from '../clinical/common.js';
import { addCalendarDays, calendarDaysBetween } from '../workflow/calendar.js';
import { notify, systemCtx } from '../workflow/store.js';
import { ENDED_FACTS, codeFor, type Means, reasonByCode, reasonsOf } from './closing-reasons.js';
import { isEcmSql, rulesFor } from './program-rules.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { amendmentsOf } from './amendments.js';
import { z } from 'zod';

registerDdl(
  `create table if not exists case_closing (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, episode_id uuid not null, member_id uuid not null, status text not null default 'review', started_from text,
     decision text, decision_reason text, decided_by text, decided_by_name text, decided_at timestamptz,
     dhcs_reason text, dhcs_detail text, loop_reason text, reasons_by text, reasons_by_name text, reasons_at timestamptz,
     discussed boolean, discussed_on date, discussion_note text, no_discussion_reason text,
     receiving_service text, level_of_care text, handoff_note text, task_outcomes jsonb not null default '{}', referral_outcomes jsonb not null default '{}',
     end_date date, short_notice_reason text,
     review_status text, review_requested_by text, reviewed_by text, reviewed_by_name text, reviewed_at timestamptz, review_comment text,
     plan_form_id uuid, plan_response text, plan_response_on date, plan_response_source text, plan_response_note text, plan_response_by text, plan_response_by_name text, no_response_reason text,
     closed_at timestamptz, closed_by text, closed_by_name text, created_by text, created_by_name text, created_at timestamptz not null, updated_at timestamptz not null)`,
  `alter table case_closing add column if not exists checklist jsonb not null default '{}'`,
  `alter table case_closing add column if not exists discussion_by text, add column if not exists end_date_by text`,
  `create index if not exists case_closing_episode_idx on case_closing (agency_id, episode_id)`,
);

export interface ClosingRow {
  /** Who recorded the discussion and the end date as they stand now. */ discussion_by: string | null; end_date_by: string | null;
  id: string; agency_id: string; episode_id: string; member_id: string; status: 'review' | 'continued' | 'in_progress' | 'awaiting_approval' | 'approved' | 'closed' | 'cancelled'; started_from: string | null;
  decision: 'continue' | 'discontinue' | null; decision_reason: string | null; decided_by_name: string | null; decided_at: Date | null;
  dhcs_reason: string | null; dhcs_detail: string | null; loop_reason: string | null; reasons_by: string | null; reasons_by_name: string | null;
  discussed: boolean | null; discussed_on: string | null; discussion_note: string | null; no_discussion_reason: string | null;
  receiving_service: string | null; level_of_care: string | null; handoff_note: string | null; task_outcomes: Record<string, { action: string; reason?: string | null; to?: string | null; by: string; at: string }>; referral_outcomes: Record<string, { action: string; reason?: string | null; by: string; at: string }>;
  end_date: string | null; short_notice_reason: string | null; checklist: Record<string, { by: string; at: string }>;
  review_status: 'pending' | 'approved' | 'returned' | null; review_requested_by: string | null; reviewed_by: string | null; reviewed_by_name: string | null; reviewed_at: Date | null; review_comment: string | null;
  plan_form_id: string | null; plan_response: string | null; plan_response_on: string | null; plan_response_source: string | null; plan_response_note: string | null; plan_response_by_name: string | null; no_response_reason: string | null;
  closed_at: Date | null; closed_by_name: string | null; created_by_name: string | null; created_at: Date;
}
const COLUMNS = `id, agency_id, episode_id, member_id, status, started_from, decision, decision_reason, decided_by_name, decided_at, dhcs_reason, dhcs_detail, loop_reason, reasons_by, reasons_by_name, discussed,
  to_char(discussed_on, 'YYYY-MM-DD') as discussed_on, discussion_note, no_discussion_reason, receiving_service, level_of_care, handoff_note, task_outcomes, referral_outcomes, to_char(end_date, 'YYYY-MM-DD') as end_date, short_notice_reason, checklist,
  discussion_by, end_date_by, review_status, review_requested_by, reviewed_by, reviewed_by_name, reviewed_at, review_comment, plan_form_id, plan_response, to_char(plan_response_on, 'YYYY-MM-DD') as plan_response_on, plan_response_source, plan_response_note,
  plan_response_by_name, no_response_reason, closed_at, closed_by_name, created_by_name, created_at`;
const OPEN = ['review', 'in_progress', 'awaiting_approval', 'approved'];
/** ECM: the plan's Form E asks for ten days. Community Supports has its own rule (rule-catalog.ts, closing_notice_days). */
const NOTICE_DAYS = 10;
export async function noticeDays(ctx: Ctx, episode: RecordRow): Promise<number> { return ruleNumber(await ruleFor(query, ctx.agency.id, episode, 'closing_notice_days', todayOf(ctx))) ?? NOTICE_DAYS; }
/** The agency's own closing steps for a program, one per line on the program. */
async function programSteps(ctx: Ctx, episode: RecordRow): Promise<string[]> { const [p] = await query<{ closing_steps: string | null }>(`select closing_steps from o_program where id = $1 and agency_id = $2`, [episode.program_id, ctx.agency.id]); return String(p?.closing_steps ?? '').split('\n').map((x) => x.trim()).filter(Boolean); }

/** The closed-loop referral closure reasons a provider may report. "Authorization Denied" is the plan's own and is never offered. */
export const LOOP_REASONS = [
  { code: '1', label: 'Services Received' }, { code: '2', label: 'Service Provider Declined' }, { code: '3', label: 'Unable to Reach Member' },
  { code: '4', label: 'Member No Longer Eligible for Services' }, { code: '5', label: 'Member No Longer Needs Services or Declines Services' }, { code: '6', label: 'Other' },
];

async function load(ctx: Ctx, id: string): Promise<ClosingRow> {
  const [row] = await query<ClosingRow>(`select ${COLUMNS} from case_closing where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  if (!row) throw notFound('Closing');
  return row;
}
const need = (ctx: Ctx, action: 'view' | 'edit') => { if (!ctx.can(`episode.${action}`)) throw forbidden(action === 'view' ? 'Your role cannot see cases.' : 'Your role cannot change a case.'); };
const set = async (ctx: Ctx, id: string, patch: Record<string, unknown>) => {
  const keys = Object.keys(patch);
  await query(`update case_closing set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = $2 where id = $1`, [id, now(), ...keys.map((k) => (patch[k] !== null && typeof patch[k] === 'object' && !(patch[k] instanceof Date) ? JSON.stringify(patch[k]) : patch[k]))]);
  const saved = await load(ctx, id); return hiddenFrom(ctx, saved) ? { ...saved, dhcs_detail: 'Restricted' } : saved;
};
/** The case carries the closing's main facts as they are recorded, so the case screen, the workflow and its clocks read the same thing. */
const mirror = (ctx: Ctx, row: ClosingRow, patch: Record<string, unknown>, reason: string) => updateRecord(ctx, 'episode', row.episode_id, patch, { system: true, reason });
const editable = (row: ClosingRow) => { if (!['in_progress', 'approved'].includes(row.status) && !(row.status === 'awaiting_approval')) throw conflict(row.status === 'closed' ? 'This case is closed.' : 'Decide the graduation review first.'); if (row.status === 'awaiting_approval') throw conflict('The closure is in review. Ask the reviewer to return it before making changes.'); };

/** The approval was for what the reviewer read. A later change of the reasons, the discussion or the end date needs it again. */
const again = (row: ClosingRow): Record<string, unknown> => (row.review_status === 'approved' ? { review_status: null, status: 'in_progress' } : {});

/** Nobody approves what they wrote themselves: the reasons, the discussion or the end date. */
const wrote = (row: ClosingRow, userId: string | null | undefined): boolean => Boolean(userId) && [row.review_requested_by, row.reasons_by, row.discussion_by, row.end_date_by].includes(userId!);

/** Why a place or a person is unsafe is for people who may read restricted notes, and for whoever wrote it (PROG-126). */
const hiddenFrom = (ctx: Ctx, row: ClosingRow): boolean => reasonByCode(row.dhcs_reason)?.safety === true && !ctx.can('phi.sensitive') && ![row.review_requested_by, row.reasons_by].includes(ctx.user.id);

async function episodeOf(ctx: Ctx, episodeId: string): Promise<RecordRow> {
  const episode = await getRecord(ctx, 'episode', episodeId);
  return episode;
}

/** Open work on the case: tasks, outgoing referrals, the inbound referral's loop, and member to-dos. */
/** Tasks about the closing itself: its return by the supervisor, and the steps of a workflow that are worked on the closing page. The page asks for them, so they do not hold it. */
async function ownTasks(ctx: Ctx, episodeId: string): Promise<Set<string>> {
  const { loadVersion } = await import('../workflow/runtime.js'); const { worksOnClosing } = await import('../workflow/types.js');
  const rows = await query<{ id: string; step_key: string | null; version_id: string | null }>(`select t.id, s.step_key, i.version_id from o_task t left join wf_step s on s.task_id = t.id and s.agency_id = t.agency_id left join wf_instance i on i.id = s.instance_id
    where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') and (s.id is not null or t.source_key like 'closing-returned:%' or t.source_key in ('episode:' || $2 || ':left', 'episode:' || $2 || ':death'))`, [ctx.agency.id, episodeId]);
  const own = new Set<string>();
  for (const r of rows) { const step = r.version_id && r.step_key ? (await loadVersion(r.version_id)).steps.get(r.step_key) : undefined; if (!r.step_key || (step && worksOnClosing(step))) own.add(r.id); }
  return own;
}

async function openWork(ctx: Ctx, episode: RecordRow) {
  const own = await ownTasks(ctx, String(episode.id)); const tasks = (await query<{ id: string; subject: string; due_date: string | null; assignee_id: string | null; assignee: string | null; status: string }>(
    `select t.id, t.subject, to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.assignee_id, u.name as assignee, t.status from o_task t left join "user" u on u.id = t.assignee_id
      where t.agency_id = $1 and t.deleted_at is null and t.episode_id = $2 and t.status not in ('done', 'cancelled')
        and not exists (select 1 from o_plan_form f where f.agency_id = t.agency_id and f.episode_id = t.episode_id and f.form_kind = 'discontinuation' and (t.source_key like 'plan_form:' || f.id || ':%' or t.source_key like 'form_hold:' || f.id || ':%')) -- the closing asks for these steps itself
      order by t.due_date nulls last, t.created_at`, [ctx.agency.id, episode.id])).filter((t) => !own.has(t.id));
  const referrals = await query<{ id: string; number: string; service: string | null; organization: string | null; plan_tracked: boolean; loop_status: string | null }>(
    `select r.id, r.number, r.service, coalesce(o.name, r.organization_name) as organization, r.plan_tracked is true as plan_tracked, coalesce(r.loop_status, r.status) as loop_status from o_referral_out r left join o_organization o on o.id = r.organization_id
      where r.agency_id = $1 and r.deleted_at is null and r.member_id = $2 and r.closed_on is null order by r.created_at`, [ctx.agency.id, episode.member_id]);
  const [referral] = episode.referral_id ? await query<{ id: string; number: string; loop_status: string | null }>(`select id, number, loop_status from o_referral where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, episode.referral_id]) : [];
  const [todos] = await query<{ n: number }>(`select count(*)::int as n from portal_todo where agency_id = $1 and member_id = $2 and status in ('open', 'reported', 'returned')`, [ctx.agency.id, episode.member_id]);
  // Services of the case that no claim holds yet (ready or on hold): a number only, so that closing says billing still has work. It stops nothing.
  const [unbilled] = await query<{ n: number; held: number }>(`select count(*)::int as n, count(*) filter (where status = 'held')::int as held from o_service_line where agency_id = $1 and deleted_at is null and episode_id = $2 and status in ('ready', 'held')`, [ctx.agency.id, episode.id]);
  return { tasks, referrals, loopOpen: Boolean(referral && referral.loop_status !== 'loop_closed'), referral: referral ?? null, memberTodos: todos?.n ?? 0, unbilled: unbilled?.n ?? 0, unbilledHeld: unbilled?.held ?? 0 };
}

async function formState(ctx: Ctx, row: ClosingRow | null, episode: RecordRow) {
  const forms = await query<{ id: string; number: string; form_title: string; status: string; answer: string | null; sent_at: Date | null; sent_via: string | null; sent_reference: string | null; acknowledged_at: Date | null; ack_reference: string | null }>(
    `select id, number, form_title, status, answer, sent_at, sent_via, sent_reference, acknowledged_at, ack_reference from o_plan_form where agency_id = $1 and deleted_at is null and episode_id = $2 and form_kind = 'discontinuation' and status not in ('cancelled', 'superseded', 'rejected') order by created_at desc limit 1`,
    [ctx.agency.id, episode.id]);
  const [payer] = episode.payer_id ? await query<{ form_set: string | null; name: string }>(`select form_set, name from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, episode.payer_id]) : [];
  const { options } = await import('../planforms/forms.js');
  const offered = (await options({ ...ctx, can: () => true } as Ctx, { episodeId: String(episode.id), kind: 'discontinuation' })).forms; // a rule of the case, whoever looks at it
  const form = forms[0] ?? null;
  // A form that the plan does not take for this case (none of its services was ever authorized) cannot be asked for: the case could never close.
  const usable = Boolean(form) || offered.some((f) => !f.refusal);
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const sentOn = form?.sent_at ? dayIn(tz, new Date(form.sent_at)) : null;
  return { required: offered.length > 0 && usable && payer?.form_set !== 'none', notNeeded: offered.length > 0 && !usable && payer?.form_set !== 'none' ? offered[0]!.refusal : null, plan: payer?.name ?? null, form, sentOn, path: `/plan-forms/for?episode=${String(episode.id)}&kind=discontinuation`, _row: row };
}

/** The notice the plan's form asks for: the request at least ten days before services end, to the extent possible. */
function notice(endDate: string | null, sentOn: string | null, today: string, days = NOTICE_DAYS) {
  if (!endDate) return { days, send_by: null, lead: null, short: false, state: 'no_end_date' as const };
  const sendBy = addCalendarDays(endDate, -days);
  const from = sentOn ?? today;
  const lead = calendarDaysBetween(from, endDate);
  return { days, send_by: sendBy, lead, short: lead < days, state: sentOn ? (lead < days ? 'sent_short' as const : 'sent_in_time' as const) : (today > sendBy ? 'late' as const : 'waiting' as const) };
}

/** Facts on file that the chosen reason contradicts. The reason can stand, but only with a written explanation, which the reviewer and the closing summary show. */
export async function contradictions(ctx: Ctx, episode: RecordRow, code: string | null): Promise<string[]> {
  if (!code) return []; const out: string[] = []; const today = todayOf(ctx);
  const means = reasonByCode(code)?.means;
  if (means === 'goals_met') {
    const goals = await query<{ goal: string; status: string }>(`select g.goal, coalesce(g.status, 'not_started') as status from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where g.agency_id = $1 and g.deleted_at is null and p.episode_id = $2 and p.deleted_at is null and p.status = 'active'`, [ctx.agency.id, episode.id]);
    const open = goals.filter((g) => !['met', 'discontinued'].includes(g.status));
    if (!goals.length) out.push('There is no approved care plan with goals.'); else if (open.length) out.push(`${count(open.length, 'goal')} of ${goals.length} ${open.length === 1 ? 'is' : 'are'} not marked met.`);
  }
  if (means === 'unreachable') {
    const [o] = await query<{ tries: number; last: string | null }>(
      `select (select count(*)::int from o_outreach_attempt a where a.agency_id = $1 and a.episode_id = $2 and ${attemptCountsSql('a')} and a.outcome in ('left_message', 'no_answer', 'wrong_number', 'not_home')) as tries,
              (select max(n.service_date)::text from o_note n where n.agency_id = $1 and n.episode_id = $2 and n.deleted_at is null and n.status in ('signed', 'amended') and coalesce(n.encounter_status, 'completed') = 'completed' and n.contact_method is not null and coalesce(n.member_present, true)) as last`, [ctx.agency.id, episode.id]);
    if ((o?.tries ?? 0) < 2) out.push(`${count(o?.tries ?? 0, 'unsuccessful attempt')} on file.`);
    if (o?.last && calendarDaysBetween(o.last.slice(0, 10), today) <= 30) out.push(`A contact with the member is on file for ${new Date(`${o.last.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}.`);
  }
  if (means === 'coverage_lost' || means === 'plan_changed') {
    const covered = await query(`select 1 from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(status, 'active') = 'active' and (effective_date is null or effective_date <= $4) and (end_date is null or end_date >= $4) limit 1`, [ctx.agency.id, episode.member_id, episode.payer_id ?? null, today]);
    if (covered.length) out.push('The coverage on file with this plan is still active.');
  }
  if (means === 'deceased') { const m = await getRecord(ctx, 'member', String(episode.member_id), { system: true }); if (!m.date_of_death) out.push('No date of death is on the member’s record.'); }
  return out;
}

/** What still stands between this closing and the next step, in plain words. */
export type Part = 'reasons' | 'discussion' | 'handoff' | 'work' | 'checklist' | 'approval' | 'request' | 'response';
const nameOf = async (userId: string | null): Promise<string | null> => (userId ? (await query<{ name: string }>(`select name from "user" where id = $1`, [userId]))[0]?.name ?? null : null);
/** Visits of this member that still stand on the calendar after the last day of services: whoever ends services and whoever approves it sees them. */
async function visitsAfter(ctx: Ctx, episode: RecordRow, endDate: string | null): Promise<Array<{ id: string; title: string; start_at: Date; repeats: boolean }>> {
  if (!endDate) return [];
  return query(`select c.id, coalesce(nullif(c.title, ''), 'Visit') as title, c.start_at, c.rrule is not null as repeats from o_calendar_event c
    where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and (c.episode_id = $3 or c.episode_id is null) and coalesce(c.status, '') not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'cancelled')
      and (agency_day(c.agency_id, c.start_at) > $4::date or (c.rrule is not null and (c.series_until is null or c.series_until > $4::date))) order by c.start_at limit 20`, [ctx.agency.id, episode.member_id, episode.id, endDate]);
}

/** What the second person reads before approving a closure: the decision as it stands, in the words of the closing page. A closing is no record type, so the review queue asks here. */
export async function reviewFacts(ctx: Ctx, closingId: string): Promise<Array<{ field: string; label: string; from: null; to: string | null }>> {
  const [row] = await query<ClosingRow>(`select ${COLUMNS} from case_closing where agency_id = $1 and id = $2`, [ctx.agency.id, closingId]); if (!row) return [];
  const episode = await getRecord(ctx, 'episode', row.episode_id, { system: true }); const hidden = hiddenFrom(ctx, row); const work = await openWork(ctx, episode); const form = await formState(ctx, row, episode);
  const against = await contradictions(ctx, episode, row.dhcs_reason); const steps = await programSteps(ctx, episode); const n = notice(row.end_date, form.sentOn, todayOf(ctx), await noticeDays(ctx, episode));
  const missing = gaps(row, work, form, n, against, steps).forApproval; const visits = await visitsAfter(ctx, episode, row.end_date); const zone = ctx.agency.timezone;
  const day = (d: string | null) => (d ? usDay(d) : null); const reason = reasonByCode(row.dhcs_reason);
  const lines: Array<[string, string | null]> = [
    ['Case', String(episode.number)], ['Why the review started', row.started_from], ['Decision', row.decision === 'discontinue' ? 'End services' : row.decision === 'continue' ? 'Continue services' : null], ['Reason for the decision', row.decision_reason],
    ['Reason services end', reason ? reason.label : null], ['Details', hidden ? 'Restricted' : row.dhcs_detail], ['Does not fit the record', against.join(' ') || null],
    ['Discussed with the member', row.discussed === true ? `Yes${row.discussed_on ? `, ${day(row.discussed_on)}` : ''}` : row.discussed === false ? 'No' : null], ['Discussion', hidden ? null : row.discussion_note], ['Why there was no discussion', row.no_discussion_reason],
    ['Last day of services', day(row.end_date)], ['Notice to the plan', row.end_date && n.short ? `Fewer than ${count(n.days, 'day')} before the end` : null], ['Why the notice is short', row.short_notice_reason],
    ['Service that takes over', row.receiving_service], ['Level of care', row.level_of_care], ['Handoff', hidden ? null : row.handoff_note],
    ['Open tasks', work.tasks.length ? work.tasks.map((t) => `${t.subject}${row.task_outcomes[t.id] ? ` (${row.task_outcomes[t.id]!.action === 'reassign' ? 'reassigned' : row.task_outcomes[t.id]!.action === 'cancel' ? 'canceled' : 'done'})` : ' (no outcome yet)'}`).join('; ') : 'None'],
    ['Open outgoing referrals', work.referrals.length ? work.referrals.map((r) => `${r.number}${row.referral_outcomes[r.id] ? '' : ' (no outcome yet)'}`).join('; ') : 'None'],
    ['Visits after the last day', visits.length ? visits.map((v) => `${v.title}, ${usDay(dayIn(zone, v.start_at))}${v.repeats ? ' (repeats)' : ''}`).join('; ') : row.end_date ? 'None' : null],
    ['Plan’s discontinuation request', form.required ? (form.form ? `${form.form.number ?? 'Form'}: ${String(form.form.status).replace(/_/g, ' ')}` : 'Not started') : null],
    ['Still missing', missing.length ? missing.join('; ') : null],
  ];
  return lines.filter(([, to]) => to !== null && String(to).trim() !== '').map(([label, to]) => ({ field: label.toLowerCase().replace(/[^a-z]+/g, '_'), label, from: null, to }));
}

function gaps(row: ClosingRow, work: Awaited<ReturnType<typeof openWork>>, form: Awaited<ReturnType<typeof formState>>, n: ReturnType<typeof notice>, against: string[], steps: string[] = []) {
  const todo: Array<{ part: Part; text: string; before: 'approval' | 'close' }> = []; const first = (part: Part, text: string) => todo.push({ part, text, before: 'approval' }); const then = (part: Part, text: string) => todo.push({ part, text, before: 'close' });
  if (!row.dhcs_reason) first('reasons', 'choose the reason services end');
  if (against.length && (row.dhcs_detail ?? '').trim().length < 10) first('reasons', `explain the reason under Details: ${against.join(' ')}`);
  if (work.loopOpen && !row.loop_reason) first('reasons', 'choose the closed-loop referral reason');
  if (row.discussed !== true && !(row.no_discussion_reason ?? '').trim()) first('discussion', 'record the discussion with the member, or why there was none');
  if (!row.end_date) first('handoff', 'enter the date services are to end');
  const tasksLeft = work.tasks.filter((t) => !row.task_outcomes[t.id]);
  if (tasksLeft.length) first('work', `record an outcome for ${tasksLeft.length} open ${tasksLeft.length === 1 ? 'task' : 'tasks'}`);
  const referralsLeft = work.referrals.filter((r) => !row.referral_outcomes[r.id]);
  if (referralsLeft.length) first('work', `record an outcome for ${referralsLeft.length} open ${referralsLeft.length === 1 ? 'referral' : 'referrals'}`);
  const unticked = steps.filter((s) => !row.checklist?.[s]); if (unticked.length) first('checklist', `confirm the closing checklist: ${unticked.join('; ')}`);
  if (row.review_status !== 'approved') then('approval', 'a second person approves the closure');
  if (form.required && !(form.form && ['sent', 'acknowledged'].includes(form.form.status))) then('request', `the plan’s discontinuation request is sent to ${form.plan ?? 'the plan'}`);
  if (form.required && form.form && ['sent', 'acknowledged'].includes(form.form.status) && n.short && !(row.short_notice_reason ?? '').trim()) then('request', `explain why the request was sent with less than ${count(n.days, 'day')}’ notice`);
  if (form.required && row.plan_response !== 'accepted' && !(row.no_response_reason ?? '').trim()) then('response', row.plan_response === 'asked_for_more' ? 'send the plan what it asked for, and record its next response' : row.plan_response === 'not_accepted' ? 'the plan did not accept the request: send it again and record the response, or say why the case closes without it' : 'record the plan’s response, or why the case closes without it');
  const texts = (before: 'approval' | 'close') => todo.filter((t) => t.before === before).map((t) => t.text); return { forApproval: texts('approval'), forClose: texts('close'), todo };
}

/** Everything the closing screen shows for a case. */
export async function closingView(ctx: Ctx, episodeId: string) {
  need(ctx, 'view');
  const episode = await episodeOf(ctx, episodeId);
  const [row] = await query<ClosingRow>(`select ${COLUMNS} from case_closing where agency_id = $1 and episode_id = $2 order by created_at desc limit 1`, [ctx.agency.id, episodeId]);
  const history = await query<{ id: string; status: string; decision: string | null; decision_reason: string | null; decided_by_name: string | null; decided_at: Date | null }>(
    `select id, status, decision, decision_reason, decided_by_name, decided_at from case_closing where agency_id = $1 and episode_id = $2 order by created_at desc offset 1`, [ctx.agency.id, episodeId]);
  const today = todayOf(ctx);
  const work = { ...(await openWork(ctx, episode)), visits: await visitsAfter(ctx, episode, row && OPEN.includes(row.status) ? row.end_date : null) };
  const form = await formState(ctx, row ?? null, episode);
  const n = notice(row?.end_date ?? null, form.sentOn, today, await noticeDays(ctx, episode)); const steps = await programSteps(ctx, episode);
  const goals = await query<{ id: string; goal: string; status: string; progress_pct: number | null }>(
    `select g.id, g.goal, g.status, g.progress_pct::float as progress_pct from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where g.agency_id = $1 and g.deleted_at is null and p.episode_id = $2 and p.deleted_at is null and p.status in ('active', 'closed') order by g.position nulls last, g.created_at`, [ctx.agency.id, episodeId]);
  const [outreach] = await query<{ attempts: number; required: number | null; last: string | null }>(
    `select coalesce(e.outreach_attempts, 0)::int as attempts, e.outreach_attempts_required::int as required, to_char(e.last_contact_on, 'YYYY-MM-DD') as last from o_episode e where e.id = $1`, [episodeId]);
  const { _row, ...formOut } = form;
  void _row;
  const active = row && OPEN.includes(row.status) ? row : null;
  const own = reasonsOf((await rulesFor(query, ctx.agency.id, episode.program_id)).type);
  const against = active ? await contradictions(ctx, episode, active.dhcs_reason) : [];
  return {
    episode: { id: episode.id, number: episode.number, stage: episode.stage, member_id: episode.member_id, closed_on: episode.closed_on ?? null, disposition: episode.disposition ?? null, enrolled_on: episode.enrolled_on ?? null, closure_reason: episode.closure_reason ?? null, care_manager_id: episode.care_manager_id ?? null },
    closing: row ? { ...row, ...(hiddenFrom(ctx, row) ? { dhcs_detail: 'Restricted' } : {}) } : null, history,
    reasons: { dhcs: own.list, dhcsSource: own.source, loop: LOOP_REASONS, loopSource: 'DHCS closed-loop referral guidance: closure reasons a provider reports. “Authorization Denied” is the plan’s and is not offered.', loopOpen: work.loopOpen,
      suggestedLoop: row?.dhcs_reason ? reasonByCode(row.dhcs_reason)?.loop ?? null : null, formNote: 'A person writes the reasons on the plan’s own form. Nothing is copied from here.' },
    restricted: Boolean(row && hiddenFrom(ctx, row)), contradictions: against, checklist: steps.map((s) => ({ step: s, done: row?.checklist?.[s] ?? null })), handover: await handover(ctx, episode, row ?? null), amendments: await amendmentsOf(ctx.agency.id, String(episode.id)),
    plan_notice: { learned_on: episode.plan_notice_learned_on ?? null, sender: form.plan },
    goals: { total: goals.length, met: goals.filter((g) => g.status === 'met').length, list: goals.slice(0, 20) },
    // Attempts and the last contact are part of this decision only when the member could not be reached.
    outreach: reasonByCode(row?.dhcs_reason)?.means === 'unreachable' ? outreach ?? null : null, work, form: formOut, notice: { ...n, fact: ENDED_FACTS[reasonByCode(row?.dhcs_reason)?.means ?? 'other'] ?? null },
    gaps: active ? gaps(active, work, form, n, against, steps) : { forApproval: [], forClose: [], todo: [] },
    // Who has it, or who would get it: the person who sends reads a name, never "your supervisor" when nobody is one.
    approval: { reviewer: row?.review_status === 'pending' ? (await query<{ name: string | null }>(`select u.name from o_review_item i left join "user" u on u.id = i.reviewer_id where i.agency_id = $1 and i.object = 'case_closing' and i.record_id = $2 and i.deleted_at is null order by i.created_at desc limit 1`, [ctx.agency.id, row.id]))[0]?.name ?? null : null, wouldGoTo: await nameOf(await supervisorOf(ctx, ctx.user.id, episodeId)) },
    can: { edit: ctx.can('episode.edit'), review: ctx.can('notes.cosign') }, today,
  };
}

/** What goes with a member who changes to another provider: the care plan copy and what allows sharing it, the referrals still open, and the last contact (PROG-122). */
async function handover(ctx: Ctx, episode: RecordRow, row: ClosingRow | null) {
  // The state's ECM list has no code for a change of provider: it is reported as “Other”, so the hand-over stands there.
  const means = reasonByCode(row?.dhcs_reason)?.means; if (means !== 'provider_changed' && !(means === 'other' && row?.dhcs_reason === '15')) return null; const today = todayOf(ctx);
  const [plan] = await query<{ id: string; number: string }>(`select id, number from o_care_plan where agency_id = $1 and episode_id = $2 and status = 'active' and deleted_at is null limit 1`, [ctx.agency.id, episode.id]); const [consent] = await query<{ id: string; type: string; signed: string | null }>(`select id, type, to_char(signed_on, 'YYYY-MM-DD') as signed from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active', 'expiring') and (type like 'ascmi%' or type = 'release_of_information') order by signed_on desc nulls last limit 1`, [ctx.agency.id, episode.member_id]);
  const [open] = await query<{ n: number }>(`select count(*)::int as n from o_referral_out where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null`, [ctx.agency.id, episode.member_id]); const rule = await ruleFor(query, ctx.agency.id, episode, 'provider_change_days', today);
  return { care_plan: plan ? { number: plan.number, path: `/care-plans/${plan.id}` } : null, consent: consent ? { signed_on: consent.signed, path: `/o/member/${String(episode.member_id)}?tab=chart-consents` } : null, open_referrals: open?.n ?? 0, last_contact_on: episode.last_contact_on ?? null, expected_days: ruleNumber(rule), source: rule?.source ?? null, confirmed: rule?.confirmed ?? false };
}
/** Ticks one step of the agency's own closing checklist, by name. */
export async function confirmStep(ctx: Ctx, id: string, step: string, done: boolean): Promise<ClosingRow> {
  need(ctx, 'edit'); const row = await load(ctx, id); editable(row); const steps = await programSteps(ctx, await episodeOf(ctx, row.episode_id)); if (!steps.includes(step)) throw badRequest('This step is not on the program’s closing checklist.');
  const next = { ...(row.checklist ?? {}) }; if (done) next[step] = { by: ctx.user.name, at: now().toISOString() }; else delete next[step]; return set(ctx, id, { checklist: next });
}
defineAction({
  name: 'confirm_closing_step', title: 'Confirm closing checklist step', effect: 'change', permission: ['episode.edit'], description: 'Confirms or clears one step of the program’s own closing checklist on a case that is closing.', input: z.object({ closing_id: z.uuid().describe('The closing.'), step: z.string().min(1).max(300).describe('The step as the checklist names it.'), done: z.boolean().describe('Confirmed or not.') }),
  run: async (ctx, i) => { await confirmStep(ctx, i.closing_id, i.step, i.done); return { ok: true }; },
});

/** Starts the graduation review. One open closing per case. */
export async function startReview(ctx: Ctx, episodeId: string, from = 'A person started it'): Promise<ClosingRow> {
  need(ctx, 'edit');
  const episode = await episodeOf(ctx, episodeId);
  if (episode.stage === 'closed') throw conflict('This case is already closed. A member who returns gets a new case linked to this one.');
  const [open] = await query<{ id: string }>(`select id from case_closing where agency_id = $1 and episode_id = $2 and status = any($3::text[]) limit 1`, [ctx.agency.id, episodeId, OPEN]);
  if (open) return load(ctx, open.id);
  const [made] = await query<{ id: string }>(`insert into case_closing (agency_id, episode_id, member_id, status, started_from, created_by, created_by_name, created_at, updated_at) values ($1,$2,$3,'review',$4,$5,$6,$7,$7) returning id`,
    [ctx.agency.id, episodeId, episode.member_id, from.slice(0, 200), ctx.user.id, ctx.user.name, now()]);
  return load(ctx, made!.id);
}

/**
 * A decision already made elsewhere starts the closing at its second step: the supervisor approved "unable to reach",
 * so the review's result is on record with their name. The reason they approved is set; a person can still change it.
 */
export async function startDecided(ctx: Ctx, episodeId: string, input: { from: string; why: string; /** What the product knows; the program's own code is chosen from it. */ means?: Means | null }): Promise<ClosingRow | null> {
  const [open] = await query<{ id: string }>(`select id from case_closing where agency_id = $1 and episode_id = $2 and status = any($3::text[]) limit 1`, [ctx.agency.id, episodeId, OPEN]);
  if (open) return null;
  const episode = await getRecord(ctx, 'episode', episodeId, { system: true });
  const [made] = await query<{ id: string }>(
    `insert into case_closing (agency_id, episode_id, member_id, status, started_from, decision, decision_reason, decided_by, decided_by_name, decided_at, dhcs_reason, created_by, created_by_name, created_at, updated_at)
     values ($1,$2,$3,'in_progress',$4,'discontinue',$5,$6,$7,$8,$9,$6,$7,$8,$8) returning id`,
    [ctx.agency.id, episodeId, episode.member_id, fits(input.from, 200, 'from'), input.why, ctx.user.id, ctx.user.name, now(), input.means ? codeFor((await rulesFor(query, ctx.agency.id, episode.program_id)).type, input.means) : null]);
  return load(ctx, made!.id);
}

/** The result of the review: continue with a reason, or discontinue. A member may end ECM at any time. */
export async function decide(ctx: Ctx, id: string, input: { decision: 'continue' | 'discontinue'; reason: string }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (row.status !== 'review') throw conflict('This review was already decided.');
  if (input.reason.trim().length < 10) throw badRequest('Explain in one sentence, based on the goals, the member’s wishes, and the contact record.');
  const base = { decision: input.decision, decision_reason: input.reason.trim(), decided_by: ctx.user.id, decided_by_name: ctx.user.name, decided_at: now() };
  if (input.decision === 'continue') return set(ctx, id, { ...base, status: 'continued' });
  const saved = await set(ctx, id, { ...base, status: 'in_progress' });
  const episode = await episodeOf(ctx, row.episode_id);
  if (episode.stage !== 'closing') await updateRecord(ctx, 'episode', row.episode_id, { stage: 'closing' }, { system: true, reason: `Closing started: ${input.reason.trim()}`.slice(0, 250) });
  return saved;
}

/** The reasons, each chosen by a person in its own list. A suggestion in the other list is only that. */
export async function saveReasons(ctx: Ctx, id: string, input: { dhcsReason: string; detail?: string | null; loopReason?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id); editable(row); if (hiddenFrom(ctx, row)) throw forbidden('This is a safety closure. Only people who may read restricted notes can change its reason.');
  const { type } = await rulesFor(query, ctx.agency.id, (await episodeOf(ctx, row.episode_id)).program_id); const own = reasonsOf(type);
  if (!own.list.some((r) => r.code === input.dhcsReason)) throw badRequest(own.source ? 'Choose one of the state’s discontinuation reasons for this program.' : 'Choose a reason from the list.');
  if (input.loopReason && !LOOP_REASONS.some((r) => r.code === input.loopReason)) throw badRequest('Choose a closed-loop referral reason from the list. “Authorization Denied” is the plan’s own and cannot be reported by a provider.');
  if (reasonByCode(input.dhcsReason)?.means === 'other' && !(input.detail ?? '').trim()) throw badRequest('Describe the reason when you choose “Other”.');
  await mirror(ctx, row, { closure_reason: input.dhcsReason }, 'Reason services end recorded on the closing page');
  return set(ctx, id, { dhcs_reason: input.dhcsReason, dhcs_detail: input.detail?.trim() || null, loop_reason: input.loopReason ?? null, reasons_by: ctx.user.id, reasons_by_name: ctx.user.name, reasons_at: now(), ...again(row) });
}

export async function saveDiscussion(ctx: Ctx, id: string, input: { discussed: boolean; on?: string | null; note?: string | null; whyNot?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id); editable(row);
  const today = todayOf(ctx);
  if (input.discussed) {
    if (!input.on) throw badRequest('Enter the date of the discussion.');
    if (input.on > today) throw badRequest('The discussion date cannot be in the future.');
    if ((input.note ?? '').trim().length < 10) throw badRequest('Write what was discussed: what ends, what support continues and what the member said.');
    await mirror(ctx, row, { closure_discussion: 'held', closure_discussed_on: input.on }, 'Discussion with the member about ending recorded');
    return set(ctx, id, { discussed: true, discussed_on: input.on, discussion_note: input.note!.trim(), no_discussion_reason: null, discussion_by: ctx.user.id, ...again(row) });
  }
  if ((input.whyNot ?? '').trim().length < 10) throw badRequest('Explain why the member couldn’t take part in the decision.');
  await mirror(ctx, row, { closure_discussion: 'not_possible', closure_discussed_on: null }, 'Recorded why the member could not be part of the decision');
  return set(ctx, id, { discussed: false, discussed_on: null, discussion_note: null, no_discussion_reason: input.whyNot!.trim(), discussion_by: ctx.user.id, ...again(row) });
}

export async function saveHandoff(ctx: Ctx, id: string, input: { disposition?: string | null; receivingService?: string | null; levelOfCare?: string | null; note?: string | null; endDate?: string | null; shortNoticeReason?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id); editable(row);
  const patch: Record<string, unknown> = {};
  if (input.receivingService !== undefined) patch.receiving_service = input.receivingService?.trim() || null;
  if (input.levelOfCare !== undefined) patch.level_of_care = input.levelOfCare?.trim() || null;
  if (input.note !== undefined) patch.handoff_note = input.note?.trim() || null;
  if (input.disposition !== undefined) await mirror(ctx, row, { disposition: input.disposition || null }, 'Disposition recorded');
  if (input.shortNoticeReason !== undefined) { patch.short_notice_reason = input.shortNoticeReason?.trim() || null; if (patch.short_notice_reason) await closeTask(ctx, `short_notice:${row.episode_id}`); }
  if (input.endDate !== undefined) {
    const episode = await episodeOf(ctx, row.episode_id);
    const enrolled = episode.enrolled_on ? String(episode.enrolled_on).slice(0, 10) : null;
    if (input.endDate && enrolled && input.endDate < enrolled) throw badRequest('Services cannot end before the member was enrolled.');
    patch.end_date = input.endDate || null; if (patch.end_date !== row.end_date) Object.assign(patch, { end_date_by: ctx.user.id }, again(row));
    await mirror(ctx, row, { planned_end_date: input.endDate || null }, 'Service end date recorded');
  }
  if (!Object.keys(patch).length) return row;
  return set(ctx, id, patch);
}

/** Every open task gets an outcome: done, moved to a named person, or cancelled with a reason. */
export async function resolveTask(ctx: Ctx, id: string, taskId: string, input: { action: 'done' | 'reassign' | 'cancel'; to?: string | null; reason?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id); editable(row);
  const task = await getRecord(ctx, 'task', taskId);
  if (task.episode_id !== row.episode_id) throw badRequest('That task is not on this case.');
  if (input.action === 'reassign' && !input.to) throw badRequest('Choose who takes over the task.');
  if (input.action === 'cancel' && (input.reason ?? '').trim().length < 5) throw badRequest('Cancellation reason is required.');
  if (input.action === 'done' && (input.reason ?? '').trim().length < 3) throw fieldError('reason', 'Write down what was done.');
  if (input.action === 'done') await updateRecord(ctx, 'task', taskId, { status: 'done', outcome: input.reason!.trim() }, { reason: 'Done while closing the case' });
  else if (input.action === 'cancel') await updateRecord(ctx, 'task', taskId, { status: 'cancelled', cancel_reason: fits(input.reason!.trim(), 250, 'reason') }, { reason: 'Canceled while closing the case' });
  else await updateRecord(ctx, 'task', taskId, { assignee_id: input.to, episode_id: null }, { reason: 'Moved to another person while closing the case' });
  return set(ctx, id, { task_outcomes: { ...row.task_outcomes, [taskId]: { action: input.action, reason: input.reason?.trim() || null, to: input.to ?? null, by: ctx.user.name, at: now().toISOString() } } });
}

/** Every open outgoing referral gets an outcome: its loop is closed with a reason, or it is handed over and stays open with the receiving service. */
export async function resolveReferral(ctx: Ctx, id: string, referralId: string, input: { action: 'close' | 'hand_over'; reason?: string | null; note?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id); editable(row);
  if (input.action === 'close') {
    if (!input.reason) throw badRequest('Choose the closed-loop referral reason.');
    const { addReferralStatus, recordReferralOutcome } = await import('../clinical/referrals.js'); const note = (input.note ?? 'Closed while closing the case').trim();
    // One the plan tracks closes with the state's reason, any other with the agency's own outcome.
    if ((await getRecord(ctx, 'referral_out', referralId)).plan_tracked === true) await addReferralStatus(ctx, referralId, { status: 'loop_closed', on: todayOf(ctx), closureReason: input.reason, note });
    else await recordReferralOutcome(ctx, referralId, { outcome: input.reason, date: todayOf(ctx), notes: note });
  } else if ((input.note ?? '').trim().length < 10) throw badRequest('Enter who will follow this referral after the case closes.');
  return set(ctx, id, { referral_outcomes: { ...row.referral_outcomes, [referralId]: { action: input.action, reason: input.reason ?? input.note?.trim() ?? null, by: ctx.user.name, at: now().toISOString() } } });
}

/** A second person approves every closure. The request goes only when nothing is left without an outcome. */
export async function requestApproval(ctx: Ctx, id: string, reviewerId?: string | null): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (row.status === 'awaiting_approval') throw conflict('This closure is already waiting for its reviewer.');
  if (row.status !== 'in_progress') throw conflict(row.status === 'approved' ? 'This closure is already approved.' : 'Decide the graduation review first.');
  const episode = await episodeOf(ctx, row.episode_id);
  const work = await openWork(ctx, episode);
  const form = await formState(ctx, row, episode);
  const missing = gaps(row, work, form, notice(row.end_date, form.sentOn, todayOf(ctx), await noticeDays(ctx, episode)), await contradictions(ctx, episode, row.dhcs_reason), await programSteps(ctx, episode)).forApproval;
  if (missing.length) throw badRequest(`Not ready for approval. Still to do: ${missing.join('; ')}.`);
  const asker = { ...row, review_requested_by: ctx.user.id }; const other = 'recorded part of this closure and can’t approve it. Choose another reviewer.';
  if (reviewerId && wrote(asker, reviewerId)) throw badRequest(`That person ${other}`);
  const member = await getRecord(ctx, 'member', row.member_id, { system: true });
  const reason = reasonByCode(row.dhcs_reason);
  return atOnce(async () => {
    const item = await openReview(ctx, { type: 'closure_request', object: 'case_closing', record_id: id, summary: `Close ${String(episode.number)} for ${String(member._name ?? '')}: ${reason?.label ?? ''}`.trim(), member_id: row.member_id, episode_id: row.episode_id, reviewer_id: reviewerId }); if (!reviewerId && item.reviewer_id && wrote(asker, String(item.reviewer_id))) throw badRequest(`The usual reviewer ${other}`);
    await closeTask(ctx, `closing-returned:${id}`);
    return set(ctx, id, { status: 'awaiting_approval', review_status: 'pending', review_requested_by: ctx.user.id, reviewed_by: null, reviewed_by_name: null, reviewed_at: null, review_comment: null });
  });
}

export async function decideApproval(ctx: Ctx, id: string, decision: 'approved' | 'returned', comment?: string | null): Promise<ClosingRow> {
  if (!ctx.can('notes.cosign')) throw forbidden('Your role cannot approve a closure.');
  const row = await load(ctx, id);
  if (row.review_status !== 'pending') throw badRequest('This closure is not waiting for review.');
  if (row.review_requested_by === ctx.user.id) throw forbidden('You cannot approve your own work.');
  if (decision === 'approved') await (await import('../workforce/supervision.js')).assertSupervises(ctx, row.review_requested_by as string | null);
  if (decision === 'approved' && wrote(row, ctx.user.id)) throw forbidden('You recorded part of this closure. Ask another reviewer to approve it.');
  if (decision === 'returned' && !(comment ?? '').trim()) throw badRequest('Enter what needs to change.');
  const saved = await set(ctx, id, { status: decision === 'approved' ? 'approved' : 'in_progress', review_status: decision, reviewed_by: ctx.user.id, reviewed_by_name: ctx.user.name, reviewed_at: now(), review_comment: comment?.trim() || null });
  await closeReview(ctx, 'case_closing', id, 'closure_request', decision, comment);
  if (decision === 'returned' && row.review_requested_by) await createTask(ctx, { subject: 'Change the closing and send it for approval again', description: comment ?? null, assignee_id: String(row.review_requested_by), member_id: String(row.member_id), episode_id: String(row.episode_id), type: 'review', priority: 'high', due_date: todayOf(ctx), source: 'Review', source_key: `closing-returned:${id}` });
  return saved;
}

/** The plan's answer to the discontinuation request, from the plan's own record, entered by a named person. */
export async function recordPlanResponse(ctx: Ctx, id: string, input: { response: 'accepted' | 'asked_for_more' | 'not_accepted'; on: string; source: string; note?: string | null }): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (!['in_progress', 'approved', 'awaiting_approval'].includes(row.status)) throw conflict('This closing is not open.');
  if (input.on > todayOf(ctx)) throw badRequest('The date of the plan’s response cannot be in the future.');
  const sentOn = (await formState(ctx, row, await episodeOf(ctx, row.episode_id))).sentOn; if (sentOn && input.on < sentOn) throw badRequest('The plan’s response cannot be before the request was sent.');
  if (input.source.trim().length < 3) throw badRequest('Enter the response source, such as the portal, a letter, or a call with a named person.');
  await mirror(ctx, row, { closure_plan_response_on: input.on }, 'The plan’s response to the discontinuation request recorded');
  const saved = await set(ctx, id, { plan_response: input.response, plan_response_on: input.on, plan_response_source: input.source.trim(), plan_response_note: input.note?.trim() || null, plan_response_by: ctx.user.id, plan_response_by_name: ctx.user.name, no_response_reason: null });
  await answerOnForm(ctx, row, input); return saved;
}
/** The plan's response is entered once: it is also the receipt of the form that was sent, and its answer. */
async function answerOnForm(ctx: Ctx, row: ClosingRow, input: { response: string; on: string; source: string; note?: string | null }): Promise<void> {
  const [f] = await query<{ id: string; status: string; answer: string | null }>(`select id, status, answer from o_plan_form where agency_id = $1 and deleted_at is null and episode_id = $2 and form_kind = 'discontinuation' and status in ('sent', 'acknowledged') order by created_at desc limit 1`, [ctx.agency.id, row.episode_id]); if (!f || f.answer) return;
  // Whoever may close the case may record what the plan said about it.
  const acting: Ctx = { ...ctx, can: (p) => p.startsWith('plan_form.') || ctx.can(p) }; const reference = fits(input.source.trim(), 200, 'source');
  if (input.response === 'asked_for_more') { if (f.status === 'sent') await (await import('../planforms/forms.js')).acknowledge(acting, f.id, { reference }); return; }
  const { answerForm } = await import('../planforms/steps.js');
  await answerForm(acting, { form_id: f.id, answer: input.response === 'accepted' ? 'accepted' : 'rejected', on: input.on, reference, note: input.response === 'accepted' ? null : input.note?.trim() || 'Not accepted' });
}
/** And the other way: an answer recorded on the form stands on the closing. */
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'plan_form' || type !== 'updated' || !changes.answer || record.form_kind !== 'discontinuation' || !record.episode_id) return;
  const [row] = await query<ClosingRow>(`select ${COLUMNS} from case_closing where agency_id = $1 and episode_id = $2 and status in ('in_progress', 'awaiting_approval', 'approved') order by created_at desc limit 1`, [ctx.agency.id, record.episode_id]);
  const response = record.answer === 'accepted' ? 'accepted' : 'not_accepted'; if (!row || row.plan_response === response) return; const on = String(record.answered_on instanceof Date ? record.answered_on.toISOString() : record.answered_on).slice(0, 10);
  await mirror(ctx, row, { closure_plan_response_on: on }, 'The plan’s response to the discontinuation request recorded'); await set(ctx, row.id, { plan_response: response, plan_response_on: on, plan_response_source: String(record.answer_reference ?? '') || `Recorded on ${String(record.number)}`, plan_response_note: record.answer_note ?? null, plan_response_by: ctx.user.id, plan_response_by_name: ctx.user.name, no_response_reason: null });
});

export async function closeWithoutResponse(ctx: Ctx, id: string, reason: string): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (!['in_progress', 'approved'].includes(row.status)) throw conflict('This closing is not open.');
  if (reason.trim().length < 10) throw badRequest('Explain why the case is closing without the plan’s response.');
  return set(ctx, id, { no_response_reason: reason.trim() });
}

/**
 * Closes the case: the end date and the state's reason go on the case (the next monthly file reads them), the referral
 * loop is closed with its reason if it was open, the member's open to-dos are cancelled, and the case becomes read-only.
 */
export async function close(ctx: Ctx, id: string): Promise<{ closing: ClosingRow; episode: RecordRow }> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (row.status === 'closed') throw conflict('This case is already closed.');
  if (row.status !== 'approved') throw badRequest('A second person approves the closure before the case is closed.');
  const episode = await episodeOf(ctx, row.episode_id);
  const work = await openWork(ctx, episode);
  const form = await formState(ctx, row, episode);
  const today = todayOf(ctx);
  const g = gaps(row, work, form, notice(row.end_date, form.sentOn, today, await noticeDays(ctx, episode)), await contradictions(ctx, episode, row.dhcs_reason), await programSteps(ctx, episode));
  const missing = [...g.forApproval, ...g.forClose];
  if (missing.length) throw badRequest(`Not ready to close. Still to do: ${missing.join('; ')}.`);
  if (row.end_date! > today) throw badRequest(`Services are set to end on ${row.end_date}. The case closes on or after that day.`);
  // What was still asked about the plan's form ends with the case.
  const rest = await query<{ id: string }>(`select t.id from o_task t join o_plan_form f on f.agency_id = t.agency_id and f.episode_id = t.episode_id and f.form_kind = 'discontinuation' and (t.source_key like 'plan_form:' || f.id || ':%' or t.source_key like 'form_hold:' || f.id || ':%') where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled')`, [ctx.agency.id, row.episode_id]);
  for (const t of rest) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The case was closed' }, { system: true, reason: 'The case was closed' });
  const saved = await updateRecord(ctx, 'episode', row.episode_id, { stage: 'closed', ...endedWithout(episode, row.end_date), discontinuation_recommended_on: form.sentOn ?? (row.decided_at ? dayIn(ctx.agency.timezone, new Date(row.decided_at)) : null), ...(row.dhcs_reason?.startsWith('cs') ? { cs_discontinue_code: row.dhcs_reason.slice(2) } : {}), closed_on: row.end_date, benefit_end: row.end_date, closure_reason: row.dhcs_reason, closure_approved_by: row.reviewed_by, closure_notes: [row.dhcs_detail, row.handoff_note].filter(Boolean).join('\n') || null }, { system: true, reason: `Case closed: ${reasonByCode(row.dhcs_reason)?.label ?? ''}` });
  if (work.loopOpen && work.referral) {
    const { closeWithCase } = await import('../intake/loop.js'); await closeWithCase(ctx, work.referral.id, String(row.end_date), row.loop_reason);
  }
  await query(`update portal_todo set status = 'cancelled', cancel_reason = 'The case was closed', updated_at = $3 where agency_id = $1 and member_id = $2 and status in ('open', 'reported', 'returned')`, [ctx.agency.id, row.member_id, now()]);
  // The tasks that belonged to these to-dos end with them, and the care plan is no longer in effect.
  const asked = await query<{ id: string }>(`select t.id from o_task t join portal_todo p on p.agency_id = t.agency_id and (t.source_key like 'todo:' || p.id || ':%' or t.source_key = 'todo_overdue:' || p.id) where t.agency_id = $1 and p.member_id = $2 and p.status = 'cancelled' and t.deleted_at is null and t.status not in ('done', 'cancelled')`, [ctx.agency.id, row.member_id]);
  for (const t of asked) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The case was closed' }, { system: true, reason: 'The case was closed' });
  const plans = await query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status = 'active'`, [ctx.agency.id, row.episode_id]);
  for (const p of plans) await (await import('../clinical/common.js')).sysUpdate(ctx, 'care_plan', p.id, { status: 'closed' }, 'The case was closed');
  await (await import('../forms/assign.js')).cancelMemberAssignments(ctx, row.member_id, 'The case was closed', row.episode_id);
  if (reasonByCode(row.dhcs_reason)?.means === 'deceased') {
    const { stopMessagesFor } = await import('../clinical/transitions.js');
    await stopMessagesFor(ctx, row.member_id, row.end_date);
  }
  const closing = await set(ctx, id, { status: 'closed', closed_at: now(), closed_by: ctx.user.id, closed_by_name: ctx.user.name });
  await (await import('../documents/record-copies.js')).fileRecordCopies(ctx.agency.id, 1, { object: 'case_closing', id });
  return { closing, episode: saved };
}

/** Stops a closing that should not go on (the member changed their mind, a mistake). The case goes back to Enrolled. */
export async function cancel(ctx: Ctx, id: string, reason: string): Promise<ClosingRow> {
  need(ctx, 'edit');
  const row = await load(ctx, id);
  if (!OPEN.includes(row.status)) throw conflict('This closing is not open.');
  if (reason.trim().length < 10) throw badRequest('Enter why you’re stopping the closure.');
  if (row.review_status === 'pending') await closeReview(ctx, 'case_closing', id, 'closure_request', 'cancelled', reason);
  const episode = await episodeOf(ctx, row.episode_id);
  if (episode.stage === 'closing') await updateRecord(ctx, 'episode', row.episode_id, { stage: episode.enrolled_on ? 'enrolled' : 'outreach', closure_reason: null, planned_end_date: null, closure_discussion: null, closure_discussed_on: null, closure_plan_response_on: null }, { system: true, reason: `Closing stopped: ${reason.trim()}`.slice(0, 250) });
  return set(ctx, id, { status: 'cancelled', decision_reason: [row.decision_reason, `Stopped: ${reason.trim()}`].filter(Boolean).join(' | ') });
}

/**
 * The graduation review is due at the agency's own interval after enrollment or after the last review, and when every
 * goal on the active care plan is met. One task per case and due date goes to the lead care manager. Run daily.
 */
export async function makeGraduationReviews(): Promise<number> {
  const due = await query<{ id: string; agency_id: string; member_id: string; care_manager_id: string | null; number: string; why: string; key: string }>(
    `with base as (
       select e.id, e.agency_id, e.member_id, e.care_manager_id, e.number, e.enrolled_on,
              coalesce(nullif(a.settings->'casework'->>'graduationReviewMonths', '')::int, 6) as months,
              (select agency_day(e.agency_id, max(r.imported_at)) from mig_record r where r.agency_id = e.agency_id and r.record_id = e.id) as brought_on,
              (select agency_day(e.agency_id, max(c.decided_at)) from case_closing c where c.episode_id = e.id and c.status = 'continued') as last_review,
              (select count(*) from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where p.episode_id = e.id and p.deleted_at is null and p.status = 'active' and g.deleted_at is null) as goals,
              (select count(*) from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where p.episode_id = e.id and p.deleted_at is null and p.status = 'active' and g.deleted_at is null and g.status = 'met') as met,
              ($1::timestamptz at time zone coalesce(a.timezone, 'America/Los_Angeles'))::date as today
         from o_episode e join agency a on a.id = e.agency_id join o_program p on p.id = e.program_id
        where e.deleted_at is null and e.stage = 'enrolled' and ${isEcmSql('p')} and e.enrolled_on is not null
          and not exists (select 1 from case_closing c where c.episode_id = e.id and c.status in ('review', 'in_progress', 'awaiting_approval', 'approved')))
     select id, agency_id, member_id, care_manager_id, number,
            case when goals > 0 and goals = met then 'Every goal on the care plan is marked met.' else 'The review interval your agency set has passed.' end as why,
            case when goals > 0 and goals = met then 'goals:' || coalesce(last_review::text, 'first') else 'interval:' || (coalesce(counted_from, enrolled_on) + (months || ' months')::interval)::date::text end as key
       from (select b.*, case when b.last_review is null and b.brought_on is not null then (select max(b.enrolled_on + (k * b.months || ' months')::interval)::date from generate_series(0, 240) k where (b.enrolled_on + (k * b.months || ' months')::interval)::date <= b.brought_on) else b.last_review end as counted_from from base b) base where (goals > 0 and goals = met and (last_review is null or last_review < today - 30)) or (coalesce(counted_from, enrolled_on) + (months || ' months')::interval)::date <= today`, [now()]);
  let made = 0;
  for (const e of due) await inAgency(e.agency_id, async () => {
    if (!e.care_manager_id) return;
    const key = `graduation-review:${e.id}:${e.key}`;
    const [has] = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [e.agency_id, key]);
    if (has) return;
    const ctx = await systemCtx(e.agency_id);
    await createRecord(ctx, 'task', { subject: 'Graduation review: is the member ready to step down?', description: `Case ${e.number}. ${e.why} Open the case, start the graduation review and record the result: continue with a reason, or discontinue. How often this review comes up is your agency’s setting; the state requires no fixed interval.`, assignee_id: e.care_manager_id, member_id: e.member_id, episode_id: e.id, type: 'review', priority: 'normal', status: 'open', due_date: agencyToday(ctx), source: 'Case', source_key: key }, { system: true });
    await notify(e.agency_id, e.care_manager_id, { title: `A graduation review is due for ${e.number}`, body: e.why, link: `/o/episode/${e.id}`, kind: 'action' });
    made += 1;
  });
  return made;
}

/** A case that closes without an enrollment keeps the state's word for why, with the day. */
function endedWithout(episode: Record<string, unknown>, on: string | null): Record<string, unknown> {
  const why = episode.enrolled_on ? null : notTakingPart(episode);
  return why && episode.engagement_status !== why ? { engagement_status: why, engagement_status_date: on, engagement_reason: 'Recorded when the case closed' } : {};
}
