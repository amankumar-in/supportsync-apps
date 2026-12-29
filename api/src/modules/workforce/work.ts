// What hangs off one staff member elsewhere in the product: the cases they lead, their open tasks, coming
// appointments, recent video visits and notes. Shown on the staff profile, so a profile is the way in to a person's
// work and each of these records links back to the person.
import { taskSeenSql } from '../tasks/sensitive.js';
import { programNameSql } from '../../platform/program-name.js';
import { agencyToday } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { getObject } from '../../platform/registry.js';
import { caseCounts, NO_CASES, OPEN_CASE } from './caseloads.js';

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : (value as string | null));
const dayOf = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : null);

export async function staffWork(ctx: Ctx, userId: string) {
  const [person] = await query<{ user_id: string; supervisor_id: string | null; caseload_capacity: number | null }>(
    `select m.user_id, p.supervisor_id, p.caseload_capacity from membership m left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where m.agency_id = $1 and m.user_id = $2`,
    [ctx.agency.id, userId]);
  if (!person) throw notFound('Person');
  // A person sees their own work; a supervisor sees the work of the people they supervise; staff managers see everyone's.
  if (userId !== ctx.user.id && person.supervisor_id !== ctx.user.id && !ctx.can('workforce.manage')) throw forbidden('You can view your own work and the work of staff you supervise.');
  const agency = ctx.agency.id;
  const at = now();
  const taskArgs: unknown[] = [agency, userId]; const taskSeen = taskSeenSql(ctx, 't', (v) => `$${taskArgs.push(v)}`);
  const has = (object: string, permission: string) => Boolean(getObject(object)) && ctx.can(permission);
  const [cases, tasks, appointments, visits, notes, noteCounts] = await Promise.all([
    has('episode', 'episode.view') ? query<Record<string, unknown>>(
      `select e.id, e.number, e.stage, e.engagement_status, e.enrolled_on, e.next_contact_due, e.member_id, concat_ws(', ', m.last_name, m.first_name) as member, ${programNameSql('pr', 'e.member_id', 'e')} as program, e.care_manager_id = $2 as lead
         from o_episode e join o_member m on m.id = e.member_id left join o_program pr on pr.id = e.program_id
        where e.agency_id = $1 and ${OPEN_CASE} and (e.care_manager_id = $2 or e.backup_care_manager_id = $2) order by e.next_contact_due asc nulls last limit 200`, [agency, userId]) : [],
    has('task', 'task.view') ? query<Record<string, unknown>>(
      `select count(*) over()::int as total, t.id, t.subject, t.status, t.priority, t.due_date, t.member_id, concat_ws(', ', m.last_name, m.first_name) as member from o_task t left join o_member m on m.id = t.member_id
        where t.agency_id = $1 and t.deleted_at is null and t.assignee_id = $2 and t.status not in ('done', 'cancelled') and ${taskSeen} order by t.due_date asc nulls last limit 500`, taskArgs) : [],
    has('calendar_event', 'calendar_event.view') ? query<Record<string, unknown>>(
      `select count(*) over()::int as total, e.id, e.title, e.start_at, e.end_at, e.status, e.location_type, e.member_id, concat_ws(', ', m.last_name, m.first_name) as member from o_calendar_event e left join o_member m on m.id = e.member_id
        where e.agency_id = $1 and e.deleted_at is null and e.staff_id = $2 and e.start_at >= $3 and coalesce(e.status, '') not in ('cancelled') order by e.start_at limit 500`, [agency, userId, at]) : [],
    has('calendar_event', 'calendar_event.view') ? query<Record<string, unknown>>(
      `select v.id, v.status, v.modality, v.outcome, v.started_at, v.ended_at, e.title, e.start_at, v.member_id, concat_ws(', ', m.last_name, m.first_name) as member from video_visit v join o_calendar_event e on e.id = v.event_id left join o_member m on m.id = v.member_id
        where v.agency_id = $1 and e.staff_id = $2 order by coalesce(v.started_at, e.start_at) desc limit 10`, [agency, userId]) : [],
    has('note', 'note.view') ? query<Record<string, unknown>>(
      `select n.id, n.number, n.type, n.status, n.service_date, n.member_id, concat_ws(', ', m.last_name, m.first_name) as member from o_note n left join o_member m on m.id = n.member_id
        where n.agency_id = $1 and n.deleted_at is null and n.author_id = $2 and coalesce(n.sensitive, false) = false order by n.service_date desc, n.created_at desc limit 10`, [agency, userId]) : [],
    has('note', 'note.view') ? query<{ status: string; n: number }>(`select status, count(*)::int as n from o_note where agency_id = $1 and deleted_at is null and author_id = $2 group by 1`, [agency, userId]) : [],
  ]);
  const { led: lead, backup } = (await caseCounts(agency, [userId])).get(userId) ?? NO_CASES;
  // Whoever opens no members (HR, the administrator of a real agency) reads how much work there is, and not about whom: a task and an appointment name the member in their own words.
  const named = ctx.can('member.view') || userId === ctx.user.id;
  return {
    caseload: { lead, backup, capacity: person.caseload_capacity == null ? null : Number(person.caseload_capacity), over: person.caseload_capacity != null && lead > Number(person.caseload_capacity) },
    cases: cases.map((c) => ({ ...c, enrolled_on: dayOf(c.enrolled_on), next_contact_due: dayOf(c.next_contact_due) })),
    // The lists are cut at a length a page can hold; the numbers beside them are counted by the database.
    openTasks: Number(tasks[0]?.total ?? 0), upcoming: Number(appointments[0]?.total ?? 0),
    tasks: (named ? tasks : []).map((t) => ({ ...t, due_date: dayOf(t.due_date) })),
    appointments: (named ? appointments : []).map((a) => ({ ...a, start_at: iso(a.start_at), end_at: iso(a.end_at) })),
    visits: (named ? visits : []).map((v) => ({ ...v, started_at: iso(v.started_at), ended_at: iso(v.ended_at), start_at: iso(v.start_at) })),
    notes: notes.map((n) => ({ ...n, service_date: dayOf(n.service_date) })),
    noteCounts: Object.fromEntries(noteCounts.map((r) => [r.status, r.n])),
  };
}

/**
 * The people who can be given a case, for the assignment pickers: caseload against capacity, time off today, and
 * whether a credential or training rule would refuse them. A picker shows this beside each name, so the person
 * assigning sees it before they choose, and the save refuses what the rules refuse.
 */
export async function assignable(ctx: Ctx, programId: string | null, memberId: string | null = null) {
  const { loadStaff, isActive } = await import('./service.js');
  const { credentialGate, trainingGate } = await import('./checks.js');
  const [staff, loads] = await Promise.all([loadStaff(ctx.agency.id), caseCounts(ctx.agency.id)]);
  const payers = memberId ? (await query<{ payer_id: string }>(`select distinct payer_id from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(end_date, 'infinity'::date) >= $3::date`, [ctx.agency.id, memberId, agencyToday(ctx)])).map((r) => r.payer_id) : [];
  const roles = new Set(['care_manager', 'clinician', 'trainee', 'supervisor']);
  const today = agencyToday(ctx);
  const away = await query<{ user_id: string; end_date: unknown }>(`select user_id, end_date from o_time_off_request where agency_id = $1 and deleted_at is null and status = 'approved' and start_date <= $2 and end_date >= $2`, [ctx.agency.id, today]);
  // The days each person works, from the working hours in effect today. No working hours on file: null, not "never".
  const hours = await query<{ staff_id: string; hours: Record<string, unknown[]> | null }>(`select staff_id, hours from o_staff_availability where agency_id = $1 and deleted_at is null and is_template is not true and coalesce(status, 'active') = 'active' and (effective_from is null or effective_from <= $2) and (effective_to is null or effective_to >= $2)`, [ctx.agency.id, today]);
  const days = new Map<string, Set<string>>(); for (const h of hours) for (const [day, blocks] of Object.entries(h.hours ?? {})) if (Array.isArray(blocks) && blocks.length) days.set(h.staff_id, (days.get(h.staff_id) ?? new Set()).add(day));
  const able = staff.filter((s) => isActive(s) && s.account_status === 'active' && roles.has(s.role_kind));
  // Community health worker, doula and asthma programs ask for a qualification of their own: said here, and never a reason to refuse (PROG-152).
  const { workerWarnings } = await import('./worker-files.js'); const open = await workerWarnings(ctx, able.map((s) => s.user_id), programId, today);
  const people = [];
  for (const p of able) {
    const [credential, training] = await Promise.all([credentialGate(ctx.agency.id, p.user_id, 'schedule'), trainingGate(ctx.agency.id, p.user_id, programId, payers)]);
    const { led: caseload, backup } = loads.get(p.user_id) ?? NO_CASES;
    const blocked = credential.allowed ? null : credential.message;
    people.push({
      user_id: p.user_id, name: p.name, title: p.job_title, role: p.role_name, languages: p.languages, specialties: p.specialties, populations: p.populations, availability: p.availability_note, days: days.has(p.user_id) ? [...days.get(p.user_id)!] : null, in_program: programId ? p.program_ids.includes(programId) : null,
      caseload, backup, capacity: p.caseload_capacity, open_slots: p.caseload_capacity == null ? null : Math.max(0, p.caseload_capacity - caseload), over_capacity: p.caseload_capacity != null && caseload >= p.caseload_capacity,
      away_until: dayOf(away.find((a) => a.user_id === p.user_id)?.end_date), blocked, warning: blocked ? null : [open.get(p.user_id), credential.message, training.message].filter(Boolean).join(' ') || null, training: !blocked && !training.allowed, qualification: !blocked && open.has(p.user_id),
    });
  }
  // Most room first; people who cannot be assigned last.
  people.sort((a, b) => Number(Boolean(a.blocked)) - Number(Boolean(b.blocked)) || (b.open_slots ?? -1) - (a.open_slots ?? -1) || a.caseload - b.caseload || a.name.localeCompare(b.name));
  return { people };
}
