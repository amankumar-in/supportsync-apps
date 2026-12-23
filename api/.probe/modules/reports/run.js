// Runs a report definition against the record tables.
//
// This is the report-side extension of the record engine (platform/engine.ts). It follows the same
// rules as every list in the product: only the caller's agency, never deleted records, the role's
// record access (own / team / all) on the report's record type AND on every linked record type it
// reads, "view" permission on each of them, and sensitive fields hidden unless the role may see them.
//
// Nothing typed by a person is placed into SQL as text. Field names are looked up in the registry
// (which only knows keys made of a-z, 0-9 and _), values are passed as query parameters, and
// formulas are compiled from a parsed tree (see formula.ts).
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { tableOf } from '../../platform/ddl.js';
import { columnExpr as fieldSql } from '../../platform/fields.js';
import { GROUP_FIELD, listRecords, agencyObjects, agencyPicklists, nameExpr, objectsFor, relativeRange, restrictedSql } from '../../platform/engine.js';
import { careTeamClause } from '../../platform/care-access.js';
import { compileSql, evaluate, formulaRefs, parseFormula } from './formula.js';
import { bucketEnd, bucketLabel, bucketSql, fiscalStartMonth, GRAINS, namedRange, todayIn } from './period.js';
import { isSmall, suppressGrid } from './suppress.js';
const SYSTEM_FIELDS = {
    id: { key: 'id', label: 'Record ID', type: 'text' },
    owner_id: { key: 'owner_id', label: 'Owner', type: 'user' },
    created_at: { key: 'created_at', label: 'Created', type: 'datetime' },
    updated_at: { key: 'updated_at', label: 'Last changed', type: 'datetime' },
    created_by: { key: 'created_by', label: 'Created by', type: 'user' },
    updated_by: { key: 'updated_by', label: 'Last changed by', type: 'user' },
};
const KEY = /^[a-z][a-z0-9_]*$/;
const NULL_KEY = '\u0000';
const SEP = '\u0001';
const keyOf = (keys) => keys.map((k) => k ?? NULL_KEY).join(SEP);
const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_GROUP_ROWS = 20_000;
/** Modules that add record types later; used to say which module a ready-made report is waiting for. */
export const MODULE_OF = {
    assessment: 'Assessments', care_plan: 'Care plans', consent: 'Consents and documents', document: 'Documents', calendar_event: 'Calendar',
    message: 'Messages', incident: 'Compliance', form_response: 'Forms', goal: 'Care plans', staff_credential: 'Staff',
};
function kindOf(field) {
    switch (field.type) {
        case 'number':
        case 'currency':
        case 'percent': return 'number';
        case 'date': return 'date';
        case 'datetime': return 'datetime';
        case 'boolean': return 'boolean';
        case 'multipicklist':
        case 'tags': return 'array';
        case 'lookup': return 'record';
        case 'user': return 'person';
        case 'picklist': return 'choice';
        case 'time': return 'time';
        case 'json': return 'json';
        default: return 'text';
    }
}
function columnExpr(field, alias) {
    if (!KEY.test(field.key))
        throw badRequest('Unknown field.');
    return fieldSql(field, alias);
}
async function groupsIn(ctx, filters) {
    const ids = new Set(filters.filter((f) => f.field.split('.').at(-1) === GROUP_FIELD).flatMap((f) => [f.value].flat().map(String)));
    const out = new Map();
    for (const id of ids)
        out.set(id, (await listRecords(ctx, 'member', { filters: [{ field: GROUP_FIELD, op: 'in', value: [id] }], pageSize: 10_000 })).records.map((r) => r.id));
    return out;
}
class Builder {
    ctx;
    objects;
    root;
    def;
    options;
    params = [];
    joins = [];
    aliases = new Map();
    calcCache = new Map();
    calcStack = [];
    today;
    nowIso;
    fiscalStart;
    constructor(ctx, objects, root, def, options) {
        this.ctx = ctx;
        this.objects = objects;
        this.root = root;
        this.def = def;
        this.options = options;
        const at = now();
        this.today = todayIn(ctx.agency.timezone, at);
        this.nowIso = at.toISOString();
        this.fiscalStart = fiscalStartMonth(options.fiscalStart);
    }
    p = (value) => {
        this.params.push(value);
        return `$${this.params.length}`;
    };
    /** The same rules lists use, for any table alias: restricted rows and the record type's own rule, then record access. */
    accessSql(alias, def) {
        if (this.options.system)
            return null;
        const rule = restrictedSql(this.ctx, def, this);
        // The record type writes its rule for the alias "t"; a linked table asks it about its own row.
        const own = rule && alias !== 't' ? `exists (select 1 from ${tableOf(def)} t where t.id = ${alias}.id and ${rule})` : rule;
        const parts = [own, this.recordAccessSql(alias, def)].filter((x) => Boolean(x));
        return parts.length ? parts.join(' and ') : null;
    }
    recordAccessSql(alias, def) {
        const { ctx } = this;
        if (ctx.role.record_access === 'all' || def.ownAccessRule)
            return null;
        const me = this.p(ctx.user.id);
        const agency = this.p(ctx.agency.id);
        const team = ctx.role.record_access === 'team' && ctx.membership.team_id ? this.p(ctx.membership.team_id) : null;
        const users = team ? `select user_id from membership where agency_id = ${agency} and team_id = ${team}` : `select ${me}::text`;
        const care = def ? careTeamClause(def, alias, agency, users) : null;
        const own = team ? `${alias}.owner_id is null or ${alias}.owner_id = ${me} or ${alias}.created_by = ${me} or ${alias}.owner_id in (${users})` : `${alias}.owner_id = ${me} or ${alias}.created_by = ${me}`;
        return `(${own}${care ? ` or ${care}` : ''})`;
    }
    join(path, from, field, target) {
        const existing = this.aliases.get(path);
        if (existing)
            return existing;
        if (!this.options.system && !this.ctx.can(`${target.key}.view`))
            throw forbidden(`Your role cannot see ${target.plural.toLowerCase()}, which this report reads.`);
        const alias = `j${this.aliases.size + 1}`;
        this.aliases.set(path, alias);
        const on = [`${alias}.id = ${columnExpr(field, from)}`, `${alias}.agency_id = ${this.p(this.ctx.agency.id)}`, `${alias}.deleted_at is null`];
        const access = this.accessSql(alias, target.base);
        if (access)
            on.push(access);
        this.joins.push(`left join ${tableOf(target.base)} ${alias} on ${on.join(' and ')}`);
        return alias;
    }
    fieldOf(object, key) {
        const field = object.fieldMap.get(key) ?? SYSTEM_FIELDS[key];
        if (!field || !KEY.test(key))
            throw badRequest(`"${key.slice(0, 60)}" is not a field of ${object.label}.`);
        return field;
    }
    /** A field by its path, joining linked record types as needed (two links deep at most). */
    path(path, allowMasked = false) {
        const parts = path.split('.');
        if (parts.length > 3)
            throw badRequest('A report can follow links two levels deep at most.');
        let object = this.root;
        let alias = 't';
        const labels = [];
        for (let i = 0; i < parts.length; i += 1) {
            const key = parts[i];
            const field = this.fieldOf(object, key);
            const last = i === parts.length - 1;
            if (!last) {
                if (field.type === 'user') {
                    const next = parts[i + 1];
                    if (i + 1 !== parts.length - 1 || (next !== 'name' && next !== 'team'))
                        throw badRequest(`After "${field.label}" you can use its name or team.`);
                    const col = columnExpr(field, alias);
                    const sql = next === 'name'
                        ? `(select u.name from "user" u where u.id = ${col})`
                        : `(select tm.name from membership mm join team tm on tm.id = mm.team_id where mm.agency_id = ${this.p(this.ctx.agency.id)} and mm.user_id = ${col} limit 1)`;
                    return { sql, kind: 'text', label: [...labels, field.label, next === 'name' ? 'Name' : 'Team'].join(' › ') };
                }
                if (field.type !== 'lookup' || !field.ref)
                    throw badRequest(`"${field.label}" does not link to another record, so nothing can follow it.`);
                const target = this.objects.get(field.ref);
                if (!target)
                    throw badRequest(`"${field.label}" links to a record type that is not available.`);
                alias = this.join(parts.slice(0, i + 1).join('.'), alias, field, target);
                object = target;
                labels.push(field.label);
                continue;
            }
            const label = [...labels, field.label].join(' › ');
            const kind = key === 'id' ? 'text' : kindOf(field);
            if (field.sensitive && !this.options.system && !this.ctx.can('phi.sensitive')) {
                if (!allowMasked)
                    throw forbidden(`"${field.label}" holds sensitive information your role cannot use in a report.`);
                return { sql: `(case when ${columnExpr(field, alias)} is null then null else '•••••' end)`, kind: 'text', label, masked: true };
            }
            if (field.restrictedBy && !this.options.system && !this.ctx.can('phi.sensitive'))
                return { sql: `(case when upper(${columnExpr(field, alias)}) = any(${alias}.${field.restrictedBy}) then '•••••' else ${columnExpr(field, alias)} end)`, kind: 'text', label };
            return {
                sql: key === 'id' ? `${alias}.id::text` : columnExpr(field, alias), kind, label, field, ref: field.ref, picklist: field.picklist,
                format: field.type === 'currency' ? 'currency' : field.type === 'percent' ? 'percent' : kind === 'number' ? 'number' : undefined,
            };
        }
        throw badRequest('Choose a field.');
    }
    calc(id) {
        const cached = this.calcCache.get(id);
        if (cached)
            return cached;
        const spec = this.def.calcs.find((c) => c.id === id);
        if (!spec)
            throw badRequest('This report uses a calculated column that no longer exists.');
        if (this.calcStack.includes(id))
            throw badRequest(`The calculated column "${spec.label}" refers to itself.`);
        if (this.calcStack.length > 4)
            throw badRequest('Calculated columns are nested too deeply.');
        this.calcStack.push(id);
        try {
            const part = compileSql(parseFormula(spec.formula), {
                param: this.p,
                timezone: this.ctx.agency.timezone,
                today: this.today,
                now: this.nowIso,
                resolve: (name) => {
                    const other = this.def.calcs.find((c) => c.id === name || c.id === name.replace(/^calc:/, ''));
                    const val = other ? this.calc(other.id) : this.path(name);
                    return { sql: val.sql, type: this.valueType(val) };
                },
            });
            const kind = part.type === 'unknown' ? 'text' : part.type;
            const val = { sql: part.sql, kind, label: spec.label, format: spec.format ?? (kind === 'number' ? 'number' : undefined), decimals: spec.decimals };
            this.calcCache.set(id, val);
            return val;
        }
        finally {
            this.calcStack.pop();
        }
    }
    valueType(val) {
        switch (val.kind) {
            case 'number': return 'number';
            case 'date': return 'date';
            case 'datetime': return 'datetime';
            case 'boolean': return 'boolean';
            case 'text':
            case 'choice':
            case 'bucket': return 'text';
            default: return 'unknown';
        }
    }
    bucket(id) {
        const spec = this.def.buckets.find((b) => b.id === id);
        if (!spec)
            throw badRequest('This report uses a set of ranges that no longer exists.');
        if (spec.source.startsWith('bucket:'))
            throw badRequest('Ranges cannot be built on other ranges.');
        const source = this.ref(spec.source);
        const other = spec.other?.trim() || 'Other';
        const whens = spec.ranges.map((range) => {
            const label = this.p(String(range.label ?? '').slice(0, 80));
            if (range.values?.length)
                return `when (${source.sql})::text = any(${this.p(range.values.map(String))}::text[]) then ${label}`;
            if (source.kind !== 'number')
                throw badRequest(`"${spec.label}" uses number ranges, but "${source.label}" is not a number.`);
            const tests = [];
            if (range.from !== undefined && range.from !== null)
                tests.push(`${source.sql} >= ${this.p(Number(range.from))}::numeric`);
            if (range.to !== undefined && range.to !== null)
                tests.push(`${source.sql} < ${this.p(Number(range.to))}::numeric`);
            return `when ${tests.length ? tests.join(' and ') : 'true'} then ${label}`;
        });
        return {
            sql: `(case when (${source.sql}) is null then null ${whens.join(' ')} else ${this.p(other)} end)`,
            kind: 'bucket', label: spec.label, order: [...spec.ranges.map((r) => String(r.label)), other],
        };
    }
    /** Any way a report names a value: a field path, a calculated column or a set of ranges. */
    ref(ref, allowMasked = false) {
        if (typeof ref !== 'string' || !ref)
            throw badRequest('Choose a field.');
        if (ref.startsWith('calc:'))
            return this.calc(ref.slice(5));
        if (ref.startsWith('bucket:'))
            return this.bucket(ref.slice(7));
        return this.path(ref, allowMasked);
    }
    dateSql(val) {
        return val.kind === 'datetime' ? `((${val.sql}) at time zone ${this.p(this.ctx.agency.timezone)})::date` : val.sql;
    }
    /** Members of the groups a report filters by, found before the report is written (see groupsIn). */
    groupFilter(filter) {
        const path = filter.field.split('.').slice(0, -1);
        let object = this.root.base.key;
        for (const key of path)
            object = this.objects.get(object)?.fieldMap.get(key)?.ref ?? '';
        const to = object === 'member' ? path.join('.') : [...path, 'member_id'].join('.');
        const col = to ? this.ref(to).sql : 't."id"';
        const ids = [filter.value].flat().flatMap((id) => this.options.groups?.get(String(id)) ?? []);
        return filter.op === 'not_in' ? `(${col} is null or not (${col} = any(${this.p(ids)}::uuid[])))` : `${col} = any(${this.p(ids)}::uuid[])`;
    }
    filter(filter) {
        if (filter.field.split('.').at(-1) === GROUP_FIELD)
            return this.groupFilter(filter);
        const val = this.ref(filter.field);
        const col = val.sql;
        const isArray = val.kind === 'array';
        const isText = ['text', 'choice', 'person', 'bucket'].includes(val.kind);
        const isDate = val.kind === 'date' || val.kind === 'datetime';
        const target = isDate ? this.dateSql(val) : col;
        let value = filter.value;
        if (val.kind === 'person' && value === 'me')
            value = this.ctx.user.id;
        if (val.kind === 'person' && Array.isArray(value))
            value = value.map((v) => (v === 'me' ? this.ctx.user.id : v));
        const { p } = this;
        switch (filter.op) {
            case 'is_empty': return isArray ? `(${col} is null or cardinality(${col}) = 0)` : isText ? `(${col} is null or ${col} = '')` : `${col} is null`;
            case 'is_not_empty': return isArray ? `cardinality(${col}) > 0` : isText ? `(${col} is not null and ${col} <> '')` : `${col} is not null`;
            case 'relative': {
                if (!isDate)
                    throw badRequest(`"${val.label}" is not a date.`);
                const [from, to] = namedRange(String(value), this.today, this.fiscalStart) ?? relativeRange(String(value), this.ctx.agency.timezone);
                const parts = [];
                if (from)
                    parts.push(`${target} >= ${p(from)}::date`);
                if (to)
                    parts.push(`${target} <= ${p(to)}::date`);
                return parts.length ? `(${parts.join(' and ')})` : 'true';
            }
            case 'between': {
                const [from, to] = Array.isArray(value) ? value : [];
                const cast = isDate ? '::date' : val.kind === 'number' ? '::numeric' : '';
                const parts = [];
                if (from !== undefined && from !== null && from !== '')
                    parts.push(`${target} >= ${p(from)}${cast}`);
                if (to !== undefined && to !== null && to !== '')
                    parts.push(`${target} <= ${p(to)}${cast}`);
                return parts.length ? `(${parts.join(' and ')})` : 'true';
            }
            case 'in_team': {
                if (val.kind !== 'person')
                    throw badRequest(`"${val.label}" is not a person.`);
                return `${col} in (select user_id from membership where agency_id = ${p(this.ctx.agency.id)} and team_id = ${p(String(value))}::uuid)`;
            }
            case 'in':
            case 'not_in': {
                const list = (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null && v !== '');
                if (!list.length)
                    return 'true';
                if (isArray)
                    return filter.op === 'in' ? `${col} && ${p(list.map(String))}::text[]` : `not (coalesce(${col}, '{}') && ${p(list.map(String))}::text[])`;
                if (val.kind === 'record') {
                    const ids = list.filter(isUuid);
                    if (!ids.length)
                        return filter.op === 'in' ? 'false' : 'true';
                    return filter.op === 'in' ? `${col} = any(${p(ids)}::uuid[])` : `(${col} is null or not (${col} = any(${p(ids)}::uuid[])))`;
                }
                const cast = val.kind === 'boolean' ? '::boolean[]' : val.kind === 'number' ? '::numeric[]' : '::text[]';
                const left = val.kind === 'boolean' || val.kind === 'number' ? col : `(${col})::text`;
                return filter.op === 'in' ? `${left} = any(${p(list)}${cast})` : `(${col} is null or not (${left} = any(${p(list)}${cast})))`;
            }
            case 'contains': return isArray ? `${p(String(value))} = any(${col})` : `(${col})::text ilike ${p(`%${escapeLike(String(value ?? ''))}%`)}`;
            case 'not_contains': return isArray ? `not (${p(String(value))} = any(coalesce(${col}, '{}')))` : `(${col} is null or (${col})::text not ilike ${p(`%${escapeLike(String(value ?? ''))}%`)})`;
            case 'starts_with': return `(${col})::text ilike ${p(`${escapeLike(String(value ?? ''))}%`)}`;
            case 'eq':
            case 'ne': {
                const empty = value === null || value === undefined || value === '';
                if (empty)
                    return filter.op === 'eq' ? `${col} is null` : `${col} is not null`;
                if (isArray)
                    return filter.op === 'eq' ? `${p(String(value))} = any(${col})` : `not (${p(String(value))} = any(coalesce(${col}, '{}')))`;
                const right = `${p(value)}${this.castFor(val)}`;
                return filter.op === 'eq' ? `${target} = ${right}` : `(${col} is null or ${target} <> ${right})`;
            }
            case 'gt':
            case 'gte':
            case 'lt':
            case 'lte': {
                if (value === null || value === undefined || value === '')
                    return 'true';
                const op = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[filter.op];
                return `${target} ${op} ${p(value)}${this.castFor(val)}`;
            }
            default: throw badRequest('This report uses a filter that is not known.');
        }
    }
    castFor(val) {
        switch (val.kind) {
            case 'number': return '::numeric';
            case 'date':
            case 'datetime': return '::date';
            case 'boolean': return '::boolean';
            case 'record': return '::uuid';
            default: return '::text';
        }
    }
    /** Filters joined by AND / OR, or by the report's own logic such as "1 AND (2 OR 3)". */
    filters(filters, match = 'and', logic) {
        if (!filters.length)
            return null;
        const parts = filters.map((f) => this.filter(f));
        if (logic?.trim())
            return filterLogic(logic, parts);
        return `(${parts.join(match === 'or' ? ' or ' : ' and ')})`;
    }
    where(extra = []) {
        const where = [`t.agency_id = ${this.p(this.ctx.agency.id)}`, 't.deleted_at is null'];
        const access = this.accessSql('t', this.root.base);
        if (access)
            where.push(access);
        const own = this.filters(this.def.filters ?? [], this.def.match, this.def.logic);
        if (own)
            where.push(own);
        const added = this.filters(this.options.extraFilters ?? []);
        if (added)
            where.push(added);
        where.push(...extra);
        return where.join(' and ');
    }
}
/**
 * Drops parameters the finished SQL does not mention and renumbers the rest. Building a query
 * registers parameters as it goes, and a part that ends up unused would otherwise leave Postgres
 * with a parameter whose type it cannot work out.
 */
export function compactParams(sql, params) {
    const order = [];
    const text = sql.replace(/\$(\d+)/g, (_, digits) => {
        const index = Number(digits);
        let position = order.indexOf(index);
        if (position < 0) {
            order.push(index);
            position = order.length - 1;
        }
        return `$${position + 1}`;
    });
    return { sql: text, params: order.map((index) => params[index - 1]) };
}
const run = (sql, params) => { const compact = compactParams(sql, params); return query(compact.sql, compact.params); };
/** The grouped figures are sorted, never hashed: database servers before the minor versions of November 2025 can lose a subtotal of a hashed "grouping sets" query without an error. */
const runGrouped = (sql, params) => { const compact = compactParams(sql, params); return transaction(async (q) => { await q('set local enable_hashagg = off'); const rows = await q(compact.sql, compact.params); await q('set local enable_hashagg to default'); return rows; }); };
/** Turns "1 AND (2 OR NOT 3)" into SQL using the already-built filter conditions. */
export function filterLogic(logic, parts) {
    const tokens = logic.toUpperCase().match(/\d+|AND|OR|NOT|\(|\)|\S+/g) ?? [];
    let depth = 0;
    const used = new Set();
    const out = [];
    let expectOperand = true;
    for (const token of tokens) {
        if (/^\d+$/.test(token)) {
            const index = Number(token);
            if (!expectOperand || index < 1 || index > parts.length)
                throw badRequest(`Filter logic: there is no filter number ${token}.`);
            used.add(index);
            out.push(parts[index - 1]);
            expectOperand = false;
        }
        else if (token === 'AND' || token === 'OR') {
            if (expectOperand)
                throw badRequest('Filter logic: "AND" or "OR" is in the wrong place.');
            out.push(token.toLowerCase());
            expectOperand = true;
        }
        else if (token === 'NOT') {
            if (!expectOperand)
                throw badRequest('Filter logic: "NOT" is in the wrong place.');
            out.push('not');
        }
        else if (token === '(') {
            if (!expectOperand)
                throw badRequest('Filter logic: a bracket is in the wrong place.');
            depth += 1;
            out.push('(');
        }
        else if (token === ')') {
            if (expectOperand || depth === 0)
                throw badRequest('Filter logic: a bracket is in the wrong place.');
            depth -= 1;
            out.push(')');
        }
        else {
            throw badRequest('Filter logic can only use filter numbers, AND, OR, NOT and brackets.');
        }
    }
    if (expectOperand || depth !== 0)
        throw badRequest('Filter logic is not complete.');
    if (used.size !== parts.length)
        throw badRequest('Filter logic must use every filter number.');
    return `(${out.join(' ')})`;
}
// ---------- Dashboard filters ----------
const DATE_FIELDS = ['service_date', 'attempted_at', 'received_at', 'referral_date', 'enrolled_on', 'start_date', 'due_date', 'posted_on', 'payment_date', 'run_at', 'close_date', 'requested_on'];
const PERSON_FIELDS = ['care_manager_id', 'staff_id', 'author_id', 'assignee_id', 'rendering_user_id', 'run_by'];
/** The field a dashboard filter applies to for a record type, or null when there is none. */
export function dashboardField(objects, root, def, dimension) {
    const chosen = def.dashboardFields?.[dimension];
    if (chosen === 'none')
        return null;
    if (chosen)
        return chosen;
    const has = (object, key) => Boolean(object?.fieldMap.has(key));
    const via = ['episode_id', 'member_id', 'claim_id', 'referral_id'].filter((k) => root.fieldMap.get(k)?.type === 'lookup');
    const refField = (object, ref) => object?.fields.find((f) => f.type === 'lookup' && f.ref === ref && !f.custom)?.key;
    switch (dimension) {
        case 'date': {
            if (root.base.dateField && has(root, root.base.dateField))
                return root.base.dateField;
            return DATE_FIELDS.find((k) => has(root, k)) ?? 'created_at';
        }
        case 'program':
        case 'payer': {
            if (root.key === dimension)
                return 'id';
            const direct = refField(root, dimension);
            if (direct)
                return direct;
            for (const link of via) {
                const target = objects.get(root.fieldMap.get(link).ref);
                const key = refField(target, dimension);
                if (key)
                    return `${link}.${key}`;
            }
            return null;
        }
        case 'careManager': {
            const direct = PERSON_FIELDS.find((k) => root.fieldMap.get(k)?.type === 'user');
            if (direct)
                return direct;
            for (const link of via) {
                const target = objects.get(root.fieldMap.get(link).ref);
                if (target?.fieldMap.get('care_manager_id')?.type === 'user')
                    return `${link}.care_manager_id`;
            }
            return 'owner_id';
        }
    }
}
export function resolveDateRange(date, today, fiscalStart) {
    if (!date)
        return null;
    if (Array.isArray(date)) {
        const ok = (v) => v === null || v === undefined || v === '' || /^\d{4}-\d{2}-\d{2}$/.test(String(v));
        if (!ok(date[0]) || !ok(date[1]))
            throw badRequest('Enter dates as YYYY-MM-DD.');
        return [date[0] || null, date[1] || null];
    }
    const range = namedRange(date, today, fiscalStart);
    if (!range)
        throw badRequest('Unknown period.');
    return range;
}
function dashboardFilterList(builder, filters, notApplied) {
    if (!filters)
        return [];
    const out = [];
    const add = (dimension, name, make) => {
        const field = dashboardField(builder.objects, builder.root, builder.def, dimension);
        if (!field) {
            notApplied.push(name);
            return;
        }
        try {
            builder.ref(field);
            out.push(make(field));
        }
        catch {
            notApplied.push(name);
        }
    };
    const range = resolveDateRange(filters.date, builder.today, builder.fiscalStart);
    if (range && (range[0] || range[1]))
        add('date', 'date range', (field) => ({ field, op: 'between', value: range }));
    if (filters.program?.length)
        add('program', 'program', (field) => ({ field, op: 'in', value: filters.program }));
    if (filters.payer?.length)
        add('payer', 'payer', (field) => ({ field, op: 'in', value: filters.payer }));
    if (filters.careManager?.length)
        add('careManager', 'care manager', (field) => ({ field, op: 'in', value: filters.careManager }));
    if (filters.team) {
        if (!isUuid(filters.team))
            throw badRequest('Choose a team.');
        add('careManager', 'team', (field) => ({ field, op: 'in_team', value: filters.team }));
    }
    return out;
}
function buildGroup(builder, spec) {
    const val = builder.ref(spec.field);
    const label = spec.label?.trim() || val.label;
    if (val.kind === 'json')
        throw badRequest(`"${val.label}" cannot be used to group a report.`);
    if (val.kind === 'date' || val.kind === 'datetime') {
        const grain = GRAINS.includes(spec.grain) ? spec.grain : 'month';
        return { meta: { field: spec.field, label, kind: 'date', grain }, expr: bucketSql(builder.dateSql(val), grain, builder.fiscalStart), val, unnest: false };
    }
    if (val.kind === 'array') {
        return {
            meta: { field: spec.field, label, kind: val.picklist ? 'choice' : 'text' },
            expr: `unnest(case when cardinality(coalesce(${val.sql}, '{}')) = 0 then array[null]::text[] else ${val.sql} end)`, val, unnest: true,
        };
    }
    const kind = val.kind === 'record' ? 'record' : val.kind === 'person' ? 'person' : val.kind === 'choice' ? 'choice' : val.kind === 'boolean' ? 'yesno' : val.kind === 'number' ? 'number' : val.kind === 'bucket' ? 'bucket' : 'text';
    return { meta: { field: spec.field, label, kind }, expr: `(${val.sql})::text`, val, unnest: false };
}
function drillCondition(builder, group, key) {
    const { val } = group;
    if (group.meta.kind === 'date') {
        const date = builder.dateSql(val);
        if (key === null)
            return `${val.sql} is null`;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key))
            throw badRequest('That group is not a date.');
        return `(${date} >= ${builder.p(key)}::date and ${date} <= ${builder.p(bucketEnd(key, group.meta.grain ?? 'month'))}::date)`;
    }
    if (group.unnest)
        return key === null ? `(${val.sql} is null or cardinality(${val.sql}) = 0)` : `${builder.p(key)} = any(${val.sql})`;
    return key === null ? `(${val.sql}) is null` : `(${val.sql})::text = ${builder.p(key)}`;
}
function measureLabel(measure, val, root) {
    if (measure.label?.trim())
        return measure.label.trim();
    const names = { count: 'Number of', count_distinct: 'Different', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest', median: 'Median', formula: 'Formula' };
    if (measure.fn === 'count' && !val)
        return `Number of ${root.plural.toLowerCase()}`;
    return `${names[measure.fn]} ${val?.label.toLowerCase() ?? ''}`.trim();
}
function pgFriendly(error) {
    const code = error.code ?? '';
    if (error instanceof HttpError)
        throw error;
    if (code.startsWith('22') || code === '42883' || code === '42804' || code === '42846')
        throw badRequest('A filter value or formula does not fit the type of its field. Check numbers, dates and text.');
    throw error;
}
/** The record types a report may read: for a person, with the fields that the role sees. The system's own work names the agency. */
export async function loadObjects(of) {
    return new Map((await (typeof of === 'string' ? agencyObjects(of) : objectsFor(of))).map((o) => [o.key, o]));
}
function emptyResult(def, fiscalStart) {
    return {
        object: def.object, objectLabel: def.object, objectPlural: def.object, asOf: now().toISOString(), rowGroups: [], colGroups: [], measures: [], columns: [], rows: [],
        groupCount: 0, recordCount: null, details: null, suppressed: false, threshold: null, fiscalStart, notApplied: [], warnings: [],
    };
}
export async function runReport(ctx, def, options = {}) {
    const objects = await loadObjects(options.system ? ctx.agency.id : ctx);
    const root = objects.get(def.object);
    const fiscalStart = fiscalStartMonth(options.fiscalStart);
    if (!root) {
        const module = MODULE_OF[def.object] ?? 'matching';
        return { ...emptyResult(def, fiscalStart), missing: { object: def.object, module, message: `This report needs the ${module} module, which is not switched on yet.` } };
    }
    if (!options.system && !ctx.can(`${root.key}.view`))
        throw forbidden(`Your role does not allow you to see ${root.plural.toLowerCase()}.`);
    const picklists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options]));
    const threshold = options.suppress && options.suppress > 0 ? options.suppress : null;
    const rowSpecs = (def.rows ?? []).slice(0, 3);
    const colSpecs = (def.cols ?? []).slice(0, 2);
    const result = { ...emptyResult(def, fiscalStart), objectLabel: root.label, objectPlural: root.plural, threshold, suppressed: Boolean(threshold) };
    try {
        // ----- Summary -----
        options = { ...options, groups: await groupsIn(ctx, [...(def.filters ?? []), ...(options.extraFilters ?? []), ...(def.measures ?? []).flatMap((m) => m.filters ?? [])]) };
        const builder = new Builder(ctx, objects, root, def, options);
        const dashFilters = dashboardFilterList(builder, options.dashboard, result.notApplied);
        const extra = builder.filters(dashFilters);
        const groups = [...rowSpecs, ...colSpecs].map((spec) => buildGroup(builder, spec));
        const R = rowSpecs.length;
        const C = colSpecs.length;
        const drillParts = [];
        if (options.drill) {
            (options.drill.rows ?? []).slice(0, R).forEach((key, i) => drillParts.push(drillCondition(builder, groups[i], key)));
            (options.drill.cols ?? []).slice(0, C).forEach((key, i) => drillParts.push(drillCondition(builder, groups[R + i], key)));
            const measure = def.measures.find((m) => m.id === options.drill.measure);
            const own = measure?.filters?.length ? builder.filters(measure.filters) : null;
            if (own)
                drillParts.push(own);
        }
        const anyUnnest = groups.some((g) => g.unnest);
        const measures = (def.measures?.length ? def.measures : [{ id: 'count', fn: 'count' }]).slice(0, 12);
        const select = ['t.id as _id', ...groups.map((g, i) => `${g.expr} as g${i}`)];
        const aggregates = [];
        const formulas = new Map();
        measures.forEach((measure, i) => {
            if (measure.fn === 'formula') {
                const tree = parseFormula(measure.formula ?? '');
                for (const name of formulaRefs(tree)) {
                    const target = measures.find((m) => m.id === name);
                    if (!target)
                        throw badRequest(`The summary formula "${measure.label ?? measure.id}" mentions "${name}", which is not one of this report's measures.`);
                    if (target.fn === 'formula' && measures.indexOf(target) >= i)
                        throw badRequest('A summary formula can only use measures listed above it.');
                }
                formulas.set(measure.id, tree);
                result.measures.push({ id: measure.id, label: measure.label?.trim() || 'Formula', format: measure.format ?? 'number', decimals: measure.decimals ?? 1 });
                aggregates.push(`null::float as m${i}`);
                return;
            }
            const val = measure.field ? builder.ref(measure.field) : null;
            const filterSql = measure.filters?.length ? builder.filters(measure.filters) : null;
            if (filterSql)
                select.push(`${filterSql} as f${i}`);
            const tail = filterSql ? ` filter (where f${i})` : '';
            let sql;
            let format = measure.format ?? 'number';
            let decimals = measure.decimals ?? 0;
            if (measure.fn === 'count' && !val)
                sql = `${anyUnnest ? 'count(distinct _id)' : 'count(*)'}${tail}::float`;
            else {
                if (!val)
                    throw badRequest(`Choose the field to ${measure.fn === 'count_distinct' ? 'count' : 'total'} for "${measure.label ?? measure.id}".`);
                if (val.kind === 'array' || val.kind === 'json')
                    throw badRequest(`"${val.label}" cannot be totalled.`);
                const numeric = val.kind === 'number' || val.kind === 'boolean';
                const input = val.kind === 'boolean' ? `(case when ${val.sql} then 1 else 0 end)` : val.sql;
                select.push(`${measure.fn === 'count_distinct' ? `(${input})::text` : input} as v${i}`);
                switch (measure.fn) {
                    case 'count':
                        sql = `count(v${i})${tail}::float`;
                        break;
                    case 'count_distinct':
                        sql = `count(distinct v${i})${tail}::float`;
                        break;
                    case 'median':
                        if (!numeric)
                            throw badRequest(`"${val.label}" is not a number, so it has no median.`);
                        sql = `(percentile_cont(0.5) within group (order by v${i})${tail})::float`;
                        break;
                    case 'min':
                    case 'max':
                        sql = numeric ? `${measure.fn}(v${i})${tail}::float` : `${measure.fn}(v${i})${tail}::text`;
                        if (!numeric)
                            format = 'text';
                        break;
                    default:
                        if (!numeric)
                            throw badRequest(`"${val.label}" is not a number, so it cannot be ${measure.fn === 'sum' ? 'added up' : 'averaged'}.`);
                        sql = `${measure.fn}(v${i})${tail}::float`;
                }
                if (measure.fn !== 'count' && measure.fn !== 'count_distinct') {
                    format = measure.format ?? val.format ?? format;
                    decimals = measure.decimals ?? val.decimals ?? (format === 'currency' ? 2 : measure.fn === 'avg' || measure.fn === 'median' ? 1 : 0);
                }
            }
            result.measures.push({ id: measure.id, label: measureLabel(measure, val, root), format, decimals });
            aggregates.push(`${sql} as m${i}`);
        });
        const where = builder.where([...(extra ? [extra] : []), ...drillParts]);
        result.rowGroups = groups.slice(0, R).map((g) => g.meta);
        result.colGroups = groups.slice(R).map((g) => g.meta);
        if (!options.skipSummary) {
            const sets = [];
            for (let r = R; r >= 0; r -= 1)
                for (let c = C; c >= 0; c -= 1) {
                    const cols = [...Array.from({ length: r }, (_, i) => `g${i}`), ...Array.from({ length: c }, (_, i) => `g${R + i}`)];
                    sets.push(`(${cols.join(', ')})`);
                }
            const names = groups.map((_, i) => `g${i}`);
            const sql = `select ${[...names, groups.length ? `grouping(${names.join(', ')})::int as _lvl` : '0 as _lvl', `${anyUnnest ? 'count(distinct _id)' : 'count(*)'}::int as _n`, ...aggregates].join(', ')}
        from (select ${select.join(', ')} from ${tableOf(root.base)} t ${builder.joins.join(' ')} where ${where}) b
        ${groups.length ? `group by grouping sets (${sets.join(', ')})` : ''} limit ${MAX_GROUP_ROWS + 1}`;
            const raw = await (groups.length ? runGrouped(sql, builder.params) : run(sql, builder.params));
            if (raw.length > MAX_GROUP_ROWS)
                result.warnings.push('This report has too many groups to show them all. Add a filter or group by fewer fields.');
            await assemble(ctx, result, def, groups, raw, measures, formulas, picklists, R, C);
            if (threshold)
                applySuppression(result, threshold, R, C);
        }
        // ----- Detail rows -----
        const wantDetails = options.details !== false && (options.details || def.showDetails !== false) && !threshold;
        if (wantDetails) {
            const detail = new Builder(ctx, objects, root, def, options);
            const dashAgain = detail.filters(dashboardFilterList(detail, options.dashboard, []));
            const detailGroups = [...rowSpecs, ...colSpecs].map((spec) => buildGroup(detail, spec));
            const drill = [];
            if (options.drill) {
                (options.drill.rows ?? []).slice(0, R).forEach((key, i) => drill.push(drillCondition(detail, detailGroups[i], key)));
                (options.drill.cols ?? []).slice(0, C).forEach((key, i) => drill.push(drillCondition(detail, detailGroups[R + i], key)));
                const measure = def.measures.find((m) => m.id === options.drill.measure);
                const own = measure?.filters?.length ? detail.filters(measure.filters) : null;
                if (own)
                    drill.push(own);
            }
            const specs = (def.columns?.length ? def.columns : root.listColumns.map((field) => ({ field }))).slice(0, 40);
            const vals = specs.map((spec) => detail.ref(spec.field, true));
            const selects = ['t.id as _id'];
            vals.forEach((val, i) => {
                if (val.kind === 'record' && val.ref) {
                    const ref = objects.get(val.ref);
                    selects.push(`(${val.sql})::text as c${i}`, `(select ${nameExpr(ref.base, 'r')} from ${tableOf(ref.base)} r where r.id = ${val.sql} and r.agency_id = ${detail.p(ctx.agency.id)}) as n${i}`);
                }
                else if (val.kind === 'person')
                    selects.push(`(select u.name from "user" u where u.id = ${val.sql}) as c${i}`);
                else if (val.kind === 'json')
                    selects.push(`left((${val.sql})::text, 200) as c${i}`);
                else if (val.kind === 'time')
                    selects.push(`(${val.sql})::text as c${i}`);
                else
                    selects.push(`${val.sql} as c${i}`);
            });
            const order = (def.detailSort ?? []).slice(0, 3).map((s) => {
                const val = detail.ref(s.field);
                const dir = s.dir === 'desc' ? 'desc nulls last' : 'asc nulls last';
                return `${val.kind === 'person' ? `(select u.name from "user" u where u.id = ${val.sql})` : val.sql} ${dir}`;
            });
            order.push(root.base.defaultSort && root.fieldMap.has(root.base.defaultSort.field) ? `t."${root.base.defaultSort.field}" ${root.base.defaultSort.dir === 'asc' ? 'asc' : 'desc'} nulls last` : 't.created_at desc', 't.id asc');
            const paging = options.details || {};
            const pageSize = Math.min(Math.max(1, Math.trunc(paging.pageSize ?? 50)), 50_000);
            const page = Math.max(1, Math.trunc(paging.page ?? 1));
            const detailWhere = detail.where([...(dashAgain ? [dashAgain] : []), ...drill]);
            const from = `from ${tableOf(root.base)} t ${detail.joins.join(' ')} where ${detailWhere}`;
            const [rows, count] = await Promise.all([
                run(`select ${selects.join(', ')} ${from} order by ${order.join(', ')} limit ${pageSize} offset ${(page - 1) * pageSize}`, detail.params),
                run(`select count(*)::int as count ${from}`, detail.params),
            ]);
            const columns = specs.map((spec, i) => ({
                id: `c${i}`, field: spec.field, label: spec.label?.trim() || vals[i].label,
                type: vals[i].masked ? 'text' : vals[i].kind, format: vals[i].format, decimals: vals[i].decimals,
            }));
            const option = (list, value) => picklists.get(list ?? '')?.find((o) => o.value === value)?.label ?? (value === null || value === undefined ? null : String(value));
            const detailRows = rows.map((row) => {
                const links = {};
                const values = vals.map((val, i) => {
                    const value = row[`c${i}`];
                    if (value === null || value === undefined)
                        return null;
                    if (val.kind === 'record') {
                        links[`c${i}`] = { object: val.ref, id: String(value) };
                        return row[`n${i}`] ?? 'Untitled';
                    }
                    if (val.kind === 'choice')
                        return option(val.picklist, value);
                    if (val.kind === 'array')
                        return value.map((v) => (val.picklist ? option(val.picklist, v) : v)).join(', ');
                    if (value instanceof Date)
                        return value.toISOString();
                    if (typeof value === 'number' || typeof value === 'boolean')
                        return value;
                    return String(value);
                });
                return { id: String(row._id), values, links };
            });
            result.details = { columns, rows: detailRows, total: count[0]?.count ?? 0, page, pageSize };
            if (result.recordCount === null)
                result.recordCount = result.details.total;
        }
    }
    catch (error) {
        pgFriendly(error);
    }
    return result;
}
async function assemble(ctx, result, def, groups, raw, measures, formulas, picklists, R, C) {
    const N = groups.length;
    const cells = new Map();
    const cellKey = (rk, ck) => `${rk.length}|${keyOf(rk)}|${ck.length}|${keyOf(ck)}`;
    for (const row of raw) {
        const lvl = Number(row._lvl ?? 0);
        const included = (i) => ((lvl >> (N - 1 - i)) & 1) === 0;
        let rl = 0;
        while (rl < R && included(rl))
            rl += 1;
        let cl = 0;
        while (cl < C && included(R + cl))
            cl += 1;
        const rk = Array.from({ length: rl }, (_, i) => (row[`g${i}`] === null || row[`g${i}`] === undefined ? null : String(row[`g${i}`])));
        const ck = Array.from({ length: cl }, (_, i) => (row[`g${R + i}`] === null || row[`g${R + i}`] === undefined ? null : String(row[`g${R + i}`])));
        const v = measures.map((_, i) => { const value = row[`m${i}`]; return value === null || value === undefined ? null : typeof value === 'number' ? value : String(value); });
        cells.set(cellKey(rk, ck), { rk, ck, rl, cl, n: Number(row._n ?? 0), v });
    }
    // Summary formulas and "percent of" views are worked out per cell from the other measures.
    const grand = cells.get(cellKey([], []));
    const index = new Map(measures.map((m, i) => [m.id, i]));
    for (const cell of cells.values()) {
        measures.forEach((measure, i) => {
            const tree = formulas.get(measure.id);
            if (!tree)
                return;
            const value = evaluate(tree, {
                get: (name) => cell.v[index.get(name)],
                total: (name) => (grand?.v[index.get(name)] ?? null),
            });
            cell.v[i] = typeof value === 'number' ? (Number.isFinite(value) ? value : null) : typeof value === 'boolean' ? (value ? 1 : 0) : value;
        });
    }
    const shares = measures.map((m) => m.show ?? 'value');
    if (shares.some((s) => s !== 'value')) {
        const snapshot = new Map([...cells.entries()].map(([k, cell]) => [k, [...cell.v]]));
        for (const cell of cells.values()) {
            shares.forEach((show, i) => {
                if (show === 'value')
                    return;
                const baseKey = show === 'pct_total' ? cellKey([], []) : show === 'pct_row' ? cellKey(cell.rk, []) : cellKey([], cell.ck);
                const base = snapshot.get(baseKey)?.[i];
                const value = cell.v[i];
                cell.v[i] = typeof value === 'number' && typeof base === 'number' && base !== 0 ? (value / base) * 100 : null;
            });
        }
        shares.forEach((show, i) => { if (show !== 'value')
            result.measures[i] = { ...result.measures[i], format: 'percent', decimals: 1 }; });
    }
    // Names for group values.
    const names = groups.map(() => new Map());
    await Promise.all(groups.map(async (group, gi) => {
        const values = new Set();
        for (const cell of cells.values()) {
            const key = gi < R ? cell.rk[gi] : cell.ck[gi - R];
            if (key !== null && key !== undefined)
                values.add(key);
        }
        const map = names[gi];
        if (!values.size)
            return;
        if (group.val.kind === 'person') {
            for (const u of await query(`select id, name from "user" where id = any($1::text[])`, [[...values]]))
                map.set(u.id, u.name);
        }
        else if (group.val.kind === 'record' && group.val.ref) {
            const ref = (await loadObjects(ctx.agency.id)).get(group.val.ref);
            if (ref)
                for (const r of await query(`select r.id, ${nameExpr(ref.base, 'r')} as name from ${tableOf(ref.base)} r where r.agency_id = $1 and r.id = any($2::uuid[])`, [ctx.agency.id, [...values].filter(isUuid)]))
                    map.set(r.id, r.name ?? 'Untitled');
        }
        else if (group.val.picklist) {
            for (const option of picklists.get(group.val.picklist) ?? [])
                map.set(option.value, option.label);
        }
        else if (group.meta.kind === 'date') {
            for (const value of values)
                map.set(value, bucketLabel(value, group.meta.grain ?? 'month', result.fiscalStart));
        }
        else if (group.meta.kind === 'yesno') {
            map.set('true', 'Yes');
            map.set('false', 'No');
        }
    }));
    const labelOf = (gi, key) => (key === null ? 'Not set' : names[gi].get(key) ?? key);
    const orderOf = groups.map((group) => {
        const list = group.val.order ?? (group.val.picklist ? (picklists.get(group.val.picklist) ?? []).map((o) => (group.val.order ? o.label : o.value)) : null);
        return list ? new Map(list.map((value, i) => [value, i])) : null;
    });
    const compareKeys = (gi) => (a, b) => {
        if (a === b)
            return 0;
        if (a === null)
            return 1;
        if (b === null)
            return -1;
        const order = orderOf[gi];
        if (order)
            return (order.get(a) ?? 9999) - (order.get(b) ?? 9999) || labelOf(gi, a).localeCompare(labelOf(gi, b));
        if (groups[gi].meta.kind === 'date')
            return a < b ? -1 : 1;
        if (groups[gi].meta.kind === 'number')
            return Number(a) - Number(b);
        return labelOf(gi, a).localeCompare(labelOf(gi, b), 'en', { numeric: true, sensitivity: 'base' });
    };
    // Children of each group prefix, for rows and for columns.
    const children = (side) => {
        const map = new Map();
        for (const cell of cells.values()) {
            const keys = side === 'r' ? cell.rk : cell.ck;
            if ((side === 'r' ? cell.cl : cell.rl) !== 0 || !keys.length)
                continue;
            const parent = keyOf(keys.slice(0, -1));
            const bucket = `${keys.length - 1}|${parent}`;
            if (!map.has(bucket))
                map.set(bucket, new Set());
            map.get(bucket).add(keys[keys.length - 1]);
        }
        return map;
    };
    const rowChildren = children('r');
    const colChildren = children('c');
    // Columns.
    const columns = [];
    const emitCols = (prefix) => {
        const level = prefix.length;
        const kids = [...(colChildren.get(`${level}|${keyOf(prefix)}`) ?? [])].sort(compareKeys(R + level));
        for (const key of kids) {
            const keys = [...prefix, key];
            if (keys.length < C) {
                emitCols(keys);
                if (def.showSubtotals !== false)
                    columns.push({ id: `c:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(R + i, k)), level: keys.length, total: true });
            }
            else
                columns.push({ id: `c:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(R + i, k)), level: keys.length, total: false });
        }
    };
    if (C > 0)
        emitCols([]);
    if (C === 0 || def.showTotals !== false)
        columns.push({ id: 'total', keys: [], labels: C > 0 ? ['Total'] : [], level: 0, total: true });
    if (columns.length > 200) {
        result.warnings.push('This report has more than 200 columns. Only the first 200 are shown; group columns by a field with fewer values.');
        columns.splice(200, columns.length - 201);
    }
    // Rows.
    const sortMeasure = def.sort && def.sort.by !== 'label' ? measures.findIndex((m) => m.id === def.sort.by) : -1;
    const direction = def.sort?.dir === 'desc' ? -1 : 1;
    const cellsFor = (rk) => {
        const out = {};
        for (const column of columns) {
            const cell = cells.get(cellKey(rk, column.keys));
            if (cell)
                out[column.id] = { v: cell.v, n: cell.n };
        }
        return out;
    };
    const rows = [];
    const emitRows = (prefix) => {
        const level = prefix.length;
        let kids = [...(rowChildren.get(`${level}|${keyOf(prefix)}`) ?? [])];
        if (sortMeasure >= 0) {
            const value = (key) => { const v = cells.get(cellKey([...prefix, key], []))?.v[sortMeasure]; return typeof v === 'number' ? v : null; };
            kids.sort((a, b) => {
                const [va, vb] = [value(a), value(b)];
                if (va === vb)
                    return compareKeys(level)(a, b);
                if (va === null)
                    return 1;
                if (vb === null)
                    return -1;
                return (va - vb) * direction;
            });
        }
        else {
            kids.sort(compareKeys(level));
            if (direction === -1)
                kids.reverse();
        }
        if (level === 0) {
            result.groupCount = kids.length;
            const limit = Math.trunc(Number(def.limit ?? 0));
            if (limit > 0 && kids.length > limit)
                kids = kids.slice(0, limit);
        }
        for (const key of kids) {
            const keys = [...prefix, key];
            const leaf = keys.length === R;
            rows.push({ id: `r:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(i, k)), level: keys.length, leaf, total: false, cells: cellsFor(keys) });
            if (!leaf)
                emitRows(keys);
            if (rows.length > 5000)
                return;
        }
    };
    if (R > 0)
        emitRows([]);
    if (rows.length > 5000)
        result.warnings.push('Only the first 5,000 groups are shown. Add a filter or group by fewer fields.');
    rows.push({ id: 'total', keys: [], labels: [R > 0 ? 'Total' : 'All records'], level: 0, leaf: R === 0, total: true, cells: cellsFor([]) });
    result.columns = columns;
    result.rows = rows;
    result.recordCount = grand?.n ?? 0;
}
/** Hides small cells (and one more beside each, so totals do not give them away). */
function applySuppression(result, threshold, R, C) {
    const leafColumns = result.columns.filter((c) => (C === 0 ? true : !c.total));
    const hide = (cell) => { if (cell) {
        cell.v = cell.v.map(() => null);
        cell.n = null;
        cell.s = true;
    } };
    for (let level = 1; level <= R; level += 1) {
        const families = new Map();
        for (const row of result.rows) {
            if (row.total || row.level !== level)
                continue;
            const parent = keyOf(row.keys.slice(0, -1));
            if (!families.has(parent))
                families.set(parent, []);
            families.get(parent).push(row);
        }
        for (const family of families.values()) {
            const counts = family.map((row) => leafColumns.map((column) => row.cells[column.id]?.n ?? null));
            const mask = suppressGrid(counts, threshold);
            family.forEach((row, r) => leafColumns.forEach((column, c) => { if (mask[r][c])
                hide(row.cells[column.id]); }));
        }
    }
    // Subtotal and total cells are hidden when they are small themselves.
    for (const row of result.rows) {
        for (const column of result.columns) {
            const cell = row.cells[column.id];
            if (cell && !cell.s && isSmall(cell.n, threshold))
                hide(cell);
        }
    }
    // The total row follows the same "one more" rule across its columns.
    if (C > 0) {
        const total = result.rows.find((r) => r.total);
        if (total) {
            const mask = suppressGrid([leafColumns.map((column) => total.cells[column.id]?.n ?? null)], threshold);
            leafColumns.forEach((column, c) => { if (mask[0][c])
                hide(total.cells[column.id]); });
        }
    }
    result.details = null;
}
