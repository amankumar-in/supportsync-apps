// Repeating tasks. A rule is stored on the task as a short RRULE-style string, for example
//   FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE        every Monday and Wednesday
//   FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15     the 15th of every month
//   FREQ=DAILY;INTERVAL=3;FROM=DONE           3 days after it was last completed
// When a repeating task is completed, the next one is created with the next due date (like Todoist and Asana).
// Pure functions: dates are plain YYYY-MM-DD days.
import { usDays } from '../../lib/words.js';

export type Freq = 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export interface Rule { freq: Freq; interval: number; byDay: number[]; byMonthDay: number | null; from: 'DUE' | 'DONE'; until: string | null; count: number | null; /** A day the agency is closed moves on to the next business day. */ workdays: boolean }

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

export function parseRule(text: string | null | undefined): Rule | null {
  if (!text || typeof text !== 'string') return null;
  const parts = Object.fromEntries(text.split(';').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k!.trim().toUpperCase(), v!.trim().toUpperCase()]));
  const freq = parts.FREQ as Freq | undefined;
  if (!freq || !['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const interval = Math.min(Math.max(Number(parts.INTERVAL ?? 1) || 1, 1), 365);
  const byDay = (parts.BYDAY ?? '').split(',').map((d) => DAY_CODES.indexOf(d)).filter((d) => d >= 0).sort();
  const md = Number(parts.BYMONTHDAY);
  const until = parts.UNTIL && isDay(parts.UNTIL.toLowerCase()) ? parts.UNTIL : null;
  const count = parts.COUNT ? Math.max(1, Number(parts.COUNT) || 0) || null : null;
  return { freq, interval, byDay, byMonthDay: md >= 1 && md <= 31 ? md : null, from: parts.FROM === 'DONE' ? 'DONE' : 'DUE', until, count, workdays: parts.SKIP === '1' };
}

export function formatRule(rule: Rule): string {
  return [`FREQ=${rule.freq}`, `INTERVAL=${rule.interval}`, rule.byDay.length ? `BYDAY=${rule.byDay.map((d) => DAY_CODES[d]).join(',')}` : null,
    rule.byMonthDay ? `BYMONTHDAY=${rule.byMonthDay}` : null, rule.from === 'DONE' ? 'FROM=DONE' : null, rule.until ? `UNTIL=${rule.until}` : null, rule.count ? `COUNT=${rule.count}` : null, rule.workdays ? 'SKIP=1' : null].filter(Boolean).join(';');
}

/** "Every 2 weeks on Monday and Wednesday", "Every month on the 15th", "3 days after completion". */
export function describeRule(rule: Rule | null): string {
  if (!rule) return 'Does not repeat';
  const n = rule.interval;
  const unit = { DAILY: 'day', WEEKDAYS: 'weekday', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[rule.freq];
  if (rule.from === 'DONE') return `${n} ${unit}${n === 1 ? '' : 's'} after it is completed`;
  let text = rule.freq === 'WEEKDAYS' ? 'Every weekday' : n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (rule.freq === 'WEEKLY' && rule.byDay.length) text += ` on ${listJoin(rule.byDay.map((d) => DAY_NAMES[d]!))}`;
  if (rule.freq === 'MONTHLY' && rule.byMonthDay) text += ` on the ${ordinal(rule.byMonthDay)}`;
  if (rule.until) text += `, until ${usDays(String(rule.until))}`;
  if (rule.workdays) text += ', on business days';
  return text;
}

const listJoin = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
function addMonths(day: string, n: number, dayOfMonth?: number | null): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12); const nm = total % 12;
  const nd = Math.min(dayOfMonth ?? d, daysInMonth(ny, nm));
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/**
 * The next due date after a task due on `due` was completed on `doneOn`. Never returns a day on or before the base,
 * and returns null once UNTIL has passed. COUNT is handled by the caller, which knows how many came before.
 */
export function nextDue(rule: Rule, due: string | null, doneOn: string): string | null {
  const base = rule.from === 'DONE' || !due ? doneOn : due;
  let next: string;
  switch (rule.freq) {
    case 'DAILY': next = addDays(base, rule.interval); break;
    case 'WEEKDAYS': { next = addDays(base, 1); while ([0, 6].includes(weekday(next))) next = addDays(next, 1); break; }
    case 'WEEKLY': {
      if (rule.byDay.length && rule.from === 'DUE') {
        // The next listed weekday in this week, or the first listed day of the week `interval` weeks on.
        const today = weekday(base);
        const later = rule.byDay.find((d) => d > today);
        next = later !== undefined ? addDays(base, later - today) : addDays(base, 7 * rule.interval - today + rule.byDay[0]!);
      } else next = addDays(base, 7 * rule.interval);
      break;
    }
    case 'MONTHLY': next = addMonths(base, rule.interval, rule.byMonthDay); break;
    case 'YEARLY': next = addMonths(base, 12 * rule.interval); break;
  }
  // A task completed late moves past today, so a daily task done three days late does not come back already overdue.
  if (rule.from === 'DUE' && next <= doneOn && rule.freq !== 'WEEKLY') { while (next <= doneOn) next = nextDue({ ...rule }, next, next) ?? next; }
  if (rule.until && next > rule.until.toLowerCase()) return null;
  return next;
}
