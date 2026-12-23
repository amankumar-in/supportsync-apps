// Wall-clock time in a named time zone, without a date library. Everything about recurrence and
// working hours is worked out in local wall-clock time and only then turned into an instant, so
// "9:00 every Monday" stays 9:00 when daylight saving starts or ends.
const formatters = new Map();
function formatter(tz) {
    let f = formatters.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        formatters.set(tz, f);
    }
    return f;
}
export function isValidTimeZone(tz) {
    if (typeof tz !== 'string' || !tz)
        return false;
    try {
        formatter(tz);
        return true;
    }
    catch {
        return false;
    }
}
/** The wall-clock reading of an instant in a time zone. */
export function toLocal(instant, tz) {
    const out = {};
    for (const part of formatter(tz).formatToParts(typeof instant === 'number' ? new Date(instant) : instant)) {
        if (part.type !== 'literal')
            out[part.type] = Number(part.value);
    }
    return { y: out.year, m: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second };
}
const asUtcMs = (l) => Date.UTC(l.y, l.m - 1, l.d, l.h, l.mi, l.s);
const sameLocal = (a, b) => a.y === b.y && a.m === b.m && a.d === b.d && a.h === b.h && a.mi === b.mi && a.s === b.s;
/** Minutes the zone is ahead of UTC at an instant. */
export function offsetMinutes(instant, tz) {
    const ms = Math.floor((typeof instant === 'number' ? instant : instant.getTime()) / 1000) * 1000;
    return Math.round((asUtcMs(toLocal(ms, tz)) - ms) / 60000);
}
/**
 * The instant of a wall-clock time in a zone. A time that happens twice (clocks go back) gives the
 * first one. A time that never happens (clocks go forward) moves later by the size of the gap, as
 * RFC 5545 asks: 2:30 on the spring-forward night becomes 3:30.
 */
export function fromLocal(local, tz) {
    const guess = asUtcMs(local);
    const before = offsetMinutes(guess - 86_400_000, tz) * 60000;
    const after = offsetMinutes(guess + 86_400_000, tz) * 60000;
    const first = guess - before;
    if (before === after || sameLocal(toLocal(first, tz), local))
        return new Date(first);
    const second = guess - after;
    if (sameLocal(toLocal(second, tz), local))
        return new Date(second);
    return new Date(first);
}
const pad = (n, width = 2) => String(n).padStart(width, '0');
/** "20270308T090000": the key that names one occurrence of a series (its original local start). */
export const localKey = (l) => `${pad(l.y, 4)}${pad(l.m)}${pad(l.d)}T${pad(l.h)}${pad(l.mi)}${pad(l.s)}`;
export const dateOf = (l) => `${pad(l.y, 4)}-${pad(l.m)}-${pad(l.d)}`;
export const timeOf = (l) => `${pad(l.h)}:${pad(l.mi)}`;
export function parseLocalKey(key) {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})?)?/.exec(key);
    if (!m)
        throw new Error(`Not a date and time: ${key}`);
    return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), h: Number(m[4] ?? 0), mi: Number(m[5] ?? 0), s: Number(m[6] ?? 0) };
}
/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function addDays(l, days) {
    const date = new Date(Date.UTC(l.y, l.m - 1, l.d + days));
    return { ...l, y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}
/** Whole days from a to b (b - a), by calendar date. */
export const daysBetween = (a, b) => Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
export const parseDate = (date) => ({ ...parseLocalKey(date), h: 0, mi: 0, s: 0 });
export const parseTime = (time) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(time);
    if (!m)
        throw new Error(`Not a time: ${time}`);
    return { h: Number(m[1]), mi: Number(m[2]) };
};
/** The instant a local calendar day starts in a zone. */
export const startOfDay = (date, tz) => fromLocal(parseDate(date), tz);
export const localDate = (instant, tz) => dateOf(toLocal(instant, tz));
/** Every calendar date touched by [from, to) in a zone. */
export function datesInRange(from, to, tz) {
    const out = [];
    let day = toLocal(from, tz);
    const last = toLocal(typeof to === 'number' ? to - 1 : to.getTime() - 1, tz);
    for (let i = 0; i < 800 && daysBetween(day, last) >= 0; i++) {
        out.push(dateOf(day));
        day = addDays(day, 1);
    }
    return out;
}
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
