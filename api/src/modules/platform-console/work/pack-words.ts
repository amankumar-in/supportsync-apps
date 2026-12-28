// The parts of a setup pack in words: which fields a person may type into, what an item holds in a few lines, and what differs between two of them. The fields and their choices come from the
// record types themselves, so a list that grows is offered here too. Precedents: Salesforce change set compare; the field forms of HubSpot's template editor.
import { fieldError } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { allPermissionKeys, permissionCatalog } from '../../../platform/permissions.js';
import { wordsOf } from '../../../platform/readable.js';
import { getObject, getPicklist } from '../../../platform/registry.js';
import type { FieldDef } from '../../../platform/types.js';
import { ruleEntry, ruleProblem, rulesForType, ruleText } from '../../programs/rule-catalog.js';
import { STARTER_PROGRAMS } from '../../programs/starter-catalog.js';
import { lineWords, plainLines } from '../../setup/history-words.js';
import { compareVersions, itemHash } from '../packs/diff.js';
import { SECTION_LABELS, type ItemSource, type PackContent, type PackItem, type SectionKey } from '../packs/safety.js';
import { EXPIRED } from '../packs/sections.js';

type Data = Record<string, unknown>;
export interface Choice { value: string; label: string; group?: string }
export interface EditField { key: string; label: string; type: 'text' | 'area' | 'number' | 'yes_no' | 'date' | 'choice' | 'choices' | 'values'; required?: boolean; max?: number; from?: number; to?: number; choices?: Choice[]; /** What a new item starts with. */ start?: unknown; /** Only when the item is new: it decides what the item is. */ fixed?: boolean }

/** The record type behind a section, for the names of its fields and their choices. */
const OBJECT: Partial<Record<SectionKey, string>> = { programs: 'program', appointment_types: 'appointment_type', task_templates: 'task_template', holidays: 'agency_holiday', care_goals: 'care_plan_template', care_plans: 'care_plan_set', document_templates: 'document_template', message_templates: 'message_template', service_codes: 'service_code', courses: 'training_course', need_categories: 'need_category', note_rules: 'note_type_rule', forms: 'form_definition' };
/** What a person types into. Everything else is shown in words and taken as a whole from another pack or version. */
const TYPED: Partial<Record<SectionKey, string[]>> = {
  programs: ['name', 'code', 'type', 'description', 'word_member', 'word_episode', 'word_visit', 'closing_steps'],
  task_templates: ['name', 'subject', 'type', 'priority', 'due_in_days', 'description', 'subtask_list', 'active'],
  holidays: ['name', 'date', 'repeats_yearly', 'closed', 'notes'],
  message_templates: ['name', 'channel', 'purpose', 'language', 'subject', 'body', 'active'],
  document_templates: ['name', 'kind', 'language', 'description', 'body', 'summary', 'what_it_means'],
  service_codes: ['code', 'modifier_1', 'modifier_2', 'name', 'description', 'member_name', 'member_name_es', 'program_type', 'unit_rule', 'telehealth', 'outreach', 'source', 'status'],
  courses: ['title', 'issuer', 'category', 'format', 'link', 'language', 'hours', 'recurrence_months', 'description', 'attestation_text'],
  need_categories: ['name', 'name_es', 'services', 'position'],
};
const TEXTS: FieldDef['type'][] = ['textarea', 'richtext'];
const programTypes = (): Choice[] => STARTER_PROGRAMS.map((p) => ({ value: p.type, label: p.name }));
const optionsOf = (list: string | undefined): Choice[] => (list ? getPicklist(list)?.options ?? [] : []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
const permissions = (): Choice[] => { const c = permissionCatalog(); const verbs: Record<string, string> = { view: 'View', create: 'Add', edit: 'Edit', delete: 'Delete', export: 'Export', print: 'Print', approve: 'Approve', import: 'Import' }; const all = new Set(allPermissionKeys()); return [...c.special.map((p) => ({ value: p.key as string, label: p.label as string, group: p.group as string })), ...c.objects.flatMap((o) => c.actions.map((a) => ({ value: `${o.key}.${a}`, label: `${verbs[a] ?? a} ${o.label.toLowerCase()}`, group: o.label })))].filter((p) => all.has(p.value)); };

const typed = (f: FieldDef): EditField => ({ key: f.key, label: f.label, required: f.required, max: f.maxLength ?? (TEXTS.includes(f.type) ? 20_000 : 300), from: f.min, to: f.max,
  type: f.type === 'picklist' ? 'choice' : f.type === 'multipicklist' ? 'choices' : f.type === 'boolean' ? 'yes_no' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : TEXTS.includes(f.type) ? 'area' : 'text', ...(f.picklist ? { choices: optionsOf(f.picklist) } : {}), ...(f.default !== undefined ? { start: f.default } : {}) });
/** The form of one item, or null where the section is shown in words only. */
export function fieldsFor(section: SectionKey, item?: PackItem | null): EditField[] | null {
  if (TYPED[section]) return TYPED[section]!.flatMap((k) => { const f = getObject(OBJECT[section]!)?.fields.find((x) => x.key === k); return f ? [typed(f)] : []; });
  if (section === 'roles') return [{ key: 'name', label: 'Name', type: 'text', required: true, max: 80 }, { key: 'description', label: 'Description', type: 'area', max: 500 }, { key: 'recordAccess', label: 'Records they see', type: 'choice', required: true, choices: permissionCatalog().recordAccess.map((r) => ({ value: r.key, label: r.label })) }, { key: 'permissions', label: 'Permissions', type: 'choices', choices: permissions() }];
  if (section === 'picklists') return [{ key: 'options', label: 'Values', type: 'values', required: true }];
  if (section === 'credential_rules') return [{ key: 'type', label: 'Credential', type: 'choice', required: true, fixed: true, choices: optionsOf('wf_credential_type') }, { key: 'when_expired', label: 'When it has expired', type: 'choice', required: true, choices: Object.entries(EXPIRED).map(([value, label]) => ({ value, label })) }];
  if (section === 'program_rules') {
    const e = item ? ruleEntry(String(item.data.rule_key)) : null; const value: EditField = !e || e.type === 'text' ? { key: 'value', label: 'Value', type: 'text', max: 200 } : e.type === 'number' ? { key: 'value', label: e.unit ? `Value, ${e.unit}` : 'Value', type: 'number', from: e.min, to: e.max } : { key: 'value', label: 'Value', type: 'choice', choices: e.type === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : e.choices ?? [] };
    return [{ key: 'program', label: 'Program', type: 'choice', required: true, fixed: true, choices: programTypes() }, { key: 'rule_key', label: 'Rule', type: 'choice', required: true, fixed: true, choices: STARTER_PROGRAMS.flatMap((p) => rulesForType(p.type).map((r) => ({ value: r.key, label: r.label, group: p.type }))) }, { ...value, required: true }, { key: 'source_document', label: 'Document', type: 'text', required: true, max: 300 }, { key: 'source_edition', label: 'Edition', type: 'text', max: 120 }, { key: 'source_page', label: 'Page', type: 'text', max: 60 }];
  }
  return null;
}

const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
/** What a person typed, checked against the form, over what the item held before. A part that the form does not show stays as it was. */
export function readData(section: SectionKey, given: Data, old: PackItem | null): Data {
  const fields = fieldsFor(section, old) ?? []; const out: Data = { ...(old?.data ?? {}) };
  for (const f of fields) {
    if (!old && !(f.key in given) && f.start !== undefined) out[f.key] = f.start;
    if (!(f.key in given) || (f.fixed && old)) continue; let v = given[f.key]; if (typeof v === 'string') v = v.trim();
    if (blank(v)) { if (f.required) throw fieldError(f.key, `${f.label} is required.`); delete out[f.key]; continue; }
    if (['text', 'area', 'choice'].includes(f.type) && typeof v !== 'string') throw fieldError(f.key, `${f.label} is not valid.`);
    if (typeof v === 'string' && f.max && v.length > f.max) throw fieldError(f.key, `${f.label} can have ${f.max} characters at most.`);
    if (f.type === 'number') { v = Number(v); if (!Number.isFinite(v)) throw fieldError(f.key, 'Enter a number.'); if (f.from !== undefined && Number(v) < f.from) throw fieldError(f.key, `The lowest value is ${f.from}.`); if (f.to !== undefined && Number(v) > f.to) throw fieldError(f.key, `The highest value is ${f.to}.`); if (section === 'program_rules') v = String(v); }
    if (f.type === 'date' && !(/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(`${String(v)}T00:00:00Z`)))) throw fieldError(f.key, 'Enter a date.');
    if (f.type === 'yes_no' && typeof v !== 'boolean') throw fieldError(f.key, 'Select yes or no.');
    if (f.type === 'choice' && f.choices && !f.choices.some((c) => c.value === v) && v !== old?.data[f.key]) throw fieldError(f.key, 'Select one of the values.');
    if (f.type === 'choices') { const had = new Set((old?.data[f.key] as string[] | undefined) ?? []); if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || (!had.has(x) && !f.choices!.some((c) => c.value === x)))) throw fieldError(f.key, 'Select from the list.'); v = [...new Set(v as string[])]; if (section === 'roles') (v as string[]).sort(); }
    if (f.type === 'values') v = readValues(v, (old?.data.options as Data[] | undefined) ?? []);
    out[f.key] = v;
  }
  for (const f of fields) if (f.required && blank(out[f.key]) && !(f.fixed && old)) throw fieldError(f.key, `${f.label} is required.`);
  if (section === 'program_rules') { const e = ruleEntry(String(out.rule_key)); const wrong = e ? ruleProblem(e, String(out.value)) : 'Rule is required.'; if (wrong) throw fieldError(e ? 'value' : 'rule_key', wrong); if (!old && !rulesForType(String(out.program)).some((r) => r.key === out.rule_key)) throw fieldError('rule_key', 'This rule does not belong to the program.'); }
  return out;
}
/** The values of a list in their order. A value keeps its stored word and everything set on it elsewhere; only its name and whether it is offered are typed here. */
function readValues(v: unknown, before: Data[]): Data[] {
  if (!Array.isArray(v) || !v.length || v.length > 500) throw fieldError('options', 'Add at least one value.');
  const out = v.map((x): Data => { const o = (x ?? {}) as Data; const label = String(o.label ?? '').trim(); if (!label || label.length > 120) throw fieldError('options', 'Every value needs a name of up to 120 characters.'); const value = String(o.value ?? '').trim() || label.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); if (!value) throw fieldError('options', `Use letters or numbers in “${label}”.`); const old = before.find((b) => b.value === value); return { ...(old ?? {}), value, label, ...(o.active === false ? { active: false } : old && 'active' in old ? { active: true } : {}) }; });
  if (new Set(out.map((o) => o.value)).size !== out.length || new Set(out.map((o) => String(o.label).toLowerCase())).size !== out.length) throw fieldError('options', 'The same value is listed twice.');
  return out;
}

// ---------- In words ----------
const LABELS: Record<string, string> = { subtask_list: 'Checklist', recordAccess: 'Records they see', permissions: 'Permissions', options: 'Values', when_expired: 'When it has expired', source_document: 'Document', source_edition: 'Edition', source_page: 'Page', value: 'Value', template_form: 'Note template', config: 'Content', fieldLabels: 'Names of fields', hiddenFields: 'Hidden fields', requiredFields: 'Required fields', listColumns: 'List columns', autoStart: 'Starts by itself', subjectObject: 'Works on', sharedRoles: 'Shared with', trigger: 'Starts when', actions: 'What it does', conditions: 'Only when', otherwise: 'Otherwise' };
const labelOf = (section: SectionKey) => (key: string): string => LABELS[key] ?? getObject(OBJECT[section] ?? '')?.fields.find((f) => f.key === key)?.label ?? wordsOf(key);
/** The content with stored words replaced by the ones people see, and the body of a workflow or rule laid open. */
function open(section: SectionKey, item: PackItem): Data {
  const { body, ...rest } = item.data; const flat: Data = { ...rest, ...(body && typeof body === 'object' ? (body as Data) : body === undefined ? {} : { body }) }; const fields = getObject(OBJECT[section] ?? '')?.fields ?? []; const own = section === 'roles' ? new Map(permissions().map((p) => [p.value, p.label])) : null;
  return Object.fromEntries(Object.entries(flat).map(([k, v]) => {
    if (own && k === 'permissions' && Array.isArray(v)) return [k, v.map((p) => own.get(String(p)) ?? String(p))];
    if (section === 'program_rules' && k === 'value') { const e = ruleEntry(String(item.data.rule_key)); return [k, e ? ruleText(e, String(v)) : v]; } if (section === 'credential_rules') return [k, EXPIRED[String(v)] ?? v];
    if (k === 'object' || k === 'subjectObject') return [k, getObject(String(v))?.plural ?? v]; if (k === 'subtask_list' || k === 'closing_steps') return [k, String(v).split('\n').filter(Boolean)];
    const list = optionsOf(fields.find((f) => f.key === k)?.picklist); if (!list.length) return [k, v]; const word = (x: unknown) => list.find((c) => c.value === x)?.label ?? x; return [k, Array.isArray(v) ? v.map(word) : word(v)];
  }));
}
/** What differs, one line for each part. */
export const changeLines = (section: SectionKey, before: PackItem, after: PackItem): string[] => { const a = open(section, before); const b = open(section, after); return plainLines({ ...a, ...refWords(before) }, { ...b, ...refWords(after) }, labelOf(section)).map(lineWords).slice(0, 20); };
const refWords = (i: PackItem): Data => Object.fromEntries(Object.entries(i.refs ?? {}).map(([k, r]) => [k === 'payer' ? 'health_plan' : k, r.name]));

const size = (v: unknown) => (Array.isArray(v) ? v.length : 0);
/** What an item holds, in a few lines, for the kinds that are not typed here. */
export function itemLines(section: SectionKey, item: PackItem): string[] {
  const d = item.data; const body = (d.body && typeof d.body === 'object' ? d.body : {}) as Data; const on = (k: unknown) => getObject(String(k))?.plural ?? null; const out: Array<string | null | undefined | false> = [];
  const refs = Object.values(item.refs ?? {}).map((r) => r.name); if (refs.length) out.push(refs.join(', '));
  if (section === 'workflows') out.push(`${count(size(body.phases), 'phase')}, ${count(size(body.steps), 'step')}`, on(d.subjectObject) && `Works on ${on(d.subjectObject)!.toLowerCase()}`);
  else if (section === 'automation_rules') out.push(d.description as string, on(d.object) && `Works on ${on(d.object)!.toLowerCase()}`, count(size(body.actions), 'action'), 'Arrives switched off');
  else if (section === 'approvals') out.push(d.description as string, on(d.object), size(body.steps) > 0 && count(size(body.steps), 'step'));
  else if (section === 'forms') { const pages = ((d.definition as Data | undefined)?.pages ?? []) as Array<{ sections?: Array<{ fields?: unknown[] }> }>; const parts = Array.isArray(pages) ? pages.flatMap((x) => x.sections ?? []) : []; out.push(d.description as string, `${count(parts.length, 'section')}, ${count(parts.reduce((n, x) => n + size(x.fields), 0), 'question')}`, 'Arrives as a draft'); }
  else if (section === 'record_types') out.push(typeof d.plural === 'string' && `Called ${d.plural}`, size(d.sections) > 0 && count(size(d.sections), 'page section'), size(d.hiddenFields) > 0 && count(size(d.hiddenFields), 'hidden field'), size(d.requiredFields) > 0 && count(size(d.requiredFields), 'required field'), Object.keys((d.fieldLabels ?? {}) as Data).length > 0 && count(Object.keys(d.fieldLabels as Data).length, 'renamed field'));
  else if (section === 'saved_views') { const c = (d.config ?? {}) as Data; out.push(on(d.object), count(size(c.filters), 'filter'), size(c.columns) > 0 && count(size(c.columns), 'column')); }
  else if (section === 'custom_fields') out.push(on(d.object), wordsOf(String(d.type)));
  else if (section === 'roles') out.push(d.description as string, count(size(d.permissions), 'permission'), permissionCatalog().recordAccess.find((r) => r.key === d.recordAccess)?.label);
  else if (section === 'picklists') out.push(count(size(d.options), 'value'));
  else if (section === 'care_plans') out.push(d.summary as string, count(size(d.goals), 'goal'));
  else if (section === 'reports') out.push(d.description as string);
  else if (section === 'credential_rules') out.push(EXPIRED[String(d.when_expired)] ?? null);
  else if (section === 'program_rules') { const e = ruleEntry(String(d.rule_key)); out.push(e ? ruleText(e, d.value === undefined ? null : String(d.value)) : null); }
  else if (section === 'holidays') out.push(usDay(String(d.date).slice(0, 10)), d.closed === false ? 'Open' : 'Closed');
  else if (section === 'task_templates') out.push(d.subject as string, typeof d.due_in_days === 'number' && `Due after ${count(d.due_in_days, 'day')}`, d.subtask_list ? `Checklist with ${count(String(d.subtask_list).split('\n').filter(Boolean).length, 'line')}` : null);
  else if (section === 'service_codes') out.push([d.code, d.modifier_1, d.modifier_2].filter(Boolean).join(' '));
  else out.push(typeof d.description === 'string' ? d.description : typeof d.subject === 'string' ? d.subject : typeof d.text === 'string' ? d.text : null);
  return out.filter((x): x is string => typeof x === 'string' && x.length > 0).map((x) => (x.length > 200 ? `${x.slice(0, 199).trimEnd()}…` : x));
}

const WHOSE: Record<ItemSource['kind'], string> = { law: 'Law', plan: 'Health plan or county', standard: 'Outside standard', supportsync: 'SupportSync' };
export const SOURCE_KINDS = Object.entries(WHOSE).map(([value, label]) => ({ value, label }));
export const sourceWords = (s: ItemSource | undefined) => (s ? { kind: s.kind, whose: WHOSE[s.kind], document: s.document, edition: s.edition, confirmed: s.confirmed, open: s.open ?? null } : null);

export interface Difference { id: string; section: SectionKey; sectionLabel: string; label: string; what: 'Added' | 'Changed' | 'Removed'; lines: string[] }
/** Two versions beside each other, in words. */
export function differences(from: PackContent['sections'], to: PackContent['sections']): Difference[] {
  return compareVersions(from, to).flatMap((s) => {
    const old = new Map((from[s.section] ?? []).map((i) => [i.key, i])); const next = new Map((to[s.section] ?? []).map((i) => [i.key, i])); const line = (key: string, label: string, what: Difference['what'], lines: string[]): Difference => ({ id: `${s.section}:${key}`, section: s.section, sectionLabel: SECTION_LABELS[s.section], label, what, lines });
    return [...s.items.filter((i) => i.change === 'added').map((i) => line(i.key, i.label, 'Added', itemLines(s.section, next.get(i.key)!))), ...s.items.filter((i) => i.change === 'changed').map((i) => line(i.key, i.label, 'Changed', changeLines(s.section, old.get(i.key)!, next.get(i.key)!))), ...s.wouldRemove.map((i) => line(i.key, i.label, 'Removed', []))];
  });
}
/** Whether two versions hold the same items. A new edition of a source alone is no reason to ask an agency anything. */
export const sameItems = (a: PackContent, b: PackContent): boolean => { const flat = (c: PackContent) => Object.entries(c.sections).flatMap(([k, items]) => (items ?? []).map((i) => `${k}:${i.key}:${itemHash(i)}`)).sort().join('|'); return flat(a) === flat(b); };

/** The roles every agency starts with, as items of a pack. */
export const roleItem = (key: string, name: string, description: string, access: string, list: string[]): PackItem => ({ key, label: name, data: { name, description, permissions: [...list].sort(), recordAccess: access } });
