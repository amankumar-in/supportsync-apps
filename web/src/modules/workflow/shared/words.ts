// Conditions, people and actions of workflows, rules and approvals in the words people know: the names of fields, choices, colleagues and
// templates. The server says the same in history and run logs (api/src/modules/workflow/words.ts and describe.ts). What is gone says so; a stored key is never shown.
import { an } from '../../../lib/words';
import { useMemo } from 'react';
import { formatDate, formatDateTime } from '../../../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../../../lib/meta';
import type { FieldDef, ObjectDef, PicklistOption } from '../../../lib/types';
import { opKind, RELATIVE_DATES } from '../../../platform/FilterBuilder';
import { isGroup, type Action, type AssigneeRule, type BuilderOptions, type Condition, type ConditionGroup, type ConditionOp, type Pool, type Trigger } from '../types';
import { useBuilderOptions } from './options';

/** Records a workflow reads besides its own, by the short name it gives them. */
export interface Alias { alias: string; object: string }
export interface Place { field: FieldDef | null; label: string; /** The record type the field belongs to. */ object: string; /** The field stands on the record itself. */ own: boolean; /** The path without "record." or "subject.". */ path: string }
export interface Duration { amount: number; unit: 'minutes' | 'hours' | 'calendar_days' | 'business_days' | 'weeks' }

export const GONE = { field: 'A field that no longer exists', choice: 'a choice that no longer exists', person: 'a person who left', type: 'A record type that no longer exists', action: 'A step from an older version' };
export const SECTIONS = [{ value: 'recent', label: 'Recently assigned' }, { value: 'today', label: 'Today' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'later', label: 'Later' }];
export const NO_VALUE = new Set<string>(['is_empty', 'is_not_empty', 'changed']);
const OPS: Record<ConditionOp, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', in: 'is any of', not_in: 'is none of', gt: 'is greater than', gte: 'is at least', lt: 'is less than', lte: 'is at most',
  between: 'is between', is_empty: 'is empty', is_not_empty: 'is not empty', relative: 'is in', changed: 'changed', changed_to: 'changed to', changed_from: 'changed from',
};
const DATE_OPS: Partial<Record<ConditionOp, string>> = { eq: 'is on', ne: 'is not on', gt: 'is after', gte: 'is on or after', lt: 'is before', lte: 'is on or before' };
export const opWords = (op: ConditionOp, field: FieldDef | null): string => (field && opKind(field) === 'date' ? DATE_OPS[op] : undefined) ?? OPS[op];

const PERIODS = new Map<string, string>(RELATIVE_DATES.map(([key, label]) => [key, label.toLowerCase()]));
const UNITS: Record<Duration['unit'], string> = { minutes: 'minute', hours: 'hour', calendar_days: 'calendar day', business_days: 'business day', weeks: 'week' };
export const lengthWords = (d: Duration) => `${d.amount} ${UNITS[d.unit]}${d.amount === 1 ? '' : 's'}`;
const low = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}` : items[0] ?? '');
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text);
/** Text with fields in it: the fields are blanks to fill in. */
const plain = (text: unknown) => (typeof text === 'string' ? short(text.replace(/\{\{[^}]+\}\}/g, '…')) : '');
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
export const pathIn = (value: unknown): string | null => /^\{\{\s*([^}]+?)\s*\}\}$/.exec(str(value))?.[1] ?? null;

interface Sources {
  object: (key: string) => ObjectDef | undefined; option: (list: string | undefined, value: unknown) => PicklistOption | undefined; person: (id: string) => string | undefined;
  options?: BuilderOptions; aliases: Alias[]; responsibilities: Array<{ key: string; label: string }>;
}
export type Words = ReturnType<typeof wordsFrom>;

function wordsFrom(s: Sources) {
  const typeName = (key: string) => s.object(key)?.label ?? s.options?.objects.find((o) => o.key === key)?.label ?? GONE.type;
  /** The record type behind "member" or "authorization": a record the workflow names, or the one a field links to. */
  const targetOf = (object: string, alias?: string | null): string | undefined => {
    if (!alias || alias === 'record' || alias === 'subject') return object;
    return s.aliases.find((a) => a.alias === alias)?.object ?? s.object(object)?.fields.find((f) => f.key === `${alias}_id` && f.ref)?.ref;
  };
  const place = (object: string, path: string): Place => {
    const parts = path.split('.'); const head = parts.length > 1 ? parts[0]! : ''; const key = parts.at(-1)!; const own = !head || head === 'record' || head === 'subject';
    const target = own ? object : targetOf(object, head); const field = (target && s.object(target)?.fields.find((f) => f.key === key)) || (target ? SYSTEM_FIELDS[key] : undefined) || null;
    if (head === 'owner' && ['name', 'email'].includes(key)) return { field: { key, label: key === 'name' ? 'Name' : 'Email', type: 'text' }, label: `Owner’s ${key}`, object, own: false, path };
    const name = field?.label ?? GONE.field;
    return { field, label: own || !field ? name : `${aliasName(object, head)}: ${name}`, object: target ?? object, own, path: own ? key : path };
  };
  const aliasName = (object: string, alias: string): string => s.object(object)?.fields.find((f) => f.key === `${alias}_id`)?.label ?? (targetOf(object, alias) ? typeName(targetOf(object, alias)!) : GONE.type);

  const one = (object: string, field: FieldDef | null, value: unknown): string => {
    if (value === null || value === undefined || value === '') return 'empty';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return String(value);
    const text = str(value); const other = pathIn(value);
    if (other) return other === 'today' ? 'today' : `the value of ${place(object, other).label}`;
    if (text === '$today') return 'today';
    if (text === '$me' || text === 'me') return 'the person who made the change';
    if (field?.picklist) return s.option(field.picklist, text)?.label ?? GONE.choice;
    if (field?.type === 'user') return s.person(text) ?? GONE.person;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatDate(text);
    if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatDateTime(text);
    if (field?.type === 'lookup' || /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(text)) return field?.ref ? `a chosen ${typeName(field.ref).toLowerCase()}` : 'a chosen record';
    return text || 'a value from an older version';
  };
  /** `object` is the record the rule is about; `at` the field the value belongs to. */
  const value = (object: string, field: FieldDef | null, v: unknown): string => (Array.isArray(v) ? v.map((x) => one(object, field, x)).join(', ') : one(object, field, v));

  const condition = (object: string, c: Condition): string => {
    const { field, label } = place(object, c.field);
    if (NO_VALUE.has(c.op)) return `${label} ${opWords(c.op, field)}`;
    if (c.op === 'relative') return `${label} is in ${PERIODS.get(String(c.value)) ?? 'a period that is not chosen'}`;
    if (c.op === 'between' && Array.isArray(c.value)) return `${label} is between ${one(object, field, c.value[0])} and ${one(object, field, c.value[1])}`;
    return `${label} ${opWords(c.op, field)} ${value(object, field, c.value)}`;
  };
  const conditions = (object: string, group: ConditionGroup | undefined | null): string => (group?.conditions ?? []).map((c) => {
    if (!isGroup(c)) return condition(object, c);
    const inner = conditions(object, c); return inner && c.conditions.length > 1 ? `(${inner})` : inner;
  }).filter(Boolean).join(group?.match === 'any' ? ' or ' : ' and ');

  const pool = (p: Pool | undefined): string => {
    if (p?.queueId) return `the queue ${s.options?.queues.find((q) => q.id === p.queueId)?.name ?? 'that no longer exists'}`;
    if (p?.roleKey) return `the role ${s.options?.roles.find((r) => r.key === p.roleKey)?.name ?? 'that no longer exists'}`;
    if (p?.teamId) return `the team ${s.options?.teams.find((t) => t.id === p.teamId)?.name ?? 'that no longer exists'}`;
    return p?.userIds?.length ? list(p.userIds.map((id) => s.person(id) ?? GONE.person)) : 'a group that is not chosen';
  };
  const assignee = (object: string, rule: AssigneeRule | undefined): string => {
    switch (rule?.type) {
      case 'record_owner': return 'the record’s owner';
      case 'triggering_user': return 'the person who made the change';
      case 'record_field': return rule.field ? `the person in “${place(object, rule.field).label}”` : 'a person who is not chosen';
      case 'user': return rule.userId ? s.person(rule.userId) ?? GONE.person : 'a person who is not chosen';
      case 'responsibility': return s.responsibilities.find((r) => r.key === rule.role)?.label ?? 'a responsibility that is not chosen';
      case 'round_robin': return `the next in turn of ${pool(rule.pool)}`;
      case 'least_loaded': return `whoever has the fewest open tasks of ${pool(rule.pool)}`;
      case 'match': return `the person with the same ${rule.on} of ${pool(rule.pool)}`;
      case 'supervisor_of': return `the supervisor of ${assignee(object, rule.of)}`;
      default: return 'the record’s owner';
    }
  };
  const settings = (object: string, target: string | undefined, values: unknown): string => {
    const entries = Object.entries((values ?? {}) as Record<string, unknown>);
    return list(entries.map(([key, v]) => { const { field, label } = place(target ?? object, key); return `${label} to ${pathIn(v) ? one(object, field, v) : typeof v === 'string' && v.includes('{{') ? `“${plain(v)}”` : value(object, field, v)}`; }));
  };
  const on = (object: string, target: unknown) => (target ? ` of the ${low(aliasName(object, str(target)))}` : '');
  const template = (a: Action) => s.options?.messageTemplates.find((t) => t.id === a.templateId) ?? s.options?.messageTemplates.find((t) => t.name === a.templateName);
  const action = (object: string, a: Action): string => {
    switch (a.type) {
      case 'create_task': return `Create the task “${plain(a.subject) || 'without a name'}” for ${assignee(object, a.assignTo as AssigneeRule | undefined)}${a.dueIn ? `, due in ${lengthWords(a.dueIn as Duration)}` : ''}`;
      case 'update_fields': { const said = settings(object, targetOf(object, str(a.target)), a.values); return said ? `Set ${said}${on(object, a.target)}` : 'Set fields that are not chosen'; }
      case 'change_stage': { const target = targetOf(object, str(a.target)); const def = target ? s.object(target) : undefined; const field = def?.fields.find((f) => f.key === def.stageField) ?? null; return `Change the stage${on(object, a.target)} to ${a.stage ? value(object, field, a.stage) : 'one that is not chosen'}`; }
      case 'assign_owner': return `Assign ${a.field && a.field !== 'owner_id' ? `“${place(object, str(a.field)).label}”` : 'the record'} to ${assignee(object, a.rule as AssigneeRule | undefined)}`;
      case 'assign_queue': return `Add to ${pool({ queueId: str(a.queueId) || '-' })}`;
      case 'notify': return `Notify ${assignee(object, a.to as AssigneeRule | undefined)}: “${plain(a.title) || 'without a title'}”`;
      case 'queue_message': return `Send ${a.channel === 'sms' ? 'a text' : 'an email'} to ${recipient(object, str(a.to))} with the template “${template(a)?.name ?? (a.templateId || a.templateName ? 'that no longer exists' : 'that is not chosen')}”`;
      case 'create_record': { const said = a.object ? settings(object, str(a.object), a.values) : ''; return a.object ? `Create ${an(typeName(str(a.object)).toLowerCase())}${said ? ` and set ${said}` : ''}` : 'Create a record that is not chosen'; }
      case 'start_workflow': return `Start the workflow “${s.options?.workflows.find((w) => w.key === a.definitionKey)?.name ?? (a.definitionKey ? 'that no longer exists' : 'that is not chosen')}”`;
      case 'generate_document': return `Make the document “${s.options?.documentTemplates.find((d) => d.id === a.templateId)?.name ?? 'that is not chosen'}”`;
      case 'webhook': { const to = s.options?.destinations.find((d) => d.id === a.destinationId)?.name; if (to) return `Call “${to}”`; try { return `Call ${new URL(str(a.url)).host}, which is not a registered destination`; } catch { return a.destinationId ? 'Call a destination that no longer exists' : 'Call a destination that is not chosen'; } }
      case 'delete_record': return `Delete the ${typeName(object).toLowerCase()}`;
      case 'start_approval': return `Ask for the approval “${s.options?.approvals.find((p) => p.key === a.processKey)?.name ?? (a.processKey ? 'that no longer exists' : 'that is not chosen')}”`;
      case 'request_signature': return `Send “${s.options?.signTemplates.find((t) => t.id === a.templateId)?.name ?? (a.templateId ? 'a template that no longer exists' : 'a template that is not chosen')}” to the member to sign`;
      case 'run_rule': return `Run the rule “${s.options?.rules.find((r) => r.id === a.ruleId)?.name ?? (a.ruleId ? 'that no longer exists' : 'that is not chosen')}”`;
      case 'add_subtasks': { const all = ((a.subjects ?? []) as string[]).filter(Boolean); return all.length ? `Add the ${all.length === 1 ? 'subtask' : 'subtasks'} ${list(all.map((x) => `“${plain(x)}”`))}` : 'Add subtasks that are not written'; }
      case 'add_comment': return `Comment “${plain(a.body) || 'without words'}”`;
      case 'add_follower': return `Add ${assignee(object, a.who as AssigneeRule | undefined)} as a follower`;
      case 'set_due_date': return a.dueIn ? `Set the due date to ${lengthWords(a.dueIn as Duration)} after ${a.from === 'due_date' ? 'the one it has' : 'this moment'}` : 'Set the due date';
      case 'move_section': return `Move the task to ${SECTIONS.find((x) => x.value === a.section)?.label ?? 'a section that is not chosen'}`;
      case 'wait': return a.duration ? `Wait ${lengthWords(a.duration as Duration)}` : 'Wait';
      default: return GONE.action;
    }
  };
  const recipient = (object: string, to: string): string => {
    if (!to) return 'nobody yet';
    if (to === 'record' || to === 'subject') return `the ${typeName(object).toLowerCase()}`;
    if (to === 'member') return 'the member';
    if (/[@]|^\+?\d/.test(to)) return to;
    return to.includes('.') || !targetOf(object, to) ? `the address in “${place(object, to).label}”` : `the ${low(aliasName(object, to))}`;
  };
  const trigger = (object: string, t: Trigger): string => {
    const name = typeName(object).toLowerCase();
    switch (t.type) {
      case 'record_created': return `When ${an(name)} is created`;
      case 'record_updated': return `When ${an(name)} is changed`;
      case 'field_changed': { const { field, label } = place(object, t.field); return t.field ? `When ${label} of ${an(name)} changes${t.from !== undefined ? ` from ${value(object, field, t.from)}` : ''}${t.to !== undefined ? ` to ${value(object, field, t.to)}` : ''}` : `When a field of ${an(name)} changes`; }
      case 'stage_changed': { const def = s.object(object); const field = def?.fields.find((f) => f.key === def.stageField) ?? null; return `When the stage of ${an(name)} changes${t.from ? ` from ${value(object, field, t.from)}` : ''}${t.to ? ` to ${value(object, field, t.to)}` : ''}`; }
      case 'date_reached': { const at = t.field ? place(object, t.field).label : 'a date'; return t.offset?.amount ? `${lengthWords(t.offset as Duration)} ${t.offset.direction} ${at} of ${an(name)}` : `On ${at} of ${an(name)}`; }
      case 'schedule': return `${t.frequency === 'weekly' ? `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][t.weekday ?? 1]!}` : 'Every day'} at ${clock(t.time)}`;
      case 'inactivity': return `When nothing changed on ${an(name)} for ${t.days} ${t.days === 1 ? 'day' : 'days'}`;
      case 'record_deleted': return `When ${an(name)} is deleted`;
      case 'conditions_met': return `When ${an(name)} starts to meet the conditions`;
      case 'platform_event': { const e = s.options?.events.find((x) => x.key === t.event); const form = t.form ? s.options?.forms.find((f) => f.key === t.form)?.name ?? 'a form that no longer exists' : ''; return e ? `${e.label}${form ? `: ${form}` : ''}` : 'When something that is not chosen happens'; }
      case 'comment_added': return 'When somebody comments on a task';
      case 'button': return `When somebody presses “${t.label || 'a button without a name'}”`;
      case 'incoming_call': return `When another system calls about ${an(name)}`;
      default: return 'When something from an older version happens';
    }
  };
  return { typeName, targetOf, place, aliasName, value, condition, conditions, assignee, pool, action, template, recipient, trigger, person: s.person };
}
/** "17:30" as "5:30 PM". */
export function clock(time: string): string { const m = /^(\d\d):(\d\d)$/.exec(time); if (!m) return 'a time that is not chosen'; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]!} ${h < 12 ? 'AM' : 'PM'}`; }

const NONE: never[] = [];
export function useWords(aliases: Alias[] = NONE, responsibilities: Array<{ key: string; label: string }> = NONE): Words {
  const { object, option, meta } = useMeta(); const { data: options } = useBuilderOptions();
  return useMemo(() => {
    const people = new Map([...meta.people.map((p) => [p.id, p.name] as const), ...(options?.people ?? []).map((p) => [p.id, p.name] as const)]);
    return wordsFrom({ object, option, person: (id) => people.get(id), options, aliases, responsibilities });
  }, [object, option, meta, options, aliases, responsibilities]);
}
