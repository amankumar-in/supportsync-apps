// My Work: the home screen for care managers and intake coordinators (research appendix A, CM-S01 and CM-100;
// requirements TASK-221 to TASK-232). One prioritized list of what to do now: tasks due today and overdue, clocks at
// risk with their source label, plan assignments to acknowledge, member responses to verify, members with no contact
// this month, consents expiring and authorizations ending, plus this week's appointments for the calendar strip.
// Every list is limited to what the person may see (TASK-232): their caseload is the episodes they lead or back up
// (or, for intake, the referrals they own or that nobody owns yet), read through the record engine's access rules.
import { hasRole } from '../../platform/by-role.js';
import { taskSeenSql } from '../tasks/sensitive.js';
import { dueNowSql, TASK_ORDER } from '../tasks/standing.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { authEndingSql, caseOfAuthSql, contactsSql, lastContactSql, noContactSql } from './standing.js';
import { isEcmSql } from './program-rules.js';
import { contactDaysSql } from './case-facts.js';
import { ownAssessmentOn } from '../planforms/assessment-choice.js';
import { count } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { visibleIds } from '../../platform/engine.js';
import { restrictedReferrals } from '../intake/restricted.js';
import { attemptsByMethodSql, overdueDaysSql } from './caseload-fields.js';
import { todoSettingsOf } from '../tasks/my.js';
import { expandRows, loadRows } from '../scheduling/events.js';
import { rowOpened } from '../../platform/sensitive.js';
import { caseCounts, OPEN_CASE } from '../workforce/caseloads.js';
import { goesBySql, memberNamesSql } from '../../platform/member-name.js';


/** Lead times (TASK-230): consents and authorizations are the agency's own (Task settings), 30 days until it says otherwise; clocks 3 days. */
const CLOCK_DAYS = 3;

/** The visits of today and the nine days after it, read the way the day's schedule reads them (`myDay`): each date of a repeating appointment, and the ones this person only attends.
 *  Reading the table by itself showed the first date of a series only, so a day with two visits could be missing. */
async function weekOf(ctx: Ctx, weekStart: string): Promise<Array<Record<string, unknown>>> {
  if (!ctx.can('calendar_event.view')) return [];
  const tz = ctx.agency.timezone || 'America/Los_Angeles'; const me = ctx.user.id; const end = addDays(weekStart, 10);
  const from = new Date(Date.parse(`${weekStart}T00:00:00Z`) - 14 * 3600_000); const to = new Date(Date.parse(`${end}T00:00:00Z`) + 14 * 3600_000);
  const rows = (await loadRows(ctx.agency.id, from, to, { staffIds: [me], tagged: true })).filter((r) => !/^cancel|^rescheduled$/.test(String(r.status ?? '')) && (r.staff_id === me || r.organizer_id === me || (r.attendees ?? []).some((a) => (a as { user_id?: string }).user_id === me)));
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, tz);
  const mine = instances.filter((i) => { const day = dayIn(tz, i.start); return day >= weekStart && day < end; }).sort((a, b) => a.start.getTime() - b.start.getTime());
  const memberIds = [...new Set(mine.filter((i) => rowOpened(i.row)).map((i) => i.row.member_id).filter(Boolean))] as string[];
  const seen = memberIds.length && ctx.can('member.view') ? await visibleIds(ctx, 'member', memberIds) : new Set<string>();
  // The calendar and the Day sheet name whoever is on this person's own visit, so Home does too; only the link needs the right to open them.
  const names = memberIds.length ? await query<{ id: string; first_name: string; last_name: string }>(`select id, ${goesBySql('o_member')} as first_name, last_name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, memberIds]) : [];
  return mine.map((i) => { const open = rowOpened(i.row); const who = open && i.row.member_id ? names.find((n) => n.id === i.row.member_id) : undefined;
    return { id: i.row.id, title: open ? i.row.title : i.row.kind === 'appointment' ? 'Restricted appointment' : 'Restricted entry', start_at: i.start, end_at: i.end, member_id: who && seen.has(i.row.member_id!) ? i.row.member_id : null, kind: i.row.kind, status: i.row.status, first_name: who?.first_name ?? null, last_name: who?.last_name ?? null }; });
}

/** Whom to contact and when, at an agency with our own assessment: every member of the caseload whose contact is late, due today or due in the next seven days, with the reason in words, the goal to talk
 *  about and a visit that is booked already. How often follows the signed contact tier (`contact_days`, case-facts.ts). It holds the members of `noContact` too, so a page shows one of the two lists. */
async function contactsOf(ctx: Ctx, caseload: string, today: string, monthStart: string): Promise<Array<Record<string, unknown>>> {
  const days = contactDaysSql('e'); const rows = await query<Record<string, unknown>>(
    `select x.* from (select e.id as episode_id, e.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}, e.stage, e.acuity, e.contact_days as tier_days, ${days} as every_days, m.spoken_language, m.interpreter_needed, m.preferred_contact, m.best_time,
            to_char(${lastContactSql('e')}, 'YYYY-MM-DD') as last_contact_on, (${noContactSql('e', '$3::date')}) as none_this_month,
            to_char(coalesce(e.next_contact_due, case when e.stage = 'outreach' then $4::date else e.acuity_set_on + ${days} end, $4::date), 'YYYY-MM-DD') as due_on
       from o_episode e join o_member m on m.id = e.member_id where e.id in (${caseload}) and e.stage in ('outreach', 'enrolled') and m.date_of_death is null and $2::text is not null) x
      where x.due_on <= $5 or (x.none_this_month and $6::boolean) order by x.due_on, x.last_name`, [ctx.agency.id, ctx.user.id, monthStart, today, addDays(today, 7), monthStart !== today]);
  if (!rows.length) return []; const cases = rows.map((r) => r.episode_id); const people = rows.map((r) => r.member_id);
  const goals = ctx.can('care_plan.view') ? await query<{ episode_id: string; id: string; goal: string }>(`select distinct on (p.episode_id) p.episode_id, g.id, g.goal from o_care_plan p join o_care_plan_goal g on g.agency_id = p.agency_id and g.care_plan_id = p.id and g.deleted_at is null and coalesce(g.status, '') not in ('met', 'discontinued')
      where p.agency_id = $1 and p.episode_id = any($2::uuid[]) and p.status = 'active' and p.deleted_at is null order by p.episode_id, (select min(i.due_date) from o_care_plan_intervention i where i.agency_id = g.agency_id and i.goal_id = g.id and i.deleted_at is null and i.responsible_type = 'staff' and i.status in ('planned', 'in_progress')) nulls last, g.position nulls last`, [ctx.agency.id, cases]) : [];
  const visits = ctx.can('calendar_event.view') ? await query<{ member_id: string; day: string }>(`select v.member_id, to_char(min(agency_day(v.agency_id, v.start_at)), 'YYYY-MM-DD') as day from o_calendar_event v where v.agency_id = $1 and v.member_id = any($2::uuid[]) and v.deleted_at is null and v.kind = 'appointment' and coalesce(v.status, '') !~ '^cancel|^rescheduled|^no_show|^completed' and agency_day(v.agency_id, v.start_at) between $3::date and $4::date group by 1`, [ctx.agency.id, people, today, addDays(today, 14)]) : [];
  const TIER: Record<string, string> = { high: 'High tier', normal: 'Moderate tier', low: 'Low tier' }; const words = (day: unknown) => new Date(`${String(day)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return rows.map((r) => {
    const every = Number(r.every_days); const byTier = Number(r.tier_days ?? 0) === every ? TIER[String(r.acuity)] : undefined; const goal = goals.find((g) => g.episode_id === r.episode_id); const visit = visits.find((v) => v.member_id === r.member_id)?.day ?? null; const late = String(r.due_on) < today;
    const why = [r.stage === 'outreach' ? 'Outreach' : `${byTier ? `${byTier}: every` : 'Every'} ${count(every, 'day')}`, r.last_contact_on ? `last contact ${words(r.last_contact_on)}` : 'not reached yet', visit && `visit booked ${words(visit)}`].filter(Boolean).join(', ');
    return { ...r, due_on: String(r.due_on), days_late: late ? Math.round((Date.parse(today) - Date.parse(String(r.due_on))) / 86_400_000) : 0, why, goal_id: goal?.id ?? null, goal: goal?.goal ?? null, visit_on: visit };
  });
}

/** Every list is whole: the page shows its first lines, and its count is that of all of them. */
export async function myWork(ctx: Ctx) {
  const today = dayIn(ctx.agency.timezone, now());
  const monthStart = `${today.slice(0, 7)}-01`;
  const weekStart = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const me = ctx.user.id;
  const { consentDays = 30, authDays = 30 } = todoSettingsOf(ctx.agency.settings);
  const A = ctx.agency.id;
  // Intake staff and supervisors also see plan assignments and referrals nobody has taken yet.
  const intake = hasRole(ctx, 'intake_coordinator', 'supervisor', 'agency_admin');
  // My caseload: open episodes I lead or back up.
  const caseload = `select e.id from o_episode e where e.agency_id = $1 and ${OPEN_CASE} and (e.care_manager_id = $2 or e.backup_care_manager_id = $2)`;

  const taskParams: unknown[] = [A, me, today]; const taskParam = (value: unknown) => `$${taskParams.push(value)}`;

  const [tasks, clocks, acknowledge, responses, noContact, consents, auths, week, counts, missed, proxies] = await Promise.all([
    query<Record<string, unknown>>(
      `select t.id, t.subject, to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.due_time, t.priority, t.source, t.member_id, t.episode_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from o_task t left join o_member m on m.id = t.member_id
        where t.agency_id = $1 and t.assignee_id = $2 and ${dueNowSql('t', '$3::date')} and ${taskSeenSql(ctx, 't', taskParam)}
        order by ${TASK_ORDER('t')}`, taskParams),
    query<Record<string, unknown>>(
      `select s.id, coalesce(s.task_name, s.title) as title, to_char(s.due_date, 'YYYY-MM-DD') as due_date, s.deadline->>'name' as clock, s.deadline->>'label' as label, coalesce((s.deadline->>'confirmed')::boolean, false) as confirmed,
              i.subject_id as episode_id, e.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}, s.task_id
         from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active' and i.subject_object = 'episode'
         join o_episode e on e.id = i.subject_id and e.deleted_at is null left join o_member m on m.id = e.member_id
        where s.agency_id = $1 and s.status in ('available','in_progress','blocked') and s.due_date is not null and s.due_date <= $3::date + greatest(coalesce((s.deadline->>'warnDays')::int, ${CLOCK_DAYS}) - ${CLOCK_DAYS}, 0)
          and (s.owner_id = $2 or e.id in (${caseload}))
        order by s.due_date`, [A, me, addDays(today, CLOCK_DAYS)]),
    query<Record<string, unknown>>(
      `select r.id, r.number, r.person_first_name as first_name, r.person_last_name as last_name, to_char(r.acknowledge_by, 'YYYY-MM-DD') as acknowledge_by, r.origin, to_char(agency_day(r.agency_id, r.received_at), 'YYYY-MM-DD') as received_on, r.member_id, r.owner_id
         from o_referral r
        where r.agency_id = $1 and r.deleted_at is null and r.direction = 'in' and r.status in ('new','in_review') and r.acknowledged_at is null and (r.owner_id = $2 or ($3::boolean and r.owner_id is null))
        order by r.acknowledge_by nulls last, r.received_at`, [A, me, intake]).then(async (rows) => [...rows,
        // Restricted ones without a word of theirs; the page asks for a reason.
        ...(await restrictedReferrals(ctx)).filter((r) => ['new', 'in_review'].includes(String(r.status)) && !r.acknowledged_at && r.owner_id === me).map((r) => ({ id: r.id, number: r.number, first_name: null, last_name: 'Restricted referral', acknowledge_by: r.acknowledge_by ? String(r.acknowledge_by).slice(0, 10) : null, origin: null, received_on: dayIn(ctx.agency.timezone, new Date(String(r.received_at))), member_id: null, owner_id: r.owner_id }))]),
    query<Record<string, unknown>>(
      `select p.id, p.title, p.kind, to_char(agency_day(p.agency_id, p.responded_at), 'YYYY-MM-DD') as responded_on, p.responded_name, p.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from portal_todo p join o_member m on m.id = p.member_id
        where p.agency_id = $1 and p.responded_at is not null and p.verified_at is null and p.status not in ('cancelled','returned')
          and p.member_id in (select member_id from (${caseload}) c join o_episode e2 on e2.id = c.id)
        order by p.responded_at`, [A, me]),
    query<Record<string, unknown>>(
      // Nobody was in touch this month, or the contact that the acuity asks for or the next attempt is due (casework/caseload-fields.ts has that rule).
      // Whom to try first: those whose next attempt is due, then those longest without contact. Each says how to reach them (MEMB-189).
      `select e.id as episode_id, e.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}, to_char(${lastContactSql('e')}, 'YYYY-MM-DD') as last_contact_on, e.stage, m.spoken_language, m.interpreter_needed, m.preferred_contact, m.best_time, n.next_attempt_on, e.engagement_status, ${attemptsByMethodSql('e')} as attempts_by_method, ${overdueDaysSql('e')} as contact_overdue_days
         from o_episode e join o_member m on m.id = e.member_id
         left join lateral (select to_char(a.next_attempt_on, 'YYYY-MM-DD') as next_attempt_on from o_outreach_attempt a where a.agency_id = e.agency_id and a.member_id = e.member_id and a.deleted_at is null and a.next_attempt_on is not null order by a.attempted_at desc limit 1) n on true
        where e.id in (${caseload}) and ((e.stage = 'outreach' and (e.last_contact_on is null or e.last_contact_on < $3::date)) or (e.stage = 'outreach' and n.next_attempt_on <= $4) or (${noContactSql('e', '$3::date')}) or ${overdueDaysSql('e')} is not null) and m.date_of_death is null
        order by (n.next_attempt_on <= $4) desc nulls last, contact_overdue_days desc nulls last, last_contact_on nulls first`, [A, me, monthStart, today]),
    query<Record<string, unknown>>(
      `select c.id, c.type, to_char(c.expires_on, 'YYYY-MM-DD') as expires_on, c.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from o_consent c join o_member m on m.id = c.member_id
        where c.agency_id = $1 and c.deleted_at is null and c.signed_on is not null and coalesce(c.declined, false) = false and c.revocation_signed_on is null and c.superseded_on is null
          and c.expires_on between $3::date and $4::date and c.member_id in (select e.member_id from o_episode e where e.id in (${caseload}))
        order by c.expires_on`, [A, me, today, addDays(today, consentDays)]),
    query<Record<string, unknown>>(
      `select a.id, a.number, a.type, to_char(a.end_date, 'YYYY-MM-DD') as end_date, a.member_id, a.episode_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from o_authorization a join o_member m on m.id = a.member_id
        where a.agency_id = $1 and ${authEndingSql('a', '$3::date', '$4::date')} and exists (select 1 from o_episode e where ${caseOfAuthSql('a', 'e')} and e.id in (${caseload}))
        order by a.end_date`, [A, me, today, addDays(today, authDays)]),
    weekOf(ctx, today), // today and the days ahead: far enough for five working days after today
    caseCounts(A, [me]),
    // Missed appointments of the last 30 days, the same window the head of the member page uses (MEMB-220).
    query<Record<string, unknown>>(
      `select ev.id, ev.title, to_char(agency_day(ev.agency_id, ev.start_at), 'YYYY-MM-DD') as day, ev.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from o_calendar_event ev join o_member m on m.id = ev.member_id
        where ev.agency_id = $1 and ev.deleted_at is null and ev.status = 'no_show' and ev.start_at >= ($3::date)::timestamp at time zone $4
          and ev.member_id in (select e.member_id from o_episode e where e.id in (${caseload}))
        order by ev.start_at desc`, [A, me, addDays(today, -30), ctx.agency.timezone]),
    // Access of a personal representative or helper that is about to end (MEMB-176), with the lead time of consents.
    query<Record<string, unknown>>(
      `select g.id, to_char(g.expires_on, 'YYYY-MM-DD') as expires_on, g.member_id, ${goesBySql('m')} as first_name, m.last_name, m.first_name as legal_first, ${memberNamesSql('m')}
         from portal_grant g join o_member m on m.id = g.member_id
        where g.agency_id = $1 and g.revoked_at is null and g.approved_at is not null and g.expires_on between $3::date and $4::date
          and g.member_id in (select e.member_id from o_episode e where e.id in (${caseload}))
        order by g.expires_on`, [A, me, today, addDays(today, consentDays)]),
  ]);
  const contacts = (await ownAssessmentOn(A)) ? await contactsOf(ctx, caseload, today, monthStart) : null;
  // The state expects an average of three or more encounters a month across members: one figure for the caseload, never a mark on one member (TASK-228).
  const enrolled = await query<Record<string, unknown>>(
    `select e.id as episode_id, ${contactsSql('e', '$3::date', '$4::date')}::int as contacts from o_episode e join o_program p on p.id = e.program_id
      where e.id in (${caseload}) and e.stage = 'enrolled' and ${isEcmSql('p')}`, [A, me, monthStart, today]);
  // Each list again through the access rules: what this person may not open is neither listed nor counted (TASK-232).
  const openOnly = async (object: string, rows: Array<Record<string, unknown>>, key = 'id') => {
    const ids = [...new Set(rows.map((r) => r[key]).filter((id): id is string => typeof id === 'string'))];
    if (!ids.length) return rows;
    if (!ctx.can(`${object}.view`)) return [];
    const seen = await visibleIds(ctx, object, ids);
    return rows.filter((r) => typeof r[key] !== 'string' || seen.has(r[key] as string));
  };
  const counted = await openOnly('episode', enrolled, 'episode_id');
  // A step of a workflow and the task that asks for it are one piece of work: it stands with the tasks, and says which deadline it has.
  const due = await openOnly('task', tasks); const steps = await openOnly('episode', clocks, 'episode_id'); const step = new Map(steps.filter((c) => c.task_id).map((c) => [c.task_id, c]));
  return {
    today, monthStart, weekStart,
    encounters: counted.length ? { members: counted.length, average: Math.round((counted.reduce((sum, r) => sum + Number(r.contacts), 0) / counted.length) * 10) / 10 } : null,
    caseload: counts.get(me)?.led ?? 0, backup: counts.get(me)?.backup ?? 0,
    sections: {
      tasks: due.map((t) => { const c = step.get(t.id); return c ? { ...t, clock: c.clock, label: c.label } : t; }), clocks: steps.filter((c) => !c.task_id || !due.some((t) => t.id === c.task_id)), acknowledge: await openOnly('referral', acknowledge), responses: await openOnly('member', responses, 'member_id'),
      noContact: await openOnly('episode', noContact, 'episode_id'), consents: await openOnly('consent', consents), authorizations: await openOnly('authorization', auths),
      ...(contacts ? { contacts: await openOnly('episode', contacts, 'episode_id') } : {}),
      missed: await openOnly('calendar_event', missed), proxies: await openOnly('member', proxies, 'member_id'),
    },
    week,
  };
}
