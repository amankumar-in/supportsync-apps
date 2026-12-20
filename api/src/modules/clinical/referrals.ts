// Referrals out and the closed loop: what was sent and on what basis, dated status entries,
// outcomes, follow-ups, aging and reminders when nothing has come back.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { closeTask, createTask, settingsOf, sysUpdate, todayOf } from './common.js';
import { canDiscloseMany, logDisclosure } from './consents.js';
import { addDays, loopClosureReasons, loopEntryProblems, referralAging, toDay, type DisclosureCategory, type LoopEntry } from './rules.js';

type Row = Record<string, unknown>;
const open = (row: Row) => row.loop_status !== 'loop_closed' && !row.outcome;

async function followUpTask(ctx: Ctx, referral: Row, due: string) {
  return createTask(ctx, {
    subject: `Follow up on referral ${referral.number}: has the member been connected?`, due_date: due, assignee_id: (referral.follow_up_owner_id as string | null) ?? ctx.user.id,
    member_id: String(referral.member_id), episode_id: referral.episode_id as string | null, type: 'follow_up', source: 'Referral out', source_key: `referral_out:${referral.id}:follow_up`,
  });
}

/**
 * Creates a referral out. When information about the member is sent with it, the sharing check runs first and the
 * disclosure is logged. A referral that names kinds of information that may not be shared is refused before anything is saved.
 */
export async function createReferralOut(ctx: Ctx, input: Row & { shared_categories?: DisclosureCategory[] }) {
  assertCan(ctx, 'referral_out.create');
  const { shared_categories: categories = [], ...fields } = input;
  const memberId = String(fields.member_id ?? '');
  let decisions: unknown[] = [];
  if (categories.length) {
    const check = await canDiscloseMany(ctx, { memberId, categories, recipientName: (fields.organization_name as string | null) ?? null, recipientOrganizationId: (fields.organization_id as string | null) ?? null, purpose: 'care_coordination' });
    decisions = check.decisions;
    if (!check.allowed) throw badRequest(`This referral cannot include that information. ${check.decisions.filter((d) => !d.allowed).map((d) => d.reason).join(' ')} Send the referral without it, or get the member’s consent first.`);
    if (!fields.consent_basis || fields.consent_basis === 'none') {
      const basis = check.decisions.map((d) => d.basis);
      fields.consent_basis = basis.includes('ascmi_permission') || basis.includes('ab133') ? 'ascmi' : basis.includes('release_of_information') ? 'release' : 'treatment';
      fields.consent_id = check.decisions.find((d) => d.consent_id)?.consent_id ?? null;
    }
  }
  let referral = await createRecord(ctx, 'referral_out', fields);
  if (categories.length && ctx.can('disclosure.create')) {
    const logged = await logDisclosure(ctx, { memberId, episodeId: referral.episode_id as string | null, recipientName: String(referral.organization_name ?? 'Receiving organization'), recipientOrganizationId: referral.organization_id as string | null, purpose: 'care_coordination', purposeDetail: `Referral ${referral.number}`, categories, description: String(referral.what_was_sent ?? `Referral for ${referral.service}`), route: referral.route as string | null, referralOutId: referral.id });
    referral = await sysUpdate(ctx, 'referral_out', referral.id, { disclosure_id: logged.disclosure.id });
  }
  const entry: LoopEntry = { status: 'pending', on: toDay(referral.sent_on) ?? todayOf(ctx), by: ctx.user.id, by_name: ctx.user.name, recorded_at: now().toISOString(), note: 'Referral sent' };
  // For a service the plan must authorize, the state's statuses start only after the plan's decision: no entry yet.
  const tracked = referral.plan_tracked === true && !referral.authorization_decision_on;
  referral = await sysUpdate(ctx, 'referral_out', referral.id, tracked ? { status_history: [] } : { status_history: [entry], last_status_on: entry.on, loop_status: 'pending' });
  if (referral.follow_up_date) {
    const task = await followUpTask(ctx, referral, String(toDay(referral.follow_up_date)));
    referral = await sysUpdate(ctx, 'referral_out', referral.id, { follow_up_task_id: task.id });
  }
  return { referral, sharingCheck: decisions };
}

/** Adds a dated status entry by a named person. Earlier entries are never changed. */
export async function addReferralStatus(ctx: Ctx, id: string, input: { status: string; on?: string; closureReason?: string | null; note?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id);
  const history = ((referral.status_history ?? []) as LoopEntry[]);
  const on = input.on ?? todayOf(ctx);
  const { problems, warnings } = loopEntryProblems(history, { status: input.status, on, closure_reason: input.closureReason }, {
    today: todayOf(ctx), plan_authorized: referral.plan_tracked === true, authorization_decision_on: toDay(referral.authorization_decision_on), plan_denied: referral.plan_denied === true,
  });
  if (problems.length) throw badRequest(problems.join(' '));
  const entry: LoopEntry = { status: input.status as LoopEntry['status'], on, by: ctx.user.id, by_name: ctx.user.name, closure_reason: input.closureReason ?? null, note: input.note ?? null, recorded_at: now().toISOString() };
  const closed = input.status === 'loop_closed';
  const saved = await sysUpdate(ctx, 'referral_out', id, {
    status_history: [...history, entry], loop_status: input.status, last_status_on: on,
    ...(closed ? { closure_reason: input.closureReason, closed_on: on, ...(input.closureReason === '1' && !referral.first_service_on ? { first_service_on: on } : {}) } : {}),
  });
  if (closed) await closeTask(ctx, `referral_out:${id}:follow_up`);
  return { referral: saved, warnings, closureReasonLabel: closed ? loopClosureReasons[String(input.closureReason)] : null };
}

/** The agency's own outcome for a referral that the plan does not track. */
export async function recordReferralOutcome(ctx: Ctx, id: string, input: { outcome: string; date?: string; notes?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id);
  if (referral.plan_tracked === true) throw badRequest('This referral follows the state’s referral statuses. Record a status instead of an outcome.');
  if (referral.outcome) throw badRequest('The outcome is already recorded. A new need is a new linked referral.');
  const date = input.date ?? todayOf(ctx);
  if (date > todayOf(ctx)) throw badRequest('The outcome date cannot be in the future.');
  const saved = await updateRecord(ctx, 'referral_out', id, { outcome: input.outcome, outcome_date: date, outcome_notes: input.notes ?? null, ...(input.outcome === 'connected' && !referral.first_service_on ? { first_service_on: date } : {}) });
  const done = await sysUpdate(ctx, 'referral_out', id, { closed_on: date, follow_up_date: null });
  await closeTask(ctx, `referral_out:${id}:follow_up`);
  return { referral: { ...saved, ...done } };
}

/** Records that someone checked on the referral and sets the next follow-up. */
export async function recordReferralFollowUp(ctx: Ctx, id: string, input: { note: string; nextDate?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id);
  if (!open(referral)) throw badRequest('This referral is closed.');
  if (!input.note.trim()) throw badRequest('Write what you found out.');
  const today = todayOf(ctx);
  const next = input.nextDate ?? addDays(today, settingsOf(ctx).referralFollowUpDays);
  if (next < today) throw badRequest('The next follow-up date is in the past.');
  await closeTask(ctx, `referral_out:${id}:follow_up`);
  const task = await followUpTask(ctx, referral, next);
  const notes = [referral.outcome_notes, `${today} ${ctx.user.name}: ${input.note.trim()}`].filter(Boolean).join('\n');
  await updateRecord(ctx, 'referral_out', id, { outcome_notes: notes, follow_up_date: next });
  const saved = await sysUpdate(ctx, 'referral_out', id, { follow_up_count: Number(referral.follow_up_count ?? 0) + 1, follow_up_task_id: task.id });
  return { referral: saved };
}

/** A later need after a closed loop is a new referral linked to the earlier one. */
export async function reReferral(ctx: Ctx, id: string) {
  const earlier = await getRecord(ctx, 'referral_out', id);
  if (open(earlier)) throw badRequest('The earlier referral is still open.');
  return createReferralOut(ctx, { member_id: earlier.member_id, episode_id: earlier.episode_id, service: earlier.service, service_detail: earlier.service_detail, organization_id: earlier.organization_id, organization_name: earlier.organization_name, plan_tracked: earlier.plan_tracked, prior_referral_id: id, consent_basis: earlier.consent_basis, consent_id: earlier.consent_id, goal_id: earlier.goal_id });
}

export async function referralWorklist(ctx: Ctx, options: { mine?: boolean; memberId?: string } = {}) {
  assertCan(ctx, 'referral_out.view');
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const params: unknown[] = [ctx.agency.id];
  const mine = options.mine ? `and (r.follow_up_owner_id = $${params.push(ctx.user.id)} or r.sent_by = $${params.length})` : '';
  const member = options.memberId ? `and r.member_id = $${params.push(options.memberId)}` : '';
  const rows = await query<Row>(
    `select r.id, r.number, r.service, r.service_detail, r.organization_name, r.sent_on, r.loop_status, r.last_status_on, r.plan_tracked, r.authorization_decision_on, r.follow_up_date, r.follow_up_owner_id, u.name as follow_up_owner_name,
            r.follow_up_count, r.priority, r.member_id, m.first_name, m.last_name, r.episode_id
       from o_referral_out r join o_member m on m.id = r.member_id left join "user" u on u.id = r.follow_up_owner_id
      where r.agency_id = $1 and r.deleted_at is null and r.loop_status <> 'loop_closed' and r.outcome is null ${mine} ${member}
      order by r.follow_up_date asc nulls last, r.sent_on asc limit 1000`, params);
  const referrals = rows.map((r): Row & { aging: ReturnType<typeof referralAging>; follow_up_overdue: boolean; waiting_for_plan_decision: boolean } => {
    const aging = referralAging(String(toDay(r.sent_on) ?? today), toDay(r.last_status_on), today, settings.referralStaleDays);
    return { ...r, aging, follow_up_overdue: Boolean(r.follow_up_date && String(toDay(r.follow_up_date)) < today), waiting_for_plan_decision: r.plan_tracked === true && !r.authorization_decision_on };
  });
  const bucket = (b: string) => referrals.filter((r) => r.aging.bucket === b).length;
  return { staleDays: settings.referralStaleDays, referrals, counts: { open: referrals.length, stale: referrals.filter((r) => r.aging.stale).length, followUpOverdue: referrals.filter((r) => r.follow_up_overdue).length, under30: bucket('under_30'), from30: bucket('30_to_59'), from60: bucket('60_to_89'), from90: bucket('90_plus') } };
}

/** Daily upkeep: an open referral with nothing back gets a reminder task when its follow-up date arrives or it goes stale. */
export async function referralUpkeep(ctx: Ctx): Promise<{ reminders: number }> {
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const rows = await query<Row>(`select id, number, member_id, episode_id, follow_up_owner_id, follow_up_date, sent_on, last_status_on from o_referral_out where agency_id = $1 and deleted_at is null and loop_status <> 'loop_closed' and outcome is null`, [ctx.agency.id]);
  let reminders = 0;
  for (const row of rows) {
    const aging = referralAging(String(toDay(row.sent_on) ?? today), toDay(row.last_status_on), today, settings.referralStaleDays);
    const due = row.follow_up_date && String(toDay(row.follow_up_date)) <= today;
    if (!due && !aging.stale) continue;
    const before = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `referral_out:${row.id}:follow_up`]);
    if (before.length) continue;
    await followUpTask(ctx, row, today);
    reminders++;
  }
  return { reminders };
}
