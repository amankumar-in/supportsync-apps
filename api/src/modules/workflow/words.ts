// Setup in words: the names people know for the fields, values, workflows and lengths of time that rules and workflows keep as
// stored keys. Run logs, test results and history use these, so that no screen has to translate a key again.
import { CASE_NEEDS } from './case-needs.js';
import { query } from '../../db/client.js';
import { count } from '../../lib/words.js';
import { agencyObjects, picklistOptions } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import type { ConditionGroup, ConditionOp } from './types.js';
import { ruleEntry } from '../programs/rule-catalog.js';

const EVERY_RECORD: Record<string, string> = { owner_id: 'Owner', created_at: 'Created', updated_at: 'Last changed' };
const objectOf = async (agencyId: string, key: string) => (await agencyObjects(agencyId)).find((o) => o.key === key);

/** The name of a record type: "Referral". A type that is gone says so. */
export const typeName = async (agencyId: string, object: string): Promise<string> => (await objectOf(agencyId, object))?.label ?? 'A record type that no longer exists';

/** Follows "subject.program_id" or "member.status" to the field it means, through the lookups of the record and the related records a workflow reads. */
async function fieldAt(agencyId: string, object: string, path: string, related: Record<string, string> = {}): Promise<{ field: FieldDef | null; label: string }> {
  const parts = path.split('.'); const head = parts.length > 1 ? parts[0]! : 'record'; const key = parts[parts.length - 1]!;
  if (head === 'plan_rules') return { field: null, label: `Plan rule: ${ruleEntry(key)?.label ?? 'a rule that was removed'}` };
  if (head === 'case_needs') return { field: null, label: CASE_NEEDS[key] ?? 'A question that was removed' };
  const main = await objectOf(agencyId, object);
  const own = head === 'record' || head === 'subject' || head === 'previous';
  const target = own ? main : await objectOf(agencyId, related[head] ?? main?.fields.find((f) => f.key === `${head}_id`)?.ref ?? head);
  const field = target?.fields.find((f) => f.key === key) ?? null;
  const name = field?.label ?? EVERY_RECORD[key];
  if (!name) return { field: null, label: 'A field that no longer exists' };
  return { field, label: own || !target ? name : `${target.label}: ${name}` };
}
export const fieldName = async (agencyId: string, object: string, path: string, related?: Record<string, string>): Promise<string> => (await fieldAt(agencyId, object, path, related)).label;

const SPECIAL: Record<string, string> = { $today: 'today', $me: 'the person who made the change', me: 'the person who made the change', today: 'today', yesterday: 'yesterday', tomorrow: 'tomorrow', past: 'the past', before_now: 'past dates, including today', future: 'the future', month_to_date: 'this month to date' };
const RANGE = /^(last|next|this|past)_(?:(\d+)_)?(day|week|month|quarter|year)s?$/;
/** One stored value as a person reads it: the label of a list, a name, a date, Yes or No. */
async function oneValue(agencyId: string, field: FieldDef | null, value: unknown): Promise<string> {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = String(value);
  if (SPECIAL[text]) return SPECIAL[text];
  if (/^\{\{.+\}\}$/.test(text)) return 'the value of another field';
  const range = RANGE.exec(text); if (range) return range[2] ? `the ${range[1]} ${count(Number(range[2]), range[3]!)}` : `${range[1]} ${range[3]}`;
  if (field?.picklist) return (await picklistOptions(agencyId, field.picklist)).find((o) => o.value === text)?.label ?? 'a choice that no longer exists';
  if (field?.type === 'user') return (await query<{ name: string }>(`select u.name from "user" u join membership m on m.user_id = u.id where u.id = $1 and m.agency_id = $2`, [text, agencyId]))[0]?.name ?? 'a person who left';
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return new Date(`${text.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  // A link to another record: its name may be a member's, so only the kind of record is said.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(text)) return field?.ref ? `one ${(await typeName(agencyId, field.ref)).toLowerCase()}` : 'one record';
  return text;
}
export async function valueName(agencyId: string, object: string, path: string, value: unknown, related?: Record<string, string>): Promise<string> {
  const { field } = await fieldAt(agencyId, object, path, related);
  return Array.isArray(value) ? (await Promise.all(value.map((v) => oneValue(agencyId, field, v)))).join(', ') : oneValue(agencyId, field, value);
}

const OP: Record<ConditionOp, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', in: 'is one of', not_in: 'is none of', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most',
  between: 'is between', is_empty: 'is empty', is_not_empty: 'is filled in', relative: 'is in', changed: 'has changed', changed_to: 'changed to', changed_from: 'changed from',
};
const DATE_OP: Partial<Record<ConditionOp, string>> = { gt: 'is after', gte: 'is on or after', lt: 'is before', lte: 'is on or before' };
const ALONE = new Set<ConditionOp>(['is_empty', 'is_not_empty', 'changed']);
/** Conditions as one sentence: "Status is one of New, In review and Program is empty". */
export async function conditionWords(agencyId: string, object: string, group: ConditionGroup | undefined | null, related?: Record<string, string>): Promise<string> {
  const lines = await Promise.all((group?.conditions ?? []).map(async (c) => {
    if ('conditions' in c) { const inner = await conditionWords(agencyId, object, c, related); return inner && c.conditions.length > 1 ? `(${inner})` : inner; }
    const { field, label } = await fieldAt(agencyId, object, c.field, related);
    const op = (field && ['date', 'datetime'].includes(field.type) ? DATE_OP[c.op] : undefined) ?? OP[c.op];
    return ALONE.has(c.op) ? `${label} ${op}` : `${label} ${op} ${await valueName(agencyId, object, c.field, c.value, related)}`;
  }));
  return lines.filter(Boolean).join(group?.match === 'any' ? ' or ' : ' and ');
}

const UNIT: Record<string, string> = { minutes: 'minute', hours: 'hour', calendar_days: 'calendar day', business_days: 'business day', working_days: 'working day', weeks: 'week', months: 'month', attempts: 'attempt' };
/** "2 business days", "1 hour". */
export const lengthWords = (amount: number, unit: string): string => count(amount, UNIT[unit] ?? 'day');

/** The forms a step can wait for: the agency's own forms, and the kinds of consent. */
export async function signableForms(agencyId: string): Promise<Array<{ key: string; name: string; group: 'Forms' | 'Consents' }>> {
  const forms = await query<{ key: string; name: string }>(`select key, name from o_form_definition where agency_id = $1 and deleted_at is null and coalesce(status, 'draft') <> 'retired' order by name`, [agencyId]);
  return [...forms.map((f) => ({ ...f, group: 'Forms' as const })), ...(await picklistOptions(agencyId, 'consent_type')).map((o) => ({ key: o.value, name: o.label, group: 'Consents' as const }))];
}

/** The name of a workflow that a rule keeps by its key. */
export async function workflowName(agencyId: string, key: string): Promise<string | null> {
  return (await query<{ name: string }>(`select name from wf_definition where agency_id = $1 and key = $2`, [agencyId, key]))[0]?.name ?? null;
}
