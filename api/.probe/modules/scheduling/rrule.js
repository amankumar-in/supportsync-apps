// Repeating events, following RFC 5545 (the iCalendar standard Google, Outlook and Apple use).
// Supported: FREQ daily / weekly / monthly / yearly, INTERVAL, COUNT, UNTIL, BYDAY (with "2TU",
// "-1FR"), BYMONTHDAY (negative counts from the end), BYMONTH, BYSETPOS, WKST.
// Occurrences are worked out in local wall-clock time and then turned into instants.
import { count } from '../../lib/words.js';
import { addDays, dateOf, daysBetween, daysInMonth, fromLocal, localKey, parseLocalKey, toLocal, weekdayOf } from './tz.js';
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export class RecurrenceError extends Error {
}
const fail = (message) => { throw new RecurrenceError(message); };
const intList = (value, min, max, what) => value.split(',').map((part) => {
    const n = Number(part);
    if (!Number.isInteger(n) || n === 0 || n < min || n > max)
        fail(`The repeat rule has a ${what} that is not valid.`);
    return n;
});
export function parseRRule(text) {
    const body = text.trim().replace(/^RRULE:/i, '');
    const parts = new Map();
    for (const piece of body.split(';')) {
        if (!piece)
            continue;
        const eq = piece.indexOf('=');
        if (eq < 1)
            fail('The repeat rule could not be read.');
        parts.set(piece.slice(0, eq).toUpperCase(), piece.slice(eq + 1).toUpperCase());
    }
    const freq = parts.get('FREQ');
    if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq))
        fail('Choose how often the event repeats: daily, weekly, monthly or yearly.');
    const rule = { freq: freq, interval: 1, wkst: 1 };
    for (const [key, value] of parts) {
        switch (key) {
            case 'FREQ': break;
            case 'INTERVAL':
                rule.interval = Number(value);
                if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 1000)
                    fail('"Repeat every" must be a whole number of 1 or more.');
                break;
            case 'COUNT':
                rule.count = Number(value);
                if (!Number.isInteger(rule.count) || rule.count < 1 || rule.count > 5000)
                    fail('The number of occurrences must be between 1 and 5,000.');
                break;
            case 'UNTIL': {
                if (!/^\d{8}(T\d{6}Z?)?$/.test(value))
                    fail('The end date of the repeat rule could not be read.');
                const dateOnly = value.length === 8;
                const local = parseLocalKey(value);
                rule.until = { local: dateOnly ? { ...local, h: 23, mi: 59, s: 59 } : local, utc: value.endsWith('Z'), dateOnly };
                break;
            }
            case 'BYDAY':
                rule.byday = value.split(',').map((part) => {
                    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(part);
                    if (!m)
                        return fail('The repeat rule has a weekday that is not valid.');
                    return m[1] ? { ord: Number(m[1]), wd: DAY_CODES.indexOf(m[2]) } : { wd: DAY_CODES.indexOf(m[2]) };
                });
                break;
            case 'BYMONTHDAY':
                rule.bymonthday = intList(value, -31, 31, 'day of the month');
                break;
            case 'BYMONTH':
                rule.bymonth = intList(value, 1, 12, 'month');
                break;
            case 'BYSETPOS':
                rule.bysetpos = intList(value, -366, 366, 'position');
                break;
            case 'WKST':
                rule.wkst = DAY_CODES.indexOf(value);
                if (rule.wkst < 0)
                    fail('The repeat rule has a week start that is not valid.');
                break;
            default: fail(`This kind of repeat rule is not supported (${key}).`);
        }
    }
    if (rule.count !== undefined && rule.until)
        fail('A repeating event can end after a number of times or on a date, not both.');
    return rule;
}
export function formatRRule(rule) {
    const out = [`FREQ=${rule.freq}`];
    if (rule.interval !== 1)
        out.push(`INTERVAL=${rule.interval}`);
    if (rule.byday?.length)
        out.push(`BYDAY=${rule.byday.map((d) => `${d.ord ?? ''}${DAY_CODES[d.wd]}`).join(',')}`);
    if (rule.bymonthday?.length)
        out.push(`BYMONTHDAY=${rule.bymonthday.join(',')}`);
    if (rule.bymonth?.length)
        out.push(`BYMONTH=${rule.bymonth.join(',')}`);
    if (rule.bysetpos?.length)
        out.push(`BYSETPOS=${rule.bysetpos.join(',')}`);
    if (rule.wkst !== 1)
        out.push(`WKST=${DAY_CODES[rule.wkst]}`);
    if (rule.count !== undefined)
        out.push(`COUNT=${rule.count}`);
    if (rule.until)
        out.push(`UNTIL=${rule.until.dateOnly ? localKey(rule.until.local).slice(0, 8) : localKey(rule.until.local) + (rule.until.utc ? 'Z' : '')}`);
    return out.join(';');
}
const dayNumber = (day) => Date.UTC(day.y, day.m - 1, day.d) / 86_400_000;
/** Days in one month that match BYDAY / BYMONTHDAY, falling back to the start's own day of the month. */
function monthCandidates(rule, y, m, startDay, useStartDay) {
    const size = daysInMonth(y, m);
    const out = new Set();
    if (rule.byday?.length) {
        for (const { ord, wd } of rule.byday) {
            const matches = [];
            for (let d = 1; d <= size; d++)
                if (weekdayOf(y, m, d) === wd)
                    matches.push(d);
            if (ord === undefined)
                matches.forEach((d) => out.add(d));
            else {
                const pick = ord > 0 ? matches[ord - 1] : matches[matches.length + ord];
                if (pick !== undefined)
                    out.add(pick);
            }
        }
        if (rule.bymonthday?.length) {
            const allowed = new Set(rule.bymonthday.map((n) => (n > 0 ? n : size + 1 + n)));
            for (const d of [...out])
                if (!allowed.has(d))
                    out.delete(d);
        }
    }
    else if (rule.bymonthday?.length) {
        for (const n of rule.bymonthday) {
            const d = n > 0 ? n : size + 1 + n;
            if (d >= 1 && d <= size)
                out.add(d);
        }
    }
    else if (useStartDay && startDay <= size)
        out.add(startDay);
    return [...out].sort((a, b) => a - b).map((d) => ({ y, m, d }));
}
function applySetPos(rule, days) {
    if (!rule.bysetpos?.length)
        return days;
    const out = [];
    for (const pos of rule.bysetpos) {
        const pick = pos > 0 ? days[pos - 1] : days[days.length + pos];
        if (pick && !out.includes(pick))
            out.push(pick);
    }
    return out.sort((a, b) => dayNumber(a) - dayNumber(b));
}
/** The matching days of period number `i` (0 is the period that holds the start). */
function periodDays(rule, start, i) {
    const step = i * rule.interval;
    switch (rule.freq) {
        case 'DAILY': {
            const day = addDays({ y: start.y, m: start.m, d: start.d }, step);
            if (rule.bymonth?.length && !rule.bymonth.includes(day.m))
                return [];
            if (rule.byday?.length && !rule.byday.some((b) => b.wd === weekdayOf(day.y, day.m, day.d)))
                return [];
            if (rule.bymonthday?.length) {
                const size = daysInMonth(day.y, day.m);
                if (!rule.bymonthday.some((n) => (n > 0 ? n : size + 1 + n) === day.d))
                    return [];
            }
            return [day];
        }
        case 'WEEKLY': {
            const startWd = weekdayOf(start.y, start.m, start.d);
            const weekStart = addDays({ y: start.y, m: start.m, d: start.d }, -((startWd - rule.wkst + 7) % 7) + step * 7);
            const wanted = rule.byday?.length ? rule.byday.map((b) => b.wd) : [startWd];
            const days = [...new Set(wanted)].map((wd) => addDays(weekStart, (wd - rule.wkst + 7) % 7)).sort((a, b) => dayNumber(a) - dayNumber(b));
            return applySetPos(rule, rule.bymonth?.length ? days.filter((d) => rule.bymonth.includes(d.m)) : days);
        }
        case 'MONTHLY': {
            const index = start.y * 12 + (start.m - 1) + step;
            const y = Math.floor(index / 12);
            const m = (index % 12) + 1;
            if (rule.bymonth?.length && !rule.bymonth.includes(m))
                return [];
            return applySetPos(rule, monthCandidates(rule, y, m, start.d, true));
        }
        case 'YEARLY': {
            const y = start.y + step;
            let days = [];
            if (rule.byday?.length && !rule.bymonth?.length && !rule.bymonthday?.length) {
                // "The 2nd Monday of the year", or every Monday of the year.
                for (const { ord, wd } of rule.byday) {
                    const matches = [];
                    for (let m = 1; m <= 12; m++)
                        for (let d = 1; d <= daysInMonth(y, m); d++)
                            if (weekdayOf(y, m, d) === wd)
                                matches.push({ y, m, d });
                    if (ord === undefined)
                        days.push(...matches);
                    else {
                        const pick = ord > 0 ? matches[ord - 1] : matches[matches.length + ord];
                        if (pick)
                            days.push(pick);
                    }
                }
            }
            else {
                for (const m of rule.bymonth?.length ? rule.bymonth : [start.m])
                    days.push(...monthCandidates(rule, y, m, start.d, true));
            }
            days = days.sort((a, b) => dayNumber(a) - dayNumber(b)).filter((d, n, all) => n === 0 || dayNumber(d) !== dayNumber(all[n - 1]));
            return applySetPos(rule, days);
        }
    }
}
/** The occurrences of a series, in order. Always bounded: by `to`, by the rule's own end, or by `limit`. */
export function expand(options) {
    const rule = typeof options.rrule === 'string' ? parseRRule(options.rrule) : options.rrule;
    const { dtstart, tz } = options;
    const limit = Math.min(options.limit ?? 2000, 20000);
    const excluded = new Set(options.exdates ?? []);
    const out = [];
    const fromMs = options.from?.getTime() ?? -Infinity;
    const toMs = options.to?.getTime() ?? Infinity;
    const untilMs = rule.until ? (rule.until.utc ? Date.UTC(rule.until.local.y, rule.until.local.m - 1, rule.until.local.d, rule.until.local.h, rule.until.local.mi, rule.until.local.s) : fromLocal(rule.until.local, tz).getTime()) : Infinity;
    const startDayNumber = dayNumber(dtstart);
    // Without COUNT the position of an occurrence does not matter, so jump straight to the window.
    let period = 0;
    if (rule.count === undefined && Number.isFinite(fromMs)) {
        const fromLocalDay = toLocal(fromMs, tz);
        const days = daysBetween(dtstart, fromLocalDay);
        const perPeriod = rule.freq === 'DAILY' ? 1 : rule.freq === 'WEEKLY' ? 7 : rule.freq === 'MONTHLY' ? 31 : 366;
        period = Math.max(0, Math.floor(days / (perPeriod * rule.interval)) - 1);
    }
    let index = 0;
    let empty = 0;
    for (let guard = 0; guard < 60000 && empty < 3000; guard++, period++) {
        let days = periodDays(rule, dtstart, period).filter((d) => dayNumber(d) >= startDayNumber);
        // The start itself is always the first occurrence, even when the rule would not land on it.
        if (period === 0 && !days.some((d) => dayNumber(d) === startDayNumber))
            days = [{ y: dtstart.y, m: dtstart.m, d: dtstart.d }, ...days];
        empty = days.length ? 0 : empty + 1;
        let stop = false;
        for (const day of days) {
            const local = { ...day, h: dtstart.h, mi: dtstart.mi, s: dtstart.s };
            const start = fromLocal(local, tz);
            const ms = start.getTime();
            if (ms > untilMs || (rule.count !== undefined && index >= rule.count)) {
                stop = true;
                break;
            }
            const position = index++;
            if (ms >= toMs) {
                stop = true;
                break;
            }
            const key = localKey(local);
            if (ms >= fromMs && !excluded.has(key)) {
                out.push({ key, local, start, index: position });
                if (out.length >= limit) {
                    stop = true;
                    break;
                }
            }
        }
        if (stop)
            break;
    }
    return out;
}
/** The last instant a series can start an occurrence, or null when it never ends. */
export function lastStart(rrule, dtstart, tz) {
    const rule = parseRRule(rrule);
    if (rule.count === undefined && !rule.until)
        return null;
    const all = expand({ rrule: rule, dtstart, tz, limit: 20000 });
    return all.length ? all[all.length - 1].start : fromLocal(dtstart, tz);
}
/**
 * Splits a series in two at one occurrence ("this and following events").
 * `head` ends just before the occurrence; `tail` is the rule for a new series that starts at it.
 * `headCount` is how many occurrences stay in the first series (0 means the split is at the very start).
 */
export function splitRule(rrule, dtstart, tz, splitKey) {
    const rule = parseRRule(rrule);
    const splitStart = fromLocal(parseLocalKey(splitKey), tz);
    const before = expand({ rrule: rule, dtstart, tz, to: splitStart, limit: 20000 });
    const headCount = before.length;
    const untilInstant = new Date(splitStart.getTime() - 1000);
    const head = { ...rule, count: undefined, until: { local: utcParts(untilInstant), utc: true, dateOnly: false } };
    const tail = { ...rule };
    if (rule.count !== undefined) {
        tail.count = rule.count - headCount;
        if (tail.count < 1)
            fail('That date is after the end of this repeating event.');
    }
    return { head: formatRRule(head), tail: formatRRule(tail), headCount };
}
const utcParts = (date) => ({ y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), h: date.getUTCHours(), mi: date.getUTCMinutes(), s: date.getUTCSeconds() });
/** Ends a rule on a calendar date (inclusive), for example the last day of an authorization. */
export function capRule(rrule, lastDate) {
    const rule = parseRRule(rrule);
    const cap = parseLocalKey(lastDate);
    if (rule.until && dateOf(rule.until.local) <= lastDate)
        return formatRRule(rule);
    return formatRRule({ ...rule, count: undefined, until: { local: { ...cap, h: 23, mi: 59, s: 59 }, utc: false, dateOnly: true } });
}
const ordinal = (n) => (n === -1 ? 'last' : n === -2 ? 'second to last' : ['first', 'second', 'third', 'fourth', 'fifth'][n - 1] ?? `${n}th`);
const listOf = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
/** Plain-language description, for example "Every 2 weeks on Monday and Wednesday, 10 times". */
export function describeRRule(rrule, dtstart) {
    const rule = parseRRule(rrule);
    const unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[rule.freq];
    let text = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
    const days = rule.byday ?? [];
    const weekdaysOnly = days.length === 5 && [1, 2, 3, 4, 5].every((wd) => days.some((d) => d.wd === wd && d.ord === undefined));
    if (rule.freq === 'WEEKLY' || rule.freq === 'DAILY') {
        if (weekdaysOnly && rule.interval === 1 && !rule.bysetpos)
            text = 'Every weekday (Monday to Friday)';
        else if (days.length)
            text += ` on ${listOf(days.map((d) => DAY_NAMES[d.wd]))}`;
        else if (rule.freq === 'WEEKLY')
            text += ` on ${DAY_NAMES[weekdayOf(dtstart.y, dtstart.m, dtstart.d)]}`;
    }
    else {
        const month = rule.freq === 'YEARLY' ? ` of ${listOf((rule.bymonth ?? [dtstart.m]).map((m) => MONTH_NAMES[m - 1]))}` : '';
        if (days.length && rule.bysetpos?.length)
            text += ` on the ${listOf(rule.bysetpos.map(ordinal))} ${weekdaysOnly ? 'weekday' : listOf(days.map((d) => DAY_NAMES[d.wd]))}${month}`;
        else if (days.length)
            text += ` on the ${listOf(days.map((d) => `${d.ord !== undefined ? `${ordinal(d.ord)} ` : ''}${DAY_NAMES[d.wd]}`))}${month}`;
        else if (rule.bymonthday?.length)
            text += ` on ${listOf(rule.bymonthday.map((n) => (n < 0 ? (n === -1 ? 'the last day' : `${count(-n, 'day')} before the end`) : `day ${n}`)))}${month}`;
        else
            text += rule.freq === 'YEARLY' ? ` on ${MONTH_NAMES[dtstart.m - 1]} ${dtstart.d}` : ` on day ${dtstart.d}`;
    }
    if (rule.count !== undefined)
        text += `, ${rule.count} ${rule.count === 1 ? 'time' : 'times'}`;
    if (rule.until)
        text += `, until ${MONTH_NAMES[rule.until.local.m - 1]} ${rule.until.local.d}, ${rule.until.local.y}`;
    return text;
}
