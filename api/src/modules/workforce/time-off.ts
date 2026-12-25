// Time off is one record. Asking on Staff > Time off and adding "Out of office" on the calendar do the same thing: an entry on the person's calendar and a request
// that follows it. The entry holds when, the request holds the reason and the decision; time cards and balances read the request, scheduling reads the entry.
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, logFailure } from '../../lib/errors.js';
import { createRecord, updateRecord } from '../../platform/engine.js';
import { INTERNAL } from './objects-people.js';
import { workforceSettings } from './settings.js';

const SYS = { system: true } as const;
interface Entry { id: string; kind: string; staff_id: string | null; start_at: Date; end_at: Date; all_day: boolean | null; time_off_type: string | null; approval_status: string | null; approved_by: string | null; rrule: string | null; series_id: string | null; deleted_at: Date | null }
const ENTRY = `id, kind, staff_id, start_at, end_at, all_day, time_off_type, approval_status, approved_by, rrule, series_id, deleted_at`;

/** Whether time off waits for someone: only a person's own does, where the agency asks for approval. */
export function approvalFor(ctx: Pick<Ctx, 'user'> & { agency: Pick<AgencyRow, 'settings'> }, staffId: unknown): 'pending' | 'approved' | 'not_needed' {
  if (!workforceSettings(ctx.agency).timeOffNeedsApproval) return 'not_needed';
  return staffId === ctx.user.id ? 'pending' : 'approved';
}
/** The same days cannot be asked for twice. Two parts of one day can. */
export async function assertFreeDays(ctx: Ctx, staffId: string, from: string, to: string, partDay: boolean, except?: string | null): Promise<void> {
  const [clash] = await query(`select 1 from o_time_off_request where agency_id = $1 and user_id = $2 and deleted_at is null and status in ('pending', 'approved') and start_date <= $4 and end_date >= $3 and not ($5 and hours is not null) and calendar_event_id is distinct from $6::uuid`, [ctx.agency.id, staffId, from, to, partDay, except ?? null]);
  if (clash) throw badRequest('A time off request already covers some of these days.');
}

const facts = (e: Entry, zone: string) => {
  const start = dayIn(zone, e.start_at.getTime()); const last = dayIn(zone, e.end_at.getTime() - 1); const end = last < start ? start : last;
  return { user_id: e.staff_id, type: e.time_off_type ?? 'other', start_date: start, end_date: end, hours: !e.all_day && start === end ? Math.min(24, Math.max(0.25, Math.round((e.end_at.getTime() - e.start_at.getTime()) / 36_000) / 100)) : null };
};
const statusOf = (e: Entry) => (e.deleted_at || e.kind !== 'out_of_office' ? 'cancelled' : e.approval_status === 'pending' ? 'pending' : e.approval_status === 'declined' ? 'declined' : 'approved');
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);

/** Brings the requests in line with calendar entries that were just made, changed, decided, removed or put back. */
export async function followCalendar(ctx: Ctx, eventIds: string[], quiet = false): Promise<void> {
  if (!eventIds.length) return;
  const entries = await query<Entry & Record<string, unknown>>(`select ${ENTRY} from o_calendar_event where agency_id = $1 and id = any($2::uuid[]) and staff_id is not null and rrule is null and series_id is null and (kind = 'out_of_office' or id in (select calendar_event_id from o_time_off_request where agency_id = $1 and calendar_event_id = any($2::uuid[])))`, [ctx.agency.id, eventIds]);
  // One entry that cannot be taken over is logged and does not stop the others.
  const { isSystem } = await import('../workflow/store.js');
  for (const e of entries) await one(e).catch(logFailure(`Time off could not follow calendar entry ${e.id}`));
  async function one(e: (typeof entries)[number]): Promise<void> {
    const [r] = await query<Record<string, unknown>>(`select * from o_time_off_request where agency_id = $1 and calendar_event_id = $2 and deleted_at is null`, [ctx.agency.id, e.id]);
    const status = statusOf(e); if (!r && status === 'cancelled') return;
    const values = facts(e, ctx.agency.timezone); const decided = ['approved', 'declined'].includes(status);
    const same = r && r.status === status && r.user_id === values.user_id && r.type === values.type && day(r.start_date) === values.start_date && day(r.end_date) === values.end_date && (r.hours === null ? null : Number(r.hours)) === values.hours;
    await askToReschedule(ctx, e, status);
    if (same) return;
    const patch = { ...values, status, ...(r?.status === status ? {} : { decided_by: decided ? e.approved_by ?? (isSystem(ctx) ? null : ctx.user.id) : null,
      // Nobody is named for a decision that the product only found on the calendar.
      ...(decided && !e.approved_by && isSystem(ctx) ? { decision_note: 'Taken over from the calendar' } : {}), decided_at: decided ? now().toISOString() : null, ...(status === 'pending' ? { decision_note: null } : {}) }), [INTERNAL]: true };
    if (r) await updateRecord(ctx, 'time_off_request', String(r.id), patch, SYS); else await createRecord(ctx, 'time_off_request', { ...patch, calendar_event_id: e.id }, SYS);
    if (status === 'pending' && r?.status !== 'pending' && !quiet) {
      const [m] = await query<{ supervisor_user_id: string | null }>(`select supervisor_user_id from staff_account where agency_id = $1 and user_id = $2`, [ctx.agency.id, e.staff_id]);
      const { tell } = await import('./service.js'); const { readableDay } = await import('./logic.js');
      await tell(ctx.agency.id, m?.supervisor_user_id ?? null, 'Time off request pending your decision', `${ctx.user.name}: ${readableDay(values.start_date)}${values.end_date === values.start_date ? '' : ` to ${readableDay(values.end_date)}`}`, '/workforce/time-off?tab=decide');
    }
  }
}
/** Members' appointments that stand on these days, for the person who has to move them. */
export async function affectedBy(ctx: Ctx, eventId: string): Promise<Array<Record<string, unknown>>> {
  const { affectedAppointments } = await import('../scheduling/actions.js'); const { loadEventRow } = await import('../scheduling/events.js'); const row = await loadEventRow(ctx.agency.id, eventId); return row ? affectedAppointments(ctx, row) : [];
}
/** Appointments on days off become one task: the person's own when they asked ahead, the supervisor's when they are sick. It closes when the days are free again. */
async function askToReschedule(ctx: Ctx, e: Entry, status: string): Promise<void> {
  const { closeTask, createTask } = await import('../clinical/common.js'); const key = `time_off:${e.id}:visits`; const sick = e.time_off_type === 'sick';
  if (!(status === 'approved' || (status === 'pending' && sick)) || e.end_at < now()) { await closeTask(ctx, key); return; }
  const visits = (await affectedBy(ctx, e.id)).length; if (!visits) { await closeTask(ctx, key); return; }
  const [m] = await query<{ supervisor_user_id: string | null; name: string }>(`select a.supervisor_user_id, u.name from "user" u left join staff_account a on a.user_id = u.id and a.agency_id = $1 where u.id = $2`, [ctx.agency.id, e.staff_id]);
  const zone = ctx.agency.timezone; const today = dayIn(zone, now()); const start = dayIn(zone, e.start_at.getTime());
  // The work is known from today on: time off approved on its first day is not late yet.
  const due = sick ? today : [addDays(start, -1), today].sort()[1]!;
  await createTask(ctx, { subject: `Reschedule ${visits === 1 ? 'an appointment' : `${visits} appointments`}: ${m?.name ?? 'a staff member'} is off`, short: visits === 1 ? 'Rebook an appointment' : `Rebook ${visits} appointments`, about: m?.name ?? null, assignee_id: sick ? m?.supervisor_user_id ?? e.staff_id! : e.staff_id!, due_date: due, priority: sick ? 'high' : 'normal', type: 'follow_up', source: 'Time off', source_key: key, description: `Open the calendar of ${m?.name ?? 'this person'} on these days.` });
}
export const requestOf = async (agencyId: string, eventId: string) => (await query<Record<string, unknown> & { id: string }>(`select * from o_time_off_request where agency_id = $1 and calendar_event_id = $2 and deleted_at is null`, [agencyId, eventId]))[0] ?? null;

/** Puts one request on the calendar: the entry is what scheduling reads. */
export async function placeRequest(ctx: Ctx, r: { user_id: unknown; type: unknown; start_date: unknown; end_date: unknown; hours?: unknown }): Promise<string> {
  const { createEvent } = await import('../scheduling/actions.js'); const { systemCtxFor } = await import('../workflow/store.js'); const { zonedTime } = await import('../clinical/rules.js');
  const start = day(r.start_date)!; const end = day(r.end_date)!; const part = r.hours != null && start === end; const zone = ctx.agency.timezone;
  const from = zonedTime(start, part ? '09:00' : '00:00', zone); const to = part ? new Date(from.getTime() + Number(r.hours) * 3_600_000) : zonedTime(addDays(end, 1), '00:00', zone);
  // The person may have no right to change calendars; asking for time off is theirs all the same.
  const made = await createEvent({ ...systemCtxFor(ctx.agency), user: ctx.user }, { kind: 'out_of_office', staff_id: r.user_id, title: 'Time off', time_off_type: r.type, all_day: !part, start_date: start, end_date: end, start_at: from.toISOString(), end_at: to.toISOString() }, { check_conflicts: false });
  if (!made.event?.id) throw badRequest('The time off could not be placed on the calendar.'); return String(made.event.id);
}

/** Calendar entries from before time off was one record get their request, and requests still waiting get their entry. Safe to run again. */
export async function adoptTimeOff(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  const loose = await query<{ agency_id: string; ids: string[] }>(`select e.agency_id, array_agg(e.id::text) as ids from o_calendar_event e where e.kind = 'out_of_office' and e.deleted_at is null and e.staff_id is not null and e.rrule is null and e.series_id is null and e.external_source is null
    and not exists (select 1 from o_time_off_request r where r.agency_id = e.agency_id and r.calendar_event_id = e.id) group by 1`);
  for (const l of loose) { const ctx = await systemCtx(l.agency_id); if (ctx) await followCalendar(ctx, l.ids, true); }
}
