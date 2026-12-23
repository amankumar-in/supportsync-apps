// Edits the ordered list of things the software does on its own: for an automation rule, a workflow step or
// an approval. The kinds offered come from the server (docs/api/workflow.md, section 2); nothing here can
// sign, attest, verify a member's answer, clear a hold or release a claim, because the server offers no such action.
import { ArrowDownOutlined, ArrowUpOutlined, CopyOutlined, DeleteOutlined, DownOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Dropdown, Form, Input, InputNumber, Radio, Segmented, Select, Skeleton, Switch, Tag, Tooltip, Typography } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import type { FieldDef, ObjectDef } from '../../../lib/types';
import { FieldInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import type { Action, AssigneeRule, BuilderOptions, ConditionGroup, DefinitionRow, MessageTemplate, Pool } from '../types';
import { searchBox } from '../../../ui/Choose';
import { cleanConditions, ConditionEditor, describeConditions, humanize } from './ConditionEditor';
import { useBuilderOptions } from './options';

export interface ActionsEditorProps {
  object: string; value: Action[]; onChange: (value: Action[]) => void; context: 'rule' | 'step' | 'approval'; responsibilities?: Array<{ key: string; label: string }>;
  /** Other records the action can reach by a short name (a workflow's `context` aliases). */
  aliases?: Array<{ alias: string; object: string }>;
  disabled?: boolean;
}

export interface Duration { amount: number; unit: 'minutes' | 'hours' | 'calendar_days' | 'business_days' | 'weeks' }
const DURATION_UNITS: Array<{ value: Duration['unit']; label: string }> = [{ value: 'minutes', label: 'minutes' }, { value: 'hours', label: 'hours' }, { value: 'calendar_days', label: 'calendar days' }, { value: 'business_days', label: 'business days' }, { value: 'weeks', label: 'weeks' }];
const unitWords = (d: Duration) => `${d.amount} ${(DURATION_UNITS.find((u) => u.value === d.unit)?.label ?? d.unit).replace(/s$/, d.amount === 1 ? '' : 's')}`;

const FALLBACK_TYPES: Array<{ key: string; label: string }> = [
  { key: 'create_task', label: 'Create task' }, { key: 'update_fields', label: 'Update fields' }, { key: 'change_stage', label: 'Change stage' }, { key: 'assign_owner', label: 'Assign owner' }, { key: 'assign_queue', label: 'Put in a queue' },
  { key: 'notify', label: 'Send notification' }, { key: 'queue_message', label: 'Send email or text' }, { key: 'create_record', label: 'Create record' }, { key: 'start_workflow', label: 'Start workflow' },
  { key: 'generate_document', label: 'Generate document' }, { key: 'webhook', label: 'Call webhook' }, { key: 'wait', label: 'Wait' },
];

const ASSIGNEE_WORDS: Record<string, string> = {
  record_owner: 'the record’s owner', record_field: 'a person named on the record', user: 'a chosen person', triggering_user: 'the person who made the change', round_robin: 'the next person in turn', least_loaded: 'whoever has the fewest open tasks',
  match: 'a match by language, county or territory', supervisor_of: 'the supervisor of…', responsibility: 'a responsibility in the workflow',
};

function poolWords(pool: Pool | undefined, options?: BuilderOptions): string {
  if (!pool) return 'a group';
  if (pool.queueId) return `queue ${options?.queues.find((q) => q.id === pool.queueId)?.name ?? ''}`.trim();
  if (pool.roleKey) return `role ${options?.roles.find((r) => r.key === pool.roleKey)?.name ?? humanize(pool.roleKey)}`;
  if (pool.teamId) return `team ${options?.teams.find((t) => t.id === pool.teamId)?.name ?? ''}`.trim();
  if (pool.userIds?.length) return `${pool.userIds.length} selected ${pool.userIds.length === 1 ? 'user' : 'users'}`;
  return 'a group';
}

/** Plain words for "who": used in summaries. */
export function describeAssignee(rule: AssigneeRule | undefined, options?: BuilderOptions): string {
  if (!rule) return 'unassigned';
  switch (rule.type) {
    case 'record_owner': return 'record owner';
    case 'triggering_user': return 'user who made the change';
    case 'record_field': return `user in “${humanize(rule.field)}”`;
    case 'user': return options?.people.find((p) => p.id === rule.userId)?.name ?? 'selected user';
    case 'responsibility': return humanize(rule.role);
    case 'round_robin': return `round-robin among ${poolWords(rule.pool, options)}`;
    case 'least_loaded': return `least loaded in ${poolWords(rule.pool, options)}`;
    case 'match': return `${poolWords(rule.pool, options)} matched on ${rule.on}`;
    case 'supervisor_of': return `supervisor of ${describeAssignee(rule.of, options)}`;
    default: return 'unassigned';
  }
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** One line describing an action in plain words. */
export function describeAction(action: Action, options?: BuilderOptions): string {
  const a = action as Record<string, unknown>;
  switch (action.type) {
    case 'create_task': {
      const due = a.dueIn as Duration | undefined;
      return `Create task “${short(str(a.subject) || 'untitled')}” for ${describeAssignee(a.assignTo as AssigneeRule | undefined ?? { type: 'record_owner' }, options)}${due ? `, due in ${unitWords(due)}` : ''}`;
    }
    case 'update_fields': {
      const keys = Object.keys((a.values as Record<string, unknown>) ?? {});
      return keys.length ? `Update ${keys.map(humanize).join(', ')}${a.target ? ` on ${humanize(str(a.target))}` : ''}` : 'Update fields (none selected)';
    }
    case 'change_stage': return `Change stage to “${humanize(str(a.stage)) || '…'}”${a.target ? ` on ${humanize(str(a.target))}` : ''}`;
    case 'assign_owner': return `Assign ${a.field && a.field !== 'owner_id' ? `“${humanize(str(a.field))}”` : 'record'} to ${describeAssignee(a.rule as AssigneeRule | undefined, options)}`;
    case 'assign_queue': return `Put in queue ${options?.queues.find((q) => q.id === a.queueId)?.name ?? '…'}`;
    case 'notify': return `Notify ${describeAssignee(a.to as AssigneeRule | undefined, options)}: “${short(str(a.title) || '…')}”`;
    case 'queue_message': {
      const to = str(a.to);
      const who = to === 'member' ? 'member' : to === 'owner' ? 'record owner' : to === 'record' ? 'person on record' : to || '…';
      return `Send ${a.channel === 'sms' ? 'text' : 'email'} to ${who}${a.templateKey ? ` using template “${options?.messageTemplates.find((t) => t.key === a.templateKey)?.name ?? str(a.templateKey)}”` : a.subject ? `: “${short(str(a.subject))}”` : ''}`;
    }
    case 'create_record': return `Create ${options?.objects.find((o) => o.key === a.object)?.label.toLowerCase() ? `${options.objects.find((o) => o.key === a.object)!.label.toLowerCase()}` : 'record'}`;
    case 'start_workflow': return `Start workflow “${humanize(str(a.definitionKey)) || '…'}”`;
    case 'generate_document': return `Generate document “${str(a.title) || str(a.templateKey) || '…'}”`;
    case 'webhook': { let host = str(a.url); try { host = new URL(host).host; } catch { /* keep what was typed */ } return `Call ${host || 'webhook'} (identifiers only)`; }
    case 'wait': return a.duration ? `Wait ${unitWords(a.duration as Duration)}` : 'Wait';
    default: return humanize(action.type);
  }
}

/** What is still missing before the server will accept this action; empty when it is complete. */
export function actionProblem(action: Action): string | null {
  const a = action as Record<string, unknown>;
  const ruleProblem = (rule: AssigneeRule | undefined, what: string): string | null => {
    if (!rule) return `${what} is required.`;
    if (rule.type === 'user' && !rule.userId) return 'User is required.';
    if (rule.type === 'record_field' && !rule.field) return 'User field is required.';
    if (rule.type === 'responsibility' && !rule.role) return 'Responsibility is required.';
    if ((rule.type === 'round_robin' || rule.type === 'least_loaded' || rule.type === 'match') && !rule.pool?.roleKey && !rule.pool?.teamId && !rule.pool?.userIds?.length && !rule.pool?.queueId) return 'Group is required.';
    if (rule.type === 'match' && !rule.recordField) return 'Match field is required.';
    if (rule.type === 'supervisor_of') return ruleProblem(rule.of, 'Supervisor of');
    return null;
  };
  switch (action.type) {
    case 'create_task': return !str(a.subject).trim() ? 'Subject is required.' : a.assignTo ? ruleProblem(a.assignTo as AssigneeRule, 'Assignee') : null;
    case 'update_fields': return Object.keys((a.values as object) ?? {}).length ? null : 'Select at least one field.';
    case 'change_stage': return str(a.stage) ? null : 'Stage is required.';
    case 'assign_owner': return ruleProblem(a.rule as AssigneeRule | undefined, 'Owner');
    case 'assign_queue': return a.queueId ? null : 'Queue is required.';
    case 'notify': return ruleProblem(a.to as AssigneeRule | undefined, 'Recipient') ?? (str(a.title).trim() ? null : 'Title is required.');
    case 'queue_message': return !str(a.to).trim() ? 'Recipient is required.' : a.templateKey || str(a.body).trim() ? null : 'Select a template or enter a message.';
    case 'create_record': return str(a.object) ? null : 'Record type is required.';
    case 'start_workflow': return str(a.definitionKey) ? null : 'Workflow is required.';
    case 'generate_document': return str(a.templateKey).trim() ? null : 'Document template is required.';
    case 'webhook': { try { new URL(str(a.url)); return null; } catch { return 'Enter a valid URL starting with https://'; } }
    case 'wait': return (a.duration as Duration | undefined)?.amount ? null : 'Duration is required.';
    default: return null;
  }
}

/** Removes unfinished "only if" rows and empty optional values before saving. */
export function cleanActions(actions: Action[]): Action[] {
  return actions.map((action) => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(action)) {
      if (key === 'onlyIf') { const cleaned = cleanConditions(value as ConditionGroup | undefined); if (cleaned) next.onlyIf = cleaned; continue; }
      if (value === undefined || value === null || value === '') continue;
      next[key] = value;
    }
    return next as Action;
  });
}

function blank(type: string, object: string, def: ObjectDef | undefined): Action {
  switch (type) {
    case 'create_task': return { type, subject: '', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'normal' };
    case 'update_fields': return { type, values: {} };
    case 'change_stage': return { type, stage: '' };
    case 'assign_owner': return { type, rule: { type: 'round_robin', pool: {} } };
    case 'assign_queue': return { type, queueId: '' };
    case 'notify': return { type, to: { type: 'record_owner' }, title: '' };
    case 'queue_message': return { type, channel: 'email', to: object === 'member' ? 'record' : def?.fields.some((f) => f.key === 'member_id') ? 'member' : 'owner', subject: '', body: '' };
    case 'create_record': return { type, object: '', values: {} };
    case 'start_workflow': return { type, definitionKey: '' };
    case 'generate_document': return { type, templateKey: '' };
    case 'webhook': return { type, url: '' };
    case 'wait': return { type, duration: { amount: 1, unit: 'calendar_days' } };
    default: return { type };
  }
}

// ---------- Small inputs ----------

interface MergeGroup { label: string; items: Array<{ token: string; label: string }> }
function useMergeGroups(object: string, extra?: string[], outside?: boolean): MergeGroup[] {
  const may = useBuilderOptions().data?.objects;
  const { object: getObject } = useMeta();
  const def = getObject(object);
  if (!def) return [];
  // What leaves in a text or email never says anything about a person's health: the server names the fields that may.
  const open = (key: string, f: string) => !outside || (may?.find((o) => o.key === key)?.fields.find((x) => x.key === f)?.outside ?? false);
  const usable = (f: FieldDef) => f.type !== 'json' && !f.sensitive;
  const groups: MergeGroup[] = [{ label: def.label, items: def.fields.filter((f) => usable(f) && open(object, f.key)).slice(0, 80).map((f) => ({ token: `{{${f.key}}}`, label: f.label })) }];
  for (const lookup of def.fields.filter((f) => f.type === 'lookup' && f.ref).slice(0, 8)) {
    const other = getObject(lookup.ref!);
    if (other) groups.push({ label: lookup.label, items: other.fields.filter((f) => usable(f) && open(lookup.ref!, f.key)).slice(0, 40).map((f) => ({ token: `{{${lookup.key.replace(/_id$/, '')}.${f.key}}}`, label: f.label })) });
  }
  groups.push({ label: 'Other', items: [{ token: '{{owner.name}}', label: 'Owner’s name' }, { token: '{{today}}', label: 'Today’s date' }, ...(extra ?? []).map((token) => ({ token, label: humanize(token.replace(/[{}]/g, '').replace(/^vars\./, '')) }))] });
  return groups;
}

/** A text box with an "Insert a field" button: the chosen field is filled in from the record when the action runs. */
export function MergeInput({ object, value, onChange, multiline, placeholder, maxLength, extra, disabled, outside, ...rest }: { object: string; /** The text leaves in a text or email. */ outside?: boolean; value?: string; onChange?: (value: string) => void; multiline?: boolean; placeholder?: string; maxLength?: number; extra?: string[]; disabled?: boolean; id?: string; 'aria-label'?: string }) {
  const groups = useMergeGroups(object, extra, outside);
  const caret = useRef<number | null>(null);
  const remember = (event: { target: EventTarget | null }) => { const el = event.target as HTMLInputElement | HTMLTextAreaElement | null; caret.current = el?.selectionStart ?? null; };
  const insert = (token: string) => {
    const text = value ?? '';
    const at = caret.current ?? text.length;
    onChange?.(`${text.slice(0, at)}${token}${text.slice(at)}`);
    caret.current = at + token.length;
  };
  const menu = { className: 'au-merge-menu', items: groups.map((group, g) => ({ key: `g${g}`, label: group.label, children: group.items.map((item) => ({ key: `${g}:${item.token}`, label: <span className="au-merge-item"><span>{item.label}</span><code>{item.token}</code></span>, onClick: () => insert(item.token) })) })) };
  const button = !disabled && groups.length > 0 && (
    <Dropdown trigger={['click']} menu={menu} placement="bottomRight">
      <Tooltip title="Insert field"><Button size="small" type="text" aria-label="Insert field" className="au-merge-button">{'{ }'}</Button></Tooltip>
    </Dropdown>
  );
  return (
    <div className={multiline ? 'au-merge au-merge-multi' : 'au-merge'}>
      {multiline
        ? <Input.TextArea {...rest} disabled={disabled} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} onBlur={remember} onSelect={remember} autoSize={{ minRows: 3, maxRows: 12 }} placeholder={placeholder} maxLength={maxLength} />
        : <Input {...rest} disabled={disabled} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} onBlur={remember} onSelect={remember} placeholder={placeholder} maxLength={maxLength} />}
      {button}
    </div>
  );
}

export function DurationInput({ value, onChange, units, disabled }: { value?: Duration; onChange: (value: Duration | undefined) => void; units?: Duration['unit'][]; disabled?: boolean }) {
  const offered = units ? DURATION_UNITS.filter((u) => units.includes(u.value)) : DURATION_UNITS;
  return (
    <span className="au-duration">
      <InputNumber disabled={disabled} min={0} max={100000} value={value?.amount ?? null} aria-label="Amount" placeholder="None" onChange={(amount) => onChange(amount === null ? undefined : { amount: Number(amount), unit: value?.unit ?? offered[0]!.value })} />
      <Select disabled={disabled} className="au-duration-unit" value={value?.unit ?? offered[0]!.value} aria-label="Unit" options={offered} onChange={(unit) => onChange({ amount: value?.amount ?? 1, unit })} />
    </span>
  );
}

function PoolEditor({ value, onChange, options }: { value: Pool; onChange: (pool: Pool) => void; options: BuilderOptions }) {
  const limit = value.openLimit === undefined ? {} : { openLimit: value.openLimit };
  const kind = value.queueId !== undefined ? 'queue' : value.teamId !== undefined ? 'team' : value.userIds !== undefined ? 'people' : 'role';
  return (
    <div className="au-pool">
      <Segmented size="small" value={kind} aria-label="Group type" onChange={(next) => onChange({ ...limit, ...(next === 'queue' ? { queueId: '' } : next === 'team' ? { teamId: '' } : next === 'people' ? { userIds: [] } : { roleKey: '' }) })} options={[{ value: 'role', label: 'Role' }, { value: 'team', label: 'Team' }, { value: 'queue', label: 'Queue' }, { value: 'people', label: 'Users' }]} />
      {kind === 'queue' && <Select className="ss-full" showSearch={searchBox(options.queues.length)} aria-label="Queue" placeholder="Select queue" value={value.queueId || undefined} onChange={(queueId) => onChange({ ...limit, queueId })} options={options.queues.map((q) => ({ value: q.id, label: q.name }))} notFoundContent="No queues" />}
      {kind === 'role' && <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} aria-label="Role" placeholder="Select role" value={value.roleKey || undefined} onChange={(roleKey) => onChange({ ...limit, roleKey })} options={options.roles.map((r) => ({ value: r.key, label: r.name }))} />}
      {kind === 'team' && (options.teams.length
        ? <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} aria-label="Team" placeholder="Select team" value={value.teamId || undefined} onChange={(teamId) => onChange({ ...limit, teamId })} options={options.teams.map((t) => ({ value: t.id, label: t.name }))} />
        : <Typography.Text type="secondary">No teams</Typography.Text>)}
      {kind === 'people' && <UserInput multiple value={value.userIds ?? []} onChange={(ids) => onChange({ ...limit, userIds: (ids as string[] | null) ?? [] })} />}
      <InputNumber min={1} max={10000} precision={0} aria-label="Most open records per person" placeholder="No limit" prefix="Most open" value={value.openLimit ?? null} onChange={(n) => { const { openLimit: _old, ...rest } = value; onChange(n ? { ...rest, openLimit: n } : rest); }} />
    </div>
  );
}

/** Chooses who: the owner, a named person, the next in turn in a group, a match on language or county, a supervisor. */
export function AssigneeRuleEditor({ object, value, onChange, options, context, responsibilities, depth = 0, label }: { object: string; value: AssigneeRule | undefined; onChange: (rule: AssigneeRule) => void; options: BuilderOptions; context: ActionsEditorProps['context']; responsibilities?: ActionsEditorProps['responsibilities']; depth?: number; label?: string }) {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  const rule = value ?? { type: 'record_owner' as const };
  const kinds = options.assigneeRules.filter((k) => (k.key !== 'responsibility' || (context === 'step' && responsibilities?.length) || rule.type === 'responsibility') && (depth < 2 || !['supervisor_of'].includes(k.key)));
  const userFields = [{ value: 'owner_id', label: 'Owner' }, ...(def?.fields.filter((f) => f.type === 'user').map((f) => ({ value: f.key, label: f.label })) ?? []), { value: 'created_by', label: 'Created by' }];
  const matchFields = def?.fields.filter((f) => ['picklist', 'multipicklist', 'text'].includes(f.type)).map((f) => ({ value: f.key, label: f.label })) ?? [];
  const change = (type: string) => {
    const next: Record<string, AssigneeRule> = {
      record_owner: { type: 'record_owner' }, triggering_user: { type: 'triggering_user' }, record_field: { type: 'record_field', field: '' }, user: { type: 'user', userId: '' }, responsibility: { type: 'responsibility', role: '' },
      round_robin: { type: 'round_robin', pool: 'pool' in rule ? rule.pool : {} }, least_loaded: { type: 'least_loaded', pool: 'pool' in rule ? rule.pool : {} },
      match: { type: 'match', pool: 'pool' in rule ? rule.pool : {}, on: 'language', recordField: matchFields.find((f) => f.value.includes('language'))?.value ?? '', then: 'least_loaded' }, supervisor_of: { type: 'supervisor_of', of: { type: 'record_owner' } },
    };
    onChange(next[type] ?? { type: 'record_owner' });
  };
  return (
    <div className={depth ? 'au-assignee au-assignee-nested' : 'au-assignee'}>
      <Select className="ss-full" aria-label={label ?? 'Who'} value={rule.type} onChange={change} options={kinds.map((k) => ({ value: k.key, label: k.label }))} />
      {rule.type === 'user' && <UserInput value={rule.userId || undefined} onChange={(userId) => onChange({ type: 'user', userId: (userId as string | null) ?? '' })} />}
      {rule.type === 'record_field' && <Select className="ss-full" aria-label="User field" placeholder="Select user field" value={rule.field || undefined} onChange={(field) => onChange({ type: 'record_field', field })} options={userFields} showSearch={{ optionFilterProp: 'label' }} />}
      {rule.type === 'responsibility' && <Select className="ss-full" aria-label="Responsibility" placeholder="Select responsibility" value={rule.role || undefined} onChange={(role) => onChange({ type: 'responsibility', role })} options={(responsibilities ?? []).map((r) => ({ value: r.key, label: r.label }))} showSearch={{ optionFilterProp: 'label' }} />}
      {(rule.type === 'round_robin' || rule.type === 'least_loaded') && <PoolEditor value={rule.pool ?? {}} options={options} onChange={(pool) => onChange({ ...rule, pool })} />}
      {rule.type === 'match' && (
        <>
          <PoolEditor value={rule.pool ?? {}} options={options} onChange={(pool) => onChange({ ...rule, pool })} />
          <div className="au-inline">
            <span>Match on</span>
            <Select aria-label="Match on" value={rule.on} onChange={(on) => onChange({ ...rule, on })} options={[{ value: 'language', label: 'Language' }, { value: 'county', label: 'County' }, { value: 'territory', label: 'Territory' }]} />
            <span>Record field</span>
            <Select className="au-grow" aria-label="Record field" placeholder="Select field" value={rule.recordField || undefined} onChange={(recordField) => onChange({ ...rule, recordField })} options={matchFields} showSearch={{ optionFilterProp: 'label' }} />
          </div>
          <div className="au-inline">
            <span>Tie-break</span>
            <Select aria-label="Tie-break" value={rule.then ?? 'least_loaded'} onChange={(then) => onChange({ ...rule, then })} options={[{ value: 'least_loaded', label: 'Least loaded' }, { value: 'round_robin', label: 'Round-robin' }]} />
          </div>
        </>
      )}
      {rule.type === 'supervisor_of' && (
        <div className="au-sub"><Typography.Text type="secondary">Supervisor of</Typography.Text>
          <AssigneeRuleEditor object={object} value={rule.of} onChange={(of) => onChange({ ...rule, of })} options={options} context={context} responsibilities={responsibilities} depth={depth + 1} label="Whose supervisor" />
        </div>
      )}
      {(rule.type === 'match' || rule.type === 'supervisor_of') && depth < 2 && (
        <div className="au-sub">
          <div className="au-inline"><Switch size="small" checked={Boolean(rule.fallback)} onChange={(on) => onChange({ ...rule, fallback: on ? { type: 'least_loaded', pool: { roleKey: 'supervisor' } } : undefined })} aria-label="Fallback assignee" /><Typography.Text type="secondary">Fallback assignee</Typography.Text></div>
          {rule.fallback && <AssigneeRuleEditor object={object} value={rule.fallback} onChange={(fallback) => onChange({ ...rule, fallback })} options={options} context={context} responsibilities={responsibilities} depth={depth + 1} label="Fallback" />}
        </div>
      )}
    </div>
  );
}

/** Rows of "field = value" for a record type. A value may be typed as text with fields from the record ({{…}}). */
function FieldValuesEditor({ object, sourceObject, value, onChange }: { object: string; sourceObject: string; value: Record<string, unknown>; onChange: (values: Record<string, unknown>) => void }) {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  const [asText, setAsText] = useState<Record<string, boolean>>({});
  if (!def) return <Typography.Text type="secondary">Select a record type first.</Typography.Text>;
  const fields = [...def.fields.filter((f) => !f.readOnly && !['autonumber', 'json'].includes(f.type) && !f.sensitive), { key: 'owner_id', label: 'Owner', type: 'user' } as FieldDef];
  const entries = Object.entries(value);
  const free = fields.filter((f) => !(f.key in value));
  const setKey = (from: string, to: string) => onChange(Object.fromEntries(entries.map(([k, v]) => (k === from ? [to, null] : [k, v]))));
  return (
    <div className="au-values">
      {entries.length === 0 && <Typography.Text type="secondary">No fields</Typography.Text>}
      {entries.map(([key, current]) => {
        const field = fields.find((f) => f.key === key) ?? def.fields.find((f) => f.key === key);
        const text = asText[key] ?? (typeof current === 'string' && current.includes('{{')) ?? false;
        const plainText = !field || ['text', 'textarea', 'richtext', 'email', 'phone', 'url'].includes(field.type);
        return (
          <div className="au-values-row" key={key}>
            <Select className="au-values-field" aria-label="Field" showSearch={{ optionFilterProp: 'label' }} value={key} onChange={(next) => setKey(key, next)} options={[...(field ? [{ value: key, label: field.label }] : [{ value: key, label: key }]), ...free.map((f) => ({ value: f.key, label: f.label }))]} />
            <div className="au-values-value">
              {text || plainText || !field
                ? <MergeInput object={sourceObject} value={current === null || current === undefined ? '' : String(current)} onChange={(v) => onChange({ ...value, [key]: v })} placeholder="Value" aria-label={`Value for ${field?.label ?? key}`} />
                : <FieldInput field={field} value={current ?? undefined} onChange={(v) => onChange({ ...value, [key]: v })} />}
              {field && !plainText && (
                <Button type="link" size="small" className="au-values-toggle" onClick={() => { setAsText({ ...asText, [key]: !text }); onChange({ ...value, [key]: null }); }}>{text ? 'Use list value' : 'Use merge field'}</Button>
              )}
            </div>
            <Button type="text" icon={<DeleteOutlined />} aria-label={`Remove ${field?.label ?? key}`} onClick={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== key)))} />
          </div>
        );
      })}
      <Select
        className="au-values-add" value={null} placeholder={<span><PlusOutlined /> Add field</span>} aria-label="Add field" showSearch={{ optionFilterProp: 'label' }} disabled={!free.length}
        onChange={(key: string | null) => { if (key) onChange({ ...value, [key]: null }); }} options={free.map((f) => ({ value: f.key, label: f.label }))}
      />
    </div>
  );
}

const Row = ({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) => <Form.Item label={label} extra={help} className="au-field">{children}</Form.Item>;

// ---------- One action ----------

function ActionForm({ action, onChange, object, options, context, responsibilities, aliases }: { action: Action; onChange: (action: Action) => void; object: string; options: BuilderOptions; context: ActionsEditorProps['context']; responsibilities?: ActionsEditorProps['responsibilities']; aliases?: ActionsEditorProps['aliases'] }) {
  const { object: getObject, picklist } = useMeta();
  const def = getObject(object);
  const a = action as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) => onChange({ ...action, ...patch });
  const extraMerge = context === 'approval' ? ['{{vars.approver_name}}'] : undefined;
  const definitions = useQuery({ queryKey: ['workflow', 'definitions'], queryFn: () => api<{ definitions: DefinitionRow[] }>('/api/workflow/definitions'), enabled: action.type === 'start_workflow', staleTime: 60_000 });
  const targetOptions = [{ value: '', label: `This ${def?.label.toLowerCase() ?? 'record'}` }, ...(aliases ?? []).map((al) => ({ value: al.alias, label: `${humanize(al.alias)} (${getObject(al.object)?.label ?? al.object})` })), ...(def?.fields.filter((f) => f.type === 'lookup' && f.ref).map((f) => ({ value: f.key.replace(/_id$/, ''), label: `${f.label} (linked record)` })) ?? [])]
    .filter((opt, index, all) => all.findIndex((o) => o.value === opt.value) === index);
  const targetObject = (alias: string | undefined) => (!alias ? object : aliases?.find((al) => al.alias === alias)?.object ?? def?.fields.find((f) => f.key === `${alias}_id`)?.ref ?? object);
  const assignee = (key: string, label: string, help?: string) => <Row label={label} help={help}><AssigneeRuleEditor object={object} value={a[key] as AssigneeRule | undefined} onChange={(rule) => set({ [key]: rule })} options={options} context={context} responsibilities={responsibilities} label={label} /></Row>;

  switch (action.type) {
    case 'create_task':
      return (
        <>
          <Row label="Subject"><MergeInput object={object} value={str(a.subject)} onChange={(subject) => set({ subject })} maxLength={255} extra={extraMerge} aria-label="Subject" /></Row>
          <Row label="Description"><MergeInput object={object} multiline value={str(a.description)} onChange={(description) => set({ description })} maxLength={5000} extra={extraMerge} aria-label="Description" /></Row>
          {assignee('assignTo', 'Assign to')}
          <Row label="Due" help="Counted from when the action runs. Business days skip weekends and holidays.">
            <DurationInput value={a.dueIn as Duration | undefined} onChange={(dueIn) => set({ dueIn })} />
          </Row>
          <div className="au-two">
            <Row label="Priority"><PicklistInput picklist="priority" value={str(a.priority) || undefined} onChange={(priority) => set({ priority: priority ?? undefined })} /></Row>
            <Row label="Task type"><PicklistInput picklist="task_type" value={str(a.taskType) || undefined} onChange={(taskType) => set({ taskType: taskType ?? undefined })} /></Row>
          </div>
        </>
      );
    case 'update_fields':
      return (
        <>
          {targetOptions.length > 1 && <Row label="Record"><Select className="ss-full" value={str(a.target)} onChange={(target) => set({ target: target || undefined, values: {} })} options={targetOptions} /></Row>}
          <Row label="Fields"><FieldValuesEditor object={targetObject(str(a.target) || undefined)} sourceObject={object} value={(a.values as Record<string, unknown>) ?? {}} onChange={(values) => set({ values })} /></Row>
        </>
      );
    case 'change_stage': {
      const target = getObject(targetObject(str(a.target) || undefined));
      const stageField = target?.fields.find((f) => f.key === target.stageField);
      const stages = picklist(stageField?.picklist)?.options.filter((o) => o.active !== false) ?? [];
      return (
        <>
          {targetOptions.length > 1 && <Row label="Record"><Select className="ss-full" value={str(a.target)} onChange={(next) => set({ target: next || undefined, stage: '' })} options={targetOptions} /></Row>}
          <Row label="Stage">
            {stages.length
              ? <Select className="ss-full" placeholder="Select stage" value={str(a.stage) || undefined} onChange={(stage) => set({ stage })} options={stages.map((o) => ({ value: o.value, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} />
              : <Alert type="warning" showIcon title={`${target?.plural ?? 'These records'} don’t have stages.`} />}
          </Row>
        </>
      );
    }
    case 'assign_owner': {
      const userFields = [{ value: 'owner_id', label: 'Owner' }, ...(def?.fields.filter((f) => f.type === 'user' && !f.readOnly).map((f) => ({ value: f.key, label: f.label })) ?? [])];
      return (
        <>
          <Row label="Owner field"><Select className="ss-full" value={str(a.field) || 'owner_id'} onChange={(field) => set({ field: field === 'owner_id' ? undefined : field })} options={userFields} /></Row>
          {assignee('rule', 'Assign to')}
        </>
      );
    }
    case 'assign_queue':
      return <Row label="Queue"><Select className="ss-full" showSearch={searchBox(options.queues.length)} placeholder="Select queue" value={str(a.queueId) || undefined} onChange={(queueId) => set({ queueId })} options={options.queues.map((q) => ({ value: q.id, label: q.name }))} notFoundContent="No queues" /></Row>;
    case 'notify':
      return (
        <>
          {assignee('to', 'Recipient')}
          <Row label="Title"><MergeInput object={object} value={str(a.title)} onChange={(title) => set({ title })} maxLength={200} extra={extraMerge} aria-label="Notification title" /></Row>
          <Row label="Details" help="Shown in the app only. Emails and phone alerts never include details."><MergeInput object={object} multiline value={str(a.body)} onChange={(body) => set({ body })} maxLength={2000} extra={extraMerge} aria-label="Notification detail" /></Row>
        </>
      );
    case 'queue_message': {
      const to = str(a.to);
      const preset = ['member', 'owner', 'record'].includes(to) ? to : (aliases ?? []).some((al) => al.alias === to) ? to : 'address';
      const templates = options.messageTemplates.filter((t: MessageTemplate) => t.channel === a.channel && t.active !== false);
      const useTemplate = a.templateKey !== undefined;
      return (
        <>
          <Row label="Channel"><Radio.Group value={a.channel ?? 'email'} onChange={(e) => set({ channel: e.target.value, templateKey: useTemplate ? '' : undefined })} options={[{ value: 'email', label: 'Email' }, { value: 'sms', label: 'SMS' }]} /></Row>
          <Row label="Recipient">
            <Select className="ss-full" value={preset} onChange={(next) => set({ to: next === 'address' ? '' : next })} options={[
              ...(object === 'member' ? [] : [{ value: 'member', label: 'Member' }]), { value: 'record', label: 'Person on record' }, { value: 'owner', label: 'Record owner' },
              ...(aliases ?? []).map((al) => ({ value: al.alias, label: humanize(al.alias) })), { value: 'address', label: 'Address or field' },
            ]} />
            {preset === 'address' && <MergeInput object={object} value={to} onChange={(next) => set({ to: next.replace(/^\{\{(.+)\}\}$/, '$1') })} placeholder={a.channel === 'sms' ? 'Phone number or field' : 'Email address or field'} aria-label="Address" />}
          </Row>
          <Row label="Content"><Segmented value={useTemplate ? 'template' : 'own'} onChange={(mode) => set(mode === 'template' ? { templateKey: '', subject: undefined, body: undefined } : { templateKey: undefined, subject: '', body: '' })} options={[{ value: 'template', label: 'Template' }, { value: 'own', label: 'Custom' }]} /></Row>
          {useTemplate ? (
            <Row label="Template" help={templates.length ? undefined : `No ${a.channel === 'sms' ? 'SMS' : 'email'} templates`}>
              <Select className="ss-full" placeholder="Select template" value={str(a.templateKey) || undefined} onChange={(templateKey) => set({ templateKey })} options={templates.map((t) => ({ value: t.key, label: t.name }))} showSearch={{ optionFilterProp: 'label' }} />
            </Row>
          ) : (
            <>
              {a.channel !== 'sms' && <Row label="Subject"><MergeInput outside object={object} value={str(a.subject)} onChange={(subject) => set({ subject })} maxLength={300} extra={extraMerge} aria-label="Subject" /></Row>}
              <Row label="Message"><MergeInput outside object={object} multiline value={str(a.body)} onChange={(body) => set({ body })} maxLength={10000} extra={extraMerge} aria-label="Message" /></Row>
            </>
          )}
        </>
      );
    }
    case 'create_record':
      return (
        <>
          <Row label="Record type"><Select className="ss-full" placeholder="Select record type" showSearch={{ optionFilterProp: 'label' }} value={str(a.object) || undefined} onChange={(next) => set({ object: next, values: {} })} options={options.objects.map((o) => ({ value: o.key, label: o.label }))} /></Row>
          <Row label="Field values"><FieldValuesEditor object={str(a.object)} sourceObject={object} value={(a.values as Record<string, unknown>) ?? {}} onChange={(values) => set({ values })} /></Row>
        </>
      );
    case 'start_workflow': {
      const list = (definitions.data?.definitions ?? []).filter((d) => d.subject_object === object && d.status === 'active');
      return (
        <Row label="Workflow" help={definitions.isLoading ? undefined : list.length ? 'Only published workflows start. Nothing happens if one is already running.' : `No workflows for ${def?.plural.toLowerCase() ?? 'this record type'}`}>
          <Select className="ss-full" loading={definitions.isLoading} placeholder="Select workflow" value={str(a.definitionKey) || undefined} onChange={(definitionKey) => set({ definitionKey })} showSearch={{ optionFilterProp: 'label' }}
            options={[...list.map((d) => ({ value: d.key, label: d.published_version ? d.name : `${d.name} (unpublished)` })), ...(str(a.definitionKey) && !list.some((d) => d.key === a.definitionKey) ? [{ value: str(a.definitionKey), label: str(a.definitionKey) }] : [])]} />
        </Row>
      );
    }
    case 'generate_document':
      return (
        <>
          <Row label="Template key"><Input value={str(a.templateKey)} onChange={(e) => set({ templateKey: e.target.value })} maxLength={120} /></Row>
          <Row label="Title"><MergeInput object={object} value={str(a.title)} onChange={(title) => set({ title })} maxLength={200} extra={extraMerge} aria-label="Document title" /></Row>
        </>
      );
    case 'webhook':
      return (
        <>
          <Row label="URL"><Input value={str(a.url)} onChange={(e) => set({ url: e.target.value })} maxLength={500} inputMode="url" placeholder="https://" /></Row>
          <Row label="Event name"><Input value={str(a.event)} onChange={(e) => set({ event: e.target.value || undefined })} maxLength={80} /></Row>
          <Alert type="info" showIcon title="Only identifiers are sent" description="The call includes the record ID, changed field names, and the time. It never includes member names or details. Calls are signed with the agency secret." />
        </>
      );
    case 'wait':
      return <Row label="Duration"><DurationInput value={a.duration as Duration | undefined} onChange={(duration) => set({ duration: duration ?? { amount: 1, unit: 'calendar_days' } })} /></Row>;
    default:
      return <Alert type="warning" showIcon title="This action type can’t be edited here. It is kept unchanged." description={<pre className="ss-json">{JSON.stringify(action, null, 2)}</pre>} />;
  }
}

export function ActionsEditor({ object, value, onChange, context, responsibilities, aliases, disabled }: ActionsEditorProps) {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  const { data: options, isLoading, error } = useBuilderOptions();
  const [open, setOpen] = useState<number | null>(null);
  const [onlyIfOpen, setOnlyIfOpen] = useState<Record<number, boolean>>({});
  if (isLoading) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (error || !options) return <Alert type="error" showIcon title="Could not load actions" description={error instanceof Error ? error.message : undefined} />;

  const types = (options.actionTypes.length ? options.actionTypes : FALLBACK_TYPES).filter((t) => context === 'rule' || t.key !== 'wait');
  const labelOf = (type: string) => (types.find((t) => t.key === type)?.label ?? FALLBACK_TYPES.find((t) => t.key === type)?.label ?? humanize(type)).replace(/ \(automation rules only\)/, '');
  const update = (index: number, action: Action) => onChange(value.map((current, i) => (i === index ? action : current)));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
    setOpen(open === index ? target : open === target ? index : open);
  };
  const add = (type: string) => { onChange([...value, blank(type, object, def)]); setOpen(value.length); };

  return (
    <div className="au-actions">
      {value.length === 0 && <Typography.Text type="secondary">No actions</Typography.Text>}
      {value.map((action, index) => {
        const expanded = open === index;
        const problem = actionProblem(action);
        const hasOnlyIf = Boolean(action.onlyIf?.conditions.length) || onlyIfOpen[index];
        return (
          <section className={expanded ? 'au-action au-action-open' : 'au-action'} key={index} aria-label={`Action ${index + 1}: ${labelOf(action.type)}`}>
            <header className="au-action-head">
              <button type="button" className="au-action-toggle" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : index)}>
                <span className="au-action-n">{index + 1}</span>
                {expanded ? <DownOutlined /> : <RightOutlined />}
                <span className="au-action-title">
                  <span className="au-action-kind">{labelOf(action.type)}</span>
                  <span className="au-action-summary">{describeAction(action, options)}{action.onlyIf?.conditions.length ? `, only if ${describeConditions(object, action.onlyIf)}` : ''}</span>
                </span>
                {problem && <Tag color="orange" variant="filled">Incomplete</Tag>}
              </button>
              {!disabled && (
                <span className="au-action-tools">
                  <Tooltip title="Move up"><Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label={`Move action ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)} /></Tooltip>
                  <Tooltip title="Move down"><Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label={`Move action ${index + 1} down`} disabled={index === value.length - 1} onClick={() => move(index, 1)} /></Tooltip>
                  <Tooltip title="Clone"><Button type="text" size="small" icon={<CopyOutlined />} aria-label={`Clone action ${index + 1}`} onClick={() => { onChange([...value.slice(0, index + 1), JSON.parse(JSON.stringify(action)) as Action, ...value.slice(index + 1)]); setOpen(index + 1); }} /></Tooltip>
                  <Tooltip title="Remove"><Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Remove action ${index + 1}`} onClick={() => { onChange(value.filter((_, i) => i !== index)); setOpen(null); }} /></Tooltip>
                </span>
              )}
            </header>
            {expanded && (
              <div className="au-action-body">
                <Form layout="vertical" component="div" disabled={disabled}>
                  <ActionForm action={action} onChange={(next) => update(index, next)} object={object} options={options} context={context} responsibilities={responsibilities} aliases={aliases} />
                  {action.type !== 'wait' && (
                    <div className="au-onlyif">
                      <div className="au-inline">
                        <Switch size="small" checked={hasOnlyIf} aria-label="Only if" onChange={(on) => { setOnlyIfOpen({ ...onlyIfOpen, [index]: on }); if (!on) update(index, { ...action, onlyIf: undefined }); }} />
                        <Typography.Text>Only if</Typography.Text>
                      </div>
                      {hasOnlyIf && <ConditionEditor object={object} value={action.onlyIf} onChange={(onlyIf) => update(index, { ...action, onlyIf })} emptyText="No conditions" />}
                    </div>
                  )}
                </Form>
                {problem && <Alert type="warning" showIcon title={problem} className="au-action-problem" />}
              </div>
            )}
          </section>
        );
      })}
      {!disabled && (
        <Dropdown trigger={['click']} menu={{ className: 'au-add-menu', items: types.map((t) => ({ key: t.key, label: <span className="au-add-item"><strong>{labelOf(t.key)}</strong></span>, onClick: () => add(t.key) })) }}>
          <Button icon={<PlusOutlined />}>Add action</Button>
        </Dropdown>
      )}
      <span className="ss-sr-only" aria-live="polite">{value.length} {value.length === 1 ? 'action' : 'actions'}</span>
    </div>
  );
}

export { ASSIGNEE_WORDS };
