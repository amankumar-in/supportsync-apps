// The arithmetic of a time card: pay periods, hours per workday, overtime, meal periods. No database, so it can be tested alone.
// Sources: California Division of Labor Standards Enforcement, "Overtime" (over 8 hours in a workday or 40 in a workweek at one
// and a half times; over 12 in a workday double; the seventh consecutive day of a workweek at one and a half times for 8 hours,
// double after) and "Meal periods" (30 minutes before the end of the fifth hour, a second before the end of the tenth, and the
// waiver limits of 6 and 12 hours), read 2026-12-22. Hours already counted as daily overtime are not counted again toward 40:
// the pages do not say so, so the overtime rule shows "Not confirmed" until the agency confirms it.
import { addDays, dayIn } from '../../lib/agency-date.js';
import { zonedTime } from '../clinical/rules.js';

export type Period = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';
export interface MileageRate { from: string; rate: number }
export interface TimeSettings {
  on: boolean;
  period: Period;
  /** The first day of any one pay period. Weekly and biweekly periods are counted from it. */
  period_start: string | null;
  /** 0 is Sunday. */
  week_start: number;
  overtime: 'california' | 'federal' | 'none';
  meals: 'california' | 'none';
  /** A clock left running longer than this has no clock-out. */
  max_hours: number;
  /** Staff change their own times, or ask an approver to. */
  staff_edit: boolean;
  /** Hours of one full day of time off or a paid holiday. */
  day_hours: number;
  holidays: boolean;
  /** Minutes after the working hours start that count as a late start. Empty: not counted. */
  late_minutes: number | null;
  /** The payroll system's own code for each kind of hours. */
  codes: Record<string, string>;
  export_layout: 'by_kind' | 'by_person';
  expenses: boolean;
  mileage: MileageRate[];
  confirmed: Record<string, { by: string; by_name: string; at: string; source: string }>;
}
export const DEFAULTS: TimeSettings = {
  on: false, period: 'biweekly', period_start: null, week_start: 0, overtime: 'california', meals: 'california', max_hours: 16, staff_edit: false, day_hours: 8, holidays: false, late_minutes: null,
  codes: {}, export_layout: 'by_kind', expenses: true, mileage: [], confirmed: {},
};
export function settingsProblem(s: TimeSettings): string | null {
  if (s.on && ['weekly', 'biweekly'].includes(s.period) && !s.period_start) return 'Pay period start date is required.';
  if (s.on && s.period_start && ['weekly', 'biweekly'].includes(s.period) && weekday(s.period_start) !== s.week_start) return 'The pay period must start on the first day of the workweek.';
  if (new Set(s.mileage.map((m) => m.from)).size !== s.mileage.length) return 'Two mileage rates start on the same date.';
  return null;
}

export const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const daysOf = (from: string, to: string): string[] => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
export const weekStart = (day: string, start: number): string => addDays(day, -((weekday(day) - start + 7) % 7));

export interface Range { start: string; end: string }
export function periodOf(s: Pick<TimeSettings, 'period' | 'period_start' | 'week_start'>, day: string): Range {
  if (s.period === 'monthly' || s.period === 'semimonthly') {
    const month = day.slice(0, 7); const [y, m] = month.split('-').map(Number) as [number, number];
    const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    if (s.period === 'monthly') return { start: `${month}-01`, end: last };
    return Number(day.slice(8)) <= 15 ? { start: `${month}-01`, end: `${month}-15` } : { start: `${month}-16`, end: last };
  }
  const length = s.period === 'weekly' ? 7 : 14;
  const anchor = s.period_start ?? weekStart(day, s.week_start);
  const start = addDays(anchor, Math.floor(daysBetween(anchor, day) / length) * length);
  return { start, end: addDays(start, length - 1) };
}
export const previousPeriod = (s: TimeSettings, p: Range): Range => periodOf(s, addDays(p.start, -1));

export interface Segment { id: string; kind: 'work' | 'meal'; day: string; start: number; end: number | null }

/** Minutes worked on each workday. A shift that passes midnight is split there: a workday is midnight to midnight in the agency's time zone. */
export function minutesByDay(segments: Segment[], timezone: string): Map<string, number> {
  const ms = new Map<string, number>();
  for (const s of segments) {
    if (s.kind !== 'work' || s.end === null) continue;
    let from = s.start;
    while (from < s.end) {
      const day = dayIn(timezone, from); const midnight = zonedTime(addDays(day, 1), '00:00', timezone).getTime(); const to = Math.min(midnight, s.end);
      ms.set(day, (ms.get(day) ?? 0) + (to - from)); from = to;
    }
  }
  return new Map([...ms].map(([day, value]) => [day, Math.round(value / 60_000)]));
}

export interface Hours { regular: number; overtime: number; double: number }
/** Splits a workweek's minutes into regular, one-and-a-half and double. `days` are the seven days in order. */
export function overtimeWeek(days: string[], minutes: Map<string, number>, rule: TimeSettings['overtime']): Map<string, Hours> {
  const out = new Map<string, Hours>(); let regular = 0; const everyDay = days.length === 7 && days.every((d) => (minutes.get(d) ?? 0) > 0);
  days.forEach((day, i) => {
    const total = minutes.get(day) ?? 0; const h: Hours = { regular: total, overtime: 0, double: 0 };
    if (rule === 'california') {
      const seventh = everyDay && i === 6; const first = seventh ? 0 : 480; const top = seventh ? 480 : 720;
      h.regular = Math.min(total, first); h.double = Math.max(0, total - top); h.overtime = total - h.regular - h.double;
    }
    if (rule !== 'none') { const over = Math.max(0, regular + h.regular - 2400); const moved = Math.min(over, h.regular); h.regular -= moved; h.overtime += moved; }
    regular += h.regular; out.set(day, h);
  });
  return out;
}

export interface MealFinding { meal: 1 | 2; problem: 'missing' | 'late' | 'short' }
const FIFTH = 300; const TENTH = 600; const MEAL = 30;
/** What a finished day's meal periods lack. Any time off the clock between two stretches of work counts as a meal period when it lasts 30 minutes. */
export function mealFindings(segments: Segment[], waived: { first: boolean; second: boolean }): MealFinding[] {
  const work = segments.filter((s) => s.kind === 'work').sort((a, b) => a.start - b.start);
  if (!work.length || work.some((s) => s.end === null)) return [];
  const mins = (ms: number) => ms / 60_000; let worked = 0; const breaks: Array<{ after: number; length: number }> = [];
  work.forEach((s, i) => { worked += mins(s.end! - s.start); const next = work[i + 1]; if (next && next.start > s.end!) breaks.push({ after: worked, length: mins(next.start - s.end!) }); });
  const full = breaks.filter((b) => b.length >= MEAL); const out: MealFinding[] = [];
  const judge = (meal: 1 | 2, limit: number, taken: { after: number } | undefined, from: number) => {
    if (taken && taken.after <= limit) return;
    out.push({ meal, problem: taken ? 'late' : breaks.some((b) => b.length < MEAL && b.after > from && b.after <= limit) ? 'short' : 'missing' });
  };
  if (worked > FIFTH && !(waived.first && worked <= 360)) judge(1, FIFTH, full[0], 0);
  if (worked > TENTH && !(waived.second && worked <= 720 && full.length > 0)) judge(2, TENTH, full[1], full[0]?.after ?? FIFTH);
  return out;
}
/** When the next meal period has to begin, for someone working now. Null when none is due yet to be taken. */
export function mealDueAt(segments: Segment[], at: number): { meal: 1 | 2; by: number } | null {
  const work = segments.filter((s) => s.kind === 'work').sort((a, b) => a.start - b.start); const open = work.at(-1);
  if (!open || open.end !== null) return null;
  const before = work.slice(0, -1).reduce((n, s) => n + (s.end! - s.start), 0);
  const taken = work.slice(1).filter((s, i) => s.start - work[i]!.end! >= MEAL * 60_000).length;
  if (taken >= 2) return null;
  const limit = (taken === 0 ? FIFTH : TENTH) * 60_000; const by = open.start + limit - before;
  return at > by + 6 * 3_600_000 ? null : { meal: taken === 0 ? 1 : 2, by };
}

/** The rate in force on a day. */
export const rateOn = (rates: MileageRate[], day: string): number | null => [...rates].filter((r) => r.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0]?.rate ?? null;
/** Money and hours are written with two decimals; minutes are kept whole and nothing is rounded in anyone's favor. */
export const hoursText = (minutes: number): string => (minutes / 60).toFixed(2);
export const clockText = (minutes: number): string => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;

/** A visit is without hours when more than a quarter of an hour of it lies outside everything that was worked: clocking in a few minutes late is not a missing shift. */
export function outsideHours(visit: { start: number; end: number }, worked: Array<{ start: number; end: number }>): boolean {
  let at = visit.start; let outside = 0;
  for (const w of [...worked].sort((a, b) => a.start - b.start)) {
    if (w.end <= at || w.start >= visit.end) continue;
    outside += Math.max(0, w.start - at); at = w.end;
  }
  return outside + Math.max(0, visit.end - at) > 15 * 60_000;
}
