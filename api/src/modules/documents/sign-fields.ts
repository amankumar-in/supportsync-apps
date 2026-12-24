// The boxes a sender places: their kinds, properties, rules and what each comes to when a signer finishes. Pure, so tested without
// a database. Precedent: DocuSign fields and data labels. Conditions and formulas are the form builder's own (clinical/forms-eval).
import { badRequest } from '../../lib/errors.js';
import { evalFormula, parseFormula, testCondition } from '../clinical/forms-eval.js';

export const FIELD_TYPES = ['signature', 'initials', 'date', 'name', 'email', 'company', 'title', 'text', 'number', 'checkbox', 'radio', 'dropdown', 'attachment', 'formula', 'approval', 'note', 'drawing', 'payment'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const VALIDATIONS = ['email', 'date', 'number', 'ssn4', 'zip', 'pattern'] as const;
export interface FieldProps {
  readOnly?: boolean; /** What the box starts with; never for a signature, initials or name. */ value?: string; /** A record value, such as member.phone. */ prefill?: string; /** Offer the finished value back to that record. */ writeback?: boolean;
  validation?: (typeof VALIDATIONS)[number] | null; pattern?: string; maxLength?: number; tooltip?: string; showWhen?: { field: string; value: string } | null; options?: string[]; formula?: string; /** What a payment box asks for, in dollars. */ amount?: number;
}
export interface FieldShape { id: string; type: FieldType; required: boolean; label: string | null; name: string | null; choice: string | null; value: string | null; props: FieldProps | null }

/** Record values a signer's answer may be proposed back into. Plain facts only: nothing that decides eligibility or money. */
export const WRITABLE = ['member.phone', 'member.phone_alt', 'member.email', 'member.preferred_name', 'member.street', 'member.unit', 'member.city', 'member.zip', 'member.employer_name', 'member.occupation', 'member.school_name'];
const EMPTY_START: FieldType[] = ['signature', 'initials', 'name', 'date', 'attachment', 'approval', 'formula', 'checkbox', 'drawing', 'payment'];

/** Why a field's properties cannot be right, or null. */
export function fieldProblem(f: { type: FieldType; label?: string | null; props?: FieldProps | null; required?: boolean }): string | null {
  const p = f.props ?? {}; const what = f.label?.trim() || `The ${f.type} box`;
  if (EMPTY_START.includes(f.type) && (p.value || p.prefill)) return `${what}: This field type can’t have a default value.`;
  if ((f.type === 'radio' || f.type === 'dropdown') && (p.options ?? []).filter((o) => o.trim()).length < 2) return `${what}: Options needs at least two choices.`;
  if (f.type === 'formula') { if (!p.formula?.trim()) return `${what}: Formula is required.`; try { parseFormula(p.formula); } catch { return `${what}: Formula is not valid.`; } }
  if (f.type === 'payment' && !(Number(p.amount) > 0 && Number(p.amount) <= 100_000)) return `${what}: Amount is required.`;
  if (f.type === 'note' && !p.value?.trim()) return `${what}: Note text is required.`;
  if (p.validation === 'pattern') { if (!p.pattern) return `${what}: Pattern is required.`; try { new RegExp(p.pattern); } catch { return `${what}: Pattern is not valid.`; } }
  if (p.writeback && !WRITABLE.includes(p.prefill ?? '')) return `${what}: that record value cannot be updated from a signature request.`;
  if (p.readOnly && f.required && !p.value && !p.prefill && !['date', 'formula', 'note'].includes(f.type)) return `${what}: a required read-only box needs a value.`;
  return null;
}
export const checkField = (f: Parameters<typeof fieldProblem>[0]) => { const problem = fieldProblem(f); if (problem) throw badRequest(problem); };

const VALID: Record<string, [RegExp, string]> = {
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address'], date: [/^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(19|20)\d\d$/, 'Enter the date as MM/DD/YYYY'],
  number: [/^-?\d+(\.\d+)?$/, 'Enter a number'], ssn4: [/^\d{4}$/, 'Enter the last 4 digits'], zip: [/^\d{5}(-\d{4})?$/, 'Enter a ZIP code'],
};
const answersOf = (fields: FieldShape[], values: Map<string, string>) => Object.fromEntries(fields.filter((f) => f.name).map((f) => [f.name!, values.get(f.id) ?? '']));
export const isShown = (f: FieldShape, answers: Record<string, unknown>) => !f.props?.showWhen?.field || testCondition({ field: f.props.showWhen.field, op: 'eq', value: f.props.showWhen.value }, { answers, scores: {}, ctx: {}, today: '' });

/** What each of one signer's boxes comes to. `others` are boxes already filled by earlier signers, so conditions and sums can read them. */
export function fillFields(mine: FieldShape[], others: FieldShape[], given: Record<string, string>, facts: { dateText: string; signature: string }): Map<string, string> {
  const values = new Map<string, string>(others.map((f) => [f.id, f.value ?? '']));
  for (const f of mine) {
    const typed = String(given[f.id] ?? '').trim();
    if (f.type === 'signature') values.set(f.id, facts.signature);
    else if (f.type === 'date') values.set(f.id, facts.dateText);
    else if (f.type === 'note') values.set(f.id, f.props?.value ?? '');
    else if (f.props?.readOnly) values.set(f.id, f.value ?? '');
    else if (f.type === 'checkbox') values.set(f.id, typed === 'true' ? 'true' : '');
    else values.set(f.id, typed.slice(0, f.type === 'initials' ? 6 : Math.min(f.props?.maxLength || 500, 500)));
  }
  const all = [...others, ...mine]; const answers = () => answersOf(all, values);
  for (const f of mine) if (f.type === 'formula') { const out = evalFormula(f.props!.formula!, { answers: answers() }); values.set(f.id, out === null || out === undefined ? '' : String(out)); }
  const result = new Map<string, string>();
  for (const f of mine) {
    if (!isShown(f, answers())) { result.set(f.id, ''); continue; }
    const value = values.get(f.id) ?? '';
    if (f.required && !value && !f.choice && f.type !== 'formula' && f.type !== 'note') throw badRequest(f.type === 'checkbox' ? `Tick the box${f.label ? ` “${f.label}”` : ''} to continue.` : f.type === 'drawing' ? `Draw ${f.label ? `“${f.label}”` : 'in the box'} to continue.` : f.type === 'payment' ? `Make the payment${f.label ? ` “${f.label}”` : ''} before finishing.` : f.type === 'initials' ? 'Enter your initials where required.' : f.type === 'attachment' ? `Attach ${f.label ? `“${f.label}”` : 'the requested file'}.` : `Fill in ${f.label ? `“${f.label}”` : 'every required box'}.`);
    if (value && !f.props?.readOnly && f.type !== 'signature' && f.type !== 'date') {
      if ((f.type === 'radio' || f.type === 'dropdown') && !(f.props?.options ?? []).includes(value)) throw badRequest(`Choose one of the answers for ${f.label || 'the question'}.`);
      if (f.type === 'approval' && value !== 'Approved' && value !== 'Not approved') throw badRequest('Choose Approve or Do not approve.');
      const kind = f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : f.props?.validation;
      const rule: readonly [RegExp, string] | undefined = kind === 'pattern' ? [new RegExp(`^(?:${f.props!.pattern})$`), 'Enter a value in the required format'] : kind ? VALID[kind] : undefined;
      if (rule && !rule[0].test(value)) throw badRequest(`${f.label ? `${f.label}: ` : ''}${rule[1]}.`);
    }
    result.set(f.id, value);
  }
  for (const choice of new Set(mine.flatMap((f) => (f.choice ? [f.choice] : [])))) {
    const boxes = mine.filter((f) => f.choice === choice); const ticked = boxes.filter((f) => result.get(f.id) === 'true').length;
    if (ticked > 1 || (!ticked && boxes.some((f) => f.required))) throw badRequest(`Choose one answer for “${choice}”.`);
  }
  return result;
}
