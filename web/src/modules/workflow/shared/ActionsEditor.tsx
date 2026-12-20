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
  { key: 'create_task', label: 'Create a task' }, { key: 'update_fields', label: 'Set fields' }, { key: 'change_stage', label: 'Change the stage' }, { key: 'assign_owner', label: 'Assign an owner' },
  { key: 'notify', label: 'Send a notification in the app' }, { key: 'queue_message', label: 'Queue an email or text message' }, { key: 'create_record', label: 'Create a record' }, { key: 'start_workflow', label: 'Start a workflow' },
  { key: 'generate_document', label: 'Ask for a document' }, { key: 'webhook', label: 'Call a web address (signed)' }, { key: 'wait', label: 'Wait, then continue' },
];
const TYPE_HINT: Record<string, string> = {
  create_task: 'Gives someone a task with a due date.', update_fields: 'Fills in or changes fields on the record.', change_stage: 'Moves the record to another stage.', assign_owner: 'Chooses who owns the record.',
  notify: 'Shows a notice in the app to one person.', queue_message: 'Prepares an email or text. Consent and safety holds are checked before anything is sent.', create_record: 'Adds a new record of any type.',
  start_workflow: 'Starts a published workflow on this record.', generate_document: 'Asks the documents module to prepare a document from a template.', webhook: 'Tells another system that something happened.', wait: 'Pauses, then carries on with the actions below.',
};

const ASSIGNEE_WORDS: Record<string, string> = {
  record_owner: 'the record’s owner', record_field: 'a person named on the record', user: 'a chosen person', triggering_user: 'the person who made the change', round_robin: 'the next person in turn', least_loaded: 'whoever has the fewest open tasks',
  match: 'a match by language, county or territory', supervisor_of: 'the supervisor of…', responsibility: 'a responsibility in the workflow',
};

function poolWords(pool: Pool | undefined, options?: BuilderOptions): string {
  if (!pool) return 'a group';
  if (pool.roleKey) return `people with the role ${options?.roles.find((r) => r.key === pool.roleKey)?.name ?? humanize(pool.roleKey)}`;
  if (pool.teamId) return `the team ${options?.teams.find((t) => t.id === pool.teamId)?.name ?? ''}`.trim();
  if (pool.userIds?.length) return `${pool.userIds.length} chosen ${pool.userIds.length === 1 ? 'person' : 'people'}`;
  return 'a group';
}

/** Plain words for "who": used in summaries. */
export function describeAssignee(rule: AssigneeRule | undefined, options?: BuilderOptions): string {
  if (!rule) return 'nobody yet';
  switch (rule.type) {
    case 'record_owner': return 'the record’s owner';
    case 'triggering_user': return 'the person who made the change';
    case 'record_field': return `the person in “${humanize(rule.field)}”`;
    case 'user': return options?.people.find((p) => p.id === rule.userId)?.name ?? 'a chosen person';
    case 'responsibility': return `the ${humanize(rule.role)}`;
    case 'round_robin': return `the next in turn among ${poolWords(rule.pool, options)}`;
    case 'least_loaded': return `the least busy of ${poolWords(rule.pool, options)}`;
    case 'match': return `someone in ${poolWords(rule.pool, options)} matching the record’s ${rule.on}`;
    case 'supervisor_of': return `the supervisor of ${describeAssignee(rule.of, options)}`;
    default: return 'someone';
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
      return `Create the task “${short(str(a.subject) || 'untitled')}” for ${describeAssignee(a.assignTo as AssigneeRule | undefined ?? { type: 'record_owner' }, options)}${due ? `, due in ${unitWords(due)}` : ''}`;
    }
    case 'update_fields': {
      const keys = Object.keys((a.values as Record<string, unknown>) ?? {});
      return keys.length ? `Set ${keys.map(humanize).join(', ')}${a.target ? ` on the ${humanize(str(a.target))}` : ''}` : 'Set fields (none chosen yet)';
    }
    case 'change_stage': return `Change the stage to “${humanize(str(a.stage)) || '…'}”${a.target ? ` on the ${humanize(str(a.target))}` : ''}`;
    case 'assign_owner': return `Give ${a.field && a.field !== 'owner_id' ? `“${humanize(str(a.field))}”` : 'the record'} to ${describeAssignee(a.rule as AssigneeRule | undefined, options)}`;
    case 'notify': return `Notify ${describeAssignee(a.to as AssigneeRule | undefined, options)}: “${short(str(a.title) || '…')}”`;
    case 'queue_message': {
      const to = str(a.to);
      const who = to === 'member' ? 'the member' : to === 'owner' ? 'the record’s owner' : to === 'record' ? 'the person on this record' : to || '…';
      return `Queue ${a.channel === 'sms' ? 'a text message' : 'an email'} to ${who}${a.templateKey ? ` from the template “${options?.messageTemplates.find((t) => t.key === a.templateKey)?.name ?? str(a.templateKey)}”` : a.subject ? `: “${short(str(a.subject))}”` : ''}`;
    }
    case 'create_record': return `Create ${options?.objects.find((o) => o.key === a.object)?.label.toLowerCase() ? `a new ${options.objects.find((o) => o.key === a.object)!.label.toLowerCase()}` : 'a record'}`;
    case 'start_workflow': return `Start the workflow “${humanize(str(a.definitionKey)) || '…'}”`;
    case 'generate_document': return `Ask for the document “${str(a.title) || str(a.templateKey) || '…'}”`;
    case 'webhook': { let host = str(a.url); try { host = new URL(host).host; } catch { /* keep what was typed */ } return `Tell ${host || 'another system'} (identifiers only)`; }
    case 'wait': return a.duration ? `Wait ${unitWords(a.duration as Duration)}, then continue` : 'Wait, then continue';
    default: return humanize(action.type);
  }
}

/** What is still missing before the server will accept this action; empty when it is complete. */
export function actionProblem(action: Action): string | null {
  const a = action as Record<string, unknown>;
  const ruleProblem = (rule: AssigneeRule | undefined, what: string): string | null => {
    if (!rule) return `Choose ${what}.`;
    if (rule.type === 'user' && !rule.userId) return 'Choose the person.';
    if (rule.type === 'record_field' && !rule.field) return 'Choose which field names the person.';
    if (rule.type === 'responsibility' && !rule.role) return 'Choose the responsibility.';
    if ((rule.type === 'round_robin' || rule.type === 'least_loaded' || rule.type === 'match') && !rule.pool?.roleKey && !rule.pool?.teamId && !rule.pool?.userIds?.length) return 'Choose the group of people.';
    if (rule.type === 'match' && !rule.recordField) return 'Choose the field on the record to match on.';
    if (rule.type === 'supervisor_of') return ruleProblem(rule.of, 'whose supervisor');
    return null;
  };
  switch (action.type) {
    case 'create_task': return !str(a.subject).trim() ? 'Give the task a name.' : a.assignTo ? ruleProblem(a.assignTo as AssigneeRule, 'who gets the task') : null;
    case 'update_fields': return Object.keys((a.values as object) ?? {}).length ? null : 'Choose at least one field to set.';
    case 'change_stage': return str(a.stage) ? null : 'Choose the stage.';
    case 'assign_owner': return ruleProblem(a.rule as AssigneeRule | undefined, 'who becomes the owner');
    case 'notify': return ruleProblem(a.to as AssigneeRule | undefined, 'who to notify') ?? (str(a.title).trim() ? null : 'Write the notification title.');
    case 'queue_message': return !str(a.to).trim() ? 'Choose who the message goes to.' : a.templateKey || str(a.body).trim() ? null : 'Choose a template or write the message.';
    case 'create_record': return str(a.object) ? null : 'Choose the kind of record to create.';
    case 'start_workflow': return str(a.definitionKey) ? null : 'Choose the workflow.';
    case 'generate_document': return str(a.templateKey).trim() ? null : 'Enter the document template.';
    case 'webhook': { try { new URL(str(a.url)); return null; } catch { return 'Enter a full web address starting with https://'; } }
    case 'wait': return (a.duration as Duration | undefined)?.amount ? null : 'Say how long to wait.';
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
function useMergeGroups(object: string, extra?: string[]): MergeGroup[] {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  if (!def) return [];
  const usable = (f: FieldDef) => f.type !== 'json' && !f.sensitive;
  const groups: MergeGroup[] = [{ label: def.label, items: def.fields.filter(usable).slice(0, 80).map((f) => ({ token: `{{${f.key}}}`, label: f.label })) }];
  for (const lookup of def.fields.filter((f) => f.type === 'lookup' && f.ref).slice(0, 8)) {
    const other = getObject(lookup.ref!);
    if (other) groups.push({ label: lookup.label, items: other.fields.filter(usable).slice(0, 40).map((f) => ({ token: `{{${lookup.key.replace(/_id$/, '')}.${f.key}}}`, label: f.label })) });
  }
  groups.push({ label: 'Other', items: [{ token: '{{owner.name}}', label: 'Owner’s name' }, { token: '{{today}}', label: 'Today’s date' }, ...(extra ?? []).map((token) => ({ token, label: humanize(token.replace(/[{}]/g, '').replace(/^vars\./, '')) }))] });
  return groups;
}

/** A text box with an "Insert a field" button: the chosen field is filled in from the record when the action runs. */
export function MergeInput({ object, value, onChange, multiline, placeholder, maxLength, extra, disabled, ...rest }: { object: string; value?: string; onChange?: (value: string) => void; multiline?: boolean; placeholder?: string; maxLength?: number; extra?: string[]; disabled?: boolean; id?: string; 'aria-label'?: string }) {
  const groups = useMergeGroups(object, extra);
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
      <Tooltip title="Insert a field from the record"><Button size="small" type="text" aria-label="Insert a field from the record" className="au-merge-button">{'{ }'}</Button></Tooltip>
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
      <InputNumber disabled={disabled} min={0} max={100000} value={value?.amount ?? null} aria-label="How many" placeholder="No due date" onChange={(amount) => onChange(amount === null ? undefined : { amount: Number(amount), unit: value?.unit ?? offered[0]!.value })} />
      <Select disabled={disabled} className="au-duration-unit" value={value?.unit ?? offered[0]!.value} aria-label="Unit" options={offered} onChange={(unit) => onChange({ amount: value?.amount ?? 1, unit })} />
    </span>
  );
}

function PoolEditor({ value, onChange, options }: { value: Pool; onChange: (pool: Pool) => void; options: BuilderOptions }) {
  const kind = value.teamId !== undefined ? 'team' : value.userIds !== undefined ? 'people' : 'role';
  return (
    <div className="au-pool">
      <Segmented size="small" value={kind} aria-label="Kind of group" onChange={(next) => onChange(next === 'team' ? { teamId: '' } : next === 'people' ? { userIds: [] } : { roleKey: '' })} options={[{ value: 'role', label: 'Everyone with a role' }, { value: 'team', label: 'A team' }, { value: 'people', label: 'Chosen people' }]} />
      {kind === 'role' && <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} aria-label="Role" placeholder="Choose a role" value={value.roleKey || undefined} onChange={(roleKey) => onChange({ roleKey })} options={options.roles.map((r) => ({ value: r.key, label: r.name }))} />}
      {kind === 'team' && (options.teams.length
        ? <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} aria-label="Team" placeholder="Choose a team" value={value.teamId || undefined} onChange={(teamId) => onChange({ teamId })} options={options.teams.map((t) => ({ value: t.id, label: t.name }))} />
        : <Typography.Text type="secondary">No teams yet. Add teams in Setup, Users and teams, or choose a role.</Typography.Text>)}
      {kind === 'people' && <UserInput multiple value={value.userIds ?? []} onChange={(ids) => onChange({ userIds: (ids as string[] | null) ?? [] })} />}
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
      {rule.type === 'record_field' && <Select className="ss-full" aria-label="Field that names the person" placeholder="Choose the field that names the person" value={rule.field || undefined} onChange={(field) => onChange({ type: 'record_field', field })} options={userFields} showSearch={{ optionFilterProp: 'label' }} />}
      {rule.type === 'responsibility' && <Select className="ss-full" aria-label="Responsibility" placeholder="Choose a responsibility" value={rule.role || undefined} onChange={(role) => onChange({ type: 'responsibility', role })} options={(responsibilities ?? []).map((r) => ({ value: r.key, label: r.label }))} showSearch={{ optionFilterProp: 'label' }} />}
      {(rule.type === 'round_robin' || rule.type === 'least_loaded') && <PoolEditor value={rule.pool ?? {}} options={options} onChange={(pool) => onChange({ ...rule, pool })} />}
      {rule.type === 'match' && (
        <>
          <PoolEditor value={rule.pool ?? {}} options={options} onChange={(pool) => onChange({ ...rule, pool })} />
          <div className="au-inline">
            <span>whose</span>
            <Select aria-label="Match on" value={rule.on} onChange={(on) => onChange({ ...rule, on })} options={[{ value: 'language', label: 'languages' }, { value: 'county', label: 'counties' }, { value: 'territory', label: 'territories' }]} />
            <span>include the record’s</span>
            <Select className="au-grow" aria-label="Field on the record" placeholder="Choose a field" value={rule.recordField || undefined} onChange={(recordField) => onChange({ ...rule, recordField })} options={matchFields} showSearch={{ optionFilterProp: 'label' }} />
          </div>
          <div className="au-inline">
            <span>When several people match, pick</span>
            <Select aria-label="Tie-break" value={rule.then ?? 'least_loaded'} onChange={(then) => onChange({ ...rule, then })} options={[{ value: 'least_loaded', label: 'the least busy' }, { value: 'round_robin', label: 'the next in turn' }]} />
          </div>
          <Typography.Text type="secondary" className="au-hint">Counties and territories come from each person’s profile.</Typography.Text>
        </>
      )}
      {rule.type === 'supervisor_of' && (
        <div className="au-sub"><Typography.Text type="secondary">The supervisor of</Typography.Text>
          <AssigneeRuleEditor object={object} value={rule.of} onChange={(of) => onChange({ ...rule, of })} options={options} context={context} responsibilities={responsibilities} depth={depth + 1} label="Whose supervisor" />
        </div>
      )}
      {(rule.type === 'match' || rule.type === 'supervisor_of') && depth < 2 && (
        <div className="au-sub">
          <div className="au-inline"><Switch size="small" checked={Boolean(rule.fallback)} onChange={(on) => onChange({ ...rule, fallback: on ? { type: 'least_loaded', pool: { roleKey: 'supervisor' } } : undefined })} aria-label="Use someone else when nobody fits" /><Typography.Text type="secondary">If nobody fits, use someone else</Typography.Text></div>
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
  if (!def) return <Typography.Text type="secondary">Choose the kind of record first.</Typography.Text>;
  const fields = [...def.fields.filter((f) => !f.readOnly && !['autonumber', 'json'].includes(f.type) && !f.sensitive), { key: 'owner_id', label: 'Owner', type: 'user' } as FieldDef];
  const entries = Object.entries(value);
  const free = fields.filter((f) => !(f.key in value));
  const setKey = (from: string, to: string) => onChange(Object.fromEntries(entries.map(([k, v]) => (k === from ? [to, null] : [k, v]))));
  return (
    <div className="au-values">
      {entries.length === 0 && <Typography.Text type="secondary">No fields chosen yet.</Typography.Text>}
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
                <Button type="link" size="small" className="au-values-toggle" onClick={() => { setAsText({ ...asText, [key]: !text }); onChange({ ...value, [key]: null }); }}>{text ? 'Choose from the list instead' : 'Use a field from the record instead'}</Button>
              )}
            </div>
            <Button type="text" icon={<DeleteOutlined />} aria-label={`Remove ${field?.label ?? key}`} onClick={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== key)))} />
          </div>
        );
      })}
      <Select
        className="au-values-add" value={null} placeholder={<span><PlusOutlined /> Add a field</span>} aria-label="Add a field" showSearch={{ optionFilterProp: 'label' }} disabled={!free.length}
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
          <Row label="Task"><MergeInput object={object} value={str(a.subject)} onChange={(subject) => set({ subject })} maxLength={255} placeholder="For example: Call {{first_name}} about the referral" extra={extraMerge} aria-label="Task name" /></Row>
          <Row label="Details"><MergeInput object={object} multiline value={str(a.description)} onChange={(description) => set({ description })} maxLength={5000} placeholder="What needs doing, in plain words" extra={extraMerge} aria-label="Task details" /></Row>
          {assignee('assignTo', 'Give it to')}
          <Row label="Due in" help="Counted from the moment the action runs. Business days skip weekends and your holidays. Leave empty for no due date.">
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
          {targetOptions.length > 1 && <Row label="On which record"><Select className="ss-full" value={str(a.target)} onChange={(target) => set({ target: target || undefined, values: {} })} options={targetOptions} /></Row>}
          <Row label="Fields to set"><FieldValuesEditor object={targetObject(str(a.target) || undefined)} sourceObject={object} value={(a.values as Record<string, unknown>) ?? {}} onChange={(values) => set({ values })} /></Row>
        </>
      );
    case 'change_stage': {
      const target = getObject(targetObject(str(a.target) || undefined));
      const stageField = target?.fields.find((f) => f.key === target.stageField);
      const stages = picklist(stageField?.picklist)?.options.filter((o) => o.active !== false) ?? [];
      return (
        <>
          {targetOptions.length > 1 && <Row label="On which record"><Select className="ss-full" value={str(a.target)} onChange={(next) => set({ target: next || undefined, stage: '' })} options={targetOptions} /></Row>}
          <Row label="New stage">
            {stages.length
              ? <Select className="ss-full" placeholder="Choose a stage" value={str(a.stage) || undefined} onChange={(stage) => set({ stage })} options={stages.map((o) => ({ value: o.value, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} />
              : <Alert type="warning" showIcon title={`${target?.plural ?? 'These records'} do not have stages, so this action cannot be used here.`} />}
          </Row>
        </>
      );
    }
    case 'assign_owner': {
      const userFields = [{ value: 'owner_id', label: 'Owner' }, ...(def?.fields.filter((f) => f.type === 'user' && !f.readOnly).map((f) => ({ value: f.key, label: f.label })) ?? [])];
      return (
        <>
          <Row label="Which person field"><Select className="ss-full" value={str(a.field) || 'owner_id'} onChange={(field) => set({ field: field === 'owner_id' ? undefined : field })} options={userFields} /></Row>
          {assignee('rule', 'Give it to', 'Taking turns and “least busy” are kept fair across everyone in the group.')}
        </>
      );
    }
    case 'notify':
      return (
        <>
          {assignee('to', 'Tell')}
          <Row label="Title"><MergeInput object={object} value={str(a.title)} onChange={(title) => set({ title })} maxLength={200} placeholder="For example: Referral {{number}} needs a decision" extra={extraMerge} aria-label="Notification title" /></Row>
          <Row label="More detail" help="Shown in the app only. Emails and phone alerts about a notification never carry these details."><MergeInput object={object} multiline value={str(a.body)} onChange={(body) => set({ body })} maxLength={2000} extra={extraMerge} aria-label="Notification detail" /></Row>
        </>
      );
    case 'queue_message': {
      const to = str(a.to);
      const preset = ['member', 'owner', 'record'].includes(to) ? to : (aliases ?? []).some((al) => al.alias === to) ? to : 'address';
      const templates = options.messageTemplates.filter((t: MessageTemplate) => t.channel === a.channel && t.active !== false);
      const useTemplate = a.templateKey !== undefined;
      return (
        <>
          <Row label="Send as"><Radio.Group value={a.channel ?? 'email'} onChange={(e) => set({ channel: e.target.value, templateKey: useTemplate ? '' : undefined })} options={[{ value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} /></Row>
          <Row label="To" help="A message to a person who has not agreed to this kind of contact, has no address on file or is under a safety hold is kept back with the reason, never sent.">
            <Select className="ss-full" value={preset} onChange={(next) => set({ to: next === 'address' ? '' : next })} options={[
              ...(object === 'member' ? [] : [{ value: 'member', label: 'The member on this record' }]), { value: 'record', label: `The person this ${def?.label.toLowerCase() ?? 'record'} is about` }, { value: 'owner', label: 'The record’s owner (staff)' },
              ...(aliases ?? []).map((al) => ({ value: al.alias, label: `The ${humanize(al.alias)}` })), { value: 'address', label: 'A fixed address or a field holding one' },
            ]} />
            {preset === 'address' && <MergeInput object={object} value={to} onChange={(next) => set({ to: next.replace(/^\{\{(.+)\}\}$/, '$1') })} placeholder={a.channel === 'sms' ? 'A phone number, or a field such as referrer_phone' : 'An email address, or a field such as referrer_email'} aria-label="Address" />}
          </Row>
          <Row label="Wording"><Segmented value={useTemplate ? 'template' : 'own'} onChange={(mode) => set(mode === 'template' ? { templateKey: '', subject: undefined, body: undefined } : { templateKey: undefined, subject: '', body: '' })} options={[{ value: 'template', label: 'Use a saved template' }, { value: 'own', label: 'Write it here' }]} /></Row>
          {useTemplate ? (
            <Row label="Template" help={templates.length ? undefined : `No ${a.channel === 'sms' ? 'text message' : 'email'} templates yet. Add one under Automation, Message templates.`}>
              <Select className="ss-full" placeholder="Choose a template" value={str(a.templateKey) || undefined} onChange={(templateKey) => set({ templateKey })} options={templates.map((t) => ({ value: t.key, label: t.name }))} showSearch={{ optionFilterProp: 'label' }} />
            </Row>
          ) : (
            <>
              {a.channel !== 'sms' && <Row label="Subject"><MergeInput object={object} value={str(a.subject)} onChange={(subject) => set({ subject })} maxLength={300} extra={extraMerge} aria-label="Subject" /></Row>}
              <Row label="Message"><MergeInput object={object} multiline value={str(a.body)} onChange={(body) => set({ body })} maxLength={10000} extra={extraMerge} aria-label="Message" /></Row>
            </>
          )}
        </>
      );
    }
    case 'create_record':
      return (
        <>
          <Row label="Kind of record"><Select className="ss-full" placeholder="Choose a record type" showSearch={{ optionFilterProp: 'label' }} value={str(a.object) || undefined} onChange={(next) => set({ object: next, values: {} })} options={options.objects.map((o) => ({ value: o.key, label: o.label }))} /></Row>
          <Row label="Filled in with" help="Use “a field from the record” to copy values across, for example the member."><FieldValuesEditor object={str(a.object)} sourceObject={object} value={(a.values as Record<string, unknown>) ?? {}} onChange={(values) => set({ values })} /></Row>
        </>
      );
    case 'start_workflow': {
      const list = (definitions.data?.definitions ?? []).filter((d) => d.subject_object === object && d.status === 'active');
      return (
        <Row label="Workflow" help={definitions.isLoading ? undefined : list.length ? 'Only a published workflow starts. If one is already running on the record, nothing happens.' : `No workflows for ${def?.plural.toLowerCase() ?? 'this record type'} yet. Add one under Setup, Workflows.`}>
          <Select className="ss-full" loading={definitions.isLoading} placeholder="Choose a workflow" value={str(a.definitionKey) || undefined} onChange={(definitionKey) => set({ definitionKey })} showSearch={{ optionFilterProp: 'label' }}
            options={[...list.map((d) => ({ value: d.key, label: d.published_version ? d.name : `${d.name} (not published yet)` })), ...(str(a.definitionKey) && !list.some((d) => d.key === a.definitionKey) ? [{ value: str(a.definitionKey), label: str(a.definitionKey) }] : [])]} />
        </Row>
      );
    }
    case 'generate_document':
      return (
        <>
          <Row label="Document template" help="The short name of the template in Documents. The request is recorded; the documents module prepares the file."><Input value={str(a.templateKey)} onChange={(e) => set({ templateKey: e.target.value })} maxLength={120} placeholder="For example: welcome_letter" /></Row>
          <Row label="Title"><MergeInput object={object} value={str(a.title)} onChange={(title) => set({ title })} maxLength={200} extra={extraMerge} aria-label="Document title" /></Row>
        </>
      );
    case 'webhook':
      return (
        <>
          <Row label="Web address"><Input value={str(a.url)} onChange={(e) => set({ url: e.target.value })} maxLength={500} inputMode="url" placeholder="https://" /></Row>
          <Row label="Event name" help="Optional. A short name the other system will recognise."><Input value={str(a.event)} onChange={(e) => set({ event: e.target.value || undefined })} maxLength={80} placeholder={`${object}.changed`} /></Row>
          <Alert type="info" showIcon title="Only identifiers are sent" description="The call carries the record’s ID, the names of the fields that changed and the time. It never carries a member’s name or any detail. Each call is signed with your agency’s secret so the other system can check it came from SupportSync." />
        </>
      );
    case 'wait':
      return <Row label="Wait for" help="The rule carries on with the actions below when the time is up, on the version of the rule it started with."><DurationInput value={a.duration as Duration | undefined} onChange={(duration) => set({ duration: duration ?? { amount: 1, unit: 'calendar_days' } })} /></Row>;
    default:
      return <Alert type="warning" showIcon title="This kind of action cannot be edited here yet. It is kept as it is." description={<pre className="ss-json">{JSON.stringify(action, null, 2)}</pre>} />;
  }
}

export function ActionsEditor({ object, value, onChange, context, responsibilities, aliases, disabled }: ActionsEditorProps) {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  const { data: options, isLoading, error } = useBuilderOptions();
  const [open, setOpen] = useState<number | null>(null);
  const [onlyIfOpen, setOnlyIfOpen] = useState<Record<number, boolean>>({});
  if (isLoading) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (error || !options) return <Alert type="error" showIcon title="Could not load the list of actions" description={error instanceof Error ? error.message : undefined} />;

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
      {value.length === 0 && <Typography.Text type="secondary">No actions yet. Add the first thing that should happen.</Typography.Text>}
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
                {problem && <Tag color="orange" variant="filled">Not finished</Tag>}
              </button>
              {!disabled && (
                <span className="au-action-tools">
                  <Tooltip title="Move up"><Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label={`Move action ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)} /></Tooltip>
                  <Tooltip title="Move down"><Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label={`Move action ${index + 1} down`} disabled={index === value.length - 1} onClick={() => move(index, 1)} /></Tooltip>
                  <Tooltip title="Make a copy"><Button type="text" size="small" icon={<CopyOutlined />} aria-label={`Copy action ${index + 1}`} onClick={() => { onChange([...value.slice(0, index + 1), JSON.parse(JSON.stringify(action)) as Action, ...value.slice(index + 1)]); setOpen(index + 1); }} /></Tooltip>
                  <Tooltip title="Remove"><Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Remove action ${index + 1}`} onClick={() => { onChange(value.filter((_, i) => i !== index)); setOpen(null); }} /></Tooltip>
                </span>
              )}
            </header>
            {expanded && (
              <div className="au-action-body">
                <Typography.Paragraph type="secondary" className="au-hint">{TYPE_HINT[action.type]}</Typography.Paragraph>
                <Form layout="vertical" component="div" disabled={disabled}>
                  <ActionForm action={action} onChange={(next) => update(index, next)} object={object} options={options} context={context} responsibilities={responsibilities} aliases={aliases} />
                  {action.type !== 'wait' && (
                    <div className="au-onlyif">
                      <div className="au-inline">
                        <Switch size="small" checked={hasOnlyIf} aria-label="Only do this action when a condition is true" onChange={(on) => { setOnlyIfOpen({ ...onlyIfOpen, [index]: on }); if (!on) update(index, { ...action, onlyIf: undefined }); }} />
                        <Typography.Text>Only do this when…</Typography.Text>
                      </div>
                      {hasOnlyIf && <ConditionEditor object={object} value={action.onlyIf} onChange={(onlyIf) => update(index, { ...action, onlyIf })} emptyText="Add a condition. Without one this action always runs." />}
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
        <Dropdown trigger={['click']} menu={{ className: 'au-add-menu', items: types.map((t) => ({ key: t.key, label: <span className="au-add-item"><strong>{labelOf(t.key)}</strong><span>{TYPE_HINT[t.key]}</span></span>, onClick: () => add(t.key) })) }}>
          <Button icon={<PlusOutlined />}>Add an action</Button>
        </Dropdown>
      )}
      <span className="ss-sr-only" aria-live="polite">{value.length} {value.length === 1 ? 'action' : 'actions'}</span>
    </div>
  );
}

export { ASSIGNEE_WORDS };
