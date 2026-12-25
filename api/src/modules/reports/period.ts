// Date grouping for reports: day, week, month, quarter and year, where quarters and years follow
// the agency's fiscal year (a setting: the month the fiscal year starts in, 1 = January).
// The same rule exists twice on purpose: as SQL (for the database) and as plain functions (for
// labels, dashboards and tests). The tests check that both agree.

import { dayIn } from '../../lib/agency-date.js';
export type Grain = 'day' | 'week' | 'month' | 'quarter' | 'year';
export const GRAINS: Grain[] = ['day', 'week', 'month', 'quarter', 'year'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

export function fiscalStartMonth(value: unknown): number {
  const n = Math.trunc(Number(value));
  return n >= 1 && n <= 12 ? n : 1;
}

/** The first day (YYYY-MM-DD) of the period a date falls in. */
export function bucketStart(date: string, grain: Grain, fiscalStart = 1): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number) as [number, number, number];
  const start = fiscalStartMonth(fiscalStart);
  switch (grain) {
    case 'day': return iso(y, m, d);
    case 'week': {
      // Weeks start on Sunday, as on US calendars.
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      return iso(y, m, d - dow);
    }
    case 'month': return iso(y, m, 1);
    case 'quarter': return iso(y, m - ((m - start + 12) % 3), 1);
    case 'year': return iso(y, m - ((m - start + 12) % 12), 1);
  }
}

/** The fiscal year a date belongs to, named after the calendar year it ends in. */
export function fiscalYearOf(date: string, fiscalStart = 1): number {
  const start = fiscalStartMonth(fiscalStart);
  const [y, m] = date.split('-').map(Number) as [number, number];
  return start === 1 ? y : m >= start ? y + 1 : y;
}

export function fiscalQuarterOf(date: string, fiscalStart = 1): number {
  const m = Number(date.slice(5, 7));
  return Math.floor(((m - fiscalStartMonth(fiscalStart) + 12) % 12) / 3) + 1;
}

/** What a period is called on screen, from its first day. */
export function bucketLabel(key: string, grain: Grain, fiscalStart = 1): string {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number) as [number, number, number];
  const start = fiscalStartMonth(fiscalStart);
  switch (grain) {
    case 'day': return `${MONTHS[m - 1]} ${d}, ${y}`;
    case 'week': return `Week of ${MONTHS[m - 1]} ${d}, ${y}`;
    case 'month': return `${MONTHS[m - 1]} ${y}`;
    case 'quarter': return start === 1 ? `Q${fiscalQuarterOf(key, 1)} ${y}` : `FY${fiscalYearOf(key, start)} Q${fiscalQuarterOf(key, start)}`;
    case 'year': return start === 1 ? String(y) : `FY${fiscalYearOf(key, start)}`;
  }
}

/** The last day of the period that starts on `key`. */
export function bucketEnd(key: string, grain: Grain): string {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number) as [number, number, number];
  switch (grain) {
    case 'day': return iso(y, m, d);
    case 'week': return iso(y, m, d + 6);
    case 'month': return iso(y, m + 1, 0);
    case 'quarter': return iso(y, m + 3, 0);
    case 'year': return iso(y, m + 12, 0);
  }
}

/** SQL that gives the period's first day as text. `dateExpr` must already be a date. `fiscalStart` is a whole number 1 to 12. */
export function bucketSql(dateExpr: string, grain: Grain, fiscalStart = 1): string {
  const start = fiscalStartMonth(fiscalStart);
  switch (grain) {
    case 'day': return `to_char(${dateExpr}, 'YYYY-MM-DD')`;
    case 'week': return `to_char((${dateExpr}) - extract(dow from ${dateExpr})::int, 'YYYY-MM-DD')`;
    case 'month': return `to_char(date_trunc('month', ${dateExpr}), 'YYYY-MM-DD')`;
    case 'quarter': return `to_char(date_trunc('month', ${dateExpr}) - (((extract(month from ${dateExpr})::int - ${start} + 12) % 3) * interval '1 month'), 'YYYY-MM-DD')`;
    case 'year': return `to_char(date_trunc('month', ${dateExpr}) - (((extract(month from ${dateExpr})::int - ${start} + 12) % 12) * interval '1 month'), 'YYYY-MM-DD')`;
  }
}

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return iso(y, m, d + days);
};

/** Today's date in a time zone. */
export const todayIn = dayIn;

/**
 * Turns a named period into a start and end date (inclusive). Covers the periods a dashboard or a
 * scheduled report offers, including fiscal quarters and fiscal years. Returns null for a name it does not know.
 */
export function namedRange(token: string, today: string, fiscalStart = 1): [string | null, string | null] | null {
  const [y, m] = today.split('-').map(Number) as [number, number, number];
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = addDays(today, -dow);
  const month = (offset: number): [string, string] => [iso(y, m + offset, 1), iso(y, m + offset + 1, 0)];
  const quarterStart = bucketStart(today, 'quarter', fiscalStart);
  const yearStart = bucketStart(today, 'year', fiscalStart);
  const shiftMonths = (date: string, months: number) => { const [yy, mm] = date.split('-').map(Number) as [number, number]; return iso(yy, mm + months, 1); };
  switch (token) {
    case 'today': return [today, today];
    case 'yesterday': return [addDays(today, -1), addDays(today, -1)];
    case 'this_week': return [weekStart, addDays(weekStart, 6)];
    case 'last_week': return [addDays(weekStart, -7), addDays(weekStart, -1)];
    case 'next_week': return [addDays(weekStart, 7), addDays(weekStart, 13)];
    case 'this_month': return month(0);
    case 'last_month': return month(-1);
    case 'next_month': return month(1);
    case 'month_to_date': return [iso(y, m, 1), today];
    case 'this_quarter': return [quarterStart, bucketEnd(quarterStart, 'quarter')];
    case 'last_quarter': { const s = shiftMonths(quarterStart, -3); return [s, bucketEnd(s, 'quarter')]; }
    case 'quarter_to_date': return [quarterStart, today];
    case 'this_year': return [yearStart, bucketEnd(yearStart, 'year')];
    case 'last_year': { const s = shiftMonths(yearStart, -12); return [s, bucketEnd(s, 'year')]; }
    case 'year_to_date': return [yearStart, today];
    case 'last_7_days': return [addDays(today, -6), today];
    case 'last_30_days': return [addDays(today, -29), today];
    case 'last_90_days': return [addDays(today, -89), today];
    case 'last_12_months': return [iso(y, m - 11, 1), today];
    case 'next_7_days': return [today, addDays(today, 6)];
    case 'next_30_days': return [today, addDays(today, 29)];
    case 'next_90_days': return [today, addDays(today, 89)];
    case 'past': return [null, addDays(today, -1)];
    case 'future': return [addDays(today, 1), null];
    case 'all_time': return [null, null];
    default: return null;
  }
}

/** The period of the same length that ends the day before `from` (for "compared with the period before"). */
export function previousRange(from: string, to: string): [string, string] {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  // Whole calendar months compare with whole calendar months.
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number, number];
  if (fd === 1 && to === iso(ty, tm + 1, 0)) {
    const months = (ty - fy) * 12 + (tm - fm) + 1;
    return [iso(fy, fm - months, 1), iso(fy, fm, 0)];
  }
  return [addDays(from, -days), addDays(from, -1)];
}

/** The earlier period cut to the days that have passed of this one, so that 24 days are compared with 24 days. */
export function samePart(from: string, to: string, today: string): [string, string] {
  const [start, end] = previousRange(from, to);
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  // Whole months keep the day of the month; anything else keeps the number of days.
  let cut = addDays(start, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
  if (fd === 1 && to === iso(ty === fy ? fy : Number(to.slice(0, 4)), Number(to.slice(5, 7)) + 1, 0)) {
    const [sy, sm] = start.split('-').map(Number) as [number, number, number];
    const passed = (ty - fy) * 12 + (tm - fm); const last = iso(sy, sm + passed + 1, 0); const same = iso(sy, sm + passed, td);
    cut = today === iso(ty, tm + 1, 0) || same > last ? last : same;
  }
  return [start, cut < end ? cut : end];
}
