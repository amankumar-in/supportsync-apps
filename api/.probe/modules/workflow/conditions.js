const isGroup = (c) => 'conditions' in c;
export function readPath(scope, path) {
    const parts = path.split('.');
    const head = parts[0];
    if (parts.length === 1)
        return fieldOf(scope.record, head);
    if (head === 'record' || head === 'subject') {
        if (head === 'subject' && scope.related?.subject)
            return dig(scope.related.subject, parts.slice(1));
        return dig(scope.record, parts.slice(1));
    }
    if (head === 'previous')
        return scope.previous ? dig(scope.previous, parts.slice(1)) : undefined;
    if (head === 'vars')
        return dig(scope.vars ?? {}, parts.slice(1));
    if (scope.related && head in scope.related) {
        const target = scope.related[head];
        return target ? dig(target, parts.slice(1)) : undefined;
    }
    if (scope.vars && head in scope.vars)
        return dig(scope.vars[head], parts.slice(1));
    return undefined;
}
function fieldOf(record, key) {
    if (!record)
        return undefined;
    if (key in record)
        return record[key];
    const custom = record.custom;
    if (custom && typeof custom === 'object' && key in custom)
        return custom[key];
    return undefined;
}
function dig(value, parts) {
    let current = value;
    for (const part of parts) {
        if (current === null || current === undefined || typeof current !== 'object')
            return undefined;
        current = fieldOf(current, part);
    }
    return current;
}
const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
/** Makes values comparable: dates and date-times become ISO text, numeric text becomes a number. */
function norm(value) {
    if (value === null || value === undefined)
        return null;
    if (value instanceof Date)
        return value.toISOString();
    if (typeof value === 'number' || typeof value === 'boolean')
        return value;
    if (typeof value === 'string')
        return value;
    return JSON.stringify(value);
}
function compare(a, b) {
    const x = norm(a);
    const y = norm(b);
    if (x === null || y === null)
        return null;
    const nx = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' && !Number.isNaN(Number(x)) ? Number(x) : null;
    const ny = typeof y === 'number' ? y : typeof y === 'string' && y.trim() !== '' && !Number.isNaN(Number(y)) ? Number(y) : null;
    if (nx !== null && ny !== null)
        return nx === ny ? 0 : nx < ny ? -1 : 1;
    let sx = String(x);
    let sy = String(y);
    // A date compared with a date-time is compared on the date.
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    if (dateOnly.test(sx) && /^\d{4}-\d{2}-\d{2}T/.test(sy))
        sy = sy.slice(0, 10);
    if (dateOnly.test(sy) && /^\d{4}-\d{2}-\d{2}T/.test(sx))
        sx = sx.slice(0, 10);
    return sx === sy ? 0 : sx < sy ? -1 : 1;
}
function same(a, b) {
    if (isEmpty(a) && isEmpty(b))
        return true;
    if (typeof a === 'boolean' || typeof b === 'boolean')
        return String(a) === String(b);
    return compare(a, b) === 0;
}
function resolveValue(value, scope, options) {
    if (value === '$today')
        return options.today;
    if (value === '$me' || value === 'me')
        return options.me ?? value;
    if (typeof value === 'string' && /^\{\{[^}]+\}\}$/.test(value))
        return readPath(scope, value.slice(2, -2).trim());
    return value;
}
export function evaluateCondition(condition, scope, options = {}) {
    const actual = readPath(scope, condition.field);
    const expected = Array.isArray(condition.value) ? condition.value.map((v) => resolveValue(v, scope, options)) : resolveValue(condition.value, scope, options);
    const change = scope.changes?.[condition.field.replace(/^(record|subject)\./, '')];
    switch (condition.op) {
        case 'is_empty': return isEmpty(actual);
        case 'is_not_empty': return !isEmpty(actual);
        case 'eq':
            if (isEmpty(expected))
                return isEmpty(actual);
            return Array.isArray(actual) ? actual.some((v) => same(v, expected)) : same(actual, expected);
        case 'ne':
            if (isEmpty(expected))
                return !isEmpty(actual);
            return Array.isArray(actual) ? !actual.some((v) => same(v, expected)) : !same(actual, expected);
        case 'in':
        case 'not_in': {
            const list = (Array.isArray(expected) ? expected : [expected]).filter((v) => !isEmpty(v));
            if (!list.length)
                return true;
            const hit = Array.isArray(actual) ? actual.some((v) => list.some((l) => same(v, l))) : list.some((l) => same(actual, l));
            return condition.op === 'in' ? hit : !hit;
        }
        case 'contains':
        case 'not_contains': {
            const hit = Array.isArray(actual) ? actual.some((v) => same(v, expected)) : !isEmpty(actual) && String(norm(actual)).toLowerCase().includes(String(expected ?? '').toLowerCase());
            return condition.op === 'contains' ? hit : !hit;
        }
        case 'starts_with': return !isEmpty(actual) && String(norm(actual)).toLowerCase().startsWith(String(expected ?? '').toLowerCase());
        case 'gt': {
            const c = compare(actual, expected);
            return c !== null && c > 0;
        }
        case 'gte': {
            const c = compare(actual, expected);
            return c !== null && c >= 0;
        }
        case 'lt': {
            const c = compare(actual, expected);
            return c !== null && c < 0;
        }
        case 'lte': {
            const c = compare(actual, expected);
            return c !== null && c <= 0;
        }
        case 'between': {
            const [from, to] = Array.isArray(expected) ? expected : [];
            if (isEmpty(actual))
                return false;
            const low = isEmpty(from) ? 0 : compare(actual, from);
            const high = isEmpty(to) ? 0 : compare(actual, to);
            return low !== null && high !== null && low >= 0 && high <= 0;
        }
        case 'relative': {
            if (isEmpty(actual) || !options.relativeRange)
                return false;
            const [from, to] = options.relativeRange(String(expected));
            const day = String(norm(actual)).slice(0, 10);
            return (!from || day >= from) && (!to || day <= to);
        }
        case 'changed': return Boolean(change);
        case 'changed_to': return Boolean(change) && same(change.to, expected);
        case 'changed_from': return Boolean(change) && same(change.from, expected);
        default: return false;
    }
}
/** An empty or missing group is true. */
export function evaluate(group, scope, options = {}) {
    if (!group || !group.conditions.length)
        return true;
    const results = group.conditions.map((c) => (isGroup(c) ? evaluate(c, scope, options) : evaluateCondition(c, scope, options)));
    return group.match === 'any' ? results.some(Boolean) : results.every(Boolean);
}
/** One line per condition that failed, for dry runs and "why is this blocked" messages. */
export function explain(group, scope, options = {}) {
    if (!group)
        return [];
    const out = [];
    for (const c of group.conditions) {
        if (isGroup(c))
            out.push(...explain(c, scope, options));
        else
            out.push({ field: c.field, op: c.op, expected: c.value ?? null, actual: norm(readPath(scope, c.field)), passed: evaluateCondition(c, scope, options) });
    }
    return out;
}
/**
 * Which outgoing branches a completed step takes.
 * - A decision takes the branch whose label is the chosen outcome; with no outcome given it takes the
 *   first branch whose condition holds, then the default branch, and otherwise waits for a person.
 * - Any other step takes every flow branch whose condition holds (a parallel split).
 * Reference branches are never followed.
 */
export function chooseBranches(step, scope, outcome, options = {}) {
    const live = step.next.filter((b) => b.kind !== 'reference');
    if (step.kind !== 'decision' && !step.exclusive)
        return { followed: live.filter((b) => evaluate(b.when, scope, options)), waiting: false };
    if (outcome) {
        const wanted = outcome.trim().toLowerCase();
        const picked = live.filter((b) => (b.label ?? '').trim().toLowerCase() === wanted);
        if (!picked.length)
            return { followed: [], waiting: true, reason: `"${outcome}" is not one of the outcomes.` };
        return { followed: picked, waiting: false };
    }
    const conditional = live.filter((b) => b.when && b.when.conditions.length);
    const hit = conditional.find((b) => evaluate(b.when, scope, options));
    if (hit)
        return { followed: [hit], waiting: false };
    // The default branch is taken only when every conditional branch was checked and none held, and only
    // for decisions that have conditions at all; a decision with no conditions is a person's call.
    const fallback = live.find((b) => b.default);
    if (fallback && conditional.length && conditional.length === live.length - 1)
        return { followed: [fallback], waiting: false };
    return { followed: [], waiting: true, reason: 'Waiting for someone to choose an outcome.' };
}
// ---------- Merge fields ----------
const usDate = (value) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    return m ? `${m[2]}/${m[3]}/${m[1]}` : value;
};
export function formatValue(value) {
    if (value === null || value === undefined)
        return '';
    if (value instanceof Date)
        return usDate(value.toISOString());
    if (Array.isArray(value))
        return value.map(formatValue).join(', ');
    if (typeof value === 'boolean')
        return value ? 'Yes' : 'No';
    if (typeof value === 'string')
        return /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value) ? usDate(value) : value;
    if (typeof value === 'object')
        return JSON.stringify(value);
    return String(value);
}
/** Replaces {{field}} and {{alias.field}} with values. Unknown fields become empty text. */
export function render(template, scope, options = {}) {
    return template.replace(/\{\{\s*([a-zA-Z0-9_.$]+)\s*\}\}/g, (_all, path) => {
        if (path === 'today')
            return options.today ? usDate(options.today) : '';
        return formatValue(readPath(scope, path));
    });
}
/** Fills merge fields in the values of an update, keeping non-text values and raw dates as they are. */
export function renderValues(values, scope, options = {}) {
    const out = {};
    for (const [key, value] of Object.entries(values)) {
        if (typeof value !== 'string') {
            out[key] = value;
            continue;
        }
        const whole = /^\{\{\s*([a-zA-Z0-9_.$]+)\s*\}\}$/.exec(value);
        if (whole) {
            // A value that is exactly one merge field keeps its type (a date stays a date, a person stays an ID).
            const raw = whole[1] === 'today' ? options.today : readPath(scope, whole[1]);
            out[key] = raw instanceof Date ? raw.toISOString() : raw ?? null;
        }
        else if (value === '$today')
            out[key] = options.today ?? null;
        else if (value === '$me')
            out[key] = options.me ?? null;
        else
            out[key] = render(value, scope, options);
    }
    return out;
}
/** Does a saved record set off a rule's trigger? Time-based triggers (date, schedule, inactivity) are matched by the scheduler instead. */
export function matchesTrigger(trigger, event, stageField) {
    switch (trigger.type) {
        case 'record_created': return event.type === 'created';
        case 'record_updated': return event.type === 'updated' && Object.keys(event.changes).length > 0;
        case 'field_changed': {
            // On create, a field "changes" from empty to its first value.
            const change = event.type === 'created' ? (isEmpty(event.record[trigger.field]) ? undefined : { from: null, to: event.record[trigger.field] }) : event.changes[trigger.field];
            if (!change || (event.type !== 'created' && event.type !== 'updated'))
                return false;
            if (trigger.to !== undefined && !same(change.to, trigger.to))
                return false;
            if (trigger.from !== undefined && !same(change.from, trigger.from))
                return false;
            return true;
        }
        case 'stage_changed': {
            if (!stageField || event.type !== 'updated')
                return false;
            const change = event.changes[stageField];
            if (!change)
                return false;
            if (trigger.to !== undefined && trigger.to !== '' && !same(change.to, trigger.to))
                return false;
            if (trigger.from !== undefined && trigger.from !== '' && !same(change.from, trigger.from))
                return false;
            return true;
        }
        default: return false;
    }
}
export const MAX_CHAIN_DEPTH = 5;
/**
 * Decides whether a rule may run inside a chain of rules setting each other off.
 * A rule never runs twice on the same record in one chain, and a chain never goes deeper than MAX_CHAIN_DEPTH.
 */
export function loopCheck(chain, ruleId, recordId, maxDepth = MAX_CHAIN_DEPTH) {
    if (chain.some((link) => link.ruleId === ruleId && link.recordId === recordId))
        return { allowed: false, reason: 'This rule already ran on this record in the same chain of changes, so it was not run again.' };
    if (chain.length >= maxDepth)
        return { allowed: false, reason: `Rules set each other off ${maxDepth} levels deep, so the chain was stopped.` };
    return { allowed: true };
}
// ---------- Fair assignment ----------
/** The next person in a fixed rotation after the one who got the last item. Pool order does not matter. */
export function nextInRotation(pool, last) {
    const ordered = [...new Set(pool)].sort();
    if (!ordered.length)
        return null;
    if (!last)
        return ordered[0];
    const after = ordered.find((id) => id > last);
    return after ?? ordered[0];
}
/** The person with the least open work; ties go to whoever comes first in the rotation after the last pick. */
export function leastLoaded(pool, load, last) {
    const ordered = [...new Set(pool)].sort();
    if (!ordered.length)
        return null;
    const min = Math.min(...ordered.map((id) => load[id] ?? 0));
    const tied = ordered.filter((id) => (load[id] ?? 0) === min);
    return nextInRotation(tied, last) ?? tied[0];
}
