// How a field that is kept encrypted (FieldDef.sealed) is written and asked for. The same for lists, reports, search and imports.
import { textFile } from '../db/files.js';
import { matchKey, sealValue } from '../db/tags.js';
import { badRequest } from '../lib/errors.js';
import type { FieldDef } from './types.js';

const TEXT = new Set(['text', 'textarea', 'richtext', 'email', 'phone', 'url']);
export const isText = (f: Pick<FieldDef, 'type'>): boolean => TEXT.has(f.type);
/** A value in the form it is stored in. */
export function sealedAs(agencyId: string, field: Pick<FieldDef, 'type' | 'sealed'>, value: unknown): unknown {
  if (value === null || value === undefined || value === '') return value; if (field.type === 'json') return JSON.stringify({ sealed: sealValue(agencyId, JSON.stringify(value), 'j') });
  return field.sealed === 'file' ? textFile(agencyId, String(value)) : sealValue(agencyId, String(value));
}
/** For a write that does not go through the engine: the same values with those of encrypted fields as they are stored, each number with its key. */
export function storedValues(agencyId: string, fields: Array<Pick<FieldDef, 'key' | 'type' | 'sealed' | 'custom'>>, values: Record<string, unknown>): Record<string, unknown> {
  const out = { ...values };
  for (const f of fields) if (f.sealed && !f.custom && f.key in values) {
    const v = values[f.key]; out[f.key] = sealedAs(agencyId, f, v); if (f.sealed === true) out[`${f.key}__match`] = v === null || v === undefined || v === '' ? null : matchKey(agencyId, f.key, String(v));
  }
  return out;
}
/** A filter on such a field. `col` is the column as this person may ask about it, `match` the column with its key. */
export function sealedFilter(field: Pick<FieldDef, 'label' | 'sealed' | 'key'>, agencyId: string, filter: { op: string; value?: unknown }, col: string, match: string, p: (v: unknown) => string): string {
  const list = [filter.value].flat().filter((v) => v !== undefined && v !== null && v !== '').map(String); const empty = `${col} is null`;
  if (filter.op === 'is_empty' || (filter.op === 'eq' && !list.length)) return empty; if (filter.op === 'is_not_empty' || (filter.op === 'ne' && !list.length)) return `${col} is not null`;
  if (field.sealed === true) {
    if (!list.length) return 'true'; const same = `(${col} is not null and ${match} = any(${p(list.map((v) => matchKey(agencyId, field.key, v)))}::text[]))`;
    if (['eq', 'in', 'contains'].includes(filter.op)) return same; if (['ne', 'not_in', 'not_contains'].includes(filter.op)) return `not ${same}`;
  }
  throw badRequest(field.sealed === true ? `“${field.label}” is stored encrypted. Filter by the whole number, or by whether there is one.` : `“${field.label}” is stored encrypted. Filter by whether there is one.`);
}
/** Whether a word somebody searches for may be such a number: parts of it find nothing. */
export const mayBeNumber = (word: string): boolean => /\d/.test(word) && word.replace(/[^0-9a-z]/gi, '').length >= 4;
