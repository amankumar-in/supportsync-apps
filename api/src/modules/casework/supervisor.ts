// Supervisor dashboard (research appendix A, CM-S19 and CM-101; requirements TASK-233 to TASK-239, REPT-181 to REPT-184): counts only, no member names or narrative. A count holds exactly the
// records that the supervisor may open, and opens the list of them. Referrals by age and without a status update, cases, plan forms, billing, what waits for approval, deadlines by source,
// workload by staff member and the return file. Limited to the supervisor's team or to one program when they choose so (TASK-239).
// What counts as a contact and as an authorization that is ending is defined in standing.ts, for this page, supervision, My work and the reports.
import { lateTaskSql } from '../tasks/standing.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { visibleIds } from '../../platform/engine.js';
import { caseCounts, NO_CASES, OPEN_CASE } from '../workforce/caseloads.js';
import { rowsToFixSql } from '../exchange/keys.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { ECM_TYPES } from './program-rules.js';
import { authEndingSql, caseOfAuthSql, contactsSql, noContactSql } from './standing.js';

/** Days by which a referral's status is due at the plan: an update at least monthly (DHCS Closed-Loop Referral Implementation Guidance, pp. 31 to 33). */
const STATUS_DAYS = 31;
const ENDING_DAYS = 30; const DUE_DAYS = 7;

export async function supervisorDashboard(ctx: Ctx, scope: 'team' | 'all', programId: string | null = null, siteId: string | null = null) {
  const today = dayIn(ctx.agency.timezone, now()); const monthStart = `${today.slice(0, 7)}-01`; const A = ctx.agency.id;
  const team = scope === 'team' && ctx.membership.team_id ? ctx.membership.team_id : null;
  /** $1 agency, $2 team or null, $3 program or null, $4 today, then what the question needs. A question may leave some of them unused, so their types are given first. */
  const ask = <T>(sql: string, ...more: unknown[]) => query<T>(`with given as (select $1::uuid, $2::uuid, $3::uuid, $4::date) ${sql}`, [A, team, programId, today, ...more]);
  const staff = (column: string) => `($2::uuid is null or ${column} is null or ${column} in (select user_id from membership where agency_id = $1 and team_id = $2::uuid))`;
  const program = (column: string) => `($3::uuid is null or ${column} = $3::uuid)`;
  // The route reads the site as an ID; nothing else reaches this text.
  if (siteId && !/^[0-9a-f-]{36}$/i.test(siteId)) throw new Error('Bad site');
  const mine = (e: string) => `${e}.agency_id = $1 and ${e}.deleted_at is null and ${staff(`${e}.care_manager_id`)} and ${program(`${e}.program_id`)}${siteId ? ` and ${e}.site_id = '${siteId}'` : ''}`;
  const open = `from o_episode e where ${mine('e')} and ${OPEN_CASE}`;
  const whole = siteId ? 'false' : '($2::uuid is null and $3::uuid is null)';
  const byCase = (t: string) => `(${whole} or exists (select 1 from o_episode ce where ce.id = ${t}.episode_id and ${mine('ce')}))`;
  const referral = `from o_referral r where r.agency_id = $1 and r.deleted_at is null and r.direction is distinct from 'out' and ${staff('r.owner_id')} and ${program('r.program_id')}`;
  const received = `coalesce(agency_day(r.agency_id, r.received_at), agency_day(r.agency_id, r.created_at))`;
  /** The records behind a count: only those this person may open. */
  const list = async (object: string, sql: string, ...more: unknown[]): Promise<string[]> => {
    if (!ctx.can(`${object}.view`)) return [];
    const ids = [...new Set((await ask<{ id: string }>(sql, ...more)).map((r) => r.id))]; if (!ids.length) return ids;
    const seen = await visibleIds(ctx, object, ids); return ids.filter((id) => seen.has(id));
  };
  const one = async (sql: string, ...more: unknown[]) => Number((await ask<{ n: number }>(sql, ...more))[0]?.n ?? 0);
  const waiting = `${referral} and r.status in ('new', 'in_review', 'waiting')`; const form = `from o_plan_form p where p.agency_id = $1 and p.deleted_at is null and ${byCase('p')}`;

  const lists: Record<string, string[]> = Object.fromEntries(await Promise.all(Object.entries({
    // Referrals nobody accepted or declined yet, by days since they came in.
    referrals30: list('referral', `select r.id ${waiting} and $4::date - ${received} <= 30`),
    referrals60: list('referral', `select r.id ${waiting} and $4::date - ${received} between 31 and 60`),
    referrals90: list('referral', `select r.id ${waiting} and $4::date - ${received} between 61 and 90`),
    referralsOlder: list('referral', `select r.id ${waiting} and $4::date - ${received} > 90`),
    noStatus: list('referral', `select r.id ${referral} and r.payer_id is not null and r.status not in ('declined', 'duplicate') and r.loop_status is distinct from 'loop_closed'
      and exists (select 1 from o_program g where g.id = r.program_id and g.type = any($6::text[])) and $4::date - coalesce(r.loop_status_date, ${received}) > $5::int`, STATUS_DAYS, [...ECM_TYPES, 'cs']),
    unassigned: list('episode', `select e.id ${open} and e.care_manager_id is null`),
    // In outreach, assigned more than 7 days ago, and no attempt in the last 7 days.
    missedOutreach: list('episode', `select e.id ${open} and e.stage = 'outreach' and coalesce(e.assigned_on, agency_day(e.agency_id, e.created_at)) < $5::date
      and not exists (select 1 from o_outreach_attempt o where o.episode_id = e.id and ${attemptCountsSql('o')} and agency_day(o.agency_id, o.attempted_at) >= $5::date)`, addDays(today, -7)),
    noContact: list('episode', `select e.id ${open} and ${noContactSql('e', '$5::date')}`, monthStart),
    assessmentsDue: list('episode', `select e.id ${open} and e.assessment_done is null and e.assessment_due <= $5::date`, addDays(today, DUE_DAYS)),
    carePlansDue: list('episode', `select e.id ${open} and e.care_plan_done is null and e.care_plan_due <= $5::date`, addDays(today, DUE_DAYS)),
    authWindows: list('authorization', `select a.id from o_authorization a where a.agency_id = $1 and ${authEndingSql('a', '$4::date', '$5::date')} and exists (select 1 from o_episode e where ${caseOfAuthSql('a', 'e')} and ${mine('e')})`, addDays(today, ENDING_DAYS)),
    transitions: list('transition_event', `select t.id from o_transition_event t where t.agency_id = $1 and t.deleted_at is null and t.follow_up_done_on is null and t.discharge_date is not null and coalesce(t.status, 'open') = 'open' and ${byCase('t')}`),
    cosign: list('note', `select n.id from o_note n where n.agency_id = $1 and n.deleted_at is null and n.status = 'pending_cosign' and ${byCase('n')}`),
    // Plan forms that stand still, by why.
    formsReview: list('plan_form', `select p.id ${form} and p.status = 'draft' and p.review_status = 'pending'`),
    formsReturned: list('plan_form', `select p.id ${form} and p.status = 'draft' and p.review_status = 'returned'`),
    formsUnsent: list('plan_form', `select p.id ${form} and p.status = 'finalized'`),
    formsRejected: list('plan_form', `select p.id ${form} and p.status = 'rejected' and not exists (select 1 from o_plan_form x where x.agency_id = $1 and x.correction_of_id = p.id and x.deleted_at is null and x.status <> 'cancelled')`),
  }).map(async ([key, ids]) => [key, await ids] as const)));

  const [holds] = await ask<{ n: number }>(`select count(*)::int as n from form_hold h where h.agency_id = $1 and h.cleared_at is null and ${byCase('h')}`);
  const sites = await query<{ id: string; name: string }>(`select id, name from o_site s where s.agency_id = $1 and s.deleted_at is null and exists (select 1 from o_episode e where e.agency_id = $1 and e.site_id = s.id and ${OPEN_CASE}) order by name`, [A]);
  const [approvals, reviews, held, rejected, workload, clocks, rtf, programs, cases] = await Promise.all([
    one(`select count(*)::int as n from approval_request where agency_id = $1 and status = 'pending'`),
    one(`select count(*)::int as n from o_review_item t where t.agency_id = $1 and t.deleted_at is null and t.status = 'pending' and (t.reviewer_id = $5 or t.reviewer_id is null)`, ctx.user.id),
    // Billing holds as a count only (CM-101); the list behind it is for people who may see charges.
    one(`select count(*)::int as n from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and ${byCase('l')}`),
    ask<{ cause: string | null; n: number; ids: string[] }>(
      `select w.root_cause as cause, count(*)::int as n, array_agg(w.id::text) as ids from o_work_item w where w.agency_id = $1 and w.deleted_at is null and w.type = 'rejection' and coalesce(w.status, 'open') not in ('resolved', 'written_off') and (${whole} or exists (select 1 from o_service_line l where l.agency_id = $1 and l.claim_id = w.claim_id and l.deleted_at is null and ${byCase('l')})) group by 1 order by 2 desc, 1`),
    ask<{ user_id: string; caseload: number; high_acuity: number; enrolled: number; contacts: number; overdue_tasks: number; no_contact: number; clocks_at_risk: number; holds: number }>(
      `select m.user_id, coalesce(c.caseload, 0) as caseload, coalesce(c.enrolled, 0) as enrolled, coalesce(c.contacts, 0) as contacts, coalesce(c.no_contact, 0) as no_contact, coalesce(c.high_acuity, 0) as high_acuity,
              (select count(*)::int from o_task t where t.agency_id = $1 and t.assignee_id = m.user_id and ${lateTaskSql('t', '$4::date')}) as overdue_tasks,
              -- Of the cases they lead: deadlines that are due soon or past, and holds on forms and on services to bill.
              (select count(*)::int from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active' and i.subject_object = 'episode' join o_episode ce on ce.id::text = i.subject_id::text
                where s.agency_id = $1 and s.status in ('available','in_progress','blocked') and s.due_date <= $4::date + coalesce((s.deadline->>'warnDays')::int, 3) and ${mine('ce')} and ce.care_manager_id = m.user_id) as clocks_at_risk,
              (select count(*)::int from form_hold h join o_episode ce on ce.id = h.episode_id where h.agency_id = $1 and h.cleared_at is null and ${mine('ce')} and ce.care_manager_id = m.user_id)
                + (select count(*)::int from o_service_line l join o_episode ce on ce.id = l.episode_id where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and ${mine('ce')} and ce.care_manager_id = m.user_id) as holds
         from membership m join role r on r.id = m.role_id
         left join lateral (select count(*)::int as caseload, count(*) filter (where e.acuity in ('high', 'urgent'))::int as high_acuity, count(*) filter (where e.stage = 'enrolled')::int as enrolled, count(*) filter (where ${noContactSql('e', '$5::date')})::int as no_contact,
                                   (sum(${contactsSql('e', '$5::date', '$4::date')}) filter (where e.stage = 'enrolled'))::int as contacts
                              ${open} and e.care_manager_id = m.user_id) c on true
        where m.agency_id = $1 and m.status = 'active' and coalesce(r.based_on, r.key) in ('care_manager','clinician','trainee','supervisor') and ($2::uuid is null or m.team_id = $2::uuid)`, monthStart),
    // A deadline is met when the step was finished by its date, and missed when it was not. Those of this month so far, beside what is due next and what is overdue now.
    ask<{ label: string | null; confirmed: boolean; at_risk: number; due: number; overdue: number; met: number; missed: number }>(
      `select * from (select s.deadline->>'label' as label, coalesce((s.deadline->>'confirmed')::boolean, false) as confirmed,
              count(*) filter (where s.live and s.due_date between $4::date and $4::date + coalesce((s.deadline->>'warnDays')::int, 3))::int as at_risk,
              count(*) filter (where s.live and s.due_date between $4::date and $6::date)::int as due, count(*) filter (where s.live and s.due_date < $4::date and coalesce(s.deadline->>'party', 'agency') = 'agency')::int as overdue,
              count(*) filter (where s.due_date between $5::date and $4::date and s.done <= s.due_date)::int as met,
              count(*) filter (where s.due_date between $5::date and $4::date - 1 and (s.live or s.done > s.due_date) and coalesce(s.deadline->>'party', 'agency') = 'agency')::int as missed
         from (select s.deadline, s.due_date, i.status = 'active' and s.status in ('available','in_progress','blocked') as live, case when s.status = 'done' then agency_day(s.agency_id, s.completed_at) end as done
                 from wf_step s join wf_instance i on i.id = s.instance_id and i.status <> 'cancelled'
                where s.agency_id = $1 and s.due_date is not null and s.due_date <= $6::date and (s.status in ('available','in_progress','blocked') or s.due_date >= $5::date)
                  and (${whole} or exists (select 1 from o_episode ce where i.subject_object = 'episode' and ce.id::text = i.subject_id::text and ${mine('ce')}))) s
        group by 1, 2) x where due + overdue + met + missed > 0 order by confirmed desc, label`, monthStart, addDays(today, DUE_DAYS)),
    query<{ status: string; number: string; rows_to_fix: number; period_start: string | null }>(
      `select f.id, f.status, f.number, ${rowsToFixSql('f')} as rows_to_fix, to_char(f.period_start, 'YYYY-MM-DD') as period_start from o_exchange_file f
        where f.agency_id = $1 and f.deleted_at is null and f.kind = 'ECM_RTF' and f.direction = 'outbound' order by f.created_at desc limit 1`, [A]),
    query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and deleted_at is null and exists (select 1 from o_episode e where e.agency_id = $1 and e.program_id = o_program.id and ${OPEN_CASE}) order by name`, [A]),
    caseCounts(A),
  ]);
  return {
    today, scope: team ? 'team' : 'all', hasTeam: Boolean(ctx.membership.team_id), program_id: programId, programs, site_id: siteId, sites,
    counts: { ...Object.fromEntries(Object.entries(lists).map(([key, ids]) => [key, ids.length])), approvals, reviews, held, holds: holds?.n ?? 0 } as Record<string, number>,
    lists, rejected, clocks,
    // The cases a person leads and backs up are the one count of the app; with a program chosen, only the cases of that program that they lead.
    workload: workload.map((w) => ({ ...w, caseload: programId || siteId ? w.caseload : (cases.get(w.user_id) ?? NO_CASES).led, backup: programId || siteId ? null : (cases.get(w.user_id) ?? NO_CASES).backup })).sort((a, b) => b.caseload - a.caseload),
    returnFile: rtf[0] ?? null,
  };
}
