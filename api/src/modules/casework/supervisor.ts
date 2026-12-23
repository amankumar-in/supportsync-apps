// Supervisor dashboard (research appendix A, CM-S19 and CM-101; requirements TASK-233 to TASK-239): counts only, no
// member names or narrative, each opening the list behind it (which applies the supervisor's own access). Covers
// pending referrals and unassigned cases, missed outreach, assessments and care plans due, authorization windows, open
// transitions, items awaiting approval and holds (billing holds as counts), plus workload by staff member, clocks at
// risk by source label and return-file readiness. Limited to the supervisor's team when they have one (TASK-239).
import { addDays, dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';


export async function supervisorDashboard(ctx: Ctx, scope: 'team' | 'all') {
  const today = dayIn(ctx.agency.timezone, now());
  const A = ctx.agency.id;
  const team = scope === 'team' && ctx.membership.team_id ? ctx.membership.team_id : null;
  // Episodes in scope: the team's care managers' cases (or everything when no team or "all").
  const scopeSql = team ? `and (e.care_manager_id in (select user_id from membership where agency_id = $1 and team_id = '${team.replace(/[^0-9a-f-]/gi, '')}') or e.care_manager_id is null)` : '';
  /** The records behind a tile, so that its list opens with exactly those. */
  const list = async (sql: string, params: unknown[] = [A]) => (await query<{ id: string }>(`${sql} limit 1000`, params)).map((r) => r.id);
  const one = async (sql: string, params: unknown[] = [A]) => Number((await query<{ n: number }>(sql, params))[0]?.n ?? 0);
  const open = `o_episode e where e.agency_id = $1 and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' ${scopeSql}`;

  const [pendingReferrals, unassigned, missedOutreach, assessmentsDue, carePlansDue, authWindows, transitions, approvals, reviews, held, workload, clocks, rtf] = await Promise.all([
    list(`select r.id from o_referral r where r.agency_id = $1 and r.deleted_at is null and r.direction = 'in' and r.status in ('new','in_review','waiting')`),
    list(`select e.id from ${open} and e.care_manager_id is null`),
    // In outreach, assigned more than 7 days ago, and no attempt in the last 7 days.
    list(`select e.id from ${open} and e.stage = 'outreach' and coalesce(e.assigned_on, agency_day(e.agency_id, e.created_at)) < $2::date
          and not exists (select 1 from o_outreach_attempt o where o.episode_id = e.id and o.deleted_at is null and coalesce(o.not_billable_reason, '') <> 'no_contact_consent' and agency_day(o.agency_id, o.attempted_at) >= $2::date)`, [A, addDays(today, -7)]),
    list(`select e.id from ${open} and e.assessment_done is null and e.assessment_due is not null and e.assessment_due <= $2::date`, [A, addDays(today, 7)]),
    list(`select e.id from ${open} and e.care_plan_done is null and e.care_plan_due is not null and e.care_plan_due <= $2::date`, [A, addDays(today, 7)]),
    list(`select a.id from o_authorization a join ${open.replace('o_episode e where', 'o_episode e on e.id = a.episode_id where')} and a.deleted_at is null and a.status in ('approved','partial') and coalesce(a.type, 'initial') <> 'outreach' and a.end_date between $2::date and $3::date`, [A, today, addDays(today, 30)]),
    one(`select count(*)::int as n from o_transition_event t where t.agency_id = $1 and t.deleted_at is null and t.follow_up_done_on is null and t.discharge_date is not null and coalesce(t.status, 'open') = 'open'`),
    one(`select count(*)::int as n from approval_request where agency_id = $1 and status = 'pending'`),
    one(`select count(*)::int as n from o_review_item where agency_id = $1 and deleted_at is null and status = 'pending' and (reviewer_id = $2 or reviewer_id is null)`, [A, ctx.user.id]),
    // Billing holds as a count only (CM-101); the list behind it is for people who may see charges.
    one(`select count(*)::int as n from o_service_line where agency_id = $1 and deleted_at is null and status = 'held'`),
    query<{ user_id: string; caseload: number; overdue_tasks: number; no_contact: number }>(
      `select m.user_id,
              (select count(*)::int from o_episode e where e.agency_id = $1 and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' and e.care_manager_id = m.user_id) as caseload,
              (select count(*)::int from o_task t where t.agency_id = $1 and t.deleted_at is null and t.assignee_id = m.user_id and t.status in ('open','in_progress','waiting') and t.due_date < $2::date) as overdue_tasks,
              (select count(*)::int from o_episode e where e.agency_id = $1 and e.deleted_at is null and e.stage in ('outreach','enrolled') and e.care_manager_id = m.user_id and (e.last_contact_on is null or e.last_contact_on < $3::date)) as no_contact
         from membership m join role r on r.id = m.role_id
        where m.agency_id = $1 and m.status = 'active' and r.key in ('care_manager','clinician','trainee','supervisor') ${team ? `and m.team_id = '${team.replace(/[^0-9a-f-]/gi, '')}'` : ''}
        order by 2 desc`, [A, today, `${today.slice(0, 7)}-01`]),
    query<{ label: string | null; confirmed: boolean; overdue: number; soon: number }>(
      `select s.deadline->>'label' as label, coalesce((s.deadline->>'confirmed')::boolean, false) as confirmed,
              count(*) filter (where s.due_date < $2::date)::int as overdue, count(*) filter (where s.due_date >= $2::date)::int as soon
         from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active'
        where s.agency_id = $1 and s.status in ('available','in_progress','blocked') and s.due_date is not null and s.due_date <= $3::date
        group by 1, 2 order by 1`, [A, today, addDays(today, 3)]),
    query<{ status: string; number: string; error_count: number | null; warning_count: number | null; period_start: string | null }>(
      `select status, number, error_count, warning_count, to_char(period_start, 'YYYY-MM-DD') as period_start from o_exchange_file
        where agency_id = $1 and deleted_at is null and kind = 'ECM_RTF' and direction = 'outbound' order by created_at desc limit 1`, [A]),
  ]);
  return {
    today, scope: team ? 'team' : 'all', hasTeam: Boolean(ctx.membership.team_id),
    counts: { pendingReferrals: pendingReferrals.length, unassigned: unassigned.length, missedOutreach: missedOutreach.length, assessmentsDue: assessmentsDue.length, carePlansDue: carePlansDue.length, authWindows: authWindows.length, transitions, approvals, reviews, held },
    lists: { pendingReferrals, unassigned, missedOutreach, assessmentsDue, carePlansDue, authWindows } as Record<string, string[]>,
    workload, clocks, returnFile: rtf[0] ?? null,
  };
}
