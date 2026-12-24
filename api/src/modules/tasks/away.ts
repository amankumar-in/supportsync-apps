// Who is off, for the workload view and the assignee pickers: approved out of office time on the calendar, and the
// agency's holidays. Only that a person is off is said here, never the kind of leave.
import { addDays } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { agencySetup } from '../workflow/store.js';
import { expandRows, loadRows, partiesOf } from '../scheduling/events.js';
import { startOfDay } from '../scheduling/tz.js';
import { timeSettings } from '../time/settings.js';

/** Hours off per person and day. A full day is the agency's working day (time settings) or more. */
export interface Off { hours: number; full: boolean }

export async function daysOff(agencyId: string, tz: string, from: string, to: string, userIds: string[]): Promise<{ off: Map<string, Map<string, Off>>; holidays: Set<string>; dayHours: number }> {
  const off = new Map<string, Map<string, Off>>();
  const days: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const [{ day_hours: dayHours }, { calendar }] = await Promise.all([timeSettings(agencyId), agencySetup(agencyId)]);
  const holidays = new Set(days.filter((d) => calendar.holidays.has(d)));
  if (!userIds.length) return { off, holidays, dayHours };
  const start = startOfDay(from, tz); const end = startOfDay(addDays(to, 1), tz);
  const rows = await loadRows(agencyId, start, end, { staffIds: userIds, where: `t.kind = 'out_of_office' and coalesce(t.approval_status, 'not_needed') in ('approved', 'not_needed')` });
  const { instances } = await expandRows(agencyId, rows, start, end, tz);
  for (const i of instances) {
    for (const person of partiesOf(i.row).staff_ids.filter((id) => userIds.includes(id))) {
      for (const day of days) {
        const hours = (Math.min(i.end.getTime(), startOfDay(addDays(day, 1), tz).getTime()) - Math.max(i.start.getTime(), startOfDay(day, tz).getTime())) / 3_600_000;
        if (hours <= 0) continue;
        const mine = off.get(person) ?? off.set(person, new Map()).get(person)!;
        const total = (mine.get(day)?.hours ?? 0) + hours;
        mine.set(day, { hours: Math.min(total, 24), full: total >= dayHours });
      }
    }
  }
  return { off, holidays, dayHours };
}

/** The people who are off for the whole of one day. */
export async function offOn(agencyId: string, tz: string, day: string, userIds: string[]): Promise<string[]> {
  const { off } = await daysOff(agencyId, tz, day, day, userIds);
  return userIds.filter((id) => off.get(id)?.get(day)?.full);
}

/** The people who are out of office at this moment. */
export async function outNow(agencyId: string, tz: string, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const at = now(); const end = new Date(at.getTime() + 60_000);
  const rows = await loadRows(agencyId, at, end, { staffIds: userIds, where: `t.kind = 'out_of_office' and coalesce(t.approval_status, 'not_needed') in ('approved', 'not_needed')` });
  const { instances } = await expandRows(agencyId, rows, at, end, tz);
  const out = new Set(instances.filter((i) => i.start <= at && i.end > at).flatMap((i) => partiesOf(i.row).staff_ids));
  return userIds.filter((id) => out.has(id));
}
