// Supervision: the review queue (co-signatures and approvals), caseload summaries per care
// manager, supervision session notes, and the daily upkeep that raises reminders.
import { calledNameSql } from '../../platform/member-name.js';
import { lateTaskSql } from '../tasks/standing.js';
import { hasRole } from '../../platform/by-role.js';
import { reachOf } from '../../platform/staff-roles.js';
import { authEndingSql, caseOfAuthSql, lastContactSql, noContactSql } from '../casework/standing.js';
import { overdueDaysSql } from '../casework/caseload-fields.js';
import { caseCounts, OPEN_CASE } from '../workforce/caseloads.js';
import { remindLateCosigns } from './note-corrections.js';
import { atOnce, query } from '../../db/client.js';
import { across, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, fieldError, forbidden } from '../../lib/errors.js';
import { createRecord, getRecord, openSql } from '../../platform/engine.js';
import { opensRecord } from '../../platform/opens.js';
import { defineAction } from '../../platform/actions.js';
import { approveCarePlan, returnCarePlan } from './careplans.js';
import { assertChecked, settingsOf, closeReview, createTask, notify, quietCase, sysUpdate, tellReviewer, todayOf } from './common.js';
import { consentUpkeep } from './consents.js';
import { reviewResponse } from './forms.js';
import { cosignNote, returnNote } from './notes.js';
import { remindPlanReviews, remindPlanUpdates } from './plan-work.js';
import { referralUpkeep } from './referrals.js';
import { addDays } from './rules.js';
import { assertCountable, assertSupervises, countSession } from '../workforce/supervision.js';
import { loadWorkforceSettings } from '../workforce/settings.js';
import { z } from 'zod';
import { supervisionSql } from '../../objects/clinical.js';

type Row = Record<string, unknown>;

/** Items waiting for review. Reviewers see their own and unassigned items; "all" shows the whole agency's queue. */
export async function reviewQueue(ctx: Ctx, options: { scope?: 'mine' | 'all' | 'sent'; type?: string; status?: string } = {}) {
  assertCan(ctx, 'review_item.view');
  const scope = options.scope ?? 'mine';
  if (scope !== 'sent' && !ctx.can('notes.cosign')) throw forbidden('The review queue is for supervisors. Choose “Sent” to see what you’re waiting on.');
  const params: unknown[] = [ctx.agency.id, options.status ?? 'pending'];
  const who = scope === 'mine' ? `and (r.reviewer_id = $${params.push(ctx.user.id)} or (r.reviewer_id is null and (r.reviewer_role_id is null or r.reviewer_role_id = $${params.push(ctx.role.id)}))) and r.requested_by <> $${params.length - 1}` : scope === 'sent' ? `and r.requested_by = $${params.push(ctx.user.id)}` : '';
  const type = options.type ? `and r.type = $${params.push(options.type)}` : '';
  const open = reachOf(ctx, 'review_item') === 'all' ? '' : `and (r.reviewer_id = $${params.push(ctx.user.id)} or (r.reviewer_id is null and r.reviewer_role_id = $${params.push(ctx.role.id)}) or r.requested_by = $${params.length - 1} or r.requested_by in (select user_id from staff_account where agency_id = $1 and supervisor_user_id = $${params.length - 1}) or ${openSql(ctx, 'review_item', 'r.id', (v) => `$${params.push(v)}`)})`;
  const rows = await query<Row>(
    `select r.id, r.number, r.type, r.object, r.record_id, r.summary, r.status, r.round, r.requested_at, r.requested_by, ru.name as requested_by_name, r.reviewer_id, coalesce(vu.name, (select name from role where id::text = r.reviewer_role_id)) as reviewer_name, r.due_date,
            r.decided_at, r.comment, r.member_id, ${calledNameSql('m')} as member_name, r.episode_id, r.history
       from o_review_item r left join o_member m on m.id = r.member_id left join "user" ru on ru.id = r.requested_by left join "user" vu on vu.id = r.reviewer_id
      where r.agency_id = $1 and r.deleted_at is null and r.status = $2 ${who} ${type} ${open}
      order by r.requested_at asc limit 500`, params);
  const at = now().getTime();
  const items = rows.map((r): Row & { days_waiting: number | null } => ({ ...r, days_waiting: r.status === 'pending' ? Math.floor((at - new Date(r.requested_at as string).getTime()) / 86_400_000) : null }));
  const counts: Record<string, number> = {};
  for (const r of rows) counts[String(r.type)] = (counts[String(r.type)] ?? 0) + 1;
  return { scope, items, counts, total: items.length };
}

/** One decision endpoint for every kind of review item. An approval never signs a plan form and never ticks an attestation. */
export async function decideReview(ctx: Ctx, itemId: string, decision: 'approved' | 'returned', comment?: string | null) {
  assertCan(ctx, 'notes.cosign');
  const item = await getRecord(ctx, 'review_item', itemId, { system: true });
  if (item.status !== 'pending') throw badRequest('This item was already approved or returned.');
  if (item.requested_by === ctx.user.id) throw forbidden('You cannot review your own work.');
  if (decision === 'returned' && !(comment ?? '').trim()) throw badRequest('Enter what needs to change.');
  if (item.reviewer_role_id && !item.reviewer_id && item.reviewer_role_id !== ctx.role.id && !hasRole(ctx, 'agency_admin')) throw forbidden('This review waits for somebody in the role your agency named for it.');
  if (decision === 'approved') { await assertSupervises(ctx, item.requested_by as string | null); await assertChecked(ctx, String(item.object), String(item.record_id), String(item.type)); }
  const recordId = String(item.record_id);
  if (item.type === 'cosign') return decision === 'approved' ? cosignNote(ctx, recordId, { comment }) : returnNote(ctx, recordId, comment!);
  if (item.type === 'care_plan') return decision === 'approved' ? approveCarePlan(ctx, recordId, comment) : returnCarePlan(ctx, recordId, comment!);
  if (item.object === 'case_closing') { await (await import('../casework/closing.js')).decideApproval(ctx, recordId, decision, comment); return { item: await getRecord(ctx, 'review_item', itemId, { system: true }) }; }
  if (item.object === 'authorization') { await (await import('../casework/authorization.js')).decidePacketReview(ctx, recordId, decision, comment); return { item: await getRecord(ctx, 'review_item', itemId, { system: true }) }; }
  if (item.object === 'plan_form') { await (await import('../planforms/forms.js')).decideReview(ctx, recordId, decision, comment); return { item: await getRecord(ctx, 'review_item', itemId, { system: true }) }; }
  if (item.object === 'form_response' && item.type !== 'screening_override') return reviewResponse(ctx, recordId, decision, comment);
  await closeReview(ctx, String(item.object), recordId, String(item.type), decision, comment);
  if (decision === 'returned') await createTask(ctx, { subject: `Returned for changes: ${String(item.summary ?? item.number)}`, description: comment!.trim(), assignee_id: String(item.requested_by), member_id: item.member_id as string | null, episode_id: item.episode_id as string | null, type: 'review', priority: 'high', source: 'Review', source_key: `review_return:${String(item.object)}:${recordId}`, words: true });
  return { item: await getRecord(ctx, 'review_item', itemId, { system: true }) };
}

/** Moves an item to another reviewer, for example when a staff member's supervisor changes. */
export async function reassignReview(ctx: Ctx, itemId: string, reviewerId: string) {
  assertCan(ctx, 'notes.cosign');
  const item = await getRecord(ctx, 'review_item', itemId, { system: true });
  if (item.status !== 'pending') throw badRequest('This item was already approved or returned.');
  if (reviewerId === item.requested_by) throw badRequest('The person who sent it cannot review it.');
  const person = await query<{ permissions: string[] }>(`select held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, reviewerId]);
  if (!person[0]?.permissions.includes('notes.cosign')) throw badRequest('That person cannot review or co-sign. Choose a supervisor.');
  if (item.episode_id && !(await quietCase(ctx.agency.id, String(item.episode_id))) && !(await opensRecord(ctx.agency.id, reviewerId, 'episode', String(item.episode_id)))) throw fieldError('reviewerId', 'That person cannot open this case. Choose a reviewer who can.');
  await assertSupervises(ctx, item.requested_by as string | null, reviewerId);
  const history = [...((item.history ?? []) as unknown[]), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, action: 'reassigned', to: reviewerId }];
  const saved = await sysUpdate(ctx, 'review_item', itemId, { reviewer_id: reviewerId, reviewer_role_id: null, history, owner_id: reviewerId });
  if (item.object === 'note' && item.type === 'cosign') await sysUpdate(ctx, 'note', String(item.record_id), { cosigner_id: reviewerId });
  if (item.object === 'care_plan') await sysUpdate(ctx, 'care_plan', String(item.record_id), { reviewer_id: reviewerId });
  await tellReviewer(ctx, reviewerId, saved);
  return { item: saved };
}

/**
 * Caseload per care manager: cases by stage, what is overdue, and when each member was last contacted.
 * Counts only: no clinical narrative. Staff see their own; supervisors see everyone's.
 */
export async function caseloadSummary(ctx: Ctx, options: { userId?: string; detail?: boolean } = {}) {
  assertCan(ctx, 'episode.view');
  const supervisor = ctx.can('notes.cosign');
  const userId = supervisor ? options.userId : ctx.user.id;
  const today = todayOf(ctx);
  const monthStart = `${today.slice(0, 7)}-01`;
  const horizon = addDays(today, 30);
  const p: unknown[] = [ctx.agency.id];
  const one = userId ? `and e.care_manager_id = $${p.push(userId)}` : '';
  const month = `$${p.push(monthStart)}::date`; const from = `$${p.push(today)}::date`; const to = `$${p.push(horizon)}::date`;
  const cases = await query<Row>(
    `select e.id as episode_id, e.number, e.stage, e.engagement_status, e.acuity, e.outreach_attempts, coalesce(m.safety_hold, false) as safety_hold, m.spoken_language as language, e.care_manager_id, u.name as care_manager_name, e.member_id, m.first_name, m.last_name, e.assessment_due, e.assessment_done, e.care_plan_due, e.care_plan_done,
            e.next_contact_due, ${overdueDaysSql('e')} as contact_overdue_days, ${lastContactSql('e')} as last_contact_on, ${noContactSql('e', month)} as no_contact,
            (select array_agg(a.id::text) from o_authorization a where ${authEndingSql('a', from, to)} and ${caseOfAuthSql('a', 'e')}) as authorizations_ending,
            (select max(a.end_date) from o_authorization a where a.deleted_at is null and a.status in ('approved', 'partial') and coalesce(a.type, 'initial') <> 'outreach' and ${caseOfAuthSql('a', 'e')}) as authorization_ends
       from o_episode e join o_member m on m.id = e.member_id left join "user" u on u.id = e.care_manager_id
      where e.agency_id = $1 and ${OPEN_CASE} ${one}`, p);
  const counted = await caseCounts(ctx.agency.id, userId ? [userId] : undefined);
  const perUser = async (sql: string) => new Map((await query<{ user_id: string; count: number }>(sql, [ctx.agency.id, today])).map((r) => [r.user_id, r.count]));
  const [overdueTasks, drafts, overdueNotes, pendingCosign, staleReferrals, transitionsDue] = await Promise.all([
    perUser(`select assignee_id as user_id, count(*)::int as count from o_task t where agency_id = $1 and ${lateTaskSql('t', '$2::date')} and assignee_id is not null group by assignee_id`),
    perUser(`select author_id as user_id, count(*)::int as count from o_note where agency_id = $1 and deleted_at is null and status = 'draft' and $2::date is not null group by author_id`),
    query<{ user_id: string; count: number }>(`select author_id as user_id, count(*)::int as count from o_note where agency_id = $1 and deleted_at is null and status = 'draft' and sign_due_at < $2 group by author_id`, [ctx.agency.id, now()]).then((r) => new Map(r.map((x) => [x.user_id, x.count]))),
    perUser(`select author_id as user_id, count(*)::int as count from o_note where agency_id = $1 and deleted_at is null and status = 'pending_cosign' and $2::date is not null group by author_id`),
    perUser(`select follow_up_owner_id as user_id, count(*)::int as count from o_referral_out where agency_id = $1 and deleted_at is null and closed_on is null and sent_on is not null and follow_up_date < $2::date and follow_up_owner_id is not null group by follow_up_owner_id`),
    perUser(`select owner_user_id as user_id, count(*)::int as count from o_transition_event where agency_id = $1 and deleted_at is null and coalesce(status, 'open') = 'open' and discharge_date is not null and follow_up_done_on is null and follow_up_due < $2::date and owner_user_id is not null group by owner_user_id`),
  ]);
  const consentRows = await query<{ member_id: string }>(`select distinct member_id from o_consent where agency_id = $1 and deleted_at is null and signed_on is not null and expires_on between $2::date and $3::date and revocation_effective_on is null and superseded_on is null`, [ctx.agency.id, today, horizon]);
  const expiring = new Set(consentRows.map((r) => r.member_id));
  /** One authorization can belong to two cases of a member; it is counted once for a person. */
  const endingOf = new Map<string, Set<string>>();
  const managers = new Map<string, Row & { stages: Record<string, number>; cases: Row[] }>();
  for (const row of cases) {
    const key = String(row.care_manager_id ?? 'unassigned');
    const entry = managers.get(key) ?? { care_manager_id: row.care_manager_id ?? null, care_manager_name: row.care_manager_name ?? 'Not assigned', total: 0, stages: {}, assessments_overdue: 0, care_plans_overdue: 0, no_contact_this_month: 0, contact_overdue: 0, no_due_date: 0, consents_expiring: 0, authorizations_ending: 0, cases: [] };
    if (!row.care_manager_id) entry.total = Number(entry.total) + 1;
    entry.stages[String(row.stage)] = (entry.stages[String(row.stage)] ?? 0) + 1;
    if (row.assessment_due && !row.assessment_done && String(row.assessment_due) < today) entry.assessments_overdue = Number(entry.assessments_overdue) + 1;
    if (row.care_plan_due && !row.care_plan_done && String(row.care_plan_due) < today) entry.care_plans_overdue = Number(entry.care_plans_overdue) + 1;
    if (row.stage === 'enrolled' && ((!row.assessment_due && !row.assessment_done) || (!row.care_plan_due && !row.care_plan_done))) entry.no_due_date = Number(entry.no_due_date) + 1;
    const noContact = row.no_contact === true;
    if (noContact) entry.no_contact_this_month = Number(entry.no_contact_this_month) + 1;
    if (row.contact_overdue_days) entry.contact_overdue = Number(entry.contact_overdue) + 1;
    if (expiring.has(String(row.member_id))) entry.consents_expiring = Number(entry.consents_expiring) + 1;
    const ending = (row.authorizations_ending as string[] | null) ?? []; const known = endingOf.get(key) ?? new Set<string>(); endingOf.set(key, known); for (const id of ending) known.add(id); entry.authorizations_ending = known.size;
    if (options.detail || userId) entry.cases.push({ ...row, authorizations_ending: ending.length, no_contact_this_month: noContact, days_since_contact: row.last_contact_on ? Math.round((Date.parse(today) - Date.parse(String(row.last_contact_on))) / 86_400_000) : null, consent_expiring: expiring.has(String(row.member_id)) });
    managers.set(key, entry);
  }
  const summary = [...managers.values()].map((m): Row => {
    const id = String(m.care_manager_id ?? '');
    return { ...m, ...(id ? { total: counted.get(id)?.led ?? 0, backup: counted.get(id)?.backup ?? 0 } : { backup: 0 }), overdue_tasks: overdueTasks.get(id) ?? 0, unsigned_notes: drafts.get(id) ?? 0, unsigned_notes_overdue: overdueNotes.get(id) ?? 0, notes_waiting_cosign: pendingCosign.get(id) ?? 0, referrals_follow_up_overdue: staleReferrals.get(id) ?? 0, transitions_follow_up_overdue: transitionsDue.get(id) ?? 0 };
  }).sort((a, b) => String(a.care_manager_name).localeCompare(String(b.care_manager_name)));
  return { today, scope: userId ? 'one' : 'all', managers: summary };
}

// ----- Supervision sessions -----
export async function signSupervision(ctx: Ctx, id: string) {
  const session = await getRecord(ctx, 'supervision_session', id);
  if (session.supervisor_id !== ctx.user.id) throw forbidden('Only the supervisor signs the supervision note.');
  if (session.signed_at) throw badRequest('This supervision note is already signed.');
  if (!String(session.notes ?? '').trim()) throw badRequest('Write the notes before signing.');
  await assertCountable(ctx, session);
  const saved = await atOnce(async () => { const s = await sysUpdate(ctx, 'supervision_session', id, { signed_at: now().toISOString(), signer_name: `${ctx.user.name}${ctx.membership.credentials ? `, ${ctx.membership.credentials}` : ''}` }); await countSession(ctx, s); return s; });
  await notify(ctx, session.supervisee_id as string, 'A supervision note is ready for you to read', 'Open it to acknowledge it.', '/supervision?tab=sessions');
  return { session: saved };
}

export async function acknowledgeSupervision(ctx: Ctx, id: string) {
  // The staff member may not have list access to supervision notes; they can still open and acknowledge their own.
  const session = await getRecord(ctx, 'supervision_session', id, { system: true });
  if (session.supervisee_id !== ctx.user.id) throw forbidden('Only the staff member the session was with can acknowledge it.');
  if (!session.signed_at) throw badRequest('The supervisor has not signed this note yet.');
  if (session.acknowledged_at) return { session };
  return { session: await sysUpdate(ctx, 'supervision_session', id, { acknowledged_at: now().toISOString(), acknowledged_name: ctx.user.name }) };
}

/** Supervision received by a staff member: sessions and total hours, for licensure and trainee tracking. */
export async function supervisionLog(ctx: Ctx, superviseeId: string, from?: string, to?: string) {
  if (superviseeId !== ctx.user.id && !ctx.can('notes.cosign') && !ctx.can('workforce.manage')) throw forbidden();
  // The list holds only the sessions this person may read.
  const args: unknown[] = [ctx.agency.id, superviseeId, from ?? null, to ?? null];
  const mayRead = ctx.can('workforce.manage') ? 'true' : supervisionSql(ctx, 's', (v) => `$${args.push(v)}`);
  const rows = await query<Row>(
    `select s.id, s.number, s.session_date, s.duration_minutes, s.format, s.topics, s.supervisor_id, u.name as supervisor_name, s.signed_at, s.acknowledged_at, s.counts_toward_hours
       from o_supervision_session s left join "user" u on u.id = s.supervisor_id
      where s.agency_id = $1 and s.deleted_at is null and s.supervisee_id = $2 and ($3::date is null or s.session_date >= $3::date) and ($4::date is null or s.session_date <= $4::date) and ${mayRead}
      order by s.session_date desc`, args);
  // The hours come from the one log, so this figure is the one the supervisee sees there.
  const [sum] = await query<{ hours: number }>(`select coalesce(sum(hours), 0)::float as hours from o_supervision_hours where agency_id = $1 and user_id = $2 and deleted_at is null and status = 'approved' and category = any($5::text[]) and ($3::date is null or date >= $3::date) and ($4::date is null or date <= $4::date)`, [ctx.agency.id, superviseeId, from ?? null, to ?? null, (await loadWorkforceSettings(ctx.agency.id)).supervisionCategories]);
  return { superviseeId, sessions: rows, signedSessions: rows.filter((r) => r.signed_at).length, hoursCounted: Math.round(sum!.hours * 100) / 100 };
}

// ----- Daily upkeep -----
/** The day's upkeep for every agency, one after the other, run by the server itself. What it finds for one person is told in one notice with a count (lib/job-notices.ts). */
export async function upkeepAllAgencies(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  for (const a of await across('jobs', () => query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`))) {
    await inAgency(a.id, async () => dailyUpkeep(await systemCtx(a.id))).catch((e: Error) => console.error('Daily upkeep failed', a.id, e));
  }
}
/**
 * Reminders that depend on the calendar (care plan reviews, consents ending, late co-signatures, notes to freeze, referrals with nothing back, partner agreements).
 * Once a day of the agency: the day is noted on the agency before the work, so that a restart or a second server does nothing again. Can also be run by hand.
 */
export async function dailyUpkeep(ctx: Ctx, force = false) {
  const today = todayOf(ctx);
  const [before] = await query<{ day: string | null }>(`select settings->>'daily_upkeep' as day from agency where id = $1`, [ctx.agency.id]);
  const claimed = await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{daily_upkeep}', to_jsonb($2::text)) where id = $1 and coalesce(settings->>'daily_upkeep', '') < $2 returning id`, [ctx.agency.id, today]);
  if (!force && !claimed.length) return { ran: false, today };
  try {
    const consents = await consentUpkeep(ctx); const referrals = await referralUpkeep(ctx); await (await import('../intake/loop.js')).loopUpkeep(ctx); await (await import('../resources/directory.js')).verifyUpkeep(ctx); await (await import('../partners/agreements.js')).agreementUpkeep(ctx);
    const cosigns = await remindLateCosigns(ctx, settingsOf(ctx).cosignDays); const noteRules = await import('./note-rules.js'); await noteRules.remindUnsigned(ctx); await noteRules.freezeOverdue(ctx); await (await import('../eligibility/coverage-ending.js')).tellEndingCoverage(ctx); const planReviews = await remindPlanReviews(ctx) + await remindPlanUpdates(ctx);
    return { ran: true, today, consents, referrals, cosigns, planReviews };
  } catch (error) {
    // Not done: the next look, an hour later, tries again. What was already asked for is not asked twice.
    await query(`update agency set settings = case when $2::text is null then settings - 'daily_upkeep' else jsonb_set(settings, '{daily_upkeep}', to_jsonb($2::text)) end where id = $1`, [ctx.agency.id, before?.day ?? null]);
    throw error;
  }
}

defineAction({
  name: 'record_group_supervision', title: 'Record a group supervision session', effect: 'change', permission: ['supervision_session.create'],
  description: 'Saves one supervision note for each person of a group session, so that each reads and acknowledges their own. All are saved or none.',
  input: z.object({
    supervisee_ids: z.array(z.string()).min(1).max(30).describe('The people who were supervised'),
    session: z.record(z.string(), z.unknown()).describe('The session as for one note: session_date, format, duration_minutes, topics, cases_discussed, action_items'),
  }),
  run: (ctx, i) => atOnce(async () => {
    const ids: string[] = [];
    for (const supervisee_id of i.supervisee_ids) ids.push(String((await createRecord(ctx, 'supervision_session', { ...i.session, supervisee_id })).id));
    return { ids };
  }),
});
