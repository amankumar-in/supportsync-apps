// When each file is expected, worked out from the timing saved on a plan's profile. Business days
// here are Monday to Friday; public holidays are not taken out, because which holidays a plan
// observes is not known. Dates are plain YYYY-MM-DD strings.
import type { Cadence } from './packaging.js';

export interface Expected { due: string; windowStart: string | null; periodStart: string | null; periodEnd: string | null; label: string; confirmed: boolean; basis: string | null }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
export const addDays = (day: string, n: number) => iso(new Date(parse(day).getTime() + n * 86_400_000));

export function nthBusinessDay(year: number, month: number, n: number): string {
  let count = 0;
  for (let day = 1; day <= 31; day += 1) {
    const d = utc(year, month, day);
    if (d.getUTCMonth() !== ((month % 12) + 12) % 12) break;
    if (!isWeekend(d) && (count += 1) === n) return iso(d);
  }
  return lastBusinessDay(year, month);
}
export function lastBusinessDay(year: number, month: number): string {
  const d = utc(year, month + 1, 0);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}
const monthEnds = (year: number, month: number) => ({ start: iso(utc(year, month, 1)), end: iso(utc(year, month + 1, 0)) });

/** Every date a file with this timing is expected between two dates (inclusive). */
export function expectedDates(cadence: Cadence, from: string, to: string): Expected[] {
  const out: Expected[] = [];
  const base = { label: cadence.label ?? '', confirmed: cadence.confirmed === true, basis: cadence.basis ?? null };
  if (cadence.every === 'as_agreed') return out;
  if (cadence.every === 'month') {
    const start = parse(from);
    for (let y = start.getUTCFullYear(), m = start.getUTCMonth() - 1; iso(utc(y, m, 1)) <= to; m += 1) {
      let due: string;
      let windowStart: string | null = null;
      if (cadence.due.kind === 'business_day') due = nthBusinessDay(y, m, cadence.due.n);
      else if (cadence.due.kind === 'last_business_week') {
        due = lastBusinessDay(y, m);
        const d = parse(due);
        windowStart = addDays(due, -((d.getUTCDay() + 6) % 7));
      } else if (cadence.due.kind === 'day_of_month') {
        const last = utc(y, m + 1, 0).getUTCDate();
        due = iso(utc(y, m, Math.min(Math.max(1, cadence.due.day), last)));
      } else continue;
      const reported = cadence.reports === 'previous_month' ? monthEnds(y, m - 1) : monthEnds(y, m);
      if (due >= from && due <= to) out.push({ ...base, due, windowStart, periodStart: reported.start, periodEnd: reported.end });
    }
    return out;
  }
  if (cadence.due.kind !== 'weekday') return out;
  const step = cadence.every === 'two_weeks' ? 14 : 7;
  // Two-week timing counts from the first such weekday of 2026, so the same dates come out every time.
  let day = '2026-01-01';
  while (parse(day).getUTCDay() !== cadence.due.weekday) day = addDays(day, 1);
  if (day < from) day = addDays(day, Math.ceil((parse(from).getTime() - parse(day).getTime()) / 86_400_000 / step) * step);
  for (; day <= to; day = addDays(day, step)) out.push({ ...base, due: day, windowStart: null, periodStart: addDays(day, -(step - 1)), periodEnd: day });
  return out;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
/** The timing in words, e.g. "Every month, on the 1st business day". */
export function cadenceText(cadence: Cadence): string {
  if (cadence.every === 'as_agreed') return 'When agreed with the plan (no fixed dates)';
  const how = cadence.every === 'month' ? 'Every month' : cadence.every === 'week' ? 'Every week' : 'Every two weeks';
  const due = cadence.due;
  const when = due.kind === 'business_day' ? `on the ${ordinal(due.n)} business day` : due.kind === 'last_business_week' ? 'in the last business week' : due.kind === 'day_of_month' ? `by the ${ordinal(due.day)}` : `on ${WEEKDAYS[due.weekday] ?? 'the chosen day'}`;
  return `${how}, ${when}${cadence.every === 'month' && cadence.reports === 'previous_month' ? ', covering the month before' : ''}`;
}
