// When each file is expected, worked out from the timing saved on a plan's profile. Business days
// are Monday to Friday without the holidays kept on that plan's setup; none are on it until somebody
// enters the plan's list. Dates are plain YYYY-MM-DD strings.
import type { Cadence, PublicSource } from './packaging.js';

export interface Expected { due: string; windowStart: string | null; periodStart: string | null; periodEnd: string | null; label: string; confirmed: boolean; basis: string | null; source: PublicSource | null }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const NONE: ReadonlySet<string> = new Set();
const isOff = (d: Date, off: ReadonlySet<string>) => d.getUTCDay() === 0 || d.getUTCDay() === 6 || off.has(iso(d));
export const addDays = (day: string, n: number) => iso(new Date(parse(day).getTime() + n * 86_400_000));

export function nthBusinessDay(year: number, month: number, n: number, off: ReadonlySet<string> = NONE): string {
  let count = 0;
  for (let day = 1; day <= 31; day += 1) {
    const d = utc(year, month, day);
    if (d.getUTCMonth() !== ((month % 12) + 12) % 12) break;
    if (!isOff(d, off) && (count += 1) === n) return iso(d);
  }
  return lastBusinessDay(year, month, off);
}
export function lastBusinessDay(year: number, month: number, off: ReadonlySet<string> = NONE): string {
  const d = utc(year, month + 1, 0);
  while (isOff(d, off)) d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}
const monthEnds = (year: number, month: number, months = 1) => ({ start: iso(utc(year, month, 1)), end: iso(utc(year, month + months, 0)) });

/** Every date a file with this timing is expected between two dates (inclusive). */
export function expectedDates(cadence: Cadence, from: string, to: string, holidays: readonly string[] = []): Expected[] {
  const off = new Set(holidays);
  const out: Expected[] = [];
  const base = { label: cadence.label ?? '', confirmed: cadence.confirmed === true, basis: cadence.source?.title ?? cadence.basis ?? null, source: cadence.source ?? null };
  if (cadence.every === 'as_agreed') return out;
  if (cadence.every === 'month' || cadence.every === 'quarter') {
    const start = parse(from);
    for (let y = start.getUTCFullYear(), m = start.getUTCMonth() - 1; iso(utc(y, m, 1)) <= to; m += 1) {
      if (cadence.every === 'quarter' && ((m % 3) + 3) % 3 !== (cadence.quarterMonth ?? 1) - 1) continue;
      let due: string;
      let windowStart: string | null = null;
      if (cadence.due.kind === 'business_day') due = nthBusinessDay(y, m, cadence.due.n, off);
      else if (cadence.due.kind === 'last_business_week') {
        due = lastBusinessDay(y, m, off);
        const d = parse(due);
        windowStart = addDays(due, -((d.getUTCDay() + 6) % 7));
      } else if (cadence.due.kind === 'day_of_month') {
        const last = utc(y, m + 1, 0).getUTCDate();
        due = iso(utc(y, m, Math.min(Math.max(1, cadence.due.day), last)));
      } else continue;
      const quarter = m - (((m % 3) + 3) % 3);
      const reported = cadence.every === 'quarter' ? monthEnds(y, cadence.reports === 'previous_month' ? quarter - 3 : quarter, 3) : cadence.reports === 'previous_month' ? monthEnds(y, m - 1) : monthEnds(y, m);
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
  const how = cadence.every === 'quarter' ? `Every quarter, in its ${['first', 'second', 'third'][(cadence.quarterMonth ?? 1) - 1]} month` : cadence.every === 'month' ? 'Every month' : cadence.every === 'week' ? 'Every week' : 'Every two weeks';
  const due = cadence.due;
  const when = due.kind === 'business_day' ? `on the ${ordinal(due.n)} business day` : due.kind === 'last_business_week' ? 'in the last business week' : due.kind === 'day_of_month' ? `by the ${ordinal(due.day)}` : `on ${WEEKDAYS[due.weekday] ?? 'the chosen day'}`;
  return `${how}, ${when}${cadence.reports === 'previous_month' && ['month', 'quarter'].includes(cadence.every) ? `, covering the ${cadence.every} before` : ''}`;
}
