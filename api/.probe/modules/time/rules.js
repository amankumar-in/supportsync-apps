// The arithmetic of a time card: pay periods, hours per workday, overtime, meal periods. No database, so it can be tested alone.
// Sources: California Division of Labor Standards Enforcement, "Overtime" (over 8 hours in a workday or 40 in a workweek at one
// and a half times; over 12 in a workday double; the seventh consecutive day of a workweek at one and a half times for 8 hours,
// double after) and "Meal periods" (30 minutes before the end of the fifth hour, a second before the end of the tenth, and the
// waiver limits of 6 and 12 hours), read 2026-12-22. Hours already counted as daily overtime are not counted again toward 40:
// the pages do not say so, so the overtime rule shows "Not confirmed" until the agency confirms it.
import { addDays, dayIn } from '../../lib/agency-date.js';
import { zonedTime } from '../clinical/rules.js';
export const DEFAULTS = {
    on: false, period: 'biweekly', period_start: null, week_start: 0, overtime: 'california', meals: 'california', prompt: true, max_hours: 16, staff_edit: false, day_hours: 8, holidays: false, late_minutes: null,
    codes: {}, export_layout: 'by_kind', expenses: true, mileage: [], confirmed: {},
};
export function settingsProblem(s) {
    if (s.on && ['weekly', 'biweekly'].includes(s.period) && !s.period_start)
        return 'Pay period start date is required.';
    if (s.on && s.period_start && ['weekly', 'biweekly'].includes(s.period) && weekday(s.period_start) !== s.week_start)
        return 'The pay period must start on the first day of the workweek.';
    if (new Set(s.mileage.map((m) => m.from)).size !== s.mileage.length)
        return 'Two mileage rates start on the same date.';
    return null;
}
export const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const daysOf = (from, to) => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
export const weekStart = (day, start) => addDays(day, -((weekday(day) - start + 7) % 7));
export function periodOf(s, day) {
    if (s.period === 'monthly' || s.period === 'semimonthly') {
        const month = day.slice(0, 7);
        const [y, m] = month.split('-').map(Number);
        const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
        if (s.period === 'monthly')
            return { start: `${month}-01`, end: last };
        return Number(day.slice(8)) <= 15 ? { start: `${month}-01`, end: `${month}-15` } : { start: `${month}-16`, end: last };
    }
    const length = s.period === 'weekly' ? 7 : 14;
    const anchor = s.period_start ?? weekStart(day, s.week_start);
    const start = addDays(anchor, Math.floor(daysBetween(anchor, day) / length) * length);
    return { start, end: addDays(start, length - 1) };
}
export const previousPeriod = (s, p) => periodOf(s, addDays(p.start, -1));
/** Minutes worked on each workday. A shift that passes midnight is split there: a workday is midnight to midnight in the agency's time zone. */
export function minutesByDay(segments, timezone) {
    const ms = new Map();
    for (const s of segments) {
        if (s.kind !== 'work' || s.end === null)
            continue;
        let from = s.start;
        while (from < s.end) {
            const day = dayIn(timezone, from);
            const midnight = zonedTime(addDays(day, 1), '00:00', timezone).getTime();
            const to = Math.min(midnight, s.end);
            ms.set(day, (ms.get(day) ?? 0) + (to - from));
            from = to;
        }
    }
    return new Map([...ms].map(([day, value]) => [day, Math.round(value / 60_000)]));
}
/** Splits a workweek's minutes into regular, one-and-a-half and double. `days` are the seven days in order. */
export function overtimeWeek(days, minutes, rule) {
    const out = new Map();
    let regular = 0;
    const everyDay = days.length === 7 && days.every((d) => (minutes.get(d) ?? 0) > 0);
    days.forEach((day, i) => {
        const total = minutes.get(day) ?? 0;
        const h = { regular: total, overtime: 0, double: 0 };
        if (rule === 'california') {
            const seventh = everyDay && i === 6;
            const first = seventh ? 0 : 480;
            const top = seventh ? 480 : 720;
            h.regular = Math.min(total, first);
            h.double = Math.max(0, total - top);
            h.overtime = total - h.regular - h.double;
        }
        if (rule !== 'none') {
            const over = Math.max(0, regular + h.regular - 2400);
            const moved = Math.min(over, h.regular);
            h.regular -= moved;
            h.overtime += moved;
        }
        regular += h.regular;
        out.set(day, h);
    });
    return out;
}
const FIFTH = 300;
const TENTH = 600;
const MEAL = 30;
/** What a finished day's meal periods lack. Any time off the clock between two stretches of work counts as a meal period when it lasts 30 minutes. */
export function mealFindings(segments, waived) {
    const work = segments.filter((s) => s.kind === 'work').sort((a, b) => a.start - b.start);
    if (!work.length || work.some((s) => s.end === null))
        return [];
    const mins = (ms) => ms / 60_000;
    let worked = 0;
    const breaks = [];
    work.forEach((s, i) => { worked += mins(s.end - s.start); const next = work[i + 1]; if (next && next.start > s.end)
        breaks.push({ after: worked, length: mins(next.start - s.end) }); });
    const full = breaks.filter((b) => b.length >= MEAL);
    const out = [];
    const judge = (meal, limit, taken, from) => {
        if (taken && taken.after <= limit)
            return;
        out.push({ meal, problem: taken ? 'late' : breaks.some((b) => b.length < MEAL && b.after > from && b.after <= limit) ? 'short' : 'missing' });
    };
    if (worked > FIFTH && !(waived.first && worked <= 360))
        judge(1, FIFTH, full[0], 0);
    if (worked > TENTH && !(waived.second && worked <= 720 && full.length > 0))
        judge(2, TENTH, full[1], full[0]?.after ?? FIFTH);
    return out;
}
/** When the next meal period has to begin, for someone working now. Null when none is due yet to be taken. */
export function mealDueAt(segments, at) {
    const work = segments.filter((s) => s.kind === 'work').sort((a, b) => a.start - b.start);
    const open = work.at(-1);
    if (!open || open.end !== null)
        return null;
    const before = work.slice(0, -1).reduce((n, s) => n + (s.end - s.start), 0);
    const taken = work.slice(1).filter((s, i) => s.start - work[i].end >= MEAL * 60_000).length;
    if (taken >= 2)
        return null;
    const limit = (taken === 0 ? FIFTH : TENTH) * 60_000;
    const by = open.start + limit - before;
    return at > by + 6 * 3_600_000 ? null : { meal: taken === 0 ? 1 : 2, by };
}
/** The rate in force on a day. */
export const rateOn = (rates, day) => [...rates].filter((r) => r.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0]?.rate ?? null;
/** Money and hours are written with two decimals; minutes are kept whole and nothing is rounded in anyone's favor. */
export const hoursText = (minutes) => (minutes / 60).toFixed(2);
export const clockText = (minutes) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;
