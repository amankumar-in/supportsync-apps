// Booked and available time: for each staff member the hours they work in a period, what holidays and time off take away, and how much of the rest is booked with
// appointments. Precedents: provider utilization in athenaOne and NextGen practice management, capacity reports of Microsoft Bookings.
//   Available   Working hours (with changed days) less closed holidays and time off that takes the time.
//   Booked      Appointments that were not canceled, repeating ones date by date. Two at the same time count once. An all-day
//               appointment books the person’s working hours of those days, not the whole day.
// A repeating appointment stands once in the table, so this cannot be a report over records: the dates are worked out here.
import { z } from 'zod';
import { assertCan, type Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { visibleNames } from '../../platform/engine.js';
import { assertExport } from '../../platform/record-rights.js';
import { dateWords, listAs, type ExportFormat } from '../reports/export.js';
import { isActive, loadStaff } from '../workforce/service.js';
import { isScheduler } from './access.js';
import { intersect, merge, subtract, type Interval } from './availability.js';
import { expandRows, holidaysBetween, INACTIVE_STATUSES, loadRows, workingFor } from './events.js';
import { localDate, startOfDay } from './tz.js';

const HOUR = 3_600_000;
export interface BookedRow { user_id: string; name: string; job_title: string | null; site_id: string | null; site: string | null; /** Null: no working hours are set for this person. */ working: number | null; away: number | null; available: number | null; booked: number; share: number | null; appointments: number; kept: number; missed: number; canceled: number; /** Booked hours of each week of the period, in the order of `weeks`. */ weeks: number[]; /** Available hours of each of those weeks. Null: no working hours are set. */ week_available: number[] | null }
export interface BookedTotals { working: number; away: number; available: number; booked: number; share: number | null; appointments: number; kept: number; missed: number; canceled: number; weeks: number[] }

const hours = (list: Interval[]) => Math.round((list.reduce((n, i) => n + i.end - i.start, 0) / HOUR) * 100) / 100;
/** The weeks of a period, each from its Monday. The first and last are cut to the period. */
function weeksOf(from: string, end: Date, tz: string): Array<Interval & { date: string }> {
  const out: Array<Interval & { date: string }> = []; let start = startOfDay(from, tz);
  while (start < end) {
    const date = localDate(start, tz); const toMonday = 7 - ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7);
    let next = start; for (let n = 0; n < toMonday; n += 1) next = startOfDay(localDate(new Date(next.getTime() + 26 * HOUR), tz), tz);
    out.push({ date, start: start.getTime(), end: Math.min(next.getTime(), end.getTime()) }); start = next;
  }
  return out;
}
const share = (booked: number, available: number | null) => (available ? Math.round((booked / available) * 1000) / 10 : null);
/** Whose time this person may see here: schedulers and who manages staff see everybody, a supervisor their own staff, anybody else themselves. */
const seesAll = (ctx: Ctx) => isScheduler(ctx) || ctx.can('workforce.manage') || ctx.can('workforce.hr');

export async function bookedTime(ctx: Ctx, i: { from: string; to: string; site_id?: string; team_id?: string }) {
  if (i.to < i.from) throw fieldError('to', 'End date must be on or after the start date.');
  const tz = ctx.agency.timezone; const from = startOfDay(i.from, tz); const to = new Date(startOfDay(i.to, tz).getTime() + 26 * HOUR); const end = startOfDay(localDate(to, tz), tz);
  if (end.getTime() - from.getTime() > 370 * 24 * HOUR) throw fieldError('to', 'Choose a period of a year or less.');
  const all = seesAll(ctx);
  const people = (await loadStaff(ctx.agency.id)).filter(isActive).filter((s) => (all || s.user_id === ctx.user.id || s.supervisor_id === ctx.user.id) && (!i.site_id || s.site_id === i.site_id) && (!i.team_id || s.team_id === i.team_id));
  const ids = people.map((p) => p.user_id); const weeks = weeksOf(i.from, end, tz); const starts = weeks.map((w) => w.date); if (!ids.length) return { ...i, weeks: starts, rows: [] as BookedRow[], total: totalOf([], weeks.length), no_hours: 0, may_see_all: all };
  const [working, holidays, rows, sites] = await Promise.all([
    workingFor(ctx.agency.id, ids, from, end, tz), holidaysBetween(ctx.agency.id, i.from, i.to), loadRows(ctx.agency.id, from, end, { staffIds: ids, tagged: true, where: `t.kind in ('appointment', 'out_of_office')` }),
    visibleNames(ctx, 'site', [...new Set(people.map((p) => p.site_id).filter((x): x is string => Boolean(x)))]),
  ]);
  const { instances } = await expandRows(ctx.agency.id, rows, from, end, tz, { perSeriesLimit: 5000 });
  const out = people.map((p): BookedRow => {
    const mine = instances.filter((x) => (x.row.staff_id ? x.row.staff_id === p.user_id : false)); const visits = mine.filter((x) => x.row.kind === 'appointment');
    const taken = visits.filter((x) => !INACTIVE_STATUSES.includes(x.row.status) && x.row.status !== 'requested');
    const blocks = working[p.user_id]; const works = merge(blocks ?? []);
    const times = taken.flatMap((x) => { const at = [{ start: x.start.getTime(), end: x.end.getTime() }]; return x.row.all_day ? intersect(at, works) : at; });
    const period: Interval[] = [{ start: from.getTime(), end: end.getTime() }]; const mineBooked = intersect(merge(times), period); const booked = hours(mineBooked);
    const counts = { appointments: taken.length, kept: taken.filter((x) => x.row.status === 'completed').length, missed: taken.filter((x) => x.row.status === 'no_show').length, canceled: visits.length - visits.filter((x) => !['cancelled_by_member', 'cancelled_by_agency'].includes(x.row.status)).length };
    const base = { user_id: p.user_id, name: p.name, job_title: p.job_title, site_id: p.site_id, site: p.site_id ? sites.get(p.site_id) ?? null : null, booked, weeks: weeks.map((w) => hours(intersect(mineBooked, [w]))), ...counts };
    if (!blocks) return { ...base, working: null, away: null, available: null, share: null, week_available: null };
    const closed = holidays.filter((h) => h.closed && (!h.site_id || h.site_id === p.site_id)).map((h) => { const at = startOfDay(h.date, tz).getTime(); return { start: at, end: startOfDay(localDate(new Date(at + 26 * HOUR), tz), tz).getTime() }; });
    // Time off counts once it is approved, and a sick day at once, as in booking.
    const off = mine.filter((x) => x.row.kind === 'out_of_office' && !INACTIVE_STATUSES.includes(x.row.status) && x.row.approval_status !== 'declined' && (x.row.approval_status !== 'pending' || x.row.time_off_type === 'sick')).map((x) => ({ start: x.start.getTime(), end: x.end.getTime() }));
    const open = subtract(works, merge([...closed, ...off])); const available = hours(open); const worked = hours(works);
    return { ...base, working: worked, away: Math.round((worked - available) * 100) / 100, available, share: share(booked, available), week_available: weeks.map((w) => hours(intersect(open, [w]))) };
  });
  return { ...i, weeks: starts, rows: out, total: totalOf(out, weeks.length), no_hours: out.filter((r) => r.working === null).length, may_see_all: all };
}
/** Somebody without working hours has no share, so their booked hours stay out of the total share. */
function totalOf(rows: BookedRow[], weeks: number): BookedTotals {
  const sum = (of: (r: BookedRow) => number | null) => Math.round(rows.reduce((n, r) => n + (of(r) ?? 0), 0) * 100) / 100; const available = sum((r) => r.available);
  return { working: sum((r) => r.working), away: sum((r) => r.away), available, booked: sum((r) => r.booked), share: share(sum((r) => (r.available === null ? 0 : r.booked)), available), appointments: sum((r) => r.appointments), kept: sum((r) => r.kept), missed: sum((r) => r.missed), canceled: sum((r) => r.canceled), weeks: Array.from({ length: weeks }, (_, w) => sum((r) => r.weeks[w]!)) };
}

const input = {
  from: z.iso.date('Start date is required.').describe('First day.'), to: z.iso.date('End date is required.').describe('Last day.'), site_id: z.uuid().optional().describe('Only staff of this site.'), team_id: z.uuid().optional().describe('Only staff of this team.'),
};
defineAction({
  name: 'show_booked_time', title: 'Compare booked and available time', effect: 'read', permission: ['reports.view', 'calendar_event.view'],
  description: 'For each staff member and a period: working hours, holidays and time off, hours available, hours booked with appointments, the share booked, and appointments kept, missed and canceled. Schedulers and staff managers see everybody, supervisors their own staff.',
  input: z.object(input), run: bookedTime,
});
export const bookedInput = z.object({ ...input, by_week: z.boolean().optional().describe('true: booked hours week by week.'), format: z.enum(['csv', 'xlsx', 'pdf']).describe('File format.') });
/** The same table as a file. */
export async function exportBookedTime(ctx: Ctx, { format, by_week, ...i }: z.infer<typeof bookedInput>): Promise<{ file: Buffer; name: string }> {
  assertCan(ctx, 'reports.view'); if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.'); assertExport(ctx, 'calendar_event');
  const d = await bookedTime(ctx, i); const byWeek = (name: string, site: string | null, r: BookedTotals | BookedRow) => [name, site, ...r.weeks, r.booked]; const line = (name: string, site: string | null, r: BookedTotals | BookedRow) => [name, site, r.working, r.away, r.available, r.booked, r.share, r.appointments, r.kept, r.missed, r.canceled];
  const file = await listAs({ title: 'Booked and available time', header: by_week ? ['Staff member', 'Site', ...d.weeks.map((w) => `Week of ${dateWords(w)}`), 'Booked hours'] : ['Staff member', 'Site', 'Working hours', 'Time off and holidays', 'Available hours', 'Booked hours', 'Booked (%)', 'Appointments', 'Kept', 'Missed', 'Canceled'], types: ['text', 'text', ...Array<string>(by_week ? d.weeks.length + 1 : 9).fill('number')],
    rows: [...d.rows.map((r) => (by_week ? byWeek : line)(r.name, r.site, r)), (by_week ? byWeek : line)('Total', null, d.total)], filters: [`Period: ${dateWords(i.from)} to ${dateWords(i.to)}`], phi: false, agencyName: ctx.agency.name, preparedBy: ctx.user.name, timezone: ctx.agency.timezone }, format as ExportFormat);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'calendar_event', rows: d.rows.length, summary: `Exported booked and available time, ${i.from} to ${i.to}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { file, name: `booked-time-${i.from}-to-${i.to}.${format}` };
}
