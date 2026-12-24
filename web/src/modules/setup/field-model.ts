// What the setup of fields says and sends (api/src/modules/setup/fields.ts). The form keeps plain answers; `settingsOf` turns them into the settings of the field.
import type { FieldType } from '../../lib/types';

export const TYPE_LABEL: Record<string, string> = {
  text: 'Text', textarea: 'Text area', richtext: 'Rich text', number: 'Number', currency: 'Currency', percent: 'Percent', date: 'Date', datetime: 'Date/time', time: 'Time', boolean: 'Checkbox',
  picklist: 'Picklist', multipicklist: 'Picklist (multi-select)', tags: 'Tags', lookup: 'Lookup', user: 'User', email: 'Email', phone: 'Phone', url: 'URL', autonumber: 'Auto number',
};
export const OWN_TYPES = ['text', 'textarea', 'richtext', 'number', 'currency', 'percent', 'date', 'datetime', 'time', 'boolean', 'picklist', 'multipicklist', 'lookup', 'user', 'email', 'phone', 'url', 'tags', 'autonumber'] as const;
/** Kinds that are a plain type with its own way to enter and show it. */
export const SPECIAL: Record<string, { type: FieldType; display: string; label: string }> = { address: { type: 'textarea', display: 'address', label: 'Address' }, file: { type: 'lookup', display: 'file', label: 'File' }, masked: { type: 'text', display: 'masked', label: 'Text, masked' } };
export const typeWords = (f: { type: string; settings?: Record<string, unknown> }): string => Object.values(SPECIAL).find((s) => s.display === f.settings?.display)?.label ?? TYPE_LABEL[f.type] ?? f.type;
/** The answers with the type that is stored. */
export const plainType = (a: Answers): Answers => { const s = SPECIAL[a.type]; return s ? { ...a, type: s.type, display: s.display, ...(s.display === 'file' ? { ref: 'document' } : {}) } : a; };
export const LISTS = ['picklist', 'multipicklist']; export const NUMBERS = ['number', 'currency', 'percent']; export const DATES = ['date', 'datetime'];
/** Kinds of value that a formula can give, and a total. */
export const FORMULA_TYPES = ['text', 'number', 'currency', 'percent', 'date', 'datetime', 'boolean']; export const TOTAL_TYPES = [...NUMBERS, ...DATES];

export type Settings = Record<string, unknown> & { visibleWhen?: { field: string; in: Array<string | boolean> }; dependsOn?: { field: string; map: Record<string, string[]> }; access?: Record<string, 'hidden' | 'read'>; rollup?: { object: string; field: string; op: string; of?: string; filters?: unknown[]; match?: string }; numbering?: { prefix?: string; digits?: number } };
export interface SetupField {
  key: string; custom: boolean; label: string; standard_label: string; type: FieldType; help: string | null; required: boolean; always_required: boolean; set_by_product: boolean; sensitive: boolean; shown: boolean; standard_shown: boolean; changed: boolean;
  picklist: string | null; ref: string | null; section?: string | null; settings: Settings; version: number; state: 'on' | 'off' | 'deleted'; deleted_at?: string | null; deleted_by?: string | null; problem: string | null;
  /** Why everybody sees it, when hiding it would leave a care decision blind. */ must_show?: string | null; in_name?: boolean;
}
export interface Linked { object: string; field: string; label: string; by: string; numbers: Array<{ key: string; label: string; type: FieldType }> }
export interface FieldsData { /** Kinds of protected information. */ kinds: Array<{ value: string; label: string }>; object: { key: string; label: string; plural: string }; sections: Array<{ key: string; label: string }>; roles: Array<{ key: string; name: string; /** What the role can do with the record itself. */ most: 'edit' | 'read' | 'none' }>; linked: Linked[]; fields: SetupField[] }

export interface Answers {
  label: string; type: FieldType; how: 'typed' | 'formula' | 'total'; section?: string | null; help?: string; list: 'new' | 'shared'; values?: string; picklist?: string; ref?: string; formula?: string; link?: string; op?: string; of?: string;
  required?: boolean; quickAdd?: boolean; offFilters?: boolean; unique?: boolean; placeholder?: string; maxLength?: number; min?: number; max?: number; decimals?: number; display?: string; pattern?: string; patternMessage?: string; kind?: string; dates?: string; after?: string; default?: unknown;
  parent?: string; map?: Record<string, string[]>; when?: string; whenIn?: Array<string | boolean>; sensitive?: boolean; access?: Record<string, string>; prefix?: string; digits?: number; number_existing?: boolean;
}
export const linesOf = (text?: string) => (text ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
export const answersOf = (f: SetupField | null): Partial<Answers> => {
  if (!f) return { type: 'text', how: 'typed', list: 'new', digits: 4, op: 'count' }; const s = f.settings; const { formula, rollup, numbering, dependsOn, visibleWhen, access, required: _r, help: _h, ...rest } = s;
  return { ...(rest as Partial<Answers>), label: f.label, type: f.type, how: formula ? 'formula' : rollup ? 'total' : 'typed', section: f.section ?? undefined, help: f.help ?? '', list: 'shared', picklist: f.picklist ?? undefined, ref: f.ref ?? undefined, required: f.required, sensitive: f.sensitive, formula: formula as string | undefined,
    ...(rollup ? { link: `${rollup.object}.${rollup.field}`, op: rollup.op, of: rollup.of } : { op: 'count' }), parent: dependsOn?.field, map: dependsOn?.map, when: visibleWhen?.field, whenIn: visibleWhen?.in, access, prefix: numbering?.prefix, digits: numbering?.digits ?? 4 };
};
/** The settings that the answers mean. What a total was limited to before is kept: this form does not ask for it. */
export function settingsOf(a: Answers, was: SetupField | null): Settings {
  const s: Settings = { help: a.help?.trim() ?? '' }; if (a.sensitive) s.sensitive = true;
  if (a.type === 'autonumber') s.numbering = { prefix: a.prefix?.trim() ?? '', digits: a.digits ?? 4 };
  const access = Object.fromEntries(Object.entries(a.access ?? {}).filter(([, v]) => v === 'hidden' || v === 'read')) as Record<string, 'hidden' | 'read'>; if (Object.keys(access).length) s.access = access; if (a.when) s.visibleWhen = { field: a.when, in: a.whenIn ?? [] };
  if (a.how === 'formula') return { ...s, formula: a.formula ?? '', ...(a.decimals !== undefined ? { decimals: a.decimals } : {}) };
  if (a.how === 'total') { const [object = '', field = ''] = (a.link ?? '').split('.'); const old = was?.settings.rollup; return { ...s, rollup: { object, field, op: a.op ?? 'count', ...(a.op !== 'count' && a.of ? { of: a.of } : {}), ...(old?.filters && old.object === object ? { filters: old.filters, match: old.match } : {}) } }; }
  const keep = ['quickAdd', 'offFilters', 'required', 'unique', 'placeholder', 'maxLength', 'min', 'max', 'decimals', 'display', 'pattern', 'patternMessage', 'kind', 'dates', 'after', 'default', 'ref'] as const; for (const k of keep) { const v = a[k]; if (v !== undefined && v !== null && v !== '' && !(v === false && k !== 'default')) s[k] = v; }
  if (LISTS.includes(a.type) && (was || a.list === 'shared') && a.picklist) s.picklist = a.picklist;
  if (a.parent && LISTS.includes(a.type)) s.dependsOn = { field: a.parent, map: Object.fromEntries(Object.entries(a.map ?? {}).filter(([, v]) => v?.length)) };
  return s;
}
/** Where a message of the server stands in the form. */
export const PLACE: Record<string, string> = { rollup: 'link', dependsOn: 'parent', visibleWhen: 'when', numbering: 'prefix', access: 'access' };
