// Business-day arithmetic. Pure functions on "YYYY-MM-DD" dates so results never shift with time zones.
// A business day is a day of the agency's working week that is not on its holiday list. With no
// holiday list only weekends are skipped (scope rule CM-R83), and callers say so to the user.
import { dayIn } from '../../lib/agency-date.js';
export const DEFAULT_WORKWEEK = [1, 2, 3, 4, 5];
export const weekendsOnly = () => ({ workweek: DEFAULT_WORKWEEK, holidays: new Set() });
export function makeCalendar(input) {
    const workweek = input?.workweek?.length ? input.workweek.filter((d) => d >= 0 && d <= 6) : DEFAULT_WORKWEEK;
    const holidays = new Set((input?.holidays ?? []).map((h) => (typeof h === 'string' ? h : h.date)).filter(isDateString));
    return { workweek: workweek.length ? workweek : DEFAULT_WORKWEEK, holidays };
}
export const isDateString = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const toDate = (date) => new Date(`${date}T00:00:00Z`);
const fromDate = (d) => d.toISOString().slice(0, 10);
export function addCalendarDays(date, days) {
    const d = toDate(date);
    d.setUTCDate(d.getUTCDate() + days);
    return fromDate(d);
}
/** Adds whole months, keeping the day of the month where the target month has it (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(date, months) {
    const d = toDate(date);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return fromDate(d);
}
export const dayOfWeek = (date) => toDate(date).getUTCDay();
export function isBusinessDay(date, calendar) {
    return calendar.workweek.includes(dayOfWeek(date)) && !calendar.holidays.has(date);
}
/**
 * Counts business days forward (or backward for a negative number) from a date. The start date
 * itself is never counted: "2 business days after Friday" is Tuesday. Zero returns the date unchanged.
 */
export function addBusinessDays(date, days, calendar) {
    if (!calendar.workweek.length)
        throw new Error('The working week has no days.');
    const step = days < 0 ? -1 : 1;
    let remaining = Math.abs(Math.trunc(days));
    let current = date;
    // A year of holidays in a row cannot happen; the cap only guards against a broken calendar.
    let guard = 0;
    while (remaining > 0) {
        current = addCalendarDays(current, step);
        if (isBusinessDay(current, calendar))
            remaining -= 1;
        if (++guard > 20000)
            throw new Error('The business calendar leaves no working days.');
    }
    return current;
}
/** The date itself when it is a business day, otherwise the next (or previous) one. */
export function rollToBusinessDay(date, calendar, direction = 'next') {
    let current = date;
    let guard = 0;
    while (!isBusinessDay(current, calendar)) {
        current = addCalendarDays(current, direction === 'next' ? 1 : -1);
        if (++guard > 20000)
            throw new Error('The business calendar leaves no working days.');
    }
    return current;
}
/** Business days from one date to another, not counting the start date. Negative when "to" is earlier. */
export function businessDaysBetween(from, to, calendar) {
    if (from === to)
        return 0;
    const forward = from < to;
    let current = forward ? from : to;
    const end = forward ? to : from;
    let count = 0;
    while (current < end) {
        current = addCalendarDays(current, 1);
        if (isBusinessDay(current, calendar))
            count += 1;
    }
    return forward ? count : -count;
}
export function calendarDaysBetween(from, to) {
    return Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86400_000);
}
/** The calendar date of an instant in a time zone. */
export const dateInZone = (at, timezone) => dayIn(timezone, at);
/** "HH:MM" of an instant in a time zone. */
export function timeInZone(at, timezone) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
    const get = (type) => parts.find((p) => p.type === type)?.value ?? '00';
    return `${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
}
