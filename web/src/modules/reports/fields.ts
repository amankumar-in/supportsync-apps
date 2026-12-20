// Field names inside a report: "county", "member_id.county", "care_manager_id.team", "calc:age", "bucket:age_band".
import { SYSTEM_FIELDS } from '../../lib/meta';
import type { FieldDef, ObjectDef } from '../../lib/types';
import type { ReportDefinition } from './api';

export type ValueKind = 'text' | 'number' | 'date' | 'yesno' | 'choice' | 'record' | 'person' | 'bucket' | 'other';
export interface PathInfo { label: string; shortLabel: string; kind: ValueKind; field?: FieldDef; object?: ObjectDef }
type GetObject = (key: string) => ObjectDef | undefined;

const SYSTEM_KEYS = ['owner_id', 'created_at', 'updated_at', 'created_by'];

export function kindOf(field: FieldDef): ValueKind {
  switch (field.type) {
    case 'number': case 'currency': case 'percent': return 'number';
    case 'date': case 'datetime': return 'date';
    case 'boolean': return 'yesno';
    case 'picklist': case 'multipicklist': return 'choice';
    case 'lookup': return 'record';
    case 'user': return 'person';
    case 'json': return 'other';
    default: return 'text';
  }
}

export function reportFields(def: ObjectDef): FieldDef[] {
  return [...def.fields.filter((f) => f.type !== 'json'), ...SYSTEM_KEYS.map((k) => SYSTEM_FIELDS[k]!)];
}

/** What a field name means: its label, kind and definition. Returns null for a name that no longer exists. */
export function pathInfo(getObject: GetObject, definition: Pick<ReportDefinition, 'object' | 'calcs' | 'buckets'>, ref: string): PathInfo | null {
  if (ref.startsWith('calc:')) {
    const calc = definition.calcs.find((c) => c.id === ref.slice(5));
    return calc ? { label: calc.label, shortLabel: calc.label, kind: calc.format === 'text' ? 'text' : 'number' } : null;
  }
  if (ref.startsWith('bucket:')) {
    const bucket = definition.buckets.find((b) => b.id === ref.slice(7));
    return bucket ? { label: bucket.label, shortLabel: bucket.label, kind: 'bucket' } : null;
  }
  let object = getObject(definition.object);
  const labels: string[] = [];
  const parts = ref.split('.');
  for (let i = 0; i < parts.length; i += 1) {
    if (!object) return null;
    const key = parts[i]!;
    const field: FieldDef | undefined = object.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key];
    if (!field) return null;
    labels.push(field.label);
    if (i === parts.length - 1) return { label: labels.join(' › '), shortLabel: field.label, kind: kindOf(field), field, object };
    if (field.type === 'user') {
      const next = parts[i + 1];
      return { label: [...labels, next === 'team' ? 'Team' : 'Name'].join(' › '), shortLabel: `${field.label} ${next === 'team' ? 'team' : 'name'}`, kind: 'text' };
    }
    object = field.ref ? getObject(field.ref) : undefined;
  }
  return null;
}

export interface FieldNode { key: string; title: string; kind: ValueKind; help?: string; selectable: boolean; children?: FieldNode[]; isLeaf: boolean; search: string }

/** The tree of fields a report on `rootKey` can use: its own fields, then fields of linked records two links deep. */
export function fieldTree(getObject: GetObject, can: (permission: string) => boolean, rootKey: string, canSensitive: boolean): FieldNode[] {
  const build = (object: ObjectDef, prefix: string, trail: string, depth: number): FieldNode[] =>
    reportFields(object)
      .filter((f) => canSensitive || !f.sensitive)
      .map((field) => {
        const key = `${prefix}${field.key}`;
        const label = trail ? `${trail} › ${field.label}` : field.label;
        const node: FieldNode = { key, title: field.label, kind: kindOf(field), help: field.help, selectable: true, isLeaf: true, search: label.toLowerCase() };
        if (field.type === 'user') {
          node.isLeaf = false;
          node.children = [
            { key: `${key}.name`, title: 'Name', kind: 'text', selectable: true, isLeaf: true, search: `${label} name`.toLowerCase() },
            { key: `${key}.team`, title: 'Team', kind: 'text', selectable: true, isLeaf: true, search: `${label} team`.toLowerCase() },
          ];
        } else if (field.type === 'lookup' && field.ref && depth < 2) {
          const target = getObject(field.ref);
          if (target && can(`${target.key}.view`)) {
            node.isLeaf = false;
            node.children = build(target, `${key}.`, label, depth + 1);
          }
        }
        return node;
      });
  const root = getObject(rootKey);
  return root ? build(root, '', '', 0) : [];
}

export function filterTree(nodes: FieldNode[], text: string): FieldNode[] {
  const q = text.trim().toLowerCase();
  if (!q) return nodes;
  const walk = (list: FieldNode[]): FieldNode[] =>
    list.flatMap((node) => {
      const kids = node.children ? walk(node.children) : [];
      if (node.search.includes(q) || kids.length) return [{ ...node, children: kids.length ? kids : node.search.includes(q) ? undefined : [], isLeaf: !kids.length }];
      return [];
    });
  return walk(nodes);
}

export const KIND_WORDS: Record<ValueKind, string> = { text: 'Text', number: 'Number', date: 'Date', yesno: 'Yes or no', choice: 'Choice', record: 'Linked record', person: 'Person', bucket: 'Ranges', other: 'Other' };
