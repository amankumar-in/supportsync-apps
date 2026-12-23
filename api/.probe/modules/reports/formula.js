// A small, safe formula language for report columns and summary measures.
//
//   IF([status] = "enrolled", 1, 0)        DATEDIFF([closed_on], [enrolled_on], "days")
//   [total_paid] / [total_charge] * 100     AGE([member_id.date_of_birth])
//
// A formula is parsed into a tree first. The tree is then either turned into SQL (row formulas) or
// worked out in JavaScript (summary formulas over measures). Nothing a person types is ever placed
// into SQL as text: names are looked up through a resolver the caller supplies, text and numbers
// travel as query parameters, and only the functions listed here exist.
import { badRequest } from '../../lib/errors.js';
const MAX_LENGTH = 2000;
const MAX_DEPTH = 40;
const fail = (message) => { throw badRequest(`Formula: ${message}`); };
function tokenize(source) {
    if (source.length > MAX_LENGTH)
        fail(`use ${MAX_LENGTH} characters or fewer.`);
    const tokens = [];
    let i = 0;
    while (i < source.length) {
        const ch = source[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
            const match = /^[0-9]*\.?[0-9]+/.exec(source.slice(i));
            tokens.push({ type: 'num', text: match[0], at: i });
            i += match[0].length;
            continue;
        }
        if (ch === '"' || ch === "'") {
            let j = i + 1;
            let text = '';
            while (j < source.length && source[j] !== ch) {
                if (source[j] === '\\' && j + 1 < source.length) {
                    text += source[j + 1];
                    j += 2;
                    continue;
                }
                text += source[j];
                j += 1;
            }
            if (j >= source.length)
                fail('a piece of text is missing its closing quote.');
            tokens.push({ type: 'str', text, at: i });
            i = j + 1;
            continue;
        }
        if (ch === '[' || ch === '{') {
            const close = ch === '[' ? ']' : '}';
            const end = source.indexOf(close, i);
            if (end < 0)
                fail(`"${ch}" is missing its closing "${close}".`);
            const name = source.slice(i + 1, end).trim();
            if (!/^[A-Za-z][A-Za-z0-9_]*([.:][A-Za-z][A-Za-z0-9_]*)*$/.test(name))
                fail(`"${name.slice(0, 40)}" is not a field name.`);
            tokens.push({ type: 'ref', text: name, at: i });
            i = end + 1;
            continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
            const match = /^[A-Za-z_][A-Za-z0-9_]*([.:][A-Za-z][A-Za-z0-9_]*)*/.exec(source.slice(i));
            tokens.push({ type: 'ident', text: match[0], at: i });
            i += match[0].length;
            continue;
        }
        const two = source.slice(i, i + 2);
        if (['<=', '>=', '<>', '!=', '=='].includes(two)) {
            tokens.push({ type: 'op', text: two, at: i });
            i += 2;
            continue;
        }
        if ('+-*/%<>=&'.includes(ch)) {
            tokens.push({ type: 'op', text: ch, at: i });
            i += 1;
            continue;
        }
        if (ch === '(') {
            tokens.push({ type: 'lparen', text: ch, at: i });
            i += 1;
            continue;
        }
        if (ch === ')') {
            tokens.push({ type: 'rparen', text: ch, at: i });
            i += 1;
            continue;
        }
        if (ch === ',') {
            tokens.push({ type: 'comma', text: ch, at: i });
            i += 1;
            continue;
        }
        fail(`the character "${ch}" is not allowed.`);
    }
    tokens.push({ type: 'end', text: '', at: source.length });
    return tokens;
}
/** Functions a formula may call, with how many values each takes. */
export const FUNCTIONS = {
    IF: { min: 3, max: 3, help: 'IF(test, value when true, value when false)' },
    ISBLANK: { min: 1, max: 1, help: 'ISBLANK(value) is true when the value is empty' },
    COALESCE: { min: 1, max: 8, help: 'COALESCE(a, b) gives the first value that is not empty' },
    ABS: { min: 1, max: 1, help: 'ABS(number)' },
    ROUND: { min: 1, max: 2, help: 'ROUND(number, decimals)' },
    FLOOR: { min: 1, max: 1, help: 'FLOOR(number)' },
    CEILING: { min: 1, max: 1, help: 'CEILING(number)' },
    MIN: { min: 2, max: 8, help: 'MIN(a, b) gives the smaller value' },
    MAX: { min: 2, max: 8, help: 'MAX(a, b) gives the larger value' },
    TODAY: { min: 0, max: 0, rowOnly: true, help: 'TODAY() is today’s date' },
    NOW: { min: 0, max: 0, rowOnly: true, help: 'NOW() is the current date and time' },
    DATEDIFF: { min: 2, max: 3, rowOnly: true, help: 'DATEDIFF(later date, earlier date, "days") counts days, weeks, months, years, hours or minutes between two dates' },
    AGE: { min: 1, max: 1, rowOnly: true, help: 'AGE(date of birth) gives the age in years today' },
    ADDDAYS: { min: 2, max: 2, rowOnly: true, help: 'ADDDAYS(date, number of days)' },
    YEAR: { min: 1, max: 1, rowOnly: true, help: 'YEAR(date)' },
    MONTH: { min: 1, max: 1, rowOnly: true, help: 'MONTH(date) gives 1 to 12' },
    DAY: { min: 1, max: 1, rowOnly: true, help: 'DAY(date) gives the day of the month' },
    WEEKDAY: { min: 1, max: 1, rowOnly: true, help: 'WEEKDAY(date) gives 1 (Sunday) to 7 (Saturday)' },
    CONCAT: { min: 1, max: 8, rowOnly: true, help: 'CONCAT(a, b) joins text' },
    UPPER: { min: 1, max: 1, rowOnly: true, help: 'UPPER(text)' },
    LOWER: { min: 1, max: 1, rowOnly: true, help: 'LOWER(text)' },
    LEN: { min: 1, max: 1, rowOnly: true, help: 'LEN(text) counts characters' },
    LEFT: { min: 2, max: 2, rowOnly: true, help: 'LEFT(text, number of characters)' },
    CONTAINS: { min: 2, max: 2, rowOnly: true, help: 'CONTAINS(text, part) is true when the text includes the part' },
    NUMBER: { min: 1, max: 1, rowOnly: true, help: 'NUMBER(text) reads a number out of text' },
    TEXT: { min: 1, max: 1, rowOnly: true, help: 'TEXT(value) turns a value into text' },
    PERCENT_OF_TOTAL: { min: 1, max: 1, summary: true, help: 'PERCENT_OF_TOTAL(measure) gives the share of the grand total, 0 to 100' },
};
/** `functions` is this list, or a longer one where the formula is worked out by another compiler (platform/formula.ts). */
export function parseFormula(source, functions = FUNCTIONS) {
    if (typeof source !== 'string' || !source.trim())
        fail('type a formula.');
    const tokens = tokenize(source);
    let pos = 0;
    let depth = 0;
    const peek = () => tokens[pos];
    const take = () => tokens[pos++];
    const isWord = (word) => peek().type === 'ident' && peek().text.toUpperCase() === word;
    const deeper = (run) => {
        depth += 1;
        if (depth > MAX_DEPTH)
            fail('too many nested brackets.');
        try {
            return run();
        }
        finally {
            depth -= 1;
        }
    };
    const or = () => {
        let left = and();
        while (isWord('OR')) {
            take();
            left = { kind: 'binary', op: 'or', left, right: and() };
        }
        return left;
    };
    const and = () => {
        let left = not();
        while (isWord('AND')) {
            take();
            left = { kind: 'binary', op: 'and', left, right: not() };
        }
        return left;
    };
    const not = () => {
        if (isWord('NOT')) {
            take();
            return { kind: 'unary', op: 'not', arg: deeper(not) };
        }
        return comparison();
    };
    const comparison = () => {
        const left = sum();
        const token = peek();
        if (token.type === 'op' && ['=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(token.text)) {
            take();
            const op = token.text === '==' ? '=' : token.text === '<>' ? '!=' : token.text;
            return { kind: 'binary', op, left, right: sum() };
        }
        return left;
    };
    const sum = () => {
        let left = product();
        while (peek().type === 'op' && ['+', '-', '&'].includes(peek().text)) {
            const op = take().text;
            left = { kind: 'binary', op, left, right: product() };
        }
        return left;
    };
    const product = () => {
        let left = unary();
        while (peek().type === 'op' && ['*', '/', '%'].includes(peek().text)) {
            const op = take().text;
            left = { kind: 'binary', op, left, right: unary() };
        }
        return left;
    };
    const unary = () => {
        if (peek().type === 'op' && peek().text === '-') {
            take();
            return { kind: 'unary', op: '-', arg: deeper(unary) };
        }
        return primary();
    };
    const primary = () => {
        const token = take();
        switch (token.type) {
            case 'num': return { kind: 'num', value: Number(token.text) };
            case 'str': return { kind: 'str', value: token.text };
            case 'ref': return { kind: 'ref', name: token.text };
            case 'lparen': {
                const inner = deeper(or);
                if (take().type !== 'rparen')
                    fail('a bracket is not closed.');
                return inner;
            }
            case 'ident': {
                const upper = token.text.toUpperCase();
                if (peek().type === 'lparen') {
                    take();
                    const spec = functions[upper];
                    if (!spec)
                        fail(`there is no function called ${token.text.slice(0, 40)}.`);
                    const args = [];
                    if (peek().type !== 'rparen') {
                        args.push(deeper(or));
                        while (peek().type === 'comma') {
                            take();
                            args.push(deeper(or));
                        }
                    }
                    if (take().type !== 'rparen')
                        fail(`${upper} is missing its closing bracket.`);
                    if (args.length < spec.min || args.length > spec.max)
                        fail(`${upper} is written as ${spec.help}.`);
                    return { kind: 'call', name: upper, args };
                }
                if (upper === 'TRUE')
                    return { kind: 'bool', value: true };
                if (upper === 'FALSE')
                    return { kind: 'bool', value: false };
                if (upper === 'NULL' || upper === 'BLANK')
                    return { kind: 'null' };
                if (['AND', 'OR', 'NOT'].includes(upper))
                    fail(`"${upper}" is in the wrong place.`);
                return { kind: 'ref', name: token.text };
            }
            default:
                return fail(token.type === 'end' ? 'the formula ends too soon.' : `"${token.text}" is in the wrong place.`);
        }
    };
    const tree = or();
    if (peek().type !== 'end')
        fail(`"${peek().text}" is in the wrong place.`);
    return tree;
}
/** Every field or measure name a formula mentions. */
export function formulaRefs(node, out = new Set()) {
    if (node.kind === 'ref')
        out.add(node.name);
    else if (node.kind === 'unary')
        formulaRefs(node.arg, out);
    else if (node.kind === 'binary') {
        formulaRefs(node.left, out);
        formulaRefs(node.right, out);
    }
    else if (node.kind === 'call')
        for (const arg of node.args)
            formulaRefs(arg, out);
    return out;
}
const UNITS = new Set(['days', 'weeks', 'months', 'years', 'hours', 'minutes']);
export function compileSql(node, env) {
    const num = (part) => (part.type === 'number' ? part.sql : part.type === 'boolean' ? `(case when ${part.sql} then 1 else 0 end)` : `(nullif(regexp_replace((${part.sql})::text, '[^0-9.-]', '', 'g'), ''))::numeric`);
    const text = (part) => (part.type === 'text' ? part.sql : `(${part.sql})::text`);
    const bool = (part) => (part.type === 'boolean' ? part.sql : part.type === 'number' ? `(${part.sql} <> 0)` : `(${part.sql} is not null)`);
    const date = (part) => (part.type === 'date' ? part.sql : part.type === 'datetime' ? `((${part.sql}) at time zone ${env.param(env.timezone)})::date` : `(${part.sql})::date`);
    const stamp = (part) => (part.type === 'datetime' ? part.sql : part.type === 'date' ? `((${part.sql})::timestamp at time zone ${env.param(env.timezone)})` : `(${part.sql})::timestamptz`);
    const go = (n) => {
        switch (n.kind) {
            case 'num': return { sql: `${env.param(n.value)}::numeric`, type: 'number' };
            case 'str': return { sql: `${env.param(n.value)}::text`, type: 'text' };
            case 'bool': return { sql: n.value ? 'true' : 'false', type: 'boolean' };
            case 'null': return { sql: 'null', type: 'unknown' };
            case 'ref': return env.resolve(n.name);
            case 'unary': {
                const arg = go(n.arg);
                return n.op === '-' ? { sql: `(-${num(arg)})`, type: 'number' } : { sql: `(not coalesce(${bool(arg)}, false))`, type: 'boolean' };
            }
            case 'binary': {
                const left = go(n.left);
                const right = go(n.right);
                switch (n.op) {
                    case 'and': return { sql: `(coalesce(${bool(left)}, false) and coalesce(${bool(right)}, false))`, type: 'boolean' };
                    case 'or': return { sql: `(coalesce(${bool(left)}, false) or coalesce(${bool(right)}, false))`, type: 'boolean' };
                    case '&': return { sql: `(coalesce(${text(left)}, '') || coalesce(${text(right)}, ''))`, type: 'text' };
                    case '+':
                    case '-':
                    case '*': return { sql: `(${num(left)} ${n.op} ${num(right)})`, type: 'number' };
                    case '/': return { sql: `(${num(left)} / nullif(${num(right)}, 0))`, type: 'number' };
                    case '%': return { sql: `mod(${num(left)}, nullif(${num(right)}, 0))`, type: 'number' };
                    default: {
                        const op = n.op === '!=' ? '<>' : n.op;
                        const types = [left.type, right.type];
                        if (types.includes('date') || types.includes('datetime')) {
                            const both = types.every((t) => t === 'datetime');
                            return { sql: both ? `(${left.sql} ${op} ${right.sql})` : `(${date(left)} ${op} ${date(right)})`, type: 'boolean' };
                        }
                        if (types.includes('number'))
                            return { sql: `(${num(left)} ${op} ${num(right)})`, type: 'boolean' };
                        if (types.every((t) => t === 'boolean'))
                            return { sql: `(${left.sql} ${op} ${right.sql})`, type: 'boolean' };
                        return { sql: `(${text(left)} ${op} ${text(right)})`, type: 'boolean' };
                    }
                }
            }
            case 'call': {
                // The unit of DATEDIFF is read as a word, not as a value, so it is not compiled.
                const args = (n.name === 'DATEDIFF' ? n.args.slice(0, 2) : n.args).map(go);
                const spec = FUNCTIONS[n.name];
                if (spec.summary)
                    fail(`${n.name} can only be used in a summary formula.`);
                switch (n.name) {
                    case 'IF': {
                        const type = args[1].type === 'unknown' ? args[2].type : args[1].type;
                        const cast = (part) => (type === 'number' ? num(part) : type === 'text' ? text(part) : type === 'date' ? date(part) : part.sql);
                        const branch = (part) => (part.type === 'unknown' ? 'null' : cast(part));
                        return { sql: `(case when ${bool(args[0])} then ${branch(args[1])} else ${branch(args[2])} end)`, type };
                    }
                    case 'ISBLANK': return { sql: args[0].type === 'text' ? `(${args[0].sql} is null or ${args[0].sql} = '')` : `(${args[0].sql} is null)`, type: 'boolean' };
                    case 'COALESCE': {
                        const type = args.find((a) => a.type !== 'unknown')?.type ?? 'unknown';
                        const cast = (part) => (part.type === 'unknown' ? 'null' : type === 'number' ? num(part) : type === 'text' ? text(part) : type === 'date' ? date(part) : part.sql);
                        return { sql: `coalesce(${args.map(cast).join(', ')})`, type };
                    }
                    case 'ABS': return { sql: `abs(${num(args[0])})`, type: 'number' };
                    case 'ROUND': return { sql: `round(${num(args[0])}, ${args[1] ? `(${num(args[1])})::int` : '0'})`, type: 'number' };
                    case 'FLOOR': return { sql: `floor(${num(args[0])})`, type: 'number' };
                    case 'CEILING': return { sql: `ceil(${num(args[0])})`, type: 'number' };
                    case 'MIN':
                    case 'MAX': {
                        const fn = n.name === 'MIN' ? 'least' : 'greatest';
                        const dates = args.some((a) => a.type === 'date' || a.type === 'datetime');
                        return dates ? { sql: `${fn}(${args.map(date).join(', ')})`, type: 'date' } : { sql: `${fn}(${args.map(num).join(', ')})`, type: 'number' };
                    }
                    case 'TODAY': return { sql: `${env.param(env.today)}::date`, type: 'date' };
                    case 'NOW': return { sql: `${env.param(env.now)}::timestamptz`, type: 'datetime' };
                    case 'DATEDIFF': {
                        const unitNode = n.args[2];
                        const unit = unitNode ? (unitNode.kind === 'str' ? unitNode.value.toLowerCase() : fail('the third value of DATEDIFF is the unit in quotes, for example "days".')) : 'days';
                        if (!UNITS.has(unit))
                            fail('DATEDIFF counts "days", "weeks", "months", "years", "hours" or "minutes".');
                        const [later, earlier] = [args[0], args[1]];
                        switch (unit) {
                            case 'days': return { sql: `(${date(later)} - ${date(earlier)})`, type: 'number' };
                            case 'weeks': return { sql: `floor((${date(later)} - ${date(earlier)}) / 7.0)`, type: 'number' };
                            case 'months': return { sql: `(extract(year from age(${date(later)}, ${date(earlier)})) * 12 + extract(month from age(${date(later)}, ${date(earlier)})))`, type: 'number' };
                            case 'years': return { sql: `extract(year from age(${date(later)}, ${date(earlier)}))`, type: 'number' };
                            case 'hours': return { sql: `(extract(epoch from (${stamp(later)} - ${stamp(earlier)})) / 3600.0)`, type: 'number' };
                            default: return { sql: `(extract(epoch from (${stamp(later)} - ${stamp(earlier)})) / 60.0)`, type: 'number' };
                        }
                    }
                    case 'AGE': return { sql: `extract(year from age(${env.param(env.today)}::date, ${date(args[0])}))`, type: 'number' };
                    case 'ADDDAYS': return { sql: `(${date(args[0])} + (${num(args[1])})::int)`, type: 'date' };
                    case 'YEAR': return { sql: `extract(year from ${date(args[0])})`, type: 'number' };
                    case 'MONTH': return { sql: `extract(month from ${date(args[0])})`, type: 'number' };
                    case 'DAY': return { sql: `extract(day from ${date(args[0])})`, type: 'number' };
                    case 'WEEKDAY': return { sql: `(extract(dow from ${date(args[0])}) + 1)`, type: 'number' };
                    case 'CONCAT': return { sql: `concat(${args.map(text).join(', ')})`, type: 'text' };
                    case 'UPPER': return { sql: `upper(${text(args[0])})`, type: 'text' };
                    case 'LOWER': return { sql: `lower(${text(args[0])})`, type: 'text' };
                    case 'LEN': return { sql: `char_length(coalesce(${text(args[0])}, ''))`, type: 'number' };
                    case 'LEFT': return { sql: `left(${text(args[0])}, (${num(args[1])})::int)`, type: 'text' };
                    case 'CONTAINS': return { sql: `(position(lower(${text(args[1])}) in lower(coalesce(${text(args[0])}, ''))) > 0)`, type: 'boolean' };
                    case 'NUMBER': return { sql: num({ sql: args[0].sql, type: args[0].type === 'number' ? 'number' : 'unknown' }), type: 'number' };
                    case 'TEXT': return { sql: text(args[0]), type: 'text' };
                    default: return fail(`there is no function called ${n.name}.`);
                }
            }
        }
    };
    return go(node);
}
const asNumber = (value) => {
    if (value === null || value === '')
        return null;
    if (typeof value === 'boolean')
        return value ? 1 : 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};
const truthy = (value) => value !== null && value !== false && value !== 0 && value !== '';
export function evaluate(node, env) {
    const go = (n) => {
        switch (n.kind) {
            case 'num': return n.value;
            case 'str': return n.value;
            case 'bool': return n.value;
            case 'null': return null;
            case 'ref': return env.get(n.name);
            case 'unary': {
                const arg = go(n.arg);
                if (n.op === 'not')
                    return !truthy(arg);
                const value = asNumber(arg);
                return value === null ? null : -value;
            }
            case 'binary': {
                if (n.op === 'and')
                    return truthy(go(n.left)) && truthy(go(n.right));
                if (n.op === 'or')
                    return truthy(go(n.left)) || truthy(go(n.right));
                const left = go(n.left);
                const right = go(n.right);
                if (n.op === '&')
                    return `${left ?? ''}${right ?? ''}`;
                if (['+', '-', '*', '/', '%'].includes(n.op)) {
                    const a = asNumber(left);
                    const b = asNumber(right);
                    if (a === null || b === null)
                        return null;
                    switch (n.op) {
                        case '+': return a + b;
                        case '-': return a - b;
                        case '*': return a * b;
                        case '/': return b === 0 ? null : a / b;
                        default: return b === 0 ? null : a % b;
                    }
                }
                if (left === null || right === null)
                    return n.op === '=' ? left === right : n.op === '!=' ? left !== right : false;
                const numeric = typeof left === 'number' || typeof right === 'number';
                const a = numeric ? asNumber(left) : String(left);
                const b = numeric ? asNumber(right) : String(right);
                if (a === null || b === null)
                    return false;
                switch (n.op) {
                    case '=': return a === b;
                    case '!=': return a !== b;
                    case '<': return a < b;
                    case '<=': return a <= b;
                    case '>': return a > b;
                    default: return a >= b;
                }
            }
            case 'call': {
                if (FUNCTIONS[n.name]?.rowOnly)
                    fail(`${n.name} can only be used in a column formula, not in a summary formula.`);
                switch (n.name) {
                    case 'IF': return truthy(go(n.args[0])) ? go(n.args[1]) : go(n.args[2]);
                    case 'ISBLANK': {
                        const v = go(n.args[0]);
                        return v === null || v === '';
                    }
                    case 'COALESCE': {
                        for (const arg of n.args) {
                            const v = go(arg);
                            if (v !== null && v !== '')
                                return v;
                        }
                        return null;
                    }
                    case 'ABS': {
                        const v = asNumber(go(n.args[0]));
                        return v === null ? null : Math.abs(v);
                    }
                    case 'ROUND': {
                        const v = asNumber(go(n.args[0]));
                        const places = n.args[1] ? Math.max(0, Math.min(10, Math.trunc(asNumber(go(n.args[1])) ?? 0))) : 0;
                        if (v === null)
                            return null;
                        const factor = 10 ** places;
                        return Math.round((v + Number.EPSILON) * factor) / factor;
                    }
                    case 'FLOOR': {
                        const v = asNumber(go(n.args[0]));
                        return v === null ? null : Math.floor(v);
                    }
                    case 'CEILING': {
                        const v = asNumber(go(n.args[0]));
                        return v === null ? null : Math.ceil(v);
                    }
                    case 'MIN':
                    case 'MAX': {
                        const values = n.args.map((a) => asNumber(go(a))).filter((v) => v !== null);
                        if (!values.length)
                            return null;
                        return n.name === 'MIN' ? Math.min(...values) : Math.max(...values);
                    }
                    case 'PERCENT_OF_TOTAL': {
                        const arg = n.args[0];
                        if (arg.kind !== 'ref')
                            return fail('PERCENT_OF_TOTAL takes the name of one measure.');
                        const value = asNumber(env.get(arg.name));
                        const total = asNumber(env.total ? env.total(arg.name) : null);
                        return value === null || !total ? null : (value / total) * 100;
                    }
                    default: return fail(`there is no function called ${n.name}.`);
                }
            }
        }
    };
    return go(node);
}
