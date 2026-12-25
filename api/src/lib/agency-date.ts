// The one answer to "which day is it at the agency?". A clinic's day ends at its own midnight, not at midnight UTC:
// from 4 PM Pacific the UTC date is already tomorrow, so a check run at 5 PM would be dated the next day, and work done
// on the last evening of a month would land in the next month. Every calendar day taken from a moment goes through here
// (or, inside a query, through agency_day), and test/platform/agency-date.test.ts refuses code that does it another way.
//
// A moment (timestamptz, Date, ISO text with a time) has a day only in a time zone: use dayIn or agencyDay.
// A plain date column is already a day ("YYYY-MM-DD" text): slice it, never convert it.
import { now, nowMs } from './clock.js';
import { fieldError } from './errors.js';

export const DEFAULT_ZONE = 'America/Los_Angeles';

const formats = new Map<string, Intl.DateTimeFormat>();
function formatFor(zone: string | null | undefined): Intl.DateTimeFormat {
  const key = zone || DEFAULT_ZONE;
  let format = formats.get(key);
  if (!format) {
    const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
    try { format = new Intl.DateTimeFormat('en-CA', { timeZone: key, ...options }); } catch { format = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_ZONE, ...options }); }
    formats.set(key, format);
  }
  return format;
}

/** The calendar day of a moment in a time zone, as YYYY-MM-DD. The moment is now unless given. */
export const dayIn = (zone: string | null | undefined, at: Date | number = now()): string => formatFor(zone).format(at);

/** A calendar day moved by whole days. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type WithAgency = { agency: { timezone?: string | null } };
/** Today at the agency. */
/** Whether a day, with its clock time where one is given, still lies ahead on the agency's clock. A few minutes between clocks are allowed. */
export function stillToCome(zone: string | null | undefined, day: string, time?: string | null): boolean {
  if (!time) return day > dayIn(zone);
  const later = nowMs() + 5 * 60_000;
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone || DEFAULT_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(later);
  return `${day} ${String(time).slice(0, 5)}` > `${dayIn(zone, later)} ${clock}`;
}
export const agencyToday = (ctx: WithAgency): string => dayIn(ctx.agency.timezone);
/** The agency's day of a stored value: a moment is converted, a plain date is returned as it is. */
export function agencyDay(ctx: WithAgency, value: unknown): string | null {
  return dayOfValue(ctx.agency.timezone, value);
}
export function dayOfValue(zone: string | null | undefined, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(at.getTime()) ? null : dayIn(zone, at);
}

type Q = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
/** The agency's time zone, for code that holds only the agency's id (record hooks). */
export async function zoneOf(query: Q, agencyId: string): Promise<string> {
  const [row] = await query<{ timezone: string | null }>(`select timezone from agency where id = $1`, [agencyId]);
  return row?.timezone || DEFAULT_ZONE;
}
/** Today at an agency known only by its id. */
export const todayAt = async (query: Q, agencyId: string): Promise<string> => dayIn(await zoneOf(query, agencyId));

/**
 * The same answer inside a query: agency_day(agency_id, <moment>). Pass the moment from now() in lib/clock.ts, never the
 * database's own now() or current_date: the database's clock can be wrong, and its day is not the agency's.
 */
export const AGENCY_DAY_SQL = `create or replace function agency_day(agency uuid, moment timestamptz) returns date language sql stable as $$
  select (moment at time zone coalesce((select nullif(a.timezone, '') from agency a where a.id = agency), '${DEFAULT_ZONE}'))::date $$`;

/** A moment as a number, to put rows in order of time. Never compare `String(date)`: a time written out begins with its weekday. */
export const timeOf = (v: unknown): number => (v ? new Date(v as string | Date).getTime() || 0 : 0);

/** A day that somebody is asked to keep: one that has passed is refused, because the person asked would read a date behind them. */
export function refusePastDue(ctx: WithAgency, day: string | null | undefined, path = 'due_on'): void { if (day && day < agencyToday(ctx)) throw fieldError(path, 'Due date cannot be in the past.'); }
