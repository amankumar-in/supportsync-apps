// What no automation rule may do or write (CUST-125, CUST-128). Asked when a rule is saved and again when it runs; the builder reads the same answers, so it does not offer what is refused.
import { getObject } from '../../platform/registry.js';
import { healthFieldsIn, isAboutMember } from '../messaging/wording.js';
import { mergeFieldsIn } from '../messaging/rules.js';
import { ruleEvent } from './rule-events.js';
import { badRequest, type HttpError } from '../../lib/errors.js';
import { guarded } from '../../platform/guardrails.js';
import type { Action, Trigger } from './types.js';

const SIGNS = /^(signed|cosigned|co_signed|attested|verified|approved)(_|$)|_(signed|attested|verified|approved)_(at|by|on)$/;
/** Statuses that say a person signed, attested, approved, released or sent something. */
const DECIDED = new Set(['signed', 'cosigned', 'co_signed', 'attested', 'verified', 'released', 'approved', 'partial', 'submitted', 'sent', 'sent_to_plan', 'finalized', 'final', 'amended', 'transmitted']);
const isState = (object: string, key: string) => { const def = getObject(object); return key === def?.stageField || /(^|_)(status|state|decision|outcome)$/.test(key); };

/** Whether a rule may write this value into this field of this kind of record, in words when it may not. */
export function forbiddenValue(object: string, key: string, value: unknown): string | null {
  if (SIGNS.test(key)) return 'A rule cannot sign, attest or mark something as verified. A person does that.';
  if (['claim', 'remittance'].includes(object) && key === 'status') return 'A rule cannot release or send a claim. A person does that.';
  if (isState(object, key) && (typeof value === 'string' && DECIDED.has(value) || typeof value === 'string' && value.includes('{{'))) return 'A rule cannot approve, sign, release or submit anything. A person does that.';
  return null;
}
export const forbiddenIn = (object: string, values: Record<string, unknown>): string | null => { for (const [key, value] of Object.entries(values)) { const why = forbiddenValue(object, key, value); if (why) return why; } return null; };

/** Why a rule may not delete records of this type, or null. */
export function keepsRecords(object: string): string | null {
  const def = getObject(object); if (!def) return 'This record type no longer exists.';
  return def.phi || def.kept || def.addOnly || def.neverDeleted || isAboutMember(object) ? `A rule cannot delete ${def.plural.toLowerCase()}: they are part of a record that is kept.` : null;
}

const NAMES = ['first_name', 'last_name', 'preferred_name', 'name', 'person_first_name', 'person_last_name'];
/** Fields that a notification may not hold: health information, and who the member is. {{field}} means the record itself. */
export function noticeFields(texts: Array<string | null | undefined>, object: string): string[] {
  const all = texts.filter((t): t is string => Boolean(t)).map((t) => t.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (whole, key: string) => (key === 'today' ? whole : `{{record.${key}}}`)));
  const out = new Set(healthFieldsIn(all, object));
  for (const path of mergeFieldsIn(all.join('\n'))) {
    const [group, key] = path.split('.') as [string, string | undefined]; if (!key || ['agency', 'vars', 'owner', 'me', 'date'].includes(group)) continue;
    const own = group === 'record' || group === 'subject'; const type = own ? object : getObject(object)?.fields.find((f) => f.key === `${group}_id`)?.ref ?? group; if (!isAboutMember(type)) continue;
    const field = getObject(type)?.fields.find((f) => f.key === key); if (NAMES.includes(key)) out.add(field?.label ?? 'Name'); else if (!field && !['created_at', 'updated_at', 'owner_id', 'number'].includes(key)) out.add('a field your agency added');
  }
  return [...out];
}
export const noticeProblem = (texts: Array<string | null | undefined>, object: string): string | null => { const f = noticeFields(texts, object); return f.length ? `A notification cannot include ${f.map((x) => (x.startsWith('a ') ? x : `“${x}”`)).join(' or ')}: it can say who a member is or something about their health. Take ${f.length === 1 ? 'that field' : 'those fields'} out.` : null; };

/** Actions that need the record, which is gone once it is deleted. */
const NEEDS_RECORD = new Set<Action['type']>(['update_fields', 'change_stage', 'assign_owner', 'assign_queue', 'start_workflow', 'generate_document', 'delete_record', 'start_approval', 'request_signature', 'run_rule', 'add_subtasks', 'add_comment', 'add_follower', 'set_due_date', 'move_section', 'wait']);
const TASK_ONLY = new Set<Action['type']>(['add_subtasks', 'add_comment', 'add_follower', 'set_due_date', 'move_section']);
export const taskOnly = (type: string): boolean => TASK_ONLY.has(type as Action['type']);

/** Everything wrong with the actions of a rule for this kind of record, first the most important. */
export function actionRefusals(object: string, trigger: Trigger, actions: Action[], inFault = false): string[] {
  const out: string[] = [];
  for (const a of actions) {
    if (trigger.type === 'record_deleted' && NEEDS_RECORD.has(a.type)) out.push('A rule that starts when a record is deleted can only create something new, notify or call a destination.');
    if (TASK_ONLY.has(a.type) && object !== 'task') out.push('This action works on tasks only.');
    if (a.type === 'delete_record') { const why = keepsRecords(object); if (why) out.push(why); }
    if (a.type === 'update_fields' && (!a.target || a.target === 'record')) { const why = forbiddenIn(object, a.values); if (why) out.push(why); }
    if (a.type === 'update_fields' && a.target && a.target !== 'record') { const ref = getObject(object)?.fields.find((f) => f.key === `${a.target}_id`)?.ref; const why = ref && forbiddenIn(ref, a.values); if (why) out.push(why); }
    if (a.type === 'create_record') { const why = forbiddenIn(a.object, a.values); if (why) out.push(why); }
    if (a.type === 'change_stage') { const type = a.target && a.target !== 'record' ? getObject(object)?.fields.find((f) => f.key === `${a.target}_id`)?.ref ?? object : object; const field = getObject(type)?.stageField; const why = field && forbiddenValue(type, field, a.stage); if (why) out.push(why); }
    if (a.type === 'notify') { const why = noticeProblem([a.title, a.body], object); if (why) out.push(why); }
    if (inFault && a.type === 'wait') out.push('The actions after a failure cannot wait.');
    const fail = (a as { onFail?: { do: string; actions?: Action[] } }).onFail;
    if (fail?.do === 'actions') { if (inFault) out.push('An action after a failure cannot have its own.'); else if (!fail.actions?.length) out.push('Choose what happens when the action fails.'); else out.push(...actionRefusals(object, trigger, fail.actions, true)); }
  }
  return out;
}

/** What is wrong with where a rule starts. */
export function triggerRefusal(object: string, trigger: Trigger, hasConditions: boolean): string | null {
  if (trigger.type === 'conditions_met' && !hasConditions) return 'Add the conditions that have to become true.';
  if (trigger.type === 'comment_added' && object !== 'task') return 'Comments start a rule on tasks only.';
  if (trigger.type === 'platform_event') { const e = ruleEvent(trigger.event); if (!e) return 'Choose what the rule starts from.'; if (e.object !== object) return `“${e.label}” is about ${getObject(e.object)?.plural.toLowerCase() ?? 'other records'}.`; }
  return null;
}
/** A person set these off, so the rule can use that person's access. */
export const byPerson = (t: Trigger): boolean => !['date_reached', 'schedule', 'inactivity', 'incoming_call'].includes(t.type) && !(t.type === 'platform_event' && t.event === 'message_received');

/** The refusal of a rule. What a protected rule of the product forbids names that rule and its source, and the try is kept. */
export const ruleRefusal = (no: string): HttpError => (/A person does that\.$/.test(no) ? guarded('person_signs', no) : /part of a record that is kept\.$/.test(no) ? guarded('records_kept', no) : /^A notification cannot include/.test(no) ? guarded('sensitive_records', no) : badRequest(no));
