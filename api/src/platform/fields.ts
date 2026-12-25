// What an agency can say about a field, in one place: how a custom field is read from its setup, its SQL (also for formulas and totals over linked
// records), the rules of its settings, and which roles may see or change it (precedent: Salesforce custom fields and field-level security).
// The engine, reports, exports and the assistant ask here; none of them keeps a rule of its own.
import { isAhead } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { count } from '../lib/words.js';
import { tableOf } from './ddl.js';
import { compileFormula, fieldAt, fieldsIn, FormulaError, parseFormula, type FormulaEnv, type Kind } from './formula.js';
import { mustBeSeen } from './safety-fields.js';
import type { FieldDef, FieldType, Filter, ObjectDef, PicklistOption, SectionDef } from './types.js';

export interface FieldRow { key: string; label: string; type: FieldType; config: Record<string, unknown> }
/** The settings kept with a custom field. A setup pack carries the same ones. */
export const FIELD_SETTINGS = ['required', 'help', 'sensitive', 'picklist', 'ref', 'default', 'placeholder', 'unique', 'maxLength', 'min', 'max', 'decimals', 'pattern', 'patternMessage', 'dates', 'after', 'dependsOn', 'visibleWhen', 'access', 'kind', 'formula', 'rollup', 'numbering', 'display', 'quickAdd', 'offFilters'] as const;
/** What an agency may set on a field that comes with the product, besides its name, help and whether it is required. */
export const STANDARD_SETTINGS = ['placeholder', 'default', 'dependsOn', 'quickAdd', 'offFilters', 'access'] as const;

export function customField(row: FieldRow, required: boolean): FieldDef {
  const settings = Object.fromEntries(FIELD_SETTINGS.filter((k) => row.config[k] !== undefined && row.config[k] !== null && row.config[k] !== '').map((k) => [k, row.config[k]])) as Partial<FieldDef>;
  const computed = Boolean(settings.formula || settings.rollup);
  return {
    ...settings, key: row.key, label: row.label, type: row.type, custom: true, required: !computed && row.type !== 'autonumber' && (Boolean(row.config.required) || required), sensitive: Boolean(row.config.sensitive || row.config.kind || row.config.display === 'masked'),
    searchable: !computed && (row.type === 'text' || row.type === 'autonumber'), ...(computed ? { readOnly: true } : {}),
  };
}

/** The SQL of a field for the row with this alias. */
export function columnExpr(field: FieldDef, alias = 't'): string {
  if (field.sql) return field.sql(alias);
  if (!field.custom) return `${alias}."${field.key}"`;
  const raw = `${alias}.custom->>'${field.key}'`;
  switch (field.type) {
    case 'number': case 'currency': case 'percent': return `(${raw})::numeric`;
    case 'date': return `(${raw})::date`;
    case 'datetime': return `(${raw})::timestamptz`;
    case 'boolean': return `(${raw})::boolean`;
    case 'lookup': return `(${raw})::uuid`;
    case 'multipicklist': case 'tags': return `array(select jsonb_array_elements_text(coalesce(${alias}.custom->'${field.key}', '[]'::jsonb)))`;
    default: return `(${raw})`;
  }
}
/** The worked-out fields of a record type as columns of a select, under names no stored column has. */
export const computedSelect = (fields: FieldDef[], alias = 't') => fields.filter((f) => f.sql).map((f) => `, ${f.sql!(alias)} as "=${f.key}"`).join('');
export const computedKey = (f: FieldDef) => `=${f.key}`;

// ---------- Formulas and totals ----------

export interface Linked { key: string; label: string; plural: string; base: Pick<ObjectDef, 'restrictedField' | 'rowFilter' | 'ownAccessRule' | 'fields'>; fields: FieldDef[]; fieldMap: Map<string, FieldDef> }
type FilterSql<T> = (object: T, filter: Filter, alias: string) => string;
const NUMBERS: FieldType[] = ['number', 'currency', 'percent']; const DATES: FieldType[] = ['date', 'datetime'];
const nullOf = (type: FieldType) => `null::${NUMBERS.includes(type) ? 'numeric' : type === 'date' ? 'date' : type === 'datetime' ? 'timestamptz' : type === 'boolean' ? 'boolean' : 'text'}`;
export const TYPES_OF_KIND: Partial<Record<Kind, FieldType[]>> = { number: NUMBERS, text: ['text'], date: ['date'], datetime: ['date', 'datetime'], boolean: ['boolean'] };
const MOST_SQL = 30_000;
/** Rows of these types are not everybody's to see, so a number or value taken from them would tell what the row hides. */
const closedType = (o: Linked) => Boolean(o.base.rowFilter || o.base.ownAccessRule);

/** Gives every formula and total its SQL. One that cannot work (a field it reads is gone, it reads itself) stays empty and says why in `problem`. */
export function linkComputed<T extends Linked>(objects: Map<string, T>, options: (list: string) => PicklistOption[], filterSql: FilterSql<T>): void {
  const state = new Map<FieldDef, 'open' | 'done'>();
  const env = (o: T): FormulaEnv => ({ object: o, objectOf: (k) => objects.get(k), options, column: (f, alias) => (f.type === 'time' && !f.custom ? `to_char(${columnExpr(f, alias)}, 'HH24:MI')` : columnExpr(f, alias)) });
  const source = (field: FieldDef, o: T, from: FieldDef, own: T) => {
    settle(o, from); if (from.problem) throw new FormulaError(`“${from.label}” does not work: ${from.problem}`);
    const { types, fields } = field.needs!(); const its = from.needs?.();
    if (o !== own) types.add(o.key); for (const k of its?.types ?? []) types.add(k); if (from.custom) fields.push(from, ...(its?.fields ?? []));
    if (from.kind || from.display === 'masked') throw new FormulaError(`“${from.label}” is protected, so no other field can show it or count it.`);
    if (from.sensitive) field.sensitive = true;
  };
  const settle = (o: T, field: FieldDef): void => {
    if (!field.formula && !field.rollup) return; const at = state.get(field); if (at === 'done') return; if (at === 'open') throw new FormulaError(`“${field.label}” would depend on itself.`);
    state.set(field, 'open'); const needs = { types: new Set<string>(), fields: [] as FieldDef[] }; field.needs = () => needs;
    try {
      field.sql = field.formula ? formula(o, field) : total(o, field, field.rollup!);
      if (field.sql('t').length > MOST_SQL) throw new FormulaError('This formula is too long to calculate. Use fewer fields.');
    } catch (error) { if (!(error instanceof FormulaError)) throw error; field.problem = error.message; field.sql = () => nullOf(field.type); }
    state.set(field, 'done');
  };
  const formula = (o: T, field: FieldDef) => {
    const e = env(o); const tree = parseFormula(field.formula!);
    for (const f of fieldsIn(field.formula!, e)) {
      const holder = objects.get(f.object.key)!;
      if (f.via) { source(field, o, f.via, o); if (closedType(holder) || holder.base.restrictedField) throw new FormulaError(`Not every role can access ${holder.plural}, so other records can’t show their fields.`); }
      source(field, holder, f.field, o);
    }
    const { kind } = compileFormula(tree, e); if (!TYPES_OF_KIND[kind]?.includes(field.type)) throw new FormulaError(`The formula gives ${RESULT[kind] ?? 'a value that cannot be shown'}, not ${RESULT_OF_TYPE[field.type] ?? 'this kind of value'}.`);
    const cast = field.type === 'datetime' ? '::timestamptz' : ''; return (alias: string) => `(${compileFormula(tree, e, alias).sql})${cast}`;
  };
  const total = (o: T, field: FieldDef, r: NonNullable<FieldDef['rollup']>) => {
    const child = objects.get(r.object); if (!child) throw new FormulaError('The linked record type is no longer there.');
    if (closedType(child)) throw new FormulaError(`Not every role can access ${child.plural}, so they can’t be counted here.`);
    const link = child.fieldMap.get(r.field); if (link?.type !== 'lookup' || link.ref !== o.key) throw new FormulaError(`${child.plural} do not link to ${o.plural.toLowerCase()} through this field.`);
    const of = r.op === 'count' ? undefined : child.fieldMap.get(r.of ?? ''); if (r.op !== 'count' && !of) throw new FormulaError('Choose the field to add up.');
    if (of && !(NUMBERS.includes(of.type) || (DATES.includes(of.type) && (r.op === 'min' || r.op === 'max')))) throw new FormulaError(`“${of.label}” cannot be used for this.`);
    if (field.type !== (of && DATES.includes(of.type) ? of.type : field.type) || (!of && field.type !== 'number') || (of && NUMBERS.includes(of.type) && !NUMBERS.includes(field.type))) throw new FormulaError('The total type doesn’t match this field.');
    source(field, child, link, o); if (of) source(field, child, of, o); for (const f of r.filters ?? []) { const x = child.fieldMap.get(f.field); if (x) source(field, child, x, o); }
    return (alias: string) => {
      const c = `${alias}c`; if (c.length > 50) throw new FormulaError('This formula is too complex to calculate.');
      const value = !of ? 'count(*)::numeric' : r.op === 'sum' ? `coalesce(sum(${columnExpr(of, c)}), 0)` : r.op === 'avg' ? `round(avg(${columnExpr(of, c)}), 6)` : `${r.op}(${columnExpr(of, c)})`;
      const where = [`${columnExpr(link, c)} = ${alias}.id`, `${c}.agency_id = ${alias}.agency_id`, `${c}.deleted_at is null`, ...(child.base.restrictedField ? [`${c}."${child.base.restrictedField}" is not true`] : [])];
      const rules = (r.filters ?? []).map((f) => filterSql(child, f, c)); if (rules.length) where.push(`(${rules.join(r.match === 'or' ? ' or ' : ' and ')})`);
      return `(select ${value} from ${tableOf(child.key)} ${c} where ${where.join(' and ')})`;
    };
  };
  for (const o of objects.values()) for (const f of o.fieldMap.values()) settle(o, f);
}
const RESULT: Partial<Record<Kind, string>> = { number: 'a number', text: 'text', date: 'a date', datetime: 'a date', boolean: 'yes or no', link: 'a linked record', choices: 'a list of values' };
const RESULT_OF_TYPE: Partial<Record<FieldType, string>> = { number: 'a number', currency: 'an amount', percent: 'a percent', text: 'text', date: 'a date', datetime: 'a date and time', boolean: 'yes or no' };
export { fieldAt };

// ---------- Who may see and change a field ----------

type Viewed = { key: string; fields: FieldDef[]; fieldMap: Map<string, FieldDef>; sections: SectionDef[]; listColumns: string[] };
/** This role always sees every field, so that a mistake here can be put right. */
export const OPEN_ROLE = 'agency_admin';
const closedTo = (ctx: Ctx, own: string, f: FieldDef, level: 'hidden' | 'read'): boolean => {
  // With more than one role a person may do what any of them allows: a field is closed only when every role closes it.
  const roles = ctx.role ? (ctx.role.held?.length ? ctx.role.held.map((r) => r.key) : [ctx.role.key]) : []; const open = !roles.length || roles.includes(OPEN_ROLE);
  const says = (x: FieldDef): 'hidden' | 'read' | undefined => { if (open || !x.access || (!x.custom && mustBeSeen(own, x.key))) return undefined; const all = roles.map((r) => x.access![r]); return all.some((v) => !v) ? undefined : all.includes('read') ? 'read' : 'hidden'; };
  if (level === 'read') return says(f) === 'read';
  return says(f) === 'hidden' || Boolean(f.needs?.().fields.some((x) => says(x) === 'hidden')) || [...(f.needs?.().types ?? [])].some((k) => k !== own && !ctx.can(`${k}.view`));
};
const guarded = new WeakMap<object, FieldDef[]>(); const views = new WeakMap<object, Map<string, unknown>>();
const guardedFields = (o: Viewed) => { let list = guarded.get(o); if (!list) { list = [...o.fieldMap.values()].filter((f) => f.access || f.needs); guarded.set(o, list); } return list; };
/** The keys of the fields this person's role may not see. */
export const hiddenFields = (ctx: Ctx, o: Viewed): string[] => guardedFields(o).filter((f) => closedTo(ctx, o.key, f, 'hidden')).map((f) => f.key);
/** A line of the audit trail as this person may read it: without the fields the role does not see. */
export function changesFor<C>(ctx: Ctx, o: Viewed | undefined, changes: Record<string, C> | null): Record<string, C> | null {
  const hidden = o && changes ? hiddenFields(ctx, o) : []; return hidden.length ? Object.fromEntries(Object.entries(changes!).filter(([k]) => !hidden.includes(k))) : changes;
}
/**
 * The record type as this person's role has it: the one rule on field access. For reading, a hidden field is not there and one the role may only
 * read cannot be edited. For writing (`write`), both stay, closed to what was typed, so that a new record still gets its default.
 */
export function fieldsFor<T extends Viewed>(ctx: Ctx, o: T, write = false): T {
  const list = guardedFields(o); if (!list.length) return o;
  const hidden = new Set(hiddenFields(ctx, o)); const read = new Set(list.filter((f) => closedTo(ctx, o.key, f, 'read')).map((f) => f.key)); if (!hidden.size && !read.size) return o;
  const id = `${write}|${[...hidden]}|${[...read]}`; const kept = views.get(o) ?? new Map<string, unknown>(); views.set(o, kept); const hit = kept.get(id) as T | undefined; if (hit) return hit;
  const shape = (f: FieldDef): FieldDef => (read.has(f.key) || (write && hidden.has(f.key)) ? { ...f, readOnly: true, required: false } : f); const there = (k: string) => write || !hidden.has(k);
  const view = {
    ...o, fields: o.fields.filter((f) => there(f.key)).map(shape), fieldMap: new Map([...o.fieldMap].filter(([k]) => there(k)).map(([k, f]) => [k, shape(f)])),
    sections: o.sections.map((s) => ({ ...s, fields: s.fields.filter(there) })), listColumns: o.listColumns.filter(there),
  };
  const own = [...hidden].filter((k) => !o.fieldMap.get(k)?.custom); if (!write && own.length) (view as { concealed?: string[] }).concealed = own;
  kept.set(id, view); return view;
}

/** The fields of the record type that this person's role keeps closed to changes, with their name. Nobody's change is dropped without a word. */
export const closedFields = (ctx: Ctx, o: Viewed): FieldDef[] => guardedFields(o).filter((f) => f.access && (closedTo(ctx, o.key, f, 'read') || closedTo(ctx, o.key, f, 'hidden')));

// ---------- The rules of a field's settings, checked on every save ----------

/** 9 is a digit, A a letter, * either; every other sign stands for itself. */
export const patternFits = (pattern: string, value: string) => value.length === pattern.length && [...pattern].every((p, i) => (p === '9' ? /\d/ : p === 'A' ? /[a-z]/i : p === '*' ? /[a-z0-9]/i : { test: (c: string) => c === p }).test(value[i]!));
const keyOf = (v: unknown) => (v === true ? 'true' : v === false ? 'false' : String(v));
/** The choices a dependent list offers for this answer to the field it depends on. Null: no limit. */
export const choicesFor = (field: FieldDef, parent: unknown): string[] | null => (field.dependsOn ? field.dependsOn.map[keyOf(parent)] ?? null : null);
interface Saving { value: (key: string) => unknown; changed: Set<string>; /** A person's screen, not the software's own work. */ person: boolean; today: string; dayOf: (moment: string) => string; labelOf: (field: FieldDef, value: string) => string }
export function settingProblems(fields: FieldDef[], s: Saving): Array<{ path: string; message: string }> {
  const out: Array<{ path: string; message: string }> = [];
  for (const f of fields) {
    const v = s.value(f.key); const say = (message: string) => out.push({ path: f.key, message: `${f.label}: ${message}` }); if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    const day = (x: unknown) => (typeof x === 'string' && x.length > 10 ? s.dayOf(x) : x instanceof Date ? s.dayOf(x.toISOString()) : String(x));
    if (s.changed.has(f.key)) {
      if (f.pattern && typeof v === 'string' && !patternFits(f.pattern, v)) say(f.patternMessage ?? `use the format ${f.pattern.replace(/9/g, '0')}.`);
      if (f.decimals !== undefined && typeof v === 'number' && Math.abs(v * 10 ** f.decimals - Math.round(v * 10 ** f.decimals)) > 1e-6) say(f.decimals ? `use ${count(f.decimals, 'decimal')} or fewer.` : 'enter a whole number.');
      // A moment that already happened is told to the minute, and only of what a person writes: what comes from outside is kept as sent.
      const past = f.dates === 'not_future' || (f.max === 0 && (f.type === 'date' || f.type === 'datetime'));
      if (past && f.type === 'datetime') { if (s.person && isAhead(String(v instanceof Date ? v.toISOString() : v))) say('this has not happened yet. Enter the date and time it happened.'); }
      else if (past && day(v) > s.today) say('enter today or an earlier date.');
      if (f.dates === 'not_past' && day(v) < s.today) say('enter today or a later date.');
    }
    if (f.after && (s.changed.has(f.key) || s.changed.has(f.after))) { const other = s.value(f.after); const from = fields.find((x) => x.key === f.after); if (from && other && day(v) < day(other)) say(`must not be before ${from.label}.`); }
    if (f.dependsOn && s.person && (s.changed.has(f.key) || s.changed.has(f.dependsOn.field))) {
      const parent = fields.find((x) => x.key === f.dependsOn!.field); if (!parent) continue; const at = s.value(parent.key);
      if (at === null || at === undefined || at === '') { say(`choose ${parent.label} first.`); continue; }
      const allowed = choicesFor(f, at); const wrong = allowed && [v].flat().map(String).find((x) => !allowed.includes(x)); if (wrong) say(`“${s.labelOf(f, wrong)}” isn’t valid for this ${parent.label}. Choose another.`);
    }
  }
  return out;
}
