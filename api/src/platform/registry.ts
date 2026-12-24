import type { FieldDef, ObjectDef, PicklistOption } from './types.js';

const objects = new Map<string, ObjectDef>();
const picklists = new Map<string, { label: string; options: PicklistOption[]; locked?: boolean }>();

/** A worked-out field is read where the record's row is called `t`. A table of its own under that name would be read instead of the record,
 *  and the field would be empty without any error. */
const TAKES_T = /(\b(from|join)\s+(lateral\s+)?[a-z_][a-z0-9_."]*|\))\s+(as\s+)?t\b(?![.\w])/i;
export const takesRecordName = (sql: string): boolean => TAKES_T.test(sql);

export function defineObject(def: ObjectDef): ObjectDef {
  if (objects.has(def.key)) throw new Error(`Record type ${def.key} is defined twice`);
  if (!/^[a-z][a-z0-9_]*$/.test(def.key)) throw new Error(`Bad record type key ${def.key}`);
  const keys = new Set<string>();
  for (const field of def.fields) {
    if (!/^[a-z][a-z0-9_]*$/.test(field.key)) throw new Error(`Bad field key ${def.key}.${field.key}`);
    if (keys.has(field.key)) throw new Error(`Field ${def.key}.${field.key} is defined twice`);
    keys.add(field.key);
    if (field.sql && takesRecordName(field.sql('t'))) throw new Error(`Field ${def.key}.${field.key} gives a table of its own the name t, which is the record itself`);
  }
  if (def.numberPrefix && !keys.has('number')) {
    def.fields.unshift({ key: 'number', label: `${def.label} number`, type: 'autonumber', readOnly: true, searchable: true });
  }
  // What can be restricted can also carry sensitive tags (platform/sensitive.ts): the table then gets the rule and the sealing of db/tags.ts.
  if ((def.restrictedField || def.taggable) && (keys.has('member_id') || def.memberFrom !== undefined)) def.fields.push({ key: 'sensitive_tags', label: 'Sensitive tags', type: 'multipicklist', picklist: 'sensitive_tag', readOnly: true });
  objects.set(def.key, def);
  return def;
}

/**
 * Dropdown lists. Agencies can rename, recolour, reorder, add and retire values in Setup unless the
 * list is locked (values the software's own logic or an outside standard depends on).
 */
export function definePicklist(key: string, label: string, options: Array<PicklistOption | string>, locked = false): void {
  if (picklists.has(key)) throw new Error(`Dropdown list ${key} is defined twice`);
  picklists.set(key, {
    label,
    locked,
    options: options.map((o) => (typeof o === 'string' ? { value: slug(o), label: o } : o)),
  });
}

export const slug = (label: string) =>
  label.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export const getObject = (key: string) => objects.get(key);
export const allObjects = () => [...objects.values()];
export const getPicklist = (key: string) => picklists.get(key);
export const allPicklists = () => [...picklists.entries()].map(([key, value]) => ({ key, ...value }));

export function fieldOf(def: ObjectDef, key: string): FieldDef | undefined {
  return def.fields.find((f) => f.key === key);
}

/** Checked at start-up so a typo in a definition fails loudly instead of at a user's click. */
export function validateRegistry(): void {
  for (const def of objects.values()) {
    for (const field of def.fields) {
      if ((field.type === 'picklist' || field.type === 'multipicklist') && (!field.picklist || !picklists.has(field.picklist))) {
        throw new Error(`${def.key}.${field.key}: unknown dropdown list ${field.picklist}`);
      }
      if (field.type === 'lookup' && (!field.ref || !objects.has(field.ref))) {
        throw new Error(`${def.key}.${field.key}: unknown record type ${field.ref}`);
      }
    }
    const known = new Set([...def.fields.map((f) => f.key), 'owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by']);
    for (const section of def.sections) for (const f of section.fields) if (!known.has(f)) throw new Error(`${def.key} layout: unknown field ${f}`);
    for (const f of def.listColumns) if (!known.has(f)) throw new Error(`${def.key} columns: unknown field ${f}`);
    for (const rel of def.related ?? []) {
      const other = objects.get(rel.object);
      if (!other) throw new Error(`${def.key} related: unknown record type ${rel.object}`);
      if (!other.fields.some((f) => f.key === rel.field)) throw new Error(`${def.key} related: ${rel.object}.${rel.field} missing`);
    }
    if (def.stageField && !known.has(def.stageField)) throw new Error(`${def.key}: unknown stage field`);
    if (def.nameField && !known.has(def.nameField)) throw new Error(`${def.key}: unknown name field`);
  }
}
