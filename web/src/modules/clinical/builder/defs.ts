// Helpers for editing a form definition in the builder: names for things, new fields, moving and renaming,
// and turning rules into plain sentences.
import { allFields, conditionFields, tr, withText, type Condition, type ConditionOp, type FormDefinition, type FormField, type FormFieldType, type FormPage, type FormSection, type LText } from '../forms-eval';

export interface TypeInfo { type: FormFieldType; label: string; hint: string; group: 'Text and numbers' | 'Choices' | 'Dates' | 'Files and signatures' | 'Special' | 'Layout and results' }
export const FIELD_TYPES: TypeInfo[] = [
  { type: 'short_text', label: 'Short answer', hint: 'Single line', group: 'Text and numbers' },
  { type: 'long_text', label: 'Long answer', hint: 'Multiple lines', group: 'Text and numbers' },
  { type: 'rich_text', label: 'Formatted answer', hint: 'Bold, italic, and lists', group: 'Text and numbers' },
  { type: 'number', label: 'Number', hint: 'Number', group: 'Text and numbers' },
  { type: 'phone', label: 'Phone', hint: 'US phone', group: 'Text and numbers' },
  { type: 'email', label: 'Email', hint: 'Email', group: 'Text and numbers' },
  { type: 'address', label: 'Address', hint: 'Address', group: 'Text and numbers' },
  { type: 'person_name', label: 'Full name', hint: 'First, middle, last', group: 'Text and numbers' },
  { type: 'currency', label: 'Money', hint: 'Dollars and cents', group: 'Text and numbers' },
  { type: 'url', label: 'Web address', hint: 'Link', group: 'Text and numbers' },
  { type: 'single_choice', label: 'Choose one', hint: 'Single choice', group: 'Choices' },
  { type: 'multi_choice', label: 'Choose any', hint: 'Multiple choice', group: 'Choices' },
  { type: 'dropdown', label: 'Dropdown', hint: 'Dropdown', group: 'Choices' },
  { type: 'yes_no', label: 'Yes or no', hint: 'Yes or No', group: 'Choices' },
  { type: 'scale', label: 'Scale', hint: 'Numeric scale', group: 'Choices' },
  { type: 'matrix', label: 'Statement grid', hint: 'Rows with shared choices', group: 'Choices' },
  { type: 'grid', label: 'Grid', hint: 'Checkboxes, text, or lists', group: 'Choices' },
  { type: 'rating', label: 'Rating', hint: 'Stars or faces', group: 'Choices' },
  { type: 'slider', label: 'Slider', hint: 'Drag to a number', group: 'Choices' },
  { type: 'ranking', label: 'Ranking', hint: 'Put in order', group: 'Choices' },
  { type: 'date', label: 'Date', hint: 'Date', group: 'Dates' },
  { type: 'time', label: 'Time', hint: 'A time of day', group: 'Dates' },
  { type: 'datetime', label: 'Date and time', hint: 'Both together', group: 'Dates' },
  { type: 'date_range', label: 'Date range', hint: 'From and to', group: 'Dates' },
  { type: 'table', label: 'Repeating group', hint: 'Multiple entries', group: 'Special' },
  { type: 'file', label: 'File upload', hint: 'File, photo, or recording', group: 'Files and signatures' },
  { type: 'signature', label: 'Signature', hint: 'Signed after sending', group: 'Files and signatures' },
  { type: 'initials', label: 'Initials', hint: 'Signed after sending', group: 'Files and signatures' },
  { type: 'terms', label: 'Terms', hint: 'Text with “I accept”', group: 'Files and signatures' },
  { type: 'body_map', label: 'Body diagram', hint: 'Mark places', group: 'Special' },
  { type: 'barcode', label: 'Barcode or QR', hint: 'Type or scan', group: 'Special' },
  { type: 'unique_id', label: 'Unique ID', hint: 'Assigned automatically', group: 'Special' },
  { type: 'sequence', label: 'Number in order', hint: '1, 2, 3', group: 'Special' },
  { type: 'timestamp', label: 'Sent time', hint: 'Date submitted', group: 'Special' },
  { type: 'hidden', label: 'Hidden value', hint: 'Filled from the record', group: 'Special' },
  { type: 'lookup', label: 'Record lookup', hint: 'Record search', group: 'Special' },
  { type: 'heading', label: 'Heading', hint: 'Section title', group: 'Layout and results' },
  { type: 'instructions', label: 'Instructions', hint: 'Instructions text', group: 'Layout and results' },
  { type: 'image', label: 'Picture', hint: 'Display only', group: 'Layout and results' },
  { type: 'pdf', label: 'PDF', hint: 'A file from Documents', group: 'Layout and results' },
  { type: 'video', label: 'Video', hint: 'A file from Documents', group: 'Layout and results' },
  { type: 'divider', label: 'Divider', hint: 'Horizontal line', group: 'Layout and results' },
  { type: 'calculated', label: 'Calculation', hint: 'Calculated value', group: 'Layout and results' },
  { type: 'score', label: 'Score display', hint: 'Score display', group: 'Layout and results' },
];
/** Types that forms made earlier may still have, but that nobody adds any more. */
export const NOT_OFFERED: ReadonlySet<string> = new Set(['body_map']);
export const typeLabel = (type: string) => FIELD_TYPES.find((t) => t.type === type)?.label ?? type;
export const TYPE_GROUPS = ['Text and numbers', 'Choices', 'Dates', 'Files and signatures', 'Special', 'Layout and results'] as const;

export const CATEGORY_LABELS: Record<string, string> = { note_template: 'Note templates', instrument: 'Screening tools', assessment: 'Assessments', consent: 'Consents', intake: 'Intake', other: 'Other' };

export const LOOKUP_OBJECTS = [['member', 'Members'], ['organization', 'Organizations'], ['contact', 'Contacts'], ['user', 'Staff'], ['diagnosis', 'Problems and diagnoses'], ['medication', 'Medications'], ['service_code', 'Service codes']] as const;

export const PREFILL_SOURCES: Array<{ value: string; label: string }> = [
  ['member.first_name', 'Member: first name'], ['member.last_name', 'Member: last name'], ['member.full_name', 'Member: full name'], ['member.preferred_name', 'Member: preferred name'],
  ['member.date_of_birth', 'Member: date of birth'], ['member.age', 'Member: age'], ['member.phone', 'Member: phone'], ['member.email', 'Member: email'], ['member.cin', 'Member: Medi-Cal number (CIN)'],
  ['member.plan_member_id', 'Member: plan member ID'], ['member.spoken_language', 'Member: spoken language'], ['member.street', 'Member: street'], ['member.city', 'Member: city'], ['member.state', 'Member: state'], ['member.zip', 'Member: ZIP code'],
  ['member.pcp_name', 'Member: primary care provider'], ['episode.number', 'Episode: number'], ['episode.program_name', 'Episode: program'], ['episode.care_manager_name', 'Episode: care manager'], ['episode.enrolled_on', 'Episode: enrolled on'],
  ['staff.name', 'Staff: your name'], ['staff.credentials', 'Staff: your credentials'], ['staff.title', 'Staff: your title'], ['agency.name', 'Agency: name'], ['agency.phone', 'Agency: phone'], ['agency.npi', 'Agency: NPI'], ['today', 'Today’s date'],
].map(([value, label]) => ({ value: value!, label: label! }));
export const WRITEBACK_TARGETS: Array<{ value: string; label: string }> = [
  ['member.preferred_name', 'Member: preferred name'], ['member.phone', 'Member: phone'], ['member.phone_alt', 'Member: other phone'], ['member.email', 'Member: email'], ['member.spoken_language', 'Member: spoken language'],
  ['member.street', 'Member: street'], ['member.city', 'Member: city'], ['member.state', 'Member: state'], ['member.zip', 'Member: ZIP code'], ['member.housing_status', 'Member: housing status'], ['member.household_size', 'Member: household size'],
  ['member.pcp_name', 'Member: primary care provider'], ['member.best_time', 'Member: best time to reach'],
].map(([value, label]) => ({ value: value!, label: label! }));
export const CONTEXT_FACTS: Array<{ value: string; label: string; kind: 'number' | 'text' }> = [
  { value: '$ctx.member.age', label: 'Member’s age', kind: 'number' }, { value: '$ctx.member.sex_at_birth', label: 'Member’s sex at birth', kind: 'text' },
  { value: '$ctx.member.spoken_language', label: 'Member’s spoken language', kind: 'text' }, { value: '$ctx.member.housing_status', label: 'Member’s housing status', kind: 'text' },
];

export const FORMULA_FUNCTIONS: Array<[string, string]> = [
  ['sum(a, b, …)', 'Adds the answers'], ['mean(a, b, …)', 'Average'], ['min(a, b, …)', 'Smallest'], ['max(a, b, …)', 'Largest'], ['count(a, b, …)', 'How many are answered'],
  ['round(x, places)', 'Rounds a number'], ['floor(x)', 'Rounds down'], ['ceil(x)', 'Rounds up'], ['abs(x)', 'Removes a minus sign'], ['num(x)', 'Reads text as a number'],
  ['if(test, then, else)', 'Picks one of two values'], ['coalesce(a, b)', 'First one that is answered'], ['answered(x)', 'True when answered'], ['has(list, value)', 'True when a "choose any" answer includes the value'],
  ['len(x)', 'Length of text or a list'], ['concat(a, b, …)', 'Joins text'], ['today()', 'Today’s date'], ['age(date)', 'Age in years'], ['datediff(a, b, "days")', 'Time between two dates'], ['bmi(pounds, inches)', 'Body mass index'], ['score("name")', 'A score defined in this form'],
];

export const text = (value: LText | undefined | null) => tr(value, 'en');
export const hasSpanish = (def: FormDefinition) => def.languages.includes('es');
export function setLText(current: LText | undefined, lang: 'en' | 'es', value: string): LText | undefined {
  // The other languages of the text stay with it.
  const next = withText(current, lang, value);
  return next === '' ? undefined : next;
}
export const esText = (value: LText | undefined) => (typeof value === 'object' && value ? value.es ?? '' : '');

/** A short name that is safe to store: lowercase letters, numbers and underscores, starting with a letter. */
export function toKey(label: string, fallback = 'q'): string {
  const base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^([0-9])/, `${fallback}_$1`).slice(0, 40).replace(/_+$/g, '');
  return base || fallback;
}
export function uniqueKey(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(wanted)) return wanted;
  let n = 2;
  while (used.has(`${wanted}_${n}`)) n++;
  return `${wanted}_${n}`;
}

export function blankDefinition(key: string, title: string): FormDefinition {
  return { schema: 1, key, title, languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields: [] }] }], settings: { whoMayFill: ['staff'] }, license: { status: 'agency_owned' } };
}

const BLANK_PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
export function newField(type: FormFieldType, def: FormDefinition): FormField {
  const keys = allFields(def).map((f) => f.key);
  const info = FIELD_TYPES.find((t) => t.type === type)!;
  const key = uniqueKey(type === 'heading' ? 'heading' : type === 'instructions' ? 'note' : type === 'score' ? 'score_display' : type === 'calculated' ? 'calc' : `q${keys.length + 1}`, keys);
  const field: FormField = { key, type, label: type === 'heading' ? 'Heading' : type === 'instructions' ? 'Write the instructions here.' : `New question (${info.label.toLowerCase()})` };
  if (type === 'single_choice' || type === 'multi_choice' || type === 'dropdown') field.options = [{ value: 'option_1', label: 'First choice' }, { value: 'option_2', label: 'Second choice' }];
  if (type === 'matrix') { field.options = [{ value: 0, label: 'Never', score: 0 }, { value: 1, label: 'Sometimes', score: 1 }, { value: 2, label: 'Often', score: 2 }]; field.rows = [{ key: 'line_1', label: 'First statement' }, { key: 'line_2', label: 'Second statement' }]; }
  if (type === 'scale') field.scale = { min: 0, max: 10, minLabel: 'Not at all', maxLabel: 'Very much' };
  if (type === 'table') field.columns = [{ key: 'name', type: 'short_text', label: 'Name' }];
  if (type === 'calculated') { field.formula = '0'; field.label = 'Calculation'; }
  if (type === 'score') { field.score = def.scoring?.[0]?.key; field.label = 'Score'; }
  if (type === 'lookup') field.lookup = { object: 'organization' };
  if (type === 'ranking') field.options = [{ value: 'option_1', label: 'First choice' }, { value: 'option_2', label: 'Second choice' }];
  if (type === 'rating') field.scale = { min: 1, max: 5 };
  if (type === 'slider') field.scale = { min: 0, max: 100 };
  if (type === 'grid') { field.grid = { cell: 'checkbox' }; field.options = [{ value: 'option_1', label: 'First column' }, { value: 'option_2', label: 'Second column' }]; field.rows = [{ key: 'line_1', label: 'First line' }]; }
  if (type === 'terms') { field.label = 'Terms'; field.help = 'Write the terms here.'; }
  if (type === 'signature') field.label = 'Signature';
  if (type === 'initials') field.label = 'Initials';
  if (type === 'divider') field.label = 'Divider';
  if (type === 'image') { field.label = 'Picture'; field.image = BLANK_PICTURE; }
  if (type === 'body_map') field.label = 'Mark where it hurts';
  if (type === 'pdf') field.label = 'Please read';
  if (type === 'video') field.label = 'Please watch';
  return field;
}

// ----- Finding and moving things -----
export interface FieldSpot { page: number; section: number; index: number; field: FormField }
export function findField(def: FormDefinition, key: string): FieldSpot | null {
  for (let p = 0; p < def.pages.length; p++) for (let s = 0; s < def.pages[p]!.sections.length; s++) {
    const index = def.pages[p]!.sections[s]!.fields.findIndex((f) => f.key === key);
    if (index >= 0) return { page: p, section: s, index, field: def.pages[p]!.sections[s]!.fields[index]! };
  }
  return null;
}
export const sectionId = (page: FormPage, section: FormSection) => `sec:${page.key}:${section.key}`;
export function findSection(def: FormDefinition, id: string): { page: FormPage; section: FormSection } | null {
  for (const page of def.pages) for (const section of page.sections) if (sectionId(page, section) === id) return { page, section };
  return null;
}
export function moveItem<T>(list: T[], from: number, to: number) {
  if (to < 0 || to >= list.length || from === to) return;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item!);
}
/** Every section in reading order, for moving a question up or down across section edges. */
export function flatSections(def: FormDefinition): FormSection[] { return def.pages.flatMap((p) => p.sections); }

// ----- Renaming a question's short name everywhere it is used -----
function renameInCondition(c: Condition | undefined, from: string, to: string): Condition | undefined {
  if (!c) return c;
  if ('all' in c) return { all: c.all.map((x) => renameInCondition(x, from, to)!) };
  if ('any' in c) return { any: c.any.map((x) => renameInCondition(x, from, to)!) };
  if ('not' in c) return { not: renameInCondition(c.not, from, to)! };
  if (c.field === from) return { ...c, field: to };
  if (c.field.startsWith(`${from}.`)) return { ...c, field: to + c.field.slice(from.length) };
  return c;
}
const renameInFormula = (formula: string | undefined, from: string, to: string) => (formula ? formula.replace(new RegExp(`(?<![A-Za-z0-9_$."'])${from}(?![A-Za-z0-9_])`, 'g'), to) : formula);
export function renameFieldKey(def: FormDefinition, from: string, to: string) {
  const path = (p: string) => (p === from ? to : p.startsWith(`${from}.`) ? to + p.slice(from.length) : p);
  for (const page of def.pages) {
    page.showIf = renameInCondition(page.showIf, from, to);
    for (const section of page.sections) {
      section.showIf = renameInCondition(section.showIf, from, to);
      for (const field of section.fields) {
        if (field.key === from) field.key = to;
        field.showIf = renameInCondition(field.showIf, from, to); field.requiredIf = renameInCondition(field.requiredIf, from, to);
        if (field.formula) field.formula = renameInFormula(field.formula, from, to);
        if (field.validation?.notBeforeField === from) field.validation.notBeforeField = to;
      }
    }
  }
  for (const score of def.scoring ?? []) {
    score.items = score.items?.map(path); score.reverse = score.reverse?.map(path);
    if (score.weights) score.weights = Object.fromEntries(Object.entries(score.weights).map(([k, v]) => [path(k), v]));
    score.formula = renameInFormula(score.formula, from, to);
    for (const band of score.bands ?? []) band.when = renameInCondition(band.when, from, to);
  }
  for (const rule of def.alerts ?? []) rule.when = renameInCondition(rule.when, from, to)!;
  for (const rule of def.stops ?? []) rule.when = renameInCondition(rule.when, from, to)!;
  for (const rule of def.skips ?? []) rule.when = renameInCondition(rule.when, from, to)!;
  for (const rule of def.validations ?? []) { rule.when = renameInCondition(rule.when, from, to)!; rule.fields = rule.fields?.map(path); }
  for (const map of def.prefill ?? []) if (map.field === from) map.field = to;
  for (const map of def.writeback ?? []) if (map.field === from) map.field = to;
}
/** Removes a deleted question from scores, prefill and save-to-record lists. Rules that mention it are reported as problems. */
export function forgetField(def: FormDefinition, key: string) {
  for (const score of def.scoring ?? []) { score.items = score.items?.filter((i) => i !== key && !i.startsWith(`${key}.`)); score.reverse = score.reverse?.filter((i) => i !== key); if (score.weights) delete score.weights[key]; }
  if (def.prefill) def.prefill = def.prefill.filter((m) => m.field !== key);
  if (def.writeback) def.writeback = def.writeback.filter((m) => m.field !== key);
}

// ----- Rules in plain words -----
export const OPERATORS: Array<{ value: ConditionOp; label: string; needsValue: boolean; list?: boolean }> = [
  { value: 'eq', label: 'is', needsValue: true }, { value: 'ne', label: 'is not', needsValue: true },
  { value: 'in', label: 'is one of', needsValue: true, list: true }, { value: 'not_in', label: 'is none of', needsValue: true, list: true },
  { value: 'gt', label: 'is more than', needsValue: true }, { value: 'gte', label: 'is at least', needsValue: true },
  { value: 'lt', label: 'is less than', needsValue: true }, { value: 'lte', label: 'is at most', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true }, { value: 'answered', label: 'is answered', needsValue: false }, { value: 'not_answered', label: 'is empty', needsValue: false },
];

export interface Target { value: string; label: string; field?: FormField; kind: 'field' | 'row' | 'score' | 'fact' }
/** Everything a rule can look at: answers, lines of a grid, scores and facts about the member. */
export function conditionTargets(def: FormDefinition): Target[] {
  const out: Target[] = [];
  for (const field of allFields(def)) {
    if (['heading', 'instructions', 'score'].includes(field.type)) continue;
    const label = `${field.number ? `${field.number}. ` : ''}${text(field.label) || field.key}`;
    if (field.type === 'matrix') for (const row of field.rows ?? []) out.push({ value: `${field.key}.${row.key}`, label: `${label}: ${text(row.label)}`, field, kind: 'row' });
    else out.push({ value: field.key, label, field, kind: 'field' });
  }
  for (const score of def.scoring ?? []) {
    out.push({ value: `$score.${score.key}`, label: `Score: ${text(score.label) || score.key}`, kind: 'score' });
    out.push({ value: `$score.${score.key}.band`, label: `Score meaning: ${text(score.label) || score.key}`, kind: 'score' });
    if ((score.bands ?? []).some((b) => b.result)) out.push({ value: `$score.${score.key}.result`, label: `Score result: ${text(score.label) || score.key}`, kind: 'score' });
  }
  for (const fact of CONTEXT_FACTS) out.push({ value: fact.value, label: fact.label, kind: 'fact' });
  return out;
}
export function targetLabel(def: FormDefinition, path: string): string {
  return conditionTargets(def).find((t) => t.value === path)?.label ?? path;
}
function valueLabel(def: FormDefinition, path: string, value: unknown): string {
  const field = allFields(def).find((f) => f.key === path || path.startsWith(`${f.key}.`));
  const one = (v: unknown) => {
    if (field?.type === 'yes_no') return String(v) === 'yes' || v === true ? 'Yes' : 'No';
    const option = field?.options?.find((o) => String(o.value) === String(v));
    return option ? text(option.label) : String(v ?? '');
  };
  return Array.isArray(value) ? value.map(one).join(', ') : one(value);
}
export function describeCondition(def: FormDefinition, c: Condition | undefined): string {
  if (!c) return 'always';
  if ('all' in c) return c.all.length ? c.all.map((x) => wrap(def, x)).join(' and ') : 'always';
  if ('any' in c) return c.any.length ? c.any.map((x) => wrap(def, x)).join(' or ') : 'always';
  if ('not' in c) return `it is not true that ${wrap(def, c.not)}`;
  const op = OPERATORS.find((o) => o.value === c.op);
  return `“${targetLabel(def, c.field)}” ${op?.label ?? c.op}${op?.needsValue ? ` “${valueLabel(def, c.field, c.value)}”` : ''}`;
}
const wrap = (def: FormDefinition, c: Condition) => (('all' in c && c.all.length > 1) || ('any' in c && c.any.length > 1) ? `(${describeCondition(def, c)})` : describeCondition(def, c));

export interface LogicLine { kind: string; where: string; sentence: string; uses: string[]; select?: { kind: 'field'; key: string } | { kind: 'page'; key: string } | { kind: 'section'; page: string; key: string } }
/** Every rule in the form as a sentence, with the questions it depends on. */
export function logicLines(def: FormDefinition): LogicLine[] {
  const lines: LogicLine[] = [];
  const names = (c: Condition | undefined) => [...new Set(conditionFields(c))].map((p) => targetLabel(def, p));
  for (const page of def.pages) {
    const pageName = text(page.title) || `Page ${def.pages.indexOf(page) + 1}`;
    if (page.showIf) lines.push({ kind: 'Show a page', where: pageName, sentence: `Show the page “${pageName}” when ${describeCondition(def, page.showIf)}.`, uses: names(page.showIf), select: { kind: 'page', key: page.key } });
    for (const section of page.sections) {
      const sectionName = text(section.title) || 'Untitled section';
      if (section.showIf) lines.push({ kind: 'Show a section', where: sectionName, sentence: `Show the section “${sectionName}” when ${describeCondition(def, section.showIf)}.`, uses: names(section.showIf), select: { kind: 'section', page: page.key, key: section.key } });
      for (const field of section.fields) {
        const name = text(field.label) || field.key;
        if (field.showIf) lines.push({ kind: 'Show a question', where: name, sentence: `Show “${name}” when ${describeCondition(def, field.showIf)}.`, uses: names(field.showIf), select: { kind: 'field', key: field.key } });
        if (field.requiredIf) lines.push({ kind: 'Require an answer', where: name, sentence: `“${name}” must be answered when ${describeCondition(def, field.requiredIf)}.`, uses: names(field.requiredIf), select: { kind: 'field', key: field.key } });
        if (field.type === 'calculated' && field.formula) lines.push({ kind: 'Calculation', where: name, sentence: `“${name}” is calculated as: ${field.formula}`, uses: [], select: { kind: 'field', key: field.key } });
      }
    }
  }
  for (const rule of def.skips ?? []) {
    const target = def.pages.find((p) => p.key === rule.target);
    lines.push({ kind: 'Skip', where: 'Skip rule', sentence: `${rule.action === 'end' ? 'End the form' : `Jump to the page “${text(target?.title) || rule.target || '?'}”`} when ${describeCondition(def, rule.when)}.`, uses: names(rule.when) });
  }
  for (const rule of def.stops ?? []) lines.push({ kind: 'Stop early', where: 'Stop rule', sentence: `Stop the form with no score when ${describeCondition(def, rule.when)}. The person sees: “${text(rule.message)}”`, uses: names(rule.when) });
  for (const rule of def.alerts ?? []) lines.push({ kind: 'Alert', where: 'Alert', sentence: `Raise an alert${rule.task ? ' and create a follow-up task' : ''} when ${describeCondition(def, rule.when)}: “${text(rule.message)}”`, uses: names(rule.when) });
  for (const rule of def.validations ?? []) lines.push({ kind: rule.level === 'warning' ? 'Warning' : 'Check', where: 'Check across answers', sentence: `${rule.level === 'warning' ? 'Warn' : 'Block completion'} when ${describeCondition(def, rule.when)}: “${text(rule.message)}”`, uses: names(rule.when) });
  for (const score of def.scoring ?? []) for (const band of score.bands ?? []) if (band.when) lines.push({ kind: 'Score range', where: text(score.label), sentence: `The range “${text(band.label)}” (${band.min} to ${band.max}) applies only when ${describeCondition(def, band.when)}.`, uses: names(band.when) });
  return lines;
}

export function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  URL.revokeObjectURL(url);
}

const WHAT: Record<string, string> = {
  type: 'kind of question', label: 'wording', help: 'help text', note: 'printed note', required: 'required', requiredIf: 'required-when rule', showIf: 'show-when rule', options: 'choices or points', validation: 'checks',
  formula: 'formula', rows: 'lines', columns: 'columns', scale: 'scale', scoreMap: 'points', sensitive: 'restricted setting', title: 'title', scoring: 'scoring', alerts: 'alerts', stops: 'stop rules', skips: 'skip rules',
  validations: 'checks across answers', prefill: 'prefill', writeback: 'save to record', settings: 'settings', languages: 'languages', words: 'button and message texts', video: 'video', document: 'PDF', image: 'picture', order: 'order of questions',
};
export const changeWord = (prop: string) => WHAT[prop] ?? prop;
