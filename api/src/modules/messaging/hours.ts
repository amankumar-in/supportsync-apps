// Office hours of the agency and of each team inbox. They decide when a reply is due and when the after-hours reply goes out.
// An inbox without hours of its own keeps the agency's; without any hours the office counts as always open. Holidays come from the agency's one calendar.
import { addDays, dayIn } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import { dayOfWeek, type BusinessCalendar } from '../workflow/calendar.js';
import { zonedTime } from './rules.js';

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Open from and to as "HH:mm", for each day the office is open. */
export type OfficeHours = Partial<Record<Weekday, { from: string; to: string }>>;
export interface Office { hours: OfficeHours; zone: string; holidays: BusinessCalendar['holidays'] }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Hours as they may be kept: known days with an end after the start. Null when no day is open. */
export function readHours(value: unknown): OfficeHours | null {
  if (!value || typeof value !== 'object') return null;
  const out: OfficeHours = {};
  for (const day of WEEKDAYS) {
    const d = (value as Record<string, { from?: unknown; to?: unknown } | null>)[day];
    if (d && typeof d.from === 'string' && typeof d.to === 'string' && TIME.test(d.from) && TIME.test(d.to) && d.to > d.from) out[day] = { from: d.from, to: d.to };
  }
  return Object.keys(out).length ? out : null;
}

const moment = (day: string, time: string, zone: string) => { const [y, m, d] = day.split('-').map(Number); const [h, min] = time.split(':').map(Number); return zonedTime(y!, m!, d!, h!, min!, zone); };
/** When the office opens and closes on a day, or null when it stays closed. */
function openOn(office: Office, day: string): { from: Date; to: Date } | null {
  if (office.holidays.has(day)) return null;
  const h = office.hours[WEEKDAYS[dayOfWeek(day)]!];
  return h ? { from: moment(day, h.from, office.zone), to: moment(day, h.to, office.zone) } : null;
}

export const isOpen = (office: Office, at: Date): boolean => { const o = openOn(office, dayIn(office.zone, at)); return Boolean(o && at >= o.from && at < o.to); };

// Far enough for a long closing over the holidays; past it the hours are treated as wrong and nothing is guessed.
const FAR = 60;
/** The closed time that holds this moment: since when, and until when. Null while the office is open. */
export function closedSpan(office: Office, at: Date): { since: Date | null; until: Date | null } | null {
  if (isOpen(office, at)) return null;
  const today = dayIn(office.zone, at); let since: Date | null = null; let until: Date | null = null;
  for (let i = 0; i <= FAR && !since; i += 1) { const o = openOn(office, addDays(today, -i)); if (o && o.to <= at) since = o.to; }
  for (let i = 0; i <= FAR && !until; i += 1) { const o = openOn(office, addDays(today, i)); if (o && o.from > at) until = o.from; }
  return { since, until };
}

/** A moment moved on by minutes in which the office is open. */
export function addOpenMinutes(office: Office, start: Date, minutes: number): Date | null {
  let left = minutes * 60_000; const first = dayIn(office.zone, start);
  // 43,200 minutes, the longest target, are ninety working days of eight hours.
  for (let i = 0; i <= 400; i += 1) {
    const o = openOn(office, addDays(first, i)); if (!o || o.to <= start) continue;
    const from = o.from > start ? o.from : start; const room = o.to.getTime() - from.getTime();
    if (left <= room) return new Date(from.getTime() + left);
    left -= room;
  }
  return null;
}

/** Hours as typed on a screen: refuses a day that ends before it starts. Null when no day is open. */
export function checkedHours(value: unknown): OfficeHours | null {
  const names: Record<Weekday, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
  const read = readHours(value);
  for (const day of WEEKDAYS) if ((value as Record<string, unknown> | null)?.[day] && !read?.[day]) throw badRequest(`${names[day]}: the closing time must be after the opening time.`);
  return read;
}
