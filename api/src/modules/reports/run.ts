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
import { titlesHiddenSql } from '../../platform/change-gate.js';
import { groupCodes } from '../billing/reference.js';
import { reachOf } from '../../platform/staff-roles.js';
import { query, timeLimit, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { tableOf } from '../../platform/ddl.js';
import { agingRanges } from '../billing/figure-rules.js';
import { getSettings } from './store.js';
import { rowsOf } from './visits.js';
import { matchKey } from '../../db/tags.js';
import { mayBeNumber, sealedFilter } from '../../platform/sealed-fields.js';
import { columnExpr as fieldSql } from '../../platform/fields.js';
import { accessSql, readsStaffPrivate, seesField, GROUP_FIELD, listRecords, nameExpr, relativeRange, restrictedSql, visibleNames, type ResolvedObject, programColumn } from '../../platform/engine.js';
import type { FieldDef, ObjectDef, PicklistOption } from '../../platform/types.js';
import { joinBlocks } from './joined.js';
import { loadObjects, mayRead, reportPicklists } from './sources.js';
import { compileSql, evaluate, formulaRefs, parseFormula, type Node, type Scalar, type ValueType } from './formula.js';
import { bucketEnd, bucketLabel, bucketSql, fiscalStartMonth, GRAINS, namedRange, todayIn, type Grain } from './period.js';
import { isSmall, protect, type Reason, type SumLine } from './suppress.js';
import type {
  BucketSpec, RelatedSpec, ColumnSpec, DashboardDimension, DashboardFilters, DetailColumn, DetailRow, FieldRef, GridCell, GridColumn, GridRow, GroupMeta, GroupSpec, MeasureMeta, MeasureSpec, ReportDefinition, ReportFilter, ReportResult, ValueFormat,
} from './types.js';

type Kind = 'text' | 'number' | 'date' | 'datetime' | 'boolean' | 'array' | 'record' | 'person' | 'choice' | 'time' | 'json' | 'bucket';

interface Val {
  sql: string;
  kind: Kind;
  label: string;
  field?: FieldDef;
  /** Record type a "record" value points to. */
  ref?: string;
  picklist?: string;
  format?: ValueFormat;
  decimals?: number;
  masked?: boolean;
  /** Stored encrypted: found by the whole number only, through this column with its key. It sorts, groups and totals nothing. */
  sealed?: { field: FieldDef; match: string };
  /** For buckets: the labels in the order they were defined. */
  order?: string[];
  /** The field is gone or closed to this person. */
  broken?: boolean;
}

export interface RunOptions {
  /** Member ids of each member group the report filters by, filled in when it runs. */
  groups?: Map<string, string[]>;
  extraFilters?: ReportFilter[];
  dashboard?: DashboardFilters | null;
  /** Detail rows to return: a page, or false for none. */
  details?: { page?: number; pageSize?: number } | false;
  /** Leave out numbers derived from fewer people than this (suppress.ts), for readers who may not see the people. */
  suppress?: number | null;
  /** Released copies of the same kind of numbers: what one less the other would show is left out as well. */
  earlier?: ReportResult[];
  /** Leave out zeros too, when the Privacy Officer asked for it. */
  hideZeros?: boolean;
  fiscalStart?: number;
  /** Keep only the records behind one cell: the group values of its row and column. */
  drill?: { rows?: Array<string | null>; cols?: Array<string | null>; measure?: string } | null;
  /** Work done by the system itself (scheduled jobs run as the schedule's owner instead, so this is rarely set). */
  system?: boolean;
  /** How long the database may take. Background and scheduled runs get longer. */
  seconds?: number;
  /** Leave the summary out (detail-only runs such as drill-down). */
  skipSummary?: boolean;
  /** Only the records that show these words in one of their columns. The figures stay as they are. */
  search?: string;
}

const SYSTEM_FIELDS: Record<string, FieldDef> = {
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
const keyOf = (keys: Array<string | null>) => keys.map((k) => k ?? NULL_KEY).join(SEP);
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_GROUP_ROWS = 20_000;

/** Modules that add record types later; used to say which module a ready-made report is waiting for. */
export const MODULE_OF: Record<string, string> = {
  assessment: 'Assessments', care_plan: 'Care plans', consent: 'Consents and documents', document: 'Documents', calendar_event: 'Calendar',
  message: 'Messages', incident: 'Compliance', form_response: 'Forms', goal: 'Care plans', staff_credential: 'Staff',
};

function kindOf(field: FieldDef): Kind {
  switch (field.type) {
    case 'number': case 'currency': case 'percent': return 'number';
    case 'date': return 'date';
    case 'datetime': return 'datetime';
    case 'boolean': return 'boolean';
    case 'multipicklist': case 'tags': return 'array';
    case 'lookup': return 'record';
    case 'user': return 'person';
    case 'picklist': return 'choice';
    case 'time': return 'time';
    case 'json': return 'json';
    default: return 'text';
  }
}

function columnExpr(field: FieldDef, alias: string): string {
  if (!KEY.test(field.key)) throw badRequest('Unknown field.');
  return fieldSql(field, alias);
}

async function groupsIn(ctx: Ctx, filters: ReportFilter[]): Promise<Map<string, string[]>> {
  const ids = new Set(filters.filter((f) => f.field.split('.').at(-1) === GROUP_FIELD).flatMap((f) => [f.value].flat().map(String))); const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, (await listRecords(ctx, 'member', { filters: [{ field: GROUP_FIELD, op: 'in', value: [id] }], pageSize: 10_000 })).records.map((r) => r.id));
  return out;
}

class Builder {
  params: unknown[] = [];
  joins: string[] = [];
  /** The name of the report's own table in the SQL. A total of related records is a query inside the query, with a name of its own. */
  readonly alias: string;
  private aliases = new Map<string, string>();
  private calcCache = new Map<string, Val>();
  private calcStack: string[] = [];
  readonly today: string;
  readonly nowIso: string;
  readonly fiscalStart: number;

  constructor(readonly ctx: Ctx, readonly objects: Map<string, ResolvedObject>, readonly root: ResolvedObject, readonly def: ReportDefinition, readonly options: RunOptions, inside?: { params: unknown[]; alias: string }) {
    this.alias = inside?.alias ?? 't';
    if (inside) this.params = inside.params;
    const at = now();
    this.today = todayIn(ctx.agency.timezone, at);
    this.nowIso = at.toISOString();
    this.fiscalStart = fiscalStartMonth(options.fiscalStart);
  }

  p = (value: unknown): string => {
    this.params.push(value);
    return `$${this.params.length}`;
  };

  /** The same rules lists use, for any table alias: restricted rows and the record type's own rule, then record access. */
  accessSql(alias: string, def: ObjectDef): string | null {
    if (this.options.system) return null;
    const rule = restrictedSql(this.ctx, def, this);
    // The record type writes its rule for the alias "t"; a linked table asks it about its own row.
    const own = rule && alias !== 't' ? `exists (select 1 from ${tableOf(def)} t where t.id = ${alias}.id and ${rule})` : rule;
    const parts = [own, accessSql(this.ctx, this, def, alias)].filter((x): x is string => Boolean(x));
    return parts.length ? parts.join(' and ') : null;
  }

  /** A program beside a member counts as empty for whoever may not read its name. */
  private column(object: ResolvedObject, field: FieldDef, alias: string): string {
    if (this.options.system) return columnExpr(field, alias);
    // The audit trail keeps the name a record had that day: where the record hides it from this person now, the entry says it no more.
    const kept = object.key === 'audit_entry' && ['record_label', 'summary', 'reason'].includes(field.key) ? titlesHiddenSql(this.ctx, `${alias}.record_type`, `${alias}.record_id`) : null; const column = programColumn(this.ctx, object, field, alias);
    return kept ? `(case when not ${kept} then ${column} end)` : column;
  }

  private join(path: string, from: string, source: ResolvedObject, field: FieldDef, target: ResolvedObject): string {
    const existing = this.aliases.get(path);
    if (existing) return existing;
    if (!this.options.system && !mayRead(this.ctx, target.key)) throw forbidden(`Your role cannot see ${target.plural.toLowerCase()}, which this report reads.`);
    const alias = `${this.alias === 't' ? '' : this.alias}j${this.aliases.size + 1}`;
    this.aliases.set(path, alias);
    const on = [`${alias}.id = ${this.column(source, field, from)}`, `${alias}.agency_id = ${this.p(this.ctx.agency.id)}`, `${alias}.deleted_at is null`];
    const access = this.accessSql(alias, target.base);
    if (access) on.push(access);
    this.joins.push(`left join ${tableOf(target.base)} ${alias} on ${on.join(' and ')}`);
    return alias;
  }

  private fieldOf(object: ResolvedObject, key: string): FieldDef {
    const field = object.fieldMap.get(key) ?? SYSTEM_FIELDS[key];
    if (!field || !KEY.test(key)) throw badRequest(`"${key.slice(0, 60)}" is not a field of ${object.label}.`);
    return field;
  }

  /** A field by its path, joining linked record types as needed (two links deep at most). */
  path(path: string, allowMasked = false): Val {
    const parts = path.split('.');
    if (parts.length > 3) throw badRequest('A report can follow links two levels deep at most.');
    let object = this.root;
    let alias = this.alias;
    const labels: string[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      const key = parts[i]!;
      const field = this.fieldOf(object, key);
      const last = i === parts.length - 1;
      if (!last) {
        if (field.type === 'user') {
          const next = parts[i + 1];
          if (i + 1 !== parts.length - 1 || (next !== 'name' && next !== 'team')) throw badRequest(`After "${field.label}" you can use its name or team.`);
          const col = columnExpr(field, alias);
          const sql = next === 'name'
            ? `(select u.name from "user" u where u.id = ${col})`
            : `(select tm.name from membership mm join team tm on tm.id = mm.team_id where mm.agency_id = ${this.p(this.ctx.agency.id)} and mm.user_id = ${col} limit 1)`;
          return { sql, kind: 'text', label: [...labels, field.label, next === 'name' ? 'Name' : 'Team'].join(' › ') };
        }
        if (field.type !== 'lookup' || !field.ref) throw badRequest(`"${field.label}" does not link to another record, so nothing can follow it.`);
        const target = this.objects.get(field.ref);
        if (!target) throw badRequest(`"${field.label}" links to a record type that is not available.`);
        alias = this.join(parts.slice(0, i + 1).join('.'), alias, object, field, target);
        object = target;
        labels.push(field.label);
        continue;
      }
      const label = [...labels, field.label].join(' › ');
      const kind = key === 'id' ? 'text' : kindOf(field);
      if ((field.sensitive || field.seenWith) && !this.options.system && !seesField(this.ctx, field)) {
        if (!allowMasked) throw Object.assign(forbidden(`"${field.label}" holds sensitive information your role cannot use in a report.`), { closedField: Boolean(field.seenWith) });
        return { sql: `(case when ${columnExpr(field, alias)} is null then null else '•••••' end)`, kind: 'text', label, masked: true };
      }
      if (field.wholeFile && !this.options.system && this.ctx.role.record_access !== 'all') throw forbidden(`"${field.label}" names several members. Your role cannot use it in a report.`);
      if (field.privateOf && !this.options.system && !readsStaffPrivate(this.ctx)) throw forbidden(`"${field.label}" is private to each staff member. Your role cannot use it in a report.`);
      if (field.restrictedBy && !this.options.system && !this.ctx.can('phi.sensitive')) return { sql: `(case when upper(${columnExpr(field, alias)}) = any(${alias}.${field.restrictedBy}) then '•••••' else ${columnExpr(field, alias)} end)`, kind: 'text', label };
      return {
        sql: key === 'id' ? `${alias}.id::text` : this.column(object, field, alias), kind, label, field, ...(field.sealed ? { sealed: { field, match: `${alias}."${field.key}__match"` } } : {}), ref: field.ref, picklist: field.picklist,
        format: field.type === 'currency' ? 'currency' : field.type === 'percent' ? 'percent' : kind === 'number' ? 'number' : undefined,
      };
    }
    throw badRequest('Choose a field.');
  }

  private calc(id: string): Val {
    const cached = this.calcCache.get(id);
    if (cached) return cached;
    const spec = this.def.calcs.find((c) => c.id === id);
    if (!spec) throw badRequest('This report uses a calculated column that no longer exists.');
    if (this.calcStack.includes(id)) throw badRequest(`The calculated column "${spec.label}" refers to itself.`);
    if (this.calcStack.length > 4) throw badRequest('Calculated columns are nested too deeply.');
    this.calcStack.push(id);
    try {
      const part = compileSql(parseFormula(spec.formula), {
        param: this.p,
        timezone: this.ctx.agency.timezone,
        today: this.today,
        now: this.nowIso,
        resolve: (name) => {
          const other = this.def.calcs.find((c) => c.id === name || c.id === name.replace(/^calc:/, ''));
          const val = other ? this.calc(other.id) : name.startsWith('rel:') ? this.relatedValue(name.slice(4)) : this.path(name);
          return { sql: val.sql, type: this.valueType(val) };
        },
      });
      const kind: Kind = part.type === 'unknown' ? 'text' : part.type;
      const val: Val = { sql: part.sql, kind, label: spec.label, format: spec.format ?? (kind === 'number' ? 'number' : undefined), decimals: spec.decimals };
      this.calcCache.set(id, val);
      return val;
    } finally {
      this.calcStack.pop();
    }
  }

  private valueType(val: Val): ValueType {
    switch (val.kind) {
      case 'number': return 'number';
      case 'date': return 'date';
      case 'datetime': return 'datetime';
      case 'boolean': return 'boolean';
      case 'text': case 'choice': case 'bucket': return 'text';
      default: return 'unknown';
    }
  }

  private bucket(id: string): Val {
    const spec = this.def.buckets.find((b) => b.id === id);
    if (!spec) throw badRequest('This report uses a set of ranges that no longer exists.');
    if (spec.source.startsWith('bucket:')) throw badRequest('Ranges cannot be built on other ranges.');
    const source = this.ref(spec.source);
    const other = spec.other?.trim() || 'Other';
    const whens = spec.ranges.map((range) => {
      const label = this.p(String(range.label ?? '').slice(0, 80));
      if (range.values?.length) return `when (${source.sql})::text = any(${this.p(range.values.map(String))}::text[]) then ${label}`;
      if (source.kind !== 'number') throw badRequest(`"${spec.label}" uses number ranges, but "${source.label}" is not a number.`);
      const tests: string[] = [];
      if (range.from !== undefined && range.from !== null) tests.push(`${source.sql} >= ${this.p(Number(range.from))}::numeric`);
      if (range.to !== undefined && range.to !== null) tests.push(`${source.sql} < ${this.p(Number(range.to))}::numeric`);
      return `when ${tests.length ? tests.join(' and ') : 'true'} then ${label}`;
    });
    return {
      sql: `(case when (${source.sql}) is null then null ${whens.join(' ')} else ${this.p(other)} end)`,
      kind: 'bucket', label: spec.label, order: [...spec.ranges.map((r) => String(r.label)), other],
    };
  }

  private relatedCount = 0;
  private relatedSpec(id: string): RelatedSpec {
    const spec = this.def.related?.find((r) => r.id === id);
    if (!spec) throw badRequest('This report uses a related record count that no longer exists.');
    return spec;
  }

  /** The query over the related records of one row: "notes of this episode in the last 30 days". Same access rules as everywhere. */
  private relatedQuery(spec: RelatedSpec, field?: FieldRef): { from: string; value: Val | null } {
    const target = this.objects.get(spec.object);
    if (!target) throw badRequest(`“${spec.label}” uses records that aren’t available.`);
    if (!this.options.system && !mayRead(this.ctx, target.key)) throw forbidden(`Your role cannot see ${target.plural.toLowerCase()}, which this report reads.`);
    if (this.alias !== 't') throw badRequest('Related records cannot be nested.');
    this.relatedCount += 1;
    const child = new Builder(this.ctx, this.objects, target, { ...this.def, object: spec.object, filters: spec.filters ?? [], match: spec.match, logic: undefined, calcs: [], buckets: [], related: [] }, { ...this.options, extraFilters: undefined, dashboard: null, drill: null }, { params: this.params, alias: `r${this.relatedCount}` });
    const link = child.path(spec.via); const own = spec.from && spec.from !== 'id' ? this.path(spec.from) : null;
    if (link.kind !== 'record' || (own ? own.kind !== 'record' || own.ref !== link.ref : link.ref !== this.root.key)) throw badRequest(`"${spec.label}" is not linked to ${this.root.plural.toLowerCase()} by that field.`);
    const value = field ? child.path(field) : null;
    const where = child.where([`${link.sql} = ${own ? own.sql : 't.id'}`]);
    return { value, from: `from ${tableOf(target.base)} ${child.alias} ${child.joins.join(' ')} where ${where}` };
  }

  /** A count, total or first and last value over related records, as one value of the row. */
  private relatedValue(id: string): Val {
    const spec = this.relatedSpec(id);
    if (spec.fn === 'count') return { sql: `(select count(*) ${this.relatedQuery(spec).from})::numeric`, kind: 'number', label: spec.label, format: 'number', decimals: 0 };
    if (!spec.field) throw badRequest(`Choose the field of "${spec.label}".`);
    const { from, value } = this.relatedQuery(spec, spec.field); const of = value!;
    if (spec.fn === 'count_distinct') return { sql: `(select count(distinct (${of.sql})::text) ${from})::numeric`, kind: 'number', label: spec.label, format: 'number', decimals: 0 };
    if (spec.fn === 'min' || spec.fn === 'max') {
      if (!['number', 'date', 'datetime'].includes(of.kind)) throw badRequest(`"${of.label}" is not a number or a date.`);
      return { sql: `(select ${spec.fn}(${of.sql}) ${from})`, kind: of.kind, label: spec.label, format: of.format };
    }
    if (of.kind !== 'number') throw badRequest(`"${of.label}" is not a number.`);
    return { sql: `(select ${spec.fn}(${of.sql}) ${from})`, kind: 'number', label: spec.label, format: of.format ?? 'number', decimals: spec.fn === 'avg' ? 1 : undefined };
  }

  /** Any way a report names a value: a field path, a calculated column, a set of ranges or a value of related records. */
  ref(ref: FieldRef, allowMasked = false): Val {
    if (typeof ref !== 'string' || !ref) throw badRequest('Choose a field.');
    if (ref.startsWith('calc:')) return this.calc(ref.slice(5));
    if (ref.startsWith('bucket:')) return this.bucket(ref.slice(7));
    if (ref.startsWith('rel:')) return this.relatedValue(ref.slice(4));
    return this.path(ref, allowMasked);
  }

  dateSql(val: Val): string {
    return val.kind === 'datetime' ? `((${val.sql}) at time zone ${this.p(this.ctx.agency.timezone)})::date` : val.sql;
  }

  /** Members of the groups a report filters by, found before the report is written (see groupsIn). */
  private groupFilter(filter: ReportFilter): string {
    const path = filter.field.split('.').slice(0, -1); let object = this.root.base.key;
    for (const key of path) object = this.objects.get(object)?.fieldMap.get(key)?.ref ?? '';
    const to = object === 'member' ? path.join('.') : [...path, 'member_id'].join('.');
    const col = to ? this.ref(to).sql : `${this.alias}."id"`; const ids = [filter.value].flat().flatMap((id) => this.options.groups?.get(String(id)) ?? []);
    return filter.op === 'not_in' ? `(${col} is null or not (${col} = any(${this.p(ids)}::uuid[])))` : `${col} = any(${this.p(ids)}::uuid[])`;
  }

  filter(filter: ReportFilter): string {
    if (filter.field.split('.').at(-1) === GROUP_FIELD) return this.groupFilter(filter);
    if (filter.op === 'with' || filter.op === 'without') {
      if (!filter.field.startsWith('rel:')) throw badRequest('Choose related records for this filter.');
      return `${filter.op === 'with' ? '' : 'not '}exists (select 1 ${this.relatedQuery(this.relatedSpec(filter.field.slice(4))).from})`;
    }
    const val = this.ref(filter.field);
    const col = val.sql; if (val.sealed) return sealedFilter(val.sealed.field, this.ctx.agency.id, filter, col, val.sealed.match, (v) => this.p(v));
    const isArray = val.kind === 'array';
    const isText = ['text', 'choice', 'person', 'bucket'].includes(val.kind);
    const isDate = val.kind === 'date' || val.kind === 'datetime';
    const target = isDate ? this.dateSql(val) : col;
    let value = filter.value;
    if (val.kind === 'person' && value === 'me') value = this.ctx.user.id;
    if (val.kind === 'person' && Array.isArray(value)) value = value.map((v) => (v === 'me' ? this.ctx.user.id : v));
    const { p } = this;
    switch (filter.op) {
      case 'is_empty': return isArray ? `(${col} is null or cardinality(${col}) = 0)` : isText ? `(${col} is null or ${col} = '')` : `${col} is null`;
      case 'is_not_empty': return isArray ? `cardinality(${col}) > 0` : isText ? `(${col} is not null and ${col} <> '')` : `${col} is not null`;
      case 'relative': {
        if (!isDate) throw badRequest(`"${val.label}" is not a date.`);
        const [from, to] = namedRange(String(value), this.today, this.fiscalStart) ?? relativeRange(String(value), this.ctx.agency.timezone);
        const parts = [];
        if (from) parts.push(`${target} >= ${p(from)}::date`);
        if (to) parts.push(`${target} <= ${p(to)}::date`);
        return parts.length ? `(${parts.join(' and ')})` : 'true';
      }
      case 'between': {
        const [from, to] = Array.isArray(value) ? value : [];
        const cast = isDate ? '::date' : val.kind === 'number' ? '::numeric' : '';
        const parts = [];
        if (from !== undefined && from !== null && from !== '') parts.push(`${target} >= ${p(from)}${cast}`);
        if (to !== undefined && to !== null && to !== '') parts.push(`${target} <= ${p(to)}${cast}`);
        return parts.length ? `(${parts.join(' and ')})` : 'true';
      }
      case 'in_team': {
        if (isArray) return `${col} && array(select user_id from membership where agency_id = ${p(this.ctx.agency.id)} and team_id = ${p(String(value))}::uuid)`;
        if (val.kind !== 'person') throw badRequest(`"${val.label}" is not a person.`);
        return `${col} in (select user_id from membership where agency_id = ${p(this.ctx.agency.id)} and team_id = ${p(String(value))}::uuid)`;
      }
      case 'in': case 'not_in': {
        const list = (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null && v !== '');
        if (!list.length) return 'true';
        if (isArray) { const named = list.map((v) => (v === 'me' ? this.ctx.user.id : String(v))); return filter.op === 'in' ? `${col} && ${p(named)}::text[]` : `not (coalesce(${col}, '{}') && ${p(named)}::text[])`; }
        if (val.kind === 'record') {
          const ids = list.filter(isUuid);
          if (!ids.length) return filter.op === 'in' ? 'false' : 'true';
          return filter.op === 'in' ? `${col} = any(${p(ids)}::uuid[])` : `(${col} is null or not (${col} = any(${p(ids)}::uuid[])))`;
        }
        const cast = val.kind === 'boolean' ? '::boolean[]' : val.kind === 'number' ? '::numeric[]' : '::text[]';
        const left = val.kind === 'boolean' || val.kind === 'number' ? col : `(${col})::text`;
        return filter.op === 'in' ? `${left} = any(${p(list)}${cast})` : `(${col} is null or not (${left} = any(${p(list)}${cast})))`;
      }
      case 'contains': return isArray ? `${p(String(value))} = any(${col})` : `(${col})::text ilike ${p(`%${escapeLike(String(value ?? ''))}%`)}`;
      case 'not_contains': return isArray ? `not (${p(String(value))} = any(coalesce(${col}, '{}')))` : `(${col} is null or (${col})::text not ilike ${p(`%${escapeLike(String(value ?? ''))}%`)})`;
      case 'starts_with': return `(${col})::text ilike ${p(`${escapeLike(String(value ?? ''))}%`)}`;
      case 'eq': case 'ne': {
        const empty = value === null || value === undefined || value === '';
        if (empty) return filter.op === 'eq' ? `${col} is null` : `${col} is not null`;
        if (isArray) return filter.op === 'eq' ? `${p(String(value))} = any(${col})` : `not (${p(String(value))} = any(coalesce(${col}, '{}')))`;
        const right = `${p(value)}${this.castFor(val)}`;
        return filter.op === 'eq' ? `${target} = ${right}` : `(${col} is null or ${target} <> ${right})`;
      }
      case 'gt': case 'gte': case 'lt': case 'lte': {
        if (value === null || value === undefined || value === '') return 'true';
        const op = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[filter.op];
        return `${target} ${op} ${p(value)}${this.castFor(val)}`;
      }
      default: throw badRequest('This report uses an unsupported filter.');
    }
  }

  private castFor(val: Val): string {
    switch (val.kind) {
      case 'number': return '::numeric';
      case 'date': case 'datetime': return '::date';
      case 'boolean': return '::boolean';
      case 'record': return '::uuid';
      default: return '::text';
    }
  }

  /** Filters joined by AND / OR, or by the report's own logic such as "1 AND (2 OR 3)". */
  filters(filters: ReportFilter[], match: 'and' | 'or' = 'and', logic?: string): string | null {
    if (!filters.length) return null;
    const parts = filters.map((f) => this.filter(f));
    if (logic?.trim()) return filterLogic(logic, parts);
    return `(${parts.join(match === 'or' ? ' or ' : ' and ')})`;
  }

  /** "My records" and "my team's records": what a person with that access would see, and work that names them (a visit they gave, a note they wrote). */
  private scopeSql(): string | null {
    const scope = this.options.dashboard?.scope ?? this.def.scope; if (!scope || scope === 'all' || this.options.system || this.options.suppress) return null;
    const team = scope === 'team' && this.ctx.membership.team_id; const reach = accessSql(this.ctx, this, this.root.base, 't', team ? 'team' : 'own')!;
    const who = PERSON_FIELDS.filter((k) => this.root.fieldMap.get(k)?.type === 'user' && !this.root.fieldMap.get(k)!.custom && !this.root.fieldMap.get(k)!.sql).map((k) => `t."${k}"`);
    const users = team ? `select user_id from membership where agency_id = ${this.p(this.ctx.agency.id)} and team_id = ${this.p(this.ctx.membership.team_id)}` : `select ${this.p(this.ctx.user.id)}::text`;
    return `(${[reach, ...who.map((c) => `${c} in (${users})`)].join(' or ')})`;
  }

  where(extra: string[] = []): string {
    const where = [`${this.alias}.agency_id = ${this.p(this.ctx.agency.id)}`, `${this.alias}.deleted_at is null`];
    const access = this.accessSql(this.alias, this.root.base);
    if (access) where.push(access);
    if (this.alias === 't') { const mine = this.scopeSql(); if (mine) where.push(mine); }
    const own = this.filters(this.def.filters ?? [], this.def.match, this.def.logic);
    if (own) where.push(own);
    const added = this.filters(this.options.extraFilters ?? []);
    if (added) where.push(added);
    where.push(...extra);
    return where.join(' and ');
  }
}

/**
 * Drops parameters the finished SQL does not mention and renumbers the rest. Building a query
 * registers parameters as it goes, and a part that ends up unused would otherwise leave Postgres
 * with a parameter whose type it cannot work out.
 */
export function compactParams(sql: string, params: unknown[]): { sql: string; params: unknown[] } {
  const order: number[] = [];
  const text = sql.replace(/\$(\d+)/g, (_, digits: string) => {
    const index = Number(digits);
    let position = order.indexOf(index);
    if (position < 0) { order.push(index); position = order.length - 1; }
    return `$${position + 1}`;
  });
  return { sql: text, params: order.map((index) => params[index - 1]) };
}
/**
 * One question of a report, read only and within its time. The grouped figures are sorted, never hashed: database servers before the minor versions of November 2025
 * can lose a subtotal of a hashed "grouping sets" query without an error.
 */
const ask = <T = Record<string, unknown>>(seconds: number, sql: string, params: unknown[], grouped = false) => {
  const compact = compactParams(sql, params);
  // The limit travels with each question (`timeLimit`): one set by hand inside the transaction would be replaced by the next question's own.
  return timeLimit(seconds, () => transaction(async (q) => {
    if (grouped) await q('set local enable_hashagg = off');
    return q<T>(compact.sql, compact.params);
  }));
};
/** How long a person waits before a report is offered in the background instead. */
export const PATIENCE_SECONDS = 25;

/** Turns "1 AND (2 OR NOT 3)" into SQL using the already-built filter conditions. */
export function filterLogic(logic: string, parts: string[]): string {
  const tokens = logic.toUpperCase().match(/\d+|AND|OR|NOT|\(|\)|\S+/g) ?? [];
  let depth = 0;
  const used = new Set<number>();
  const out: string[] = [];
  let expectOperand = true;
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const index = Number(token);
      if (!expectOperand || index < 1 || index > parts.length) throw badRequest(`Filter logic: there is no filter number ${token}.`);
      used.add(index);
      out.push(parts[index - 1]!);
      expectOperand = false;
    } else if (token === 'AND' || token === 'OR') {
      if (expectOperand) throw badRequest('Filter logic: "AND" or "OR" is in the wrong place.');
      out.push(token.toLowerCase());
      expectOperand = true;
    } else if (token === 'NOT') {
      if (!expectOperand) throw badRequest('Filter logic: "NOT" is in the wrong place.');
      out.push('not');
    } else if (token === '(') {
      if (!expectOperand) throw badRequest('Filter logic: a bracket is in the wrong place.');
      depth += 1;
      out.push('(');
    } else if (token === ')') {
      if (expectOperand || depth === 0) throw badRequest('Filter logic: a bracket is in the wrong place.');
      depth -= 1;
      out.push(')');
    } else {
      throw badRequest('Filter logic can only use filter numbers, AND, OR, NOT and brackets.');
    }
  }
  if (expectOperand || depth !== 0) throw badRequest('Filter logic is not complete.');
  if (used.size !== parts.length) throw badRequest('Filter logic must use every filter number.');
  return `(${out.join(' ')})`;
}

// ---------- Dashboard filters ----------

const DATE_FIELDS = ['service_date', 'attempted_at', 'received_at', 'referral_date', 'enrolled_on', 'start_date', 'due_date', 'posted_on', 'payment_date', 'run_at', 'close_date', 'requested_on'];
const PERSON_FIELDS = ['care_manager_id', 'staff_id', 'author_id', 'assignee_id', 'rendering_user_id', 'run_by'];

/** The field a dashboard filter applies to for a record type, or null when there is none. */
export function dashboardField(objects: Map<string, ResolvedObject>, root: ResolvedObject, def: ReportDefinition, dimension: DashboardDimension): string | null {
  const chosen = def.dashboardFields?.[dimension];
  if (chosen === 'none') return null;
  if (chosen) return chosen;
  const has = (object: ResolvedObject | undefined, key: string) => Boolean(object?.fieldMap.has(key));
  const via = ['episode_id', 'member_id', 'claim_id', 'referral_id'].filter((k) => root.fieldMap.get(k)?.type === 'lookup');
  const refField = (object: ResolvedObject | undefined, ref: string) => object?.fields.find((f) => f.type === 'lookup' && f.ref === ref && !f.custom)?.key;
  switch (dimension) {
    case 'date': {
      if (root.base.dateField && has(root, root.base.dateField)) return root.base.dateField;
      return DATE_FIELDS.find((k) => has(root, k)) ?? 'created_at';
    }
    case 'program': case 'payer': case 'site': {
      if (root.key === dimension) return 'id';
      const direct = refField(root, dimension);
      if (direct) return direct;
      for (const link of via) {
        const target = objects.get(root.fieldMap.get(link)!.ref!);
        const key = refField(target, dimension);
        if (key) return `${link}.${key}`;
      }
      return null;
    }
    case 'careManager': {
      const direct = PERSON_FIELDS.find((k) => root.fieldMap.get(k)?.type === 'user');
      if (direct) return direct;
      for (const link of via) {
        const target = objects.get(root.fieldMap.get(link)!.ref!);
        if (target?.fieldMap.get('care_manager_id')?.type === 'user') return `${link}.care_manager_id`;
      }
      return 'owner_id';
    }
  }
}

export function resolveDateRange(date: DashboardFilters['date'], today: string, fiscalStart: number): [string | null, string | null] | null {
  if (!date) return null;
  if (Array.isArray(date)) {
    const ok = (v: unknown) => v === null || v === undefined || v === '' || /^\d{4}-\d{2}-\d{2}$/.test(String(v));
    if (!ok(date[0]) || !ok(date[1])) throw badRequest('Enter dates as YYYY-MM-DD.');
    return [date[0] || null, date[1] || null];
  }
  const range = namedRange(date, today, fiscalStart);
  if (!range) throw badRequest('Unknown period.');
  return range;
}

function dashboardFilterList(builder: Builder, filters: DashboardFilters | null | undefined, notApplied: string[]): ReportFilter[] {
  if (!filters) return [];
  const out: ReportFilter[] = [];
  const add = (dimension: DashboardDimension, name: string, make: (field: string) => ReportFilter) => {
    const field = dashboardField(builder.objects, builder.root, builder.def, dimension);
    if (!field) { notApplied.push(name); return; }
    try {
      builder.ref(field);
      out.push(make(field));
    } catch {
      notApplied.push(name);
    }
  };
  const range = resolveDateRange(filters.date, builder.today, builder.fiscalStart);
  if (range && (range[0] || range[1])) add('date', 'date range', (field) => ({ field, op: 'between', value: range }));
  if (filters.program?.length) add('program', 'program', (field) => ({ field, op: 'in', value: filters.program }));
  if (filters.payer?.length) add('payer', 'payer', (field) => ({ field, op: 'in', value: filters.payer }));
  if (filters.site?.length) add('site', 'site', (field) => ({ field, op: 'in', value: filters.site }));
  if (filters.careManager?.length) add('careManager', 'care manager', (field) => ({ field, op: 'in', value: filters.careManager }));
  if (filters.team) {
    if (!isUuid(filters.team)) throw badRequest('Choose a team.');
    add('careManager', 'team', (field) => ({ field, op: 'in_team', value: filters.team }));
  }
  return out;
}

/** What the report asks its reader: their answer, or the usual one. A reader can ask only what the author offers. */
export function askedFilters(def: ReportDefinition, asks: ReportFilter[] | undefined): ReportFilter[] {
  const prompts = def.prompts ?? []; const stray = (asks ?? []).find((a) => !prompts.some((p) => p.field === a.field)); if (stray) throw badRequest('This report does not ask for one of these filters any more. Open it again.');
  const holds = (f: ReportFilter) => ['is_empty', 'is_not_empty'].includes(f.op) || (Array.isArray(f.value) ? f.value.some((v) => v !== null && v !== undefined && v !== '') : f.value !== undefined && f.value !== null && f.value !== '');
  return prompts.flatMap((p) => { const f = asks?.find((a) => a.field === p.field) ?? { field: p.field, op: p.op ?? 'in', value: p.value }; return holds(f) ? [{ field: f.field, op: f.op, value: f.value }] : []; });
}

/** Periods that a reader may choose. Filters such as "past" or "next 90 days" say what the report is about and stay. */
const OWN_PERIODS = new Set(['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'month_to_date', 'this_quarter', 'last_quarter', 'quarter_to_date', 'this_year', 'last_year', 'year_to_date', 'last_7_days', 'last_30_days', 'last_90_days', 'last_12_months']);
/** A report that comes with a period of its own ("last 30 days") takes the one the reader chooses instead: both together would show only the days they share. */
function withChosenPeriod(def: ReportDefinition, objects: Map<string, ResolvedObject>, root: ResolvedObject, date: DashboardFilters['date'], today: string, fiscalStart: number): ReportDefinition {
  const range = resolveDateRange(date, today, fiscalStart); if (!range || (!range[0] && !range[1])) return def;
  const field = dashboardField(objects, root, def, 'date'); if (!field) return def;
  return { ...def, filters: (def.filters ?? []).map((x) => (x.field === field && ((x.op === 'relative' && OWN_PERIODS.has(String(x.value))) || x.op === 'between') ? { field, op: 'between', value: range } : x)) };
}

// ---------- Running ----------

interface BuiltGroup { meta: GroupMeta; expr: string; val: Val; unnest: boolean }

function buildGroup(builder: Builder, spec: GroupSpec): BuiltGroup {
  const val = builder.ref(spec.field);
  const label = spec.label?.trim() || val.label;
  if (val.kind === 'json' || val.sealed) throw badRequest(`“${val.label}” cannot be used to group a report.`);
  if (val.kind === 'date' || val.kind === 'datetime') {
    const grain: Grain = GRAINS.includes(spec.grain as Grain) ? spec.grain! : 'month';
    return { meta: { field: spec.field, label, kind: 'date', grain }, expr: bucketSql(builder.dateSql(val), grain, builder.fiscalStart), val, unnest: false };
  }
  if (val.kind === 'array') {
    return {
      meta: { field: spec.field, label, kind: val.picklist ? 'choice' : 'text' },
      expr: `unnest(case when cardinality(coalesce(${val.sql}, '{}')) = 0 then array[null]::text[] else ${val.sql} end)`, val, unnest: true,
    };
  }
  const kind: GroupMeta['kind'] = val.kind === 'record' ? 'record' : val.kind === 'person' ? 'person' : val.kind === 'choice' ? 'choice' : val.kind === 'boolean' ? 'yesno' : val.kind === 'number' ? 'number' : val.kind === 'bucket' ? 'bucket' : 'text';
  return { meta: { field: spec.field, label, kind }, expr: `(${val.sql})::text`, val, unnest: false };
}

/** A group whose heading alone would point to a person: a name, a number, a single day. Refused when the readers may not see the people. */
function assertNamesNobody(group: BuiltGroup, objects: Map<string, ResolvedObject>, def: ReportDefinition, spec: GroupSpec): void {
  const { val, meta } = group; const say = (why: string): never => { throw badRequest(`“${meta.label}” can’t group a report for people who can’t see the records: ${why}`); };
  const coded = (key: string) => /(^|_)code$|^diagnosis_\d+$|^modifier_\d$/.test(key);
  if (val.kind === 'record' && (!val.ref || objects.get(val.ref)?.base.phi)) say('it identifies single records.');
  if (val.kind === 'number') say('single values can point to one person. Put them into ranges.');
  if (meta.kind === 'date') {
    if (/birth|deceased|death/.test(val.field?.key ?? '') && meta.grain !== 'year') say('use years.');
    if (meta.grain === 'day' || meta.grain === 'week') say('use months, quarters or years.');
  }
  if (val.kind === 'text' || val.kind === 'array') {
    const calc = spec.field.startsWith('calc:') ? def.calcs.find((c) => c.id === spec.field.slice(5)) : null;
    if (calc) {
      // A worked-out text may repeat what it was made from.
      for (const ref of formulaRefs(parseFormula(calc.formula))) { const key = ref.split('.').at(-1)!; const field = ref.split('.').length === 1 ? objects.get(def.object)?.fieldMap.get(key) : null; if (!field || (['text', 'textarea', 'richtext', 'email', 'phone', 'autonumber', 'lookup'].includes(field.type) && !coded(key))) say('it is made from free text or a linked record.'); }
    } else if (!val.picklist && !coded(val.field?.key ?? '')) say('it is free text.');
  }
}

function drillCondition(builder: Builder, group: BuiltGroup, key: string | null): string {
  const { val } = group;
  if (group.meta.kind === 'date') {
    const date = builder.dateSql(val);
    if (key === null) return `${val.sql} is null`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw badRequest('That group is not a date.');
    return `(${date} >= ${builder.p(key)}::date and ${date} <= ${builder.p(bucketEnd(key, group.meta.grain ?? 'month'))}::date)`;
  }
  if (group.unnest) return key === null ? `(${val.sql} is null or cardinality(${val.sql}) = 0)` : `${builder.p(key)} = any(${val.sql})`;
  return key === null ? `(${val.sql}) is null` : `(${val.sql})::text = ${builder.p(key)}`;
}

/** What the report counts, in words that can be counted: "Calendar" and "Coverage" are names of places, and a report of appointments says so. */
function countedAs(def: ReportDefinition, root: ResolvedObject): { label: string; plural: string } {
  const appointments = root.key === 'calendar_event' && def.match !== 'or' && !def.logic?.trim() && def.filters.some((f) => f.field === 'kind' && f.op === 'eq' && f.value === 'appointment');
  return appointments ? { label: 'Appointment', plural: 'Appointments' } : { label: root.label, plural: root.items ?? root.plural };
}

function measureLabel(measure: MeasureSpec, val: Val | null, root: ResolvedObject, def: ReportDefinition): string {
  if (measure.label?.trim()) return measure.label.trim();
  const names: Record<string, string> = { count: 'Number of', count_distinct: 'Different', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest', median: 'Median', p90: '90th percentile of', formula: 'Formula' };
  if (measure.fn === 'count' && !val) return `Number of ${countedAs(def, root).plural.toLowerCase()}`;
  return `${names[measure.fn]} ${val?.label.toLowerCase() ?? ''}`.trim();
}

function pgFriendly(error: unknown): never {
  const code = (error as { code?: string }).code ?? '';
  if (error instanceof HttpError) throw error;
  if (code === '57014') throw new HttpError(422, 'report_too_slow', 'This report takes too long. Choose a shorter period or remove a grouping.');
  if (code.startsWith('22') || code === '42883' || code === '42804' || code === '42846') throw badRequest('A filter value or formula does not fit the type of its field. Check numbers, dates and text.');
  throw error;
}

export { loadObjects };

function emptyResult(def: ReportDefinition, fiscalStart: number): ReportResult {
  return {
    object: def.object, objectLabel: def.object, objectPlural: def.object, asOf: now().toISOString(), rowGroups: [], colGroups: [], measures: [], columns: [], rows: [],
    groupCount: 0, recordCount: null, details: null, suppressed: false, threshold: null, fiscalStart, notApplied: [], warnings: [],
  };
}

/** No payer has this ID: a category without a payer finds nothing instead of everything. */
const NO_PAYER = '00000000-0000-0000-0000-000000000000';
/** A chosen category of payers is every payer that is in it today, beside the payers chosen by name. */
async function withPayersOfCategory(ctx: Ctx, options: RunOptions): Promise<RunOptions> {
  const chosen = options.dashboard?.payerCategory; if (!chosen?.length) return options;
  const found = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and category = any($2::text[])`, [ctx.agency.id, chosen]);
  const payer = [...new Set([...(options.dashboard!.payer ?? []), ...found.map((p) => p.id)])];
  return { ...options, dashboard: { ...options.dashboard, payer: payer.length ? payer : [NO_PAYER], payerCategory: undefined } };
}

/** The age of a balance in the agency's own steps (Report settings), wherever a report asks for them. */
export async function withAgingSteps(agencyId: string, def: ReportDefinition): Promise<ReportDefinition> {
  if (!def.buckets?.some((b) => b.steps === 'aging')) return def; const ranges = agingRanges((await getSettings(agencyId)).agingDays);
  return { ...def, buckets: def.buckets.map((b) => (b.steps === 'aging' ? { ...b, ranges } : b)) };
}

/** Whoever does not see rates reads the counts of a report about money: the amounts are left out by name. A tile or gauge of one amount has nothing else to show and is refused. */
function withoutClosedAmounts(builder: Builder, def: ReportDefinition): { def: ReportDefinition; left: string[] } {
  const closed = new Set<string>(); let refusal: unknown = null;
  for (const m of def.measures ?? []) {
    if (m.fn === 'formula') { if ([...formulaRefs(parseFormula(m.formula ?? ''))].some((name) => closed.has(name))) closed.add(m.id); continue; }
    try { if (m.field) builder.ref(m.field); if (m.filters?.length) builder.filters(m.filters); } catch (error) { if ((error as { closedField?: boolean }).closedField) { closed.add(m.id); refusal = error; } }
  }
  if (!closed.size) return { def, left: [] };
  if (['metric', 'gauge'].includes(def.chart?.type) && (!def.chart.measure || closed.has(def.chart.measure))) throw refusal;
  const measures = def.measures.filter((m) => !closed.has(m.id)); const chart = { ...def.chart }; if (chart.measure && closed.has(chart.measure)) chart.measure = measures[0]?.id; if (chart.measure2 && closed.has(chart.measure2)) delete chart.measure2;
  return { def: { ...def, measures, chart, sort: def.sort?.by && closed.has(def.sort.by) ? undefined : def.sort, highlights: def.highlights?.filter((h) => !closed.has(h.target)) }, left: def.measures.filter((m) => closed.has(m.id)).map((m) => m.label?.trim() || 'Amount') };
}

export async function runReport(ctx: Ctx, def: ReportDefinition, given: RunOptions = {}): Promise<ReportResult> {
  let options = await withPayersOfCategory(ctx, given);
  const objects = await loadObjects(options.system ? ctx.agency.id : ctx);
  const root = objects.get(def.object);
  const fiscalStart = fiscalStartMonth(options.fiscalStart);
  if (!root) {
    const module = MODULE_OF[def.object] ?? 'matching';
    return { ...emptyResult(def, fiscalStart), missing: { object: def.object, module, message: `This report needs the ${module} module, which isn’t turned on.` } };
  }
  if (!options.system && !mayRead(ctx, root.key)) throw forbidden(`Your role does not allow you to see ${root.plural.toLowerCase()}.`);
  if (!options.system && root.key === 'audit_entry') await (await import('../security/audit-log.js')).assertAuditOpen(ctx);
  if (def.blocks?.length) return joinBlocks(ctx, def, options, runReport, (key) => options.system || mayRead(ctx, key));
  const asked = askedFilters(def, options.dashboard?.asks); if (asked.length) options = { ...options, extraFilters: [...(options.extraFilters ?? []), ...asked] };
  def = withChosenPeriod(await withAgingSteps(ctx.agency.id, def), objects, root, options.dashboard?.date, todayIn(ctx.agency.timezone, now()), fiscalStart);
  const open = withoutClosedAmounts(new Builder(ctx, objects, root, def, options), def); def = open.def;
  const picklists = await reportPicklists(ctx.agency.id, objects);
  const seconds = Math.min(Math.max(options.seconds ?? PATIENCE_SECONDS, 1), 1800);
  const threshold = options.suppress && options.suppress > 0 ? options.suppress : null;
  const rowSpecs = (def.rows ?? []).slice(0, 3);
  const colSpecs = (def.cols ?? []).slice(0, 2);
  const result: ReportResult = { ...emptyResult(def, fiscalStart), objectLabel: countedAs(def, root).label, objectPlural: countedAs(def, root).plural, threshold, suppressed: Boolean(threshold) };
  // Somebody who opens only part of the records is told so: a number is never read as the agency's when it is their own, and never as 0 when it is not theirs to see (R-3002).
  if (!options.system && !threshold && (ctx.role.record_access !== 'all' || ctx.within || (root.fieldMap.has('member_id') && !ctx.can('member.view')))) result.partial = true;
  if (open.left.length) result.warnings.push(`Your role does not show amounts. Left out: ${open.left.join(', ')}.`);

  try {
    // ----- Summary -----
    options = { ...options, groups: await groupsIn(ctx, [...(def.filters ?? []), ...(options.extraFilters ?? []), ...(def.measures ?? []).flatMap((m) => m.filters ?? [])]) };
    const reads = await rowsOf(ctx, root.base, def, options.extraFilters ?? [], dashboardField(objects, root, def, 'date') === 'start_at' ? resolveDateRange(options.dashboard?.date, todayIn(ctx.agency.timezone, now()), fiscalStart) : null, fiscalStart);
    const builder = new Builder(ctx, objects, root, def, options);
    const dashFilters = dashboardFilterList(builder, options.dashboard, result.notApplied);
    const extra = builder.filters(dashFilters);
    const groups = [...rowSpecs, ...colSpecs].map((spec) => buildGroup(builder, spec));
    if (threshold) groups.forEach((group, i) => assertNamesNobody(group, objects, def, [...rowSpecs, ...colSpecs][i]!));
    const R = rowSpecs.length;
    const C = colSpecs.length;
    const drillParts: string[] = [];
    if (options.drill) {
      (options.drill.rows ?? []).slice(0, R).forEach((key, i) => drillParts.push(drillCondition(builder, groups[i]!, key)));
      (options.drill.cols ?? []).slice(0, C).forEach((key, i) => drillParts.push(drillCondition(builder, groups[R + i]!, key)));
      const measure = def.measures.find((m) => m.id === options.drill!.measure);
      const own = measure?.filters?.length ? builder.filters(measure.filters) : null;
      if (own) drillParts.push(own);
    }
    const anyUnnest = groups.some((g) => g.unnest);
    const measures = (def.measures?.length ? def.measures : [{ id: 'count', fn: 'count' as const }]).slice(0, 12);
    const people = threshold ? personOf(builder) : null;
    const select: string[] = [`${root.key === 'calendar_event' ? `t.id::text || t.start_at::text` : 't.id'} as _id`, ...(people ? [`${people} as _p`] : []), ...groups.map((g, i) => `${g.expr} as g${i}`)];
    const aggregates: string[] = [];
    const formulas = new Map<string, Node>();
    measures.forEach((measure, i) => {
      if (measure.fn === 'formula') {
        const tree = parseFormula(measure.formula ?? '');
        for (const name of formulaRefs(tree)) {
          const target = measures.find((m) => m.id === name);
          if (!target) throw badRequest(`The summary formula "${measure.label ?? measure.id}" mentions "${name}", which is not one of this report's measures.`);
          if (target.fn === 'formula' && measures.indexOf(target) >= i) throw badRequest('A summary formula can only use measures listed above it.');
        }
        formulas.set(measure.id, tree);
        result.measures.push({ id: measure.id, label: measure.label?.trim() || 'Formula', format: measure.format ?? 'number', decimals: measure.decimals ?? 1 });
        aggregates.push(`null::float as m${i}`);
        return;
      }
      const val = measure.field ? builder.ref(measure.field) : null;
      const filterSql = measure.filters?.length ? builder.filters(measure.filters) : null;
      if (filterSql) select.push(`${filterSql} as f${i}`);
      const tail = filterSql ? ` filter (where f${i})` : '';
      let sql: string;
      let format: ValueFormat = measure.format ?? 'number';
      let decimals = measure.decimals ?? 0;
      if (measure.fn === 'count' && !val) sql = `${anyUnnest ? 'count(distinct _id)' : 'count(*)'}${tail}::float`;
      else {
        if (!val) throw badRequest(`Choose the field to ${measure.fn === 'count_distinct' ? 'count' : 'total'} for "${measure.label ?? measure.id}".`);
        if (val.kind === 'array' || val.kind === 'json') throw badRequest(`“${val.label}” can’t be totaled.`);
        const numeric = val.kind === 'number' || val.kind === 'boolean'; if (val.sealed && measure.fn !== 'count' && !(measure.fn === 'count_distinct' && val.sealed.field.sealed === true)) throw badRequest(`“${val.label}” is stored encrypted, so it can only be counted.`);
        const input = val.kind === 'boolean' ? `(case when ${val.sql} then 1 else 0 end)` : val.sealed && measure.fn === 'count_distinct' ? val.sealed.match : val.sql;
        select.push(`${measure.fn === 'count_distinct' ? `(${input})::text` : val.kind === 'datetime' && measure.fn !== 'count' ? builder.dateSql(val) : input} as v${i}`);
        switch (measure.fn) {
          case 'count': sql = `count(v${i})${tail}::float`; break;
          case 'count_distinct': sql = `count(distinct v${i})${tail}::float`; break;
          case 'median':
            if (!numeric) throw badRequest(`"${val.label}" is not a number, so it has no median.`);
            sql = `(percentile_cont(0.5) within group (order by v${i})${tail})::float`;
            break;
          case 'p90':
            if (!numeric) throw badRequest(`"${val.label}" is not a number, so it has no 90th percentile.`);
            sql = `(percentile_cont(0.9) within group (order by v${i})${tail})::float`;
            break;
          case 'min': case 'max':
            sql = numeric ? `${measure.fn}(v${i})${tail}::float` : `${measure.fn}(v${i})${tail}::text`;
            if (!numeric) format = val.kind === 'date' || val.kind === 'datetime' ? 'date' : 'text';
            break;
          default:
            if (!numeric) throw badRequest(`"${val.label}" is not a number, so it cannot be ${measure.fn === 'sum' ? 'added up' : 'averaged'}.`);
            sql = `${measure.fn}(v${i})${tail}::float`;
        }
        if (measure.fn !== 'count' && measure.fn !== 'count_distinct') {
          format = format === 'date' ? 'date' : measure.format ?? val.format ?? format;
          decimals = measure.decimals ?? val.decimals ?? (format === 'currency' ? 2 : ['avg', 'median', 'p90'].includes(measure.fn) ? 1 : 0);
        }
      }
      result.measures.push({ id: measure.id, label: measureLabel(measure, val, root, def), format, decimals });
      aggregates.push(`${sql} as m${i}`);
      // A value rests on the records that have one: three of fourteen people with an enrollment date make an average of three.
      const counted = measure.fn === 'count' || measure.fn === 'count_distinct'; const has = [filterSql ? `f${i}` : null, val ? `v${i} is not null` : null].filter(Boolean).join(' and ');
      if (people && has) aggregates.push(`count(distinct _p) filter (where ${has})::int as p${i}`);
      if (!counted && (['avg', 'median', 'p90'].includes(measure.fn))) { aggregates.push(`count(${anyUnnest ? 'distinct _id' : '*'}) filter (where ${has})::int as b${i}`); result.measures[i]!.base = 'records'; }
    });
    measures.forEach((measure, i) => { const below = formulas.has(measure.id) ? dividedBy(formulas.get(measure.id)!) : null; const base = below ? measures.find((m) => m.id === below) : null; if (base && (base.fn === 'count' || base.fn === 'count_distinct')) result.measures[i]!.base = result.measures[measures.indexOf(base)]!.label; });

    const where = builder.where([...(extra ? [extra] : []), ...drillParts]);
    result.rowGroups = groups.slice(0, R).map((g) => g.meta);
    result.colGroups = groups.slice(R).map((g) => g.meta);

    if (!options.skipSummary) {
      const sets: string[] = [];
      for (let r = R; r >= 0; r -= 1) for (let c = C; c >= 0; c -= 1) {
        const cols = [...Array.from({ length: r }, (_, i) => `g${i}`), ...Array.from({ length: c }, (_, i) => `g${R + i}`)];
        sets.push(`(${cols.join(', ')})`);
      }
      const names = groups.map((_, i) => `g${i}`);
      const sql = `select ${[...names, groups.length ? `grouping(${names.join(', ')})::int as _lvl` : '0 as _lvl', `${anyUnnest ? 'count(distinct _id)' : 'count(*)'}::int as _n`, ...(people ? ['count(distinct _p)::int as _pn'] : []), ...aggregates].join(', ')}
        from (select ${select.join(', ')} from ${reads(builder.p)} t ${builder.joins.join(' ')} where ${where}) b
        ${groups.length ? `group by grouping sets (${sets.join(', ')})` : ''} limit ${MAX_GROUP_ROWS + 1}`;
      const raw = await ask<Record<string, unknown>>(seconds, sql, builder.params, groups.length > 0);
      if (raw.length > MAX_GROUP_ROWS) result.warnings.push('This report has too many groups to show them all. Add a filter or group by fewer fields.');
      const behind = await assemble(ctx, result, def, groups, raw, measures, formulas, picklists, R, C);
      if (threshold) applySuppression(result, threshold, behind, measures, formulas, options.hideZeros === true, options.earlier ?? []);
    }

    // ----- Detail rows -----
    const wantDetails = options.details !== false && (options.details || def.showDetails !== false) && !threshold;
    if (wantDetails) {
      const detail = new Builder(ctx, objects, root, def, options);
      const dashAgain = detail.filters(dashboardFilterList(detail, options.dashboard, []));
      const detailGroups = [...rowSpecs, ...colSpecs].map((spec) => buildGroup(detail, spec));
      const drill: string[] = [];
      if (options.drill) {
        (options.drill.rows ?? []).slice(0, R).forEach((key, i) => drill.push(drillCondition(detail, detailGroups[i]!, key)));
        (options.drill.cols ?? []).slice(0, C).forEach((key, i) => drill.push(drillCondition(detail, detailGroups[R + i]!, key)));
        const measure = def.measures.find((m) => m.id === options.drill!.measure);
        const own = measure?.filters?.length ? detail.filters(measure.filters) : null;
        if (own) drill.push(own);
      }
      const specs: ColumnSpec[] = (def.columns?.length ? def.columns : root.listColumns.map((field) => ({ field }))).slice(0, 40);
      // A column whose field was deleted or closed to this person is marked; the rest of the report still opens.
      const vals = specs.map((spec): Val => {
        try { return detail.ref(spec.field, true); } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          const label = spec.label?.trim() || spec.field.split('.').at(-1)!.replace(/^(calc|bucket|rel):/, '').replace(/_/g, ' '); result.warnings.push(`Column “${label}”: ${error.message}`); return { sql: 'null::text', kind: 'text', label, broken: true };
        }
      });
      const words = options.search?.trim(); const found = words ? vals.map((val) => shownContains(detail, val, words, objects, picklists)).filter((x): x is string => Boolean(x)) : [];
      const selects: string[] = ['t.id as _id'];
      vals.forEach((val, i) => {
        if (val.kind === 'record' && val.ref) {
          const ref = objects.get(val.ref)!;
          selects.push(`(${val.sql})::text as c${i}`, `(select ${nameExpr(ref.base, 'r')} from ${tableOf(ref.base)} r where r.id = ${val.sql} and r.agency_id = ${detail.p(ctx.agency.id)}) as n${i}`);
        } else if (val.kind === 'person') selects.push(`(select u.name from "user" u where u.id = ${val.sql}) as c${i}`);
        else if (val.kind === 'json') selects.push(`left((${val.sql})::text, 200) as c${i}`);
        else if (val.kind === 'time') selects.push(`(${val.sql})::text as c${i}`);
        else selects.push(`${val.sql} as c${i}`);
      });
      const order = (def.detailSort ?? []).slice(0, 3).map((s) => {
        const val = detail.ref(s.field); if (val.sealed) { result.warnings.push(`Not sorted by “${val.label}”, because it is stored encrypted.`); return null; }
        const dir = s.dir === 'desc' ? 'desc nulls last' : 'asc nulls last';
        return `${val.kind === 'person' ? `(select u.name from "user" u where u.id = ${val.sql})` : val.sql} ${dir}`;
      }).filter((x) => x !== null);
      order.push(root.base.defaultSort && root.fieldMap.has(root.base.defaultSort.field) ? `t."${root.base.defaultSort.field}" ${root.base.defaultSort.dir === 'asc' ? 'asc' : 'desc'} nulls last` : 't.created_at desc', 't.id asc');
      const paging = options.details || {};
      const pageSize = Math.min(Math.max(1, Math.trunc(paging.pageSize ?? 50)), 50_000);
      const page = Math.max(1, Math.trunc(paging.page ?? 1));
      const detailWhere = detail.where([...(dashAgain ? [dashAgain] : []), ...drill, ...(words ? [found.length ? `(${found.join(' or ')})` : 'false'] : [])]);
      const from = `from ${reads(detail.p)} t ${detail.joins.join(' ')} where ${detailWhere}`;
      const [rows, count] = await Promise.all([
        ask<Record<string, unknown>>(seconds, `select ${selects.join(', ')} ${from} order by ${order.join(', ')} limit ${pageSize} offset ${(page - 1) * pageSize}`, detail.params),
        ask<{ count: number }>(seconds, `select count(*)::int as count ${from}`, detail.params),
      ]);
      const columns: DetailColumn[] = specs.map((spec, i) => ({
        id: `c${i}`, field: spec.field, label: spec.label?.trim() || vals[i]!.label,
        type: vals[i]!.masked ? 'text' : vals[i]!.kind, format: vals[i]!.format, decimals: vals[i]!.decimals, ...(vals[i]!.broken ? { broken: true as const } : {}), ...(spec.fill ? { fill: spec.fill } : {}),
      }));
      const option = (list: string | undefined, value: unknown) => picklists.get(list ?? '')?.find((o) => o.value === value)?.label ?? (value === null || value === undefined ? null : String(value));
      const detailRows: DetailRow[] = rows.map((row, n) => {
        const links: DetailRow['links'] = {};
        const values = vals.map((val, i) => {
          const value = row[`c${i}`];
          if (value === null || value === undefined) return null;
          if (val.kind === 'record') { links[`c${i}`] = { object: val.ref!, id: String(value) }; return (row[`n${i}`] as string | null) ?? 'Untitled'; }
          if (val.kind === 'choice') return option(val.picklist, value);
          if (val.kind === 'array') return (value as string[]).map((v) => (val.picklist ? option(val.picklist, v) : v)).join(', ');
          if (value instanceof Date) return value.toISOString();
          if (typeof value === 'number' || typeof value === 'boolean') return value;
          return String(value);
        });
        return { id: String(row._id), ...(root.key === 'calendar_event' ? { key: `${String(row._id)}_${n}` } : {}), values, links }; // the dates of a repeating appointment share its record
      });
      result.details = { columns, rows: detailRows, total: count[0]?.count ?? 0, page, pageSize };
      if (result.recordCount === null) result.recordCount = result.details.total;
    }
  } catch (error) {
    pgFriendly(error);
  }
  if (root.base.phi && (result.details?.rows.length || [...result.rowGroups, ...result.colGroups].some((x) => /(^|\.)member_id$/.test(x.field)))) result.phi = true;
  return result;
}

/** Whether a column, as it is shown to the reader, holds some words: the name of a linked record or person, the label of a choice, a date in words. A closed column is never searched. */
function shownContains(builder: Builder, val: Val, words: string, objects: Map<string, ResolvedObject>, picklists: Map<string, PicklistOption[]>): string | null {
  if (val.masked || val.broken || val.kind === 'json') return null;
  if (val.sealed) return val.sealed.field.sealed === true && mayBeNumber(words) ? `${val.sealed.match} = ${builder.p(matchKey(builder.ctx.agency.id, val.sealed.field.key, words))}` : null;
  const like = () => builder.p(`%${escapeLike(words)}%`); const lower = words.toLowerCase();
  if (val.kind === 'record' && val.ref) { const ref = objects.get(val.ref)!; return `(select ${nameExpr(ref.base, 'r', true)} from ${tableOf(ref.base)} r where r.id = ${val.sql} and r.agency_id = ${builder.p(builder.ctx.agency.id)}) ilike ${like()}`; }
  if (val.kind === 'person') return `(select u.name from "user" u where u.id = ${val.sql}) ilike ${like()}`;
  if (val.kind === 'choice' || (val.kind === 'array' && val.picklist)) { const values = (picklists.get(val.picklist ?? '') ?? []).filter((o) => o.label.toLowerCase().includes(lower)).map((o) => o.value); return values.length ? (val.kind === 'array' ? `${val.sql} && ${builder.p(values)}::text[]` : `(${val.sql})::text = any(${builder.p(values)}::text[])`) : null; }
  if (val.kind === 'array') return `array_to_string(${val.sql}, ', ') ilike ${like()}`;
  if (val.kind === 'boolean') return ['yes', 'no'].includes(lower) ? `${val.sql} is ${lower === 'yes' ? 'true' : 'false'}` : null;
  if (val.kind === 'date' || val.kind === 'datetime') return `to_char(${builder.dateSql(val)}, 'Mon FMDD, YYYY') ilike ${like()}`;
  if (val.kind === 'number') { const n = words.replace(/[$,%\s]/g, ''); return /^-?\d+(\.\d+)?$/.test(n) ? `(${val.sql})::text like ${builder.p(`${n}%`)}` : null; }
  return `(${val.sql})::text ilike ${like()}`;
}

async function assemble(
  ctx: Ctx, result: ReportResult, def: ReportDefinition, groups: BuiltGroup[], raw: Array<Record<string, unknown>>, measures: MeasureSpec[],
  formulas: Map<string, Node>, picklists: Map<string, PicklistOption[]>, R: number, C: number,
): Promise<People> {
  const N = groups.length;
  interface Cell { rk: Array<string | null>; ck: Array<string | null>; rl: number; cl: number; n: number; v: Array<number | string | null>; p: number; ps: Array<number | null>; b: Array<number | null> }
  const cells = new Map<string, Cell>();
  const cellKey = (rk: Array<string | null>, ck: Array<string | null>) => `${rk.length}|${keyOf(rk)}|${ck.length}|${keyOf(ck)}`;
  for (const row of raw) {
    const lvl = Number(row._lvl ?? 0);
    const included = (i: number) => ((lvl >> (N - 1 - i)) & 1) === 0;
    let rl = 0;
    while (rl < R && included(rl)) rl += 1;
    let cl = 0;
    while (cl < C && included(R + cl)) cl += 1;
    const rk = Array.from({ length: rl }, (_, i) => (row[`g${i}`] === null || row[`g${i}`] === undefined ? null : String(row[`g${i}`])));
    const ck = Array.from({ length: cl }, (_, i) => (row[`g${R + i}`] === null || row[`g${R + i}`] === undefined ? null : String(row[`g${R + i}`])));
    const v = measures.map((_, i) => { const value = row[`m${i}`]; return value === null || value === undefined ? null : typeof value === 'number' ? value : String(value); });
    cells.set(cellKey(rk, ck), { rk, ck, rl, cl, n: Number(row._n ?? 0), v, p: Number(row._pn ?? row._n ?? 0), ps: measures.map((_, i) => (row[`p${i}`] === undefined ? null : Number(row[`p${i}`]))), b: measures.map((_, i) => (row[`b${i}`] === undefined ? null : Number(row[`b${i}`]))) });
  }

  // Summary formulas and "percent of" views are worked out per cell from the other measures.
  const grand = cells.get(cellKey([], []));
  const index = new Map(measures.map((m, i) => [m.id, i]));
  for (const cell of cells.values()) {
    measures.forEach((measure, i) => {
      const tree = formulas.get(measure.id);
      if (!tree) return;
      const value = evaluate(tree, {
        get: (name) => cell.v[index.get(name)!] as Scalar,
        total: (name) => (grand?.v[index.get(name)!] ?? null) as Scalar,
      });
      const below = result.measures[i]!.base ? dividedBy(tree) : null; if (below) { const base = cell.v[index.get(below)!]; cell.b[i] = typeof base === 'number' ? base : null; }
      cell.v[i] = typeof value === 'number' ? (Number.isFinite(value) ? value : null) : typeof value === 'boolean' ? (value ? 1 : 0) : value;
    });
  }
  const shares = measures.map((m) => m.show ?? 'value');
  if (shares.some((s) => s !== 'value')) {
    const snapshot = new Map([...cells.entries()].map(([k, cell]) => [k, [...cell.v]]));
    for (const cell of cells.values()) {
      shares.forEach((show, i) => {
        if (show === 'value') return;
        const baseKey = show === 'pct_total' ? cellKey([], []) : show === 'pct_row' ? cellKey(cell.rk, []) : cellKey([], cell.ck);
        const base = snapshot.get(baseKey)?.[i];
        const value = cell.v[i];
        cell.v[i] = typeof value === 'number' && typeof base === 'number' && base !== 0 ? (value / base) * 100 : null;
      });
    }
    shares.forEach((show, i) => { if (show !== 'value') result.measures[i] = { ...result.measures[i]!, format: 'percent', decimals: 1 }; });
  }

  // Names for group values.
  const names: Array<Map<string, string>> = groups.map(() => new Map());
  await Promise.all(groups.map(async (group, gi) => {
    const values = new Set<string>();
    for (const cell of cells.values()) {
      const key = gi < R ? cell.rk[gi] : cell.ck[gi - R];
      if (key !== null && key !== undefined) values.add(key);
    }
    const map = names[gi]!;
    if (!values.size) return;
    if (group.val.kind === 'person') {
      for (const u of await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...values]])) map.set(u.id, u.name);
    } else if (group.val.kind === 'record' && group.val.ref) {
      // Counted, but named only for who may open it.
      const seen = await visibleNames(ctx, group.val.ref, [...values].filter(isUuid)); let closed = 0;
      for (const value of values) map.set(value, seen.has(value) ? seen.get(value) || 'Untitled' : `No access${(closed += 1) > 1 ? ` (${closed})` : ''}`);
    } else if (group.val.field?.key === 'group_code') {
      // The payer's two letters, in words.
      for (const value of values) map.set(value, groupCodes[value]?.split(/[:.]/)[0] ?? value);
    } else if (group.val.picklist) {
      for (const option of picklists.get(group.val.picklist) ?? []) map.set(option.value, option.label);
    } else if (group.meta.kind === 'date') {
      for (const value of values) map.set(value, bucketLabel(value, group.meta.grain ?? 'month', result.fiscalStart));
    } else if (group.meta.kind === 'yesno') {
      map.set('true', 'Yes');
      map.set('false', 'No');
    }
  }));
  const labelOf = (gi: number, key: string | null) => (key === null ? 'Not set' : names[gi]!.get(key) ?? key);

  const orderOf = groups.map((group) => {
    const list = group.val.order ?? (group.val.picklist ? (picklists.get(group.val.picklist) ?? []).map((o) => (group.val.order ? o.label : o.value)) : null);
    return list ? new Map(list.map((value, i) => [value, i])) : null;
  });
  const compareKeys = (gi: number) => (a: string | null, b: string | null) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    const order = orderOf[gi];
    if (order) return (order.get(a) ?? 9999) - (order.get(b) ?? 9999) || labelOf(gi, a).localeCompare(labelOf(gi, b));
    if (groups[gi]!.meta.kind === 'date') return a < b ? -1 : 1;
    if (groups[gi]!.meta.kind === 'number') return Number(a) - Number(b);
    return labelOf(gi, a).localeCompare(labelOf(gi, b), 'en', { numeric: true, sensitivity: 'base' });
  };

  // Children of each group prefix, for rows and for columns.
  const children = (side: 'r' | 'c') => {
    const map = new Map<string, Set<string | null>>();
    for (const cell of cells.values()) {
      const keys = side === 'r' ? cell.rk : cell.ck;
      if ((side === 'r' ? cell.cl : cell.rl) !== 0 || !keys.length) continue;
      const parent = keyOf(keys.slice(0, -1));
      const bucket = `${keys.length - 1}|${parent}`;
      if (!map.has(bucket)) map.set(bucket, new Set());
      map.get(bucket)!.add(keys[keys.length - 1]!);
    }
    return map;
  };
  const rowChildren = children('r');
  const colChildren = children('c');

  // Columns.
  const columns: GridColumn[] = [];
  const emitCols = (prefix: Array<string | null>) => {
    const level = prefix.length;
    const kids = [...(colChildren.get(`${level}|${keyOf(prefix)}`) ?? [])].sort(compareKeys(R + level));
    for (const key of kids) {
      const keys = [...prefix, key];
      if (keys.length < C) {
        emitCols(keys);
        if (def.showSubtotals !== false) columns.push({ id: `c:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(R + i, k)), level: keys.length, total: true });
      } else columns.push({ id: `c:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(R + i, k)), level: keys.length, total: false });
    }
  };
  if (C > 0) emitCols([]);
  if (C === 0 || def.showTotals !== false) columns.push({ id: 'total', keys: [], labels: C > 0 ? ['Total'] : [], level: 0, total: true });
  if (columns.length > 200) {
    result.warnings.push('This report has more than 200 columns. Only the first 200 are shown; group columns by a field with fewer values.');
    columns.splice(200, columns.length - 201);
  }

  // Rows.
  const sortMeasure = def.sort && def.sort.by !== 'label' ? measures.findIndex((m) => m.id === def.sort!.by) : -1;
  const direction = def.sort?.dir === 'desc' ? -1 : 1;
  const cellsFor = (rk: Array<string | null>): Record<string, GridCell> => {
    const out: Record<string, GridCell> = {};
    for (const column of columns) {
      const cell = cells.get(cellKey(rk, column.keys));
      if (cell) out[column.id] = { v: cell.v, n: cell.n, ...(cell.b.some((x) => x !== null) ? { b: cell.b } : {}) };
    }
    return out;
  };
  const rows: GridRow[] = [];
  const emitRows = (prefix: Array<string | null>) => {
    const level = prefix.length;
    let kids = [...(rowChildren.get(`${level}|${keyOf(prefix)}`) ?? [])];
    if (sortMeasure >= 0) {
      const value = (key: string | null) => { const v = cells.get(cellKey([...prefix, key], []))?.v[sortMeasure]; return typeof v === 'number' ? v : null; };
      kids.sort((a, b) => {
        const [va, vb] = [value(a), value(b)];
        if (va === vb) return compareKeys(level)(a, b);
        if (va === null) return 1;
        if (vb === null) return -1;
        return (va - vb) * direction;
      });
    } else {
      kids.sort(compareKeys(level));
      if (direction === -1) kids.reverse();
    }
    if (level === 0) {
      result.groupCount = kids.length;
      const limit = Math.trunc(Number(def.limit ?? 0));
      if (limit > 0 && kids.length > limit) kids = kids.slice(0, limit);
    }
    for (const key of kids) {
      const keys = [...prefix, key];
      const leaf = keys.length === R;
      rows.push({ id: `r:${keyOf(keys)}`, keys, labels: keys.map((k, i) => labelOf(i, k)), level: keys.length, leaf, total: false, cells: cellsFor(keys) });
      if (!leaf) emitRows(keys);
      if (rows.length > 5000) return;
    }
  };
  if (R > 0) emitRows([]);
  if (rows.length > 5000) result.warnings.push('Only the first 5,000 groups are shown. Add a filter or group by fewer fields.');
  rows.push({ id: 'total', keys: [], labels: [R > 0 ? 'Total' : 'All records'], level: 0, leaf: R === 0, total: true, cells: cellsFor([]) });

  result.columns = columns;
  result.rows = rows;
  result.recordCount = grand?.n ?? 0;
  return { of: (rowKeys, colKeys) => { const cell = cells.get(cellKey(rowKeys, colKeys)); return cell ? { all: cell.p, each: cell.ps } : null; }, cut: result.groupCount > rows.filter((row) => row.level === 1).length };
}

/** The people behind a cell: all of its records, and the records each measure with filters of its own counts. */
interface People { of: (rowKeys: Array<string | null>, colKeys: Array<string | null>) => { all: number; each: Array<number | null> } | null; cut: boolean }

/** The measure a rate is out of: the "all" of "some / all * 100". */
function dividedBy(node: Node): string | null {
  if (node.kind === 'binary') return node.op === '/' && node.right.kind === 'ref' ? node.right.name : dividedBy(node.left) ?? dividedBy(node.right);
  return null;
}

/** Whom a record is about: its member, else its staff member, else the record itself. Small numbers are counted in people, not in records. */
function personOf(builder: Builder): string {
  const { root, objects } = builder; const own = `t.id::text`;
  if (root.key === 'member') return own;
  const link = (object: ResolvedObject | undefined) => (object?.fieldMap.get('member_id')?.ref === 'member' ? 'member_id' : null);
  const direct = link(root); const via = ['episode_id', 'claim_id', 'service_line_id', 'referral_id'].filter((k) => root.fieldMap.get(k)?.type === 'lookup' && link(objects.get(root.fieldMap.get(k)!.ref!)));
  const paths = [...(direct ? [direct] : []), ...(direct ? [] : via.slice(0, 1).map((k) => `${k}.member_id`))];
  if (paths.length) return `coalesce(${paths.map((p) => `(${builder.path(p).sql})::text`).join(', ')}, ${own})`;
  return root.fieldMap.get('user_id')?.type === 'user' ? `coalesce(${builder.path('user_id').sql}, ${own})` : own;
}

/** Leaves out what could point to a person (suppress.ts has the rule). Works on the finished table, as its last step. */
function applySuppression(result: ReportResult, threshold: number, behind: People, measures: MeasureSpec[], formulas: Map<string, Node>, hideZeros: boolean, earlier: ReportResult[]): void {
  const at = (row: GridRow, column: GridColumn) => `${row.id}|${column.id}`;
  // The sums a reader can do: each group with the groups under it, in both directions, up to the totals.
  const lines: SumLine[] = [];
  const under = <T extends { keys: Array<string | null> }>(all: T[], parent: T) => all.filter((x) => x.keys.length === parent.keys.length + 1 && parent.keys.every((k, i) => k === x.keys[i]));
  const rowKids = new Map(result.rows.map((row) => [row.id, under(result.rows, row)])); const colKids = new Map(result.columns.map((column) => [column.id, under(result.columns, column)]));
  for (const column of result.columns) for (const row of result.rows) {
    const kids = rowKids.get(row.id)!; if (kids.length) lines.push({ parent: at(row, column), children: kids.map((k) => at(k, column)), open: row.total && behind.cut });
    const across = colKids.get(column.id)!; if (across.length) lines.push({ parent: at(row, column), children: across.map((k) => at(row, k)) });
  }
  const all = new Map<string, number>(); const each = measures.map(() => new Map<string, number>()); const cells = new Map<string, GridCell>();
  for (const row of result.rows) for (const column of result.columns) {
    const cell = row.cells[column.id]; const p = cell && behind.of(row.keys, column.keys); if (!cell || !p) continue; const id = at(row, column); cells.set(id, cell);
    all.set(id, p.all); p.each.forEach((n, i) => { if (n !== null) each[i]!.set(id, n); });
  }
  const zero = (counts: Map<string, number>) => new Set(hideZeros ? [...counts].filter(([, n]) => n === 0).map(([id]) => id) : []);
  // Cells of released copies with the same groups: a difference of 1 to 10 points to the people who came or went in between.
  const groupsOf = (r: ReportResult) => JSON.stringify([r.rowGroups.map((g) => [g.field, g.grain]), r.colGroups.map((g) => [g.field, g.grain])]); const near = measures.map(() => new Set<string>());
  const place = (row: GridRow, column: GridColumn) => JSON.stringify([row.keys, column.keys]);
  for (const old of earlier) {
    if (groupsOf(old) !== groupsOf(result)) continue; const before = new Map(old.rows.flatMap((row) => old.columns.map((column) => [place(row, column), row.cells[column.id]] as const)));
    measures.forEach((m, i) => { if (m.fn !== 'count' && m.fn !== 'count_distinct') return; const j = old.measures.findIndex((x) => x.id === result.measures[i]!.id && x.label === result.measures[i]!.label); if (j < 0) return;
      for (const row of result.rows) for (const column of result.columns) { const was = before.get(place(row, column))?.v[j]; const is = cells.get(at(row, column))?.v[i]; if (typeof was === 'number' && typeof is === 'number' && isSmall(Math.abs(was - is), threshold)) near[i]!.add(at(row, column)); } });
  }
  const nearAll = new Set(measures.flatMap((_, i) => (each[i]!.size ? [] : [...near[i]!])));
  const whole = protect(all, lines, threshold, new Set([...zero(all), ...nearAll]));
  // A measure with filters is a number of its own, and what it leaves out is one too: 39 accepted of 40 says that one was not.
  const remainder = (m: MeasureSpec) => m.fn === 'count' || m.fn === 'count_distinct';
  const single = each.map((counts, i) => (counts.size ? protect(counts, lines, threshold, new Set([...zero(counts), ...near[i]!, ...[...counts].filter(([id, n]) => remainder(measures[i]!) && isSmall((all.get(id) ?? 0) - n, threshold)).map(([id]) => id)])) : new Map<string, Reason>()));
  const index = new Map(measures.map((m, i) => [m.id, i])); const total = result.rows.find((r) => r.total)!; let hiddenCells = 0; let of = 0; const log: SuppressionEntry[] = [];
  const out = new Map<string, Set<number>>();
  for (const id of cells.keys()) {
    const gone = new Set<number>(whole.has(id) ? measures.map((_, i) => i) : single.flatMap((h, i) => (h.has(id) ? [i] : [])));
    // What is worked out from a number that is not shown is not shown.
    measures.forEach((m, i) => { const tree = formulas.get(m.id); if (tree && [...formulaRefs(tree)].some((name) => gone.has(index.get(name)!))) gone.add(i); });
    out.set(id, gone);
  }
  for (const row of result.rows) for (const column of result.columns) {
    const id = at(row, column); const cell = cells.get(id); if (!cell) continue; const gone = out.get(id)!;
    measures.forEach((m, i) => { if (!m.show || m.show === 'value') return; const base = m.show === 'pct_total' ? `${total.id}|total` : m.show === 'pct_row' ? `${row.id}|total` : `${total.id}|${column.id}`; if (out.get(base)?.has(i)) gone.add(i); });
    delete cell.b; of += measures.length; hiddenCells += gone.size; if (!gone.size) continue;
    for (const i of gone) log.push({ row: row.labels, column: column.labels, measure: result.measures[i]!.label, reason: (near[i]!.has(id) || (whole.has(id) && nearAll.has(id))) && !isSmall(each[i]!.get(id) ?? all.get(id), threshold) ? 'differencing' : whole.get(id) ?? single[i]!.get(id) ?? 'derived' });
    if (gone.size === measures.length) { cell.v = cell.v.map(() => null); cell.n = null; cell.s = true; } else { cell.v = cell.v.map((v, i) => (gone.has(i) ? null : v)); cell.n = null; cell.h = [...gone].sort((a, b) => a - b); }
  }
  // A first or last date is one person's date: it is shown as its month.
  result.measures.forEach((m, i) => { if (m.format === 'date') for (const cell of cells.values()) if (typeof cell.v[i] === 'string') cell.v[i] = String(cell.v[i]).slice(0, 7); });
  result.hidden = { cells: hiddenCells, of }; suppressionLogs.set(result, log);
  if (result.recordCount !== null && cells.get(`${total.id}|total`)?.s) result.recordCount = null;
  result.details = null;
}

export interface SuppressionEntry { row: string[]; column: string[]; measure: string; reason: Reason }
/** Which numbers were left out and why. For the agency's own log only: it never leaves with the result. */
const suppressionLogs = new WeakMap<ReportResult, SuppressionEntry[]>();
export const suppressionLogOf = (result: ReportResult): SuppressionEntry[] => suppressionLogs.get(result) ?? [];

export { type BucketSpec };
