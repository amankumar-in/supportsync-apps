// When a scheduled report runs next. Schedules are written in local time ("every Monday at 7:00 AM
// in Los Angeles") and must keep that local time when clocks change in March and November.

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annually';

export interface ScheduleSpec {
  frequency: Frequency;
  /** Local time of day, "HH:mm". */
  time: string;
  /** daily: skip Saturday and Sunday. */
  weekdaysOnly?: boolean;
  /** weekly: days of the week, 0 = Sunday. */
  weekdays?: number[];
  /** monthly, quarterly, annually: day of the month, or "last". Days past the end of a short month run on its last day. */
  dayOfMonth?: number | 'last';
  /** quarterly: which month of the quarter (1 to 3). */
  monthOfQuarter?: number;
  /** annually: month (1 to 12). */
  month?: number;
  /** First month of the fiscal year (1 to 12); quarters are counted from it. */
  fiscalStart?: number;
}

const partsFormat = new Map<string, Intl.DateTimeFormat>();
function localParts(timezone: string, at: number) {
  let format = partsFormat.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    partsFormat.set(timezone, format);
  }
  const out: Record<string, number> = {};
  for (const part of format.formatToParts(new Date(at))) if (part.type !== 'literal') out[part.type] = Number(part.value);
  return out as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Local wall-clock time in the zone, expressed as if it were UTC milliseconds. */
function wallClock(timezone: string, at: number): number {
  const p = localParts(timezone, at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

export function isValidTimezone(timezone: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); return true; } catch { return false; }
}

/**
 * The moment a local date and time happens in a time zone.
 * A time that happens twice (clocks go back) uses the first one. A time that never happens
 * (clocks go forward) runs as soon as the clocks have moved, so nothing is skipped.
 */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timezone: string): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsetAt = (at: number) => wallClock(timezone, at) - at;
  const before = offsetAt(wall - 86_400_000);
  const after = offsetAt(wall + 86_400_000);
  const candidates = [...new Set([wall - before, wall - after])].filter((at) => wallClock(timezone, at) === wall).sort((a, b) => a - b);
  return new Date(candidates[0] ?? wall - before);
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function matches(spec: ScheduleSpec, year: number, month: number, day: number): boolean {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const end = lastDay(year, month);
  const wanted = spec.dayOfMonth === 'last' ? end : Math.min(Math.max(1, Math.trunc(Number(spec.dayOfMonth ?? 1))), end);
  switch (spec.frequency) {
    case 'daily': return spec.weekdaysOnly ? dow >= 1 && dow <= 5 : true;
    case 'weekly': return (spec.weekdays?.length ? spec.weekdays : [1]).includes(dow);
    case 'monthly': return day === wanted;
    case 'quarterly': {
      const start = Math.min(Math.max(1, Math.trunc(Number(spec.fiscalStart ?? 1))), 12);
      const position = ((month - start + 12) % 3) + 1;
      return position === Math.min(Math.max(1, Math.trunc(Number(spec.monthOfQuarter ?? 1))), 3) && day === wanted;
    }
    case 'annually': return month === Math.min(Math.max(1, Math.trunc(Number(spec.month ?? 1))), 12) && day === wanted;
  }
}

export function parseTime(time: string): [number, number] {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time ?? '');
  return match ? [Number(match[1]), Number(match[2])] : [7, 0];
}

/** The first run strictly after `after`. */
export function nextRun(spec: ScheduleSpec, after: Date, timezone: string): Date {
  const [hour, minute] = parseTime(spec.time);
  const start = localParts(timezone, after.getTime());
  for (let offset = 0; offset < 800; offset += 1) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    const [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
    if (!matches(spec, y, m, d)) continue;
    const at = zonedTimeToUtc(y, m, d, hour, minute, timezone);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error('No next run found for this schedule');
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** A schedule in words, for lists and emails. */
export function describeSchedule(spec: ScheduleSpec): string {
  const [hour, minute] = parseTime(spec.time);
  const time = `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
  const day = spec.dayOfMonth === 'last' ? 'the last day' : `the ${ordinal(Number(spec.dayOfMonth ?? 1))}`;
  switch (spec.frequency) {
    case 'daily': return `Every ${spec.weekdaysOnly ? 'weekday' : 'day'} at ${time}`;
    case 'weekly': return `Every ${(spec.weekdays?.length ? spec.weekdays : [1]).map((d) => DAY_NAMES[d]).join(', ')} at ${time}`;
    case 'monthly': return `Every month on ${day} at ${time}`;
    case 'quarterly': return `Every quarter on ${day} of month ${spec.monthOfQuarter ?? 1} at ${time}`;
    case 'annually': return `Every year on ${day} of ${MONTH_NAMES[(spec.month ?? 1) - 1]} at ${time}`;
  }
}
