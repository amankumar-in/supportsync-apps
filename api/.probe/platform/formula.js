// Formulas of an agency's own fields (precedent: Salesforce formula fields): the language of report columns (modules/reports/formula.ts), so that an
// agency learns one way to write them. Here a formula becomes SQL for one row of any statement, with no parameters, so that the field can be shown,
// filtered, sorted and reported like any other and is never out of date. It is stricter than a report column: the kinds of values must fit, a list
// value may be written by its label, and an empty value is equal only to an empty value.
//   IF([status] = "Active", DATEDIFF(TODAY(), [start_date], "days"), 0)
// Fields are kept by key ([start_date], [program_id.capacity]) and shown to people by label ([Start date], [Program > Capacity]).
import { now } from '../lib/clock.js';
import { FUNCTIONS as SHARED, parseFormula as parse } from '../modules/reports/formula.js';
export class FormulaError extends Error {
}
/** The functions of report columns, and those that only fields have. */
export const FUNCTIONS = {
    ...Object.fromEntries(Object.entries(SHARED).filter(([, f]) => !f.summary)),
    ADDMONTHS: { min: 2, max: 2, rowOnly: true, help: 'ADDMONTHS(date, number of months)' },
    INCLUDES: { min: 2, max: 2, rowOnly: true, help: 'INCLUDES(field, "value") is true when a field with several values holds this one' },
    RIGHT: { min: 2, max: 2, rowOnly: true, help: 'RIGHT(text, number of characters)' },
    TRIM: { min: 1, max: 1, rowOnly: true, help: 'TRIM(text) takes away spaces at both ends' },
};
export function parseFormula(text) {
    try {
        return parse(text, FUNCTIONS);
    }
    catch (error) {
        const said = error.message.replace(/^Formula: /, '');
        throw new FormulaError(said[0].toUpperCase() + said.slice(1));
    }
}
// ---------- Fields: by key in the store, by label on the screen ----------
const SYSTEM = [{ key: 'created_at', label: 'Created', type: 'datetime' }, { key: 'updated_at', label: 'Last changed', type: 'datetime' }, { key: 'owner_id', label: 'Owner', type: 'user' }];
const PATH = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const inObject = (o, name) => {
    const all = [...o.fields, ...SYSTEM];
    const byKey = all.find((f) => f.key === name);
    if (byKey)
        return byKey;
    const named = all.filter((f) => same(f.label, name));
    if (named.length > 1)
        throw new FormulaError(`${o.label} has more than one field called “${name}”. Pick it from the list of fields.`);
    return named[0];
};
export function fieldAt(env, path) {
    const [first, second, more] = PATH.test(path) ? path.split('.') : path.split('>').map((x) => x.trim());
    const field = inObject(env.object, first) ?? (PATH.test(path) || second !== undefined ? undefined : inObject(env.object, path));
    if (!field || more !== undefined)
        throw new FormulaError(`${env.object.label} has no field “${first}”.`);
    if (second === undefined)
        return { field, object: env.object };
    const parent = field.type === 'lookup' && field.ref ? env.objectOf(field.ref) : undefined;
    if (!parent)
        throw new FormulaError(`“${field.label}” is not a link to another record.`);
    const far = inObject(parent, second);
    if (!far)
        throw new FormulaError(`${parent.label} has no field “${second}”.`);
    return { field: far, via: field, object: parent };
}
/** Every field in the text, outside of quotation marks: where it stands and what is written there. */
function* named(text) {
    for (const m of text.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[([^\]]*)\]|\{([^}]*)\}/g)) {
        const path = m[1] ?? m[2];
        if (path !== undefined)
            yield { from: m.index, to: m.index + m[0].length, path: path.trim() };
    }
}
const rewrite = (text, word) => { let out = ''; let last = 0; for (const k of named(text)) {
    out += `${text.slice(last, k.from)}[${word(k.path)}]`;
    last = k.to;
} return out + text.slice(last); };
/** What a person typed, with every field by its key. */
export const toKeys = (text, env) => rewrite(text, (path) => { const f = fieldAt(env, path); return f.via ? `${f.via.key}.${f.field.key}` : f.field.key; });
/** What is stored, with every field by its label. A label that two fields share, or that holds a sign of the language, stays a key. */
export function toLabels(text, env) {
    const label = (o, f) => ([...o.fields, ...SYSTEM].filter((x) => same(x.label, f.label)).length > 1 || /[[\]{}>"']/.test(f.label) || PATH.test(f.label) ? null : f.label);
    try {
        return rewrite(text, (path) => { const f = fieldAt(env, path); const far = label(f.object, f.field); if (!f.via)
            return far ?? f.field.key; const near = label(env.object, f.via); return near && far ? `${near} > ${far}` : `${f.via.key}.${f.field.key}`; });
    }
    catch {
        return text;
    }
}
/** Every field a formula reads. */
export const fieldsIn = (text, env) => [...named(text)].map((k) => fieldAt(env, k.path));
// ---------- SQL ----------
/** A text in SQL. The dollar sign is written apart, because the statements it goes into number their parameters with it. */
export const sqlText = (v) => { const quoted = v.replace(/\0/g, '').split('$').map((s) => `'${s.replace(/'/g, "''")}'`); return quoted.length > 1 ? `(${quoted.join('||chr(36)||')})` : /\\/.test(v) ? `${quoted[0]}::text` : quoted[0]; };
const kindOf = (f) => {
    switch (f.type) {
        case 'number':
        case 'currency':
        case 'percent': return 'number';
        case 'date': return 'date';
        case 'datetime': return 'datetime';
        case 'boolean': return 'boolean';
        case 'picklist': return 'choice';
        case 'multipicklist':
        case 'tags': return 'choices';
        case 'lookup':
        case 'user': return 'link';
        case 'json': throw new FormulaError(`“${f.label}” cannot be used in a formula.`);
        default: return 'text';
    }
};
const WORD = { number: 'a number', text: 'text', date: 'a date', datetime: 'a date', boolean: 'yes or no', choice: 'a list value', choices: 'a list of values', link: 'a linked record', blank: 'empty' };
/** The SQL of a formula for the row with this alias, and the kind of its result. Throws a FormulaError in plain words. */
export function compileFormula(tree, env, alias = 't') {
    let n = 0;
    const agency = `${alias}.agency_id`;
    const moment = () => `'${now().toISOString()}'::timestamptz`;
    const today = () => `agency_day(${agency}, ${moment()})`;
    const fail = (message) => { throw new FormulaError(message); };
    const big = (t) => t[0].toUpperCase() + t.slice(1);
    const isDay = (k) => k === 'date' || k === 'datetime';
    const day = (v) => (v.kind === 'blank' ? 'null::date' : v.kind === 'date' ? v.sql : v.kind === 'datetime' ? `agency_day(${agency}, ${v.sql})` : v.literal && /^\d{4}-\d{2}-\d{2}$/.test(v.literal) && !Number.isNaN(Date.parse(v.literal)) ? `${sqlText(v.literal)}::date` : fail(`A date is needed here, not ${WORD[v.kind]}.`));
    const stamp = (v) => (v.kind === 'datetime' ? v.sql : fail('Hours and minutes are counted between two fields with a time.'));
    const num = (v) => (v.kind === 'blank' ? 'null::numeric' : v.kind === 'number' ? v.sql : fail(`A number is needed here, not ${WORD[v.kind]}.`));
    const yes = (v) => (v.kind === 'boolean' ? v.sql : fail(`A condition is needed here, not ${WORD[v.kind]}.`));
    const sure = (v) => `coalesce(${yes(v)}, false)`;
    const optionsOf = (v) => (v.field?.picklist ? env.options(v.field.picklist) : []);
    const words = (v) => {
        switch (v.kind) {
            case 'text': return v.sql;
            case 'number': return `trim_scale(${v.sql})::text`;
            case 'date':
            case 'datetime': return `to_char(${day(v)}, 'Mon FMDD, YYYY')`;
            case 'boolean': return `case when ${v.sql} then 'Yes' when not ${v.sql} then 'No' end`;
            case 'blank': return 'null::text';
            case 'choice': {
                const list = optionsOf(v);
                return list.length ? `case ${v.sql} ${list.map((o) => `when ${sqlText(o.value)} then ${sqlText(o.label)}`).join(' ')} else ${v.sql} end` : v.sql;
            }
            default: return fail(`${big(WORD[v.kind])} cannot be shown as words here.`);
        }
    };
    const choice = (v, literal) => { const list = optionsOf(v); const hit = list.find((o) => same(o.label, literal)) ?? list.find((o) => o.value === literal); if (list.length && !hit)
        fail(`“${literal}” is not a value of ${v.field.label}.`); return sqlText(hit?.value ?? literal); };
    const steps = (sql, most) => `least(greatest(round(${sql}), -${most}), ${most})::int`;
    const blank = (v) => (v.kind === 'text' || v.kind === 'choice' ? `(${v.sql} is null or ${v.sql} = '')` : v.kind === 'choices' ? `(coalesce(cardinality(${v.sql}), 0) = 0)` : `(${v.sql} is null)`);
    const compare = (op, a, b) => {
        const equal = op === '=' || op === '!=';
        const is = op === '=' ? 'is not distinct from' : 'is distinct from';
        if (a.kind === 'blank' || b.kind === 'blank') {
            const v = a.kind === 'blank' ? b : a;
            if (!equal)
                fail('Use = or != with BLANK.');
            return op === '=' ? blank(v) : `not ${blank(v)}`;
        }
        if (a.kind === 'choices' || b.kind === 'choices')
            fail('Use INCLUDES for a field with several values.');
        if (a.kind === 'link' || b.kind === 'link')
            fail('A linked record can only be checked with ISBLANK, or read through its own fields.');
        if (a.kind === 'choice' || b.kind === 'choice') {
            if (!equal)
                fail('Use = or != with a list value.');
            const [l, r] = a.kind === 'choice' ? [a, b] : [b, a];
            if (r.literal !== undefined)
                return `(${l.sql} ${is} ${choice(l, r.literal)})`;
            if (r.kind !== 'choice' && r.kind !== 'text')
                fail(`A list value cannot be compared with ${WORD[r.kind]}.`);
            return `(${words(l)} ${is} ${words(r)})`;
        }
        if (isDay(a.kind) || isDay(b.kind)) {
            const both = a.kind === 'datetime' && b.kind === 'datetime';
            const [x, y] = both ? [a.sql, b.sql] : [day(a), day(b)];
            return `(${x} ${equal ? is : op} ${y})`;
        }
        if (a.kind !== b.kind)
            fail(`${big(WORD[a.kind])} cannot be compared with ${WORD[b.kind]}.`);
        if (!equal && a.kind === 'boolean')
            fail('Use = or != with yes or no.');
        return equal ? (a.kind === 'text' ? `(nullif(${a.sql}, '') ${is} nullif(${b.sql}, ''))` : `(${a.sql} ${is} ${b.sql})`) : `(${a.sql} ${op} ${b.sql})`;
    };
    /** The answers of IF and COALESCE must be of one kind. */
    const oneKind = (list) => {
        const plain = list.map((v) => (v.kind === 'choice' ? { kind: 'text', sql: words(v) } : v));
        const kinds = [...new Set(plain.filter((v) => v.kind !== 'blank').map((v) => v.kind))];
        if (!kinds.length)
            fail('One of the values must not be BLANK.');
        if (kinds.length > 1 && !kinds.every(isDay))
            fail(`The values must be of one kind, not ${WORD[kinds[0]]} and ${WORD[kinds[1]]}.`);
        const kind = kinds.length > 1 ? 'date' : kinds[0];
        return plain.map((v) => ({ kind, sql: v.kind === 'blank' ? 'null' : kind === 'date' ? day(v) : v.sql }));
    };
    const go = (node) => {
        switch (node.kind) {
            case 'num': return { kind: 'number', sql: `${node.value}::numeric` };
            case 'str': return { kind: 'text', sql: `${sqlText(node.value)}::text`, literal: node.value };
            case 'bool': return { kind: 'boolean', sql: String(node.value) };
            case 'null': return { kind: 'blank', sql: 'null' };
            case 'unary': {
                const a = go(node.arg);
                return node.op === '-' ? { kind: 'number', sql: `(-${num(a)})` } : { kind: 'boolean', sql: `(not ${sure(a)})` };
            }
            case 'ref': {
                const f = fieldAt(env, node.name);
                const kind = kindOf(f.field);
                if (!f.via)
                    return { kind, sql: env.column(f.field, alias), field: f.field };
                const p = `${alias}_p${++n}`;
                return { kind, field: f.field, sql: `(select ${env.column(f.field, p)} from o_${f.object.key} ${p} where ${p}.id = ${env.column(f.via, alias)} and ${p}.agency_id = ${agency})` };
            }
            case 'binary': {
                const a = go(node.left);
                const b = go(node.right);
                const { op } = node;
                if (op === 'and' || op === 'or')
                    return { kind: 'boolean', sql: `(${sure(a)} ${op} ${sure(b)})` };
                if (op === '&')
                    return { kind: 'text', sql: `concat(${words(a)}, ${words(b)})` };
                if (/[=<>]/.test(op))
                    return { kind: 'boolean', sql: compare(op, a, b) };
                if (op === '-' && isDay(a.kind) && isDay(b.kind))
                    return { kind: 'number', sql: `(${day(a)} - ${day(b)})::numeric` };
                if ((op === '+' || op === '-') && isDay(a.kind) && b.kind === 'number')
                    return { kind: 'date', sql: `(${day(a)} ${op} ${steps(b.sql, 100000)})` };
                if (op === '+' && (a.kind === 'text' || b.kind === 'text'))
                    fail('Join text with &.');
                return { kind: 'number', sql: op === '/' ? `(${num(a)} / nullif(${num(b)}, 0))` : op === '%' ? `mod(${num(a)}, nullif(${num(b)}, 0))` : `(${num(a)} ${op} ${num(b)})` };
            }
            case 'call': return call(node.name, node.args);
        }
    };
    const call = (name, nodes) => {
        const args = (name === 'DATEDIFF' ? nodes.slice(0, 2) : nodes).map(go);
        const [a, b, c] = args;
        const number = (sql) => ({ kind: 'number', sql });
        const text = (sql) => ({ kind: 'text', sql });
        switch (name) {
            case 'IF': {
                const [x, y] = oneKind([b, c]);
                return { kind: x.kind, sql: `(case when ${yes(a)} then ${x.sql} else ${y.sql} end)` };
            }
            case 'COALESCE': {
                const list = oneKind(args);
                return { kind: list[0].kind, sql: `coalesce(${list.map((v) => (v.kind === 'text' ? `nullif(${v.sql}, '')` : v.sql)).join(', ')})` };
            }
            case 'ISBLANK': return { kind: 'boolean', sql: blank(a) };
            case 'INCLUDES':
                if (a.kind !== 'choices' || b.literal === undefined)
                    fail('Write it as INCLUDES(field with several values, "value").');
                return { kind: 'boolean', sql: `coalesce(${a.field?.picklist ? choice(a, b.literal) : sqlText(b.literal)} = any(${a.sql}), false)` };
            case 'TODAY': return { kind: 'date', sql: today() };
            case 'NOW': return { kind: 'datetime', sql: moment() };
            case 'DATEDIFF': {
                const u = nodes[2];
                const unit = !u ? 'days' : u.kind === 'str' ? u.value.toLowerCase() : fail('The third value of DATEDIFF is the unit in quotes, such as "days".');
                const full = () => `age(${day(a)}, ${day(b)})`;
                const seconds = () => `extract(epoch from (${stamp(a)} - ${stamp(b)}))::numeric`;
                switch (unit) {
                    case 'days': return number(`(${day(a)} - ${day(b)})::numeric`);
                    case 'weeks': return number(`floor((${day(a)} - ${day(b)}) / 7.0)`);
                    case 'months': return number(`(extract(year from ${full()}) * 12 + extract(month from ${full()}))::numeric`);
                    case 'years': return number(`extract(year from ${full()})::numeric`);
                    case 'hours': return number(`(${seconds()} / 3600)`);
                    case 'minutes': return number(`(${seconds()} / 60)`);
                    default: return fail('DATEDIFF counts "days", "weeks", "months", "years", "hours" or "minutes".');
                }
            }
            case 'AGE': return number(`extract(year from age(${today()}, ${day(a)}))::numeric`);
            case 'ADDDAYS': return { kind: 'date', sql: `(${day(a)} + ${steps(num(b), 100000)})` };
            case 'ADDMONTHS': return { kind: 'date', sql: `(${day(a)} + make_interval(months => ${steps(num(b), 2400)}))::date` };
            case 'YEAR':
            case 'MONTH':
            case 'DAY': return number(`extract(${name.toLowerCase()} from ${day(a)})::numeric`);
            case 'WEEKDAY': return number(`(extract(dow from ${day(a)}) + 1)::numeric`);
            case 'ABS': return number(`abs(${num(a)})`);
            case 'FLOOR': return number(`floor(${num(a)})`);
            case 'CEILING': return number(`ceil(${num(a)})`);
            case 'ROUND': return number(`round(${num(a)}, ${b ? steps(num(b), 10) : '0'})`);
            case 'MIN':
            case 'MAX': {
                const fn = name === 'MIN' ? 'least' : 'greatest';
                return args.some((v) => isDay(v.kind)) ? { kind: 'date', sql: `${fn}(${args.map(day).join(', ')})` } : number(`${fn}(${args.map(num).join(', ')})`);
            }
            case 'NUMBER': return number(a.kind === 'number' ? a.sql : `substring(replace(${words(a)}, ',', '') from '-?[0-9]+(?:[.][0-9]+)?')::numeric`);
            case 'TEXT': return text(words(a));
            case 'CONCAT': return text(`concat(${args.map(words).join(', ')})`);
            case 'UPPER':
            case 'LOWER': return text(`${name.toLowerCase()}(${words(a)})`);
            case 'TRIM': return text(`btrim(${words(a)})`);
            case 'LEFT':
            case 'RIGHT': return text(`${name.toLowerCase()}(${words(a)}, greatest(${steps(num(b), 10000)}, 0))`);
            case 'LEN': return number(`length(coalesce(${words(a)}, ''))::numeric`);
            case 'CONTAINS': return { kind: 'boolean', sql: `(position(lower(${words(b)}) in lower(coalesce(${words(a)}, ''))) > 0)` };
            default: return fail(`${name} cannot be used in a field.`);
        }
    };
    const out = go(tree);
    if (out.kind === 'blank')
        fail('The formula has no value.');
    return out.kind === 'choice' ? { kind: 'text', sql: words(out) } : { kind: out.kind, sql: out.sql };
}
