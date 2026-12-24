// The fields of one automatic action, and what is still missing in it. What the server refuses when empty is marked at its field.
import { Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import type { FieldDef } from '../../../lib/types';
import { FieldInput, PicklistInput } from '../../../platform/FieldInput';
import { opKind } from '../../../platform/FilterBuilder';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import type { Action, AssigneeRule, BuilderOptions } from '../types';
import { Assignee, assigneeProblem } from './Assignee';
import { conditionProblem, useFieldChoices } from './ConditionEditor';
import { FieldText, readable } from './FieldText';
import { GONE, pathIn, useWords, type Alias, type Duration } from './words';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const isAddress = (to: string) => to.includes('@') || /^\+?[\d(]/.test(to);
const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];
export const OLD_ACTION = 'This step comes from an older version. Choose again what it does.';

/** What is missing, by field; empty when the action is complete. */
export function actionProblems(action: Action): Record<string, string> {
  const out: Record<string, string> = {}; const need = (key: string, label: string, ok: unknown) => { if (!ok) out[key] = `${label} is required.`; }; const who = (key: string, rule: unknown) => { const p = assigneeProblem(rule as AssigneeRule | undefined); if (p) out[key] = p; };
  const values = () => { const all = Object.values((action.values ?? {}) as Record<string, unknown>); if (all.some((v) => v === undefined || v === '' || v === '{{}}')) out.values = 'Every field needs a value.'; return all.length; };
  switch (action.type) {
    case 'create_task': need('subject', 'Subject', str(action.subject).trim()); who('assignTo', action.assignTo ?? { type: 'record_owner' }); break;
    case 'update_fields': if (!values()) out.values = 'Add at least one field.'; break;
    case 'change_stage': need('stage', 'Stage', action.stage); break;
    case 'assign_owner': who('rule', action.rule); break;
    case 'assign_queue': need('queueId', 'Queue', action.queueId); break;
    case 'notify': who('to', action.to); need('title', 'Title', str(action.title).trim()); break;
    case 'queue_message': need('to', 'Recipient', str(action.to).trim()); need('template', 'Template', action.templateId || action.templateName); break;
    case 'create_record': need('object', 'Record type', action.object); values(); break;
    case 'start_workflow': need('definitionKey', 'Workflow', action.definitionKey); break;
    case 'generate_document': need('template', 'Template', action.templateId || action.templateKey); break;
    case 'webhook': { let ok = false; try { ok = new URL(str(action.url)).protocol === 'https:'; } catch { /* said below */ } if (!str(action.url)) need('url', 'Web address', false); else if (!ok) out.url = 'The web address starts with https://.'; break; }
    case 'wait': need('duration', 'Length', (action.duration as Duration | undefined)?.amount); break;
    default: out.type = OLD_ACTION;
  }
  const only = conditionProblem(action.onlyIf); if (only) out.onlyIf = only; return out;
}

const UNITS: Array<{ value: Duration['unit']; label: string }> = [{ value: 'minutes', label: 'minutes' }, { value: 'hours', label: 'hours' }, { value: 'calendar_days', label: 'calendar days' }, { value: 'business_days', label: 'business days' }, { value: 'weeks', label: 'weeks' }];
export function DurationInput({ value, onChange, units = UNITS.map((u) => u.value), label }: { value?: Duration; onChange: (value: Duration | undefined) => void; units?: Duration['unit'][]; label: string }) {
  const offered = UNITS.filter((u) => units.includes(u.value) || u.value === value?.unit); const unit = value?.unit ?? units[0]!;
  return <div className="au-length"><InputNumber min={0} max={100000} precision={0} aria-label={label} value={value?.amount ?? null} onChange={(amount) => onChange(amount === null ? undefined : { amount, unit })} /><Select aria-label="Unit" value={unit} options={offered} onChange={(u) => onChange({ amount: value?.amount ?? 1, unit: u })} /></div>;
}

function Row({ label, need, error, extra, children }: { label: string; need?: boolean; error?: string | false; extra?: ReactNode; children: ReactNode }) {
  return <Form.Item label={label} required={Boolean(need)} validateStatus={error ? 'error' : undefined} help={error || undefined} extra={extra}>{children}</Form.Item>;
}

type From = 'value' | 'empty' | 'today' | 'me' | 'field';
const fromOf = (v: unknown): From => (v === null ? 'empty' : v === '$today' || v === '{{today}}' ? 'today' : v === '$me' ? 'me' : typeof v === 'string' && /^\{\{[^{}]*\}\}$/.test(v) ? 'field' : 'value');
const WORDY = ['text', 'textarea', 'richtext', 'email', 'phone', 'url'];

function ValueRow({ field, name, value, onChange, onField, onRemove, free, source, aliases, creating, check }: { field: FieldDef | undefined; name: string; value: unknown; onChange: (v: unknown) => void; onField: (key: string) => void; onRemove: () => void; free: FieldDef[]; source: string; aliases?: Alias[]; creating: boolean; check?: boolean }) {
  const wordy = field ? WORDY.includes(field.type) : false; const from = wordy && fromOf(value) !== 'empty' ? 'value' : fromOf(value);
  const same = useFieldChoices(source, aliases, (f) => Boolean(field) && opKind(f) === opKind(field!) && (opKind(f) !== 'choice' || (f.type === field!.type && f.picklist === field!.picklist && f.ref === field!.ref)));
  const starts: Array<{ value: From; label: string }> = [{ value: 'value', label: wordy ? 'Text' : 'A value' }, ...(field && opKind(field) === 'date' ? [{ value: 'today' as const, label: 'Today' }] : []), ...(field?.type === 'user' ? [{ value: 'me' as const, label: 'Who made the change' }] : []), ...(wordy ? [] : [{ value: 'field' as const, label: 'Another field' }]), ...(creating ? [] : [{ value: 'empty' as const, label: 'Clear the field' }])];
  const blank = value === undefined || value === '' || value === '{{}}';
  return (
    <div className={`au-set${check && (blank || !field) ? ' is-wrong' : ''}`}>
      <Select className="au-set-field" aria-label="Field" popupMatchSelectWidth={280} status={field ? undefined : 'error'} value={name} onChange={onField} options={[{ value: name, label: field?.label ?? GONE.field }, ...free.map((f) => ({ value: f.key, label: f.label }))]} showSearch={searchBox(free.length + 1)} />
      {field && starts.length > 1 && <Select className="au-set-from" aria-label={`How ${field.label} is set`} popupMatchSelectWidth={false} value={from} options={starts} onChange={(f) => onChange(f === 'empty' ? null : f === 'today' ? '$today' : f === 'me' ? '$me' : f === 'field' ? '{{}}' : undefined)} />}
      <div className="au-set-value">
        {field && from === 'value' && (wordy ? <FieldText object={source} aliases={aliases} label={field.label} lines={['textarea', 'richtext'].includes(field.type)} value={str(value)} onChange={onChange} /> : <FieldInput field={field} value={value} onChange={(v) => onChange(v ?? undefined)} />)}
        {field && from === 'field' && <Select className="ss-full" aria-label="Other field" placeholder="Field" value={pathIn(value) || undefined} options={same} onChange={(p) => onChange(`{{${p}}}`)} showSearch={{ optionFilterProp: 'label' }} />}
      </div>
      <button type="button" className="au-x" aria-label={`Remove ${field?.label ?? 'field'}`} onClick={onRemove}><Icon name="close" /></button>
    </div>
  );
}

/** Fields of a record and what each is set to. */
function Values({ target, source, value, onChange, aliases, creating, check }: { target: string; source: string; value: Record<string, unknown>; onChange: (values: Record<string, unknown>) => void; aliases?: Alias[]; creating: boolean; check?: boolean }) {
  const { object } = useMeta(); const def = object(target); if (!def) return null;
  const fields: FieldDef[] = [...def.fields.filter((f) => !f.readOnly && !['autonumber', 'json'].includes(f.type) && !f.sensitive && !f.ownControl), { key: 'owner_id', label: 'Owner', type: 'user' }];
  const entries = Object.entries(value); const free = fields.filter((f) => !(f.key in value)); const needed = creating ? free.filter((f) => f.required && f.default === undefined) : [];
  return (
    <div className="au-sets">
      {entries.map(([key, current]) => <ValueRow key={key} name={key} field={fields.find((f) => f.key === key) ?? def.fields.find((f) => f.key === key)} value={current} free={free} source={source} aliases={aliases} creating={creating} check={check}
        onChange={(v) => onChange({ ...value, [key]: v })} onField={(to) => onChange(Object.fromEntries(entries.map(([k, v]) => (k === key ? [to, undefined] : [k, v]))))} onRemove={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== key)))} />)}
      <Select className="au-add-field" aria-label="Add field" placeholder="Add field" value={null} disabled={!free.length} popupMatchSelectWidth={280} options={free.map((f) => ({ value: f.key, label: f.label }))} showSearch={searchBox(free.length)} onChange={(key: string | null) => { if (key) onChange({ ...value, [key]: undefined }); }} />
      {needed.length > 0 && <div className="au-note">A new {def.label.toLowerCase()} also needs {needed.map((f) => f.label).join(', ')}.</div>}
    </div>
  );
}

export interface ActionFormProps { action: Action; onChange: (action: Action) => void; object: string; options: BuilderOptions; approval?: boolean; responsibilities?: Array<{ key: string; label: string }>; aliases?: Alias[]; types: Array<{ key: string; label: string }>; onType: (type: string) => void; check?: boolean }
const APPROVER = [{ path: 'vars.approver_name', label: 'Approver’s name' }];
export function ActionForm({ action, onChange, object, options, approval, responsibilities, aliases, types, onType, check }: ActionFormProps) {
  const { object: getObject, picklist, can } = useMeta(); const words = useWords(aliases, responsibilities); const def = getObject(object); const [typing, setTyping] = useState(isAddress(str(action.to)));
  const set = (patch: Record<string, unknown>) => onChange({ ...action, ...patch }); const wrong = check ? actionProblems(action) : {}; const extra = approval ? APPROVER : undefined;
  const text = (key: string, label: string, more: { need?: boolean; lines?: boolean; extra?: string } = {}) => <Row label={label} need={more.need} error={wrong[key]} extra={more.extra}><FieldText object={object} aliases={aliases} extra={extra} label={label} lines={more.lines} value={str(action[key])} onChange={(v) => set({ [key]: v || undefined })} /></Row>;
  const who = (key: string, label: string) => <Row label={label} need error={wrong[key]}><Assignee object={object} aliases={aliases} options={options} responsibilities={responsibilities} label={label} check={check} value={action[key] as AssigneeRule | undefined} onChange={(rule) => set({ [key]: rule })} /></Row>;
  const linked = (def?.fields ?? []).filter((f) => f.type === 'lookup' && f.ref && f.key.endsWith('_id')).map((f) => f.key.slice(0, -3));
  const records = [{ value: '', label: `This ${(def?.label ?? 'record').toLowerCase()}` }, ...[...new Set([...(aliases ?? []).map((a) => a.alias), ...linked])].map((alias) => ({ value: alias, label: words.aliasName(object, alias) }))];
  const record = (reset: Record<string, unknown>) => records.length > 1 && <Row label="Record" need><Select value={str(action.target) === 'subject' || str(action.target) === 'record' ? '' : str(action.target)} options={records} showSearch={searchBox(records.length)} onChange={(t: string) => set({ target: t || undefined, ...reset })} /></Row>;
  const target = words.targetOf(object, str(action.target)) ?? '';

  switch (action.type) {
    case 'create_task': return <>
      {text('subject', 'Subject', { need: true })}
      {text('description', 'Description', { lines: true })}
      {who('assignTo', 'Assign to')}
      <Row label="Due after" extra="Counted from the moment the task is created."><DurationInput label="Due after" units={['business_days', 'calendar_days', 'hours', 'weeks']} value={action.dueIn as Duration | undefined} onChange={(dueIn) => set({ dueIn })} /></Row>
      <div className="au-two">
        <Row label="Priority"><PicklistInput picklist="priority" value={str(action.priority) || undefined} onChange={(v) => set({ priority: v ?? undefined })} /></Row>
        <Row label="Type"><PicklistInput picklist="task_type" value={str(action.taskType) || undefined} onChange={(v) => set({ taskType: v ?? undefined })} /></Row>
      </div>
    </>;
    case 'update_fields': return <>{record({ values: {} })}<Row label="Fields" need error={wrong.values}><Values target={target} source={object} aliases={aliases} creating={false} check={check} value={(action.values ?? {}) as Record<string, unknown>} onChange={(values) => set({ values })} /></Row></>;
    case 'change_stage': {
      const to = getObject(target); const stages = picklist(to?.fields.find((f) => f.key === to.stageField)?.picklist)?.options.filter((o) => o.active !== false || o.value === action.stage) ?? [];
      return <>{record({ stage: '' })}<Row label="Stage" need error={wrong.stage}><Select placeholder="Stage" notFoundContent={`${to?.plural ?? 'These records'} have no stages.`} value={str(action.stage) || undefined} options={[...stages.map((o) => ({ value: o.value, label: o.label })), ...(action.stage && !stages.some((o) => o.value === action.stage) ? [{ value: str(action.stage), label: 'A stage that no longer exists' }] : [])]} showSearch={searchBox(stages.length)} onChange={(stage: string) => set({ stage })} /></Row></>;
    }
    case 'assign_owner': { const people = (def?.fields ?? []).filter((f) => f.type === 'user' && !f.readOnly && f.key !== 'owner_id'); return <>
      {people.length > 0 && <Row label="Field" need><Select value={str(action.field) || 'owner_id'} options={[{ value: 'owner_id', label: 'Owner' }, ...people.map((f) => ({ value: f.key, label: f.label }))]} showSearch={searchBox(people.length + 1)} onChange={(f: string) => set({ field: f === 'owner_id' ? undefined : f })} /></Row>}
      {who('rule', 'Assign to')}
    </>; }
    case 'assign_queue': return <Row label="Queue" need error={wrong.queueId}><Select placeholder="Queue" notFoundContent="No queues. Add one under Admin, Tasks." value={str(action.queueId) || undefined} options={options.queues.map((q) => ({ value: q.id, label: q.name }))} showSearch={searchBox(options.queues.length)} onChange={(queueId: string) => set({ queueId })} /></Row>;
    case 'notify': return <>{who('to', 'Recipient')}{text('title', 'Title', { need: true })}{text('body', 'Details', { lines: true, extra: 'Shown in the app only. Emails and phone alerts leave the details out.' })}</>;
    case 'queue_message': {
      const to = str(action.to); const sms = action.channel === 'sms'; const holds = (key: string) => PEOPLE.includes(key) || getObject(key)?.fields.some((f) => f.key === (sms ? 'phone' : 'email'));
      const known = [...(def?.fields.some((f) => f.key === 'member_id') && object !== 'member' ? [{ value: 'member', label: 'Member' }] : []), ...(PEOPLE.includes(object) ? [{ value: 'record', label: `This ${(def?.label ?? 'person').toLowerCase()}` }] : []),
        ...records.slice(1).filter((r) => r.value !== 'member' && holds(words.targetOf(object, r.value) ?? '')), ...(def?.fields ?? []).filter((f) => f.type === (sms ? 'phone' : 'email') && !PEOPLE.includes(object)).map((f) => ({ value: f.key, label: `Address in “${f.label}”` }))];
      const template = words.template(action); const templates = options.messageTemplates.filter((t) => t.channel === (sms ? 'sms' : 'email') || t.channel === 'any');
      const recipients = [...known, ...(to && !typing && !known.some((k) => k.value === to) ? [{ value: to, label: words.recipient(object, to).replace(/^./, (x) => x.toUpperCase()) }] : []), { value: '@', label: sms ? 'Another phone number' : 'Another email address' }];
      return <>
        <Row label="Send as" need><Choose label="Send as" value={sms ? 'sms' : 'email'} options={[{ value: 'email', label: 'Email' }, { value: 'sms', label: 'Text' }]} onChange={(channel) => { setTyping(false); set({ channel, ...(isAddress(to) ? { to: '' } : {}), ...(template && template.channel !== 'any' && template.channel !== channel ? { templateId: undefined, templateName: undefined } : {}) }); }} /></Row>
        <Row label="Recipient" need error={!typing && wrong.to}><Select placeholder="Recipient" value={typing ? '@' : to || undefined} options={recipients} showSearch={searchBox(recipients.length)} onChange={(v: string) => { setTyping(v === '@'); set({ to: v === '@' ? '' : v }); }} /></Row>
        {typing && <Row label={sms ? 'Phone number' : 'Email address'} need error={wrong.to && `${sms ? 'Phone number' : 'Email address'} is required.`}><Input value={to} inputMode={sms ? 'tel' : 'email'} maxLength={200} autoComplete="off" onChange={(e) => set({ to: e.target.value })} /></Row>}
        <Row label="Template" need error={wrong.template} extra={template && !template.approved ? 'Nothing is sent until somebody approves this template.' : can('message_template.view') ? <Link to="/messages/templates" target="_blank">Message templates</Link> : undefined}>
          <Select placeholder="Template" notFoundContent={`No ${sms ? 'text' : 'email'} templates`} value={template?.id} options={templates.map((t) => ({ value: t.id, label: t.approved ? t.name : `${t.name} (not approved)` }))} showSearch={searchBox(templates.length)} onChange={(id: string) => set({ templateId: id, templateName: templates.find((t) => t.id === id)?.name })} />
        </Row>
        {template && <div className="au-preview">{template.subject && !sms && <b>{readable(template.subject)}</b>}<span>{readable(template.body)}</span></div>}
      </>;
    }
    case 'create_record': return <>
      <Row label="Record type" need error={wrong.object}><Select placeholder="Record type" value={str(action.object) || undefined} options={options.objects.map((o) => ({ value: o.key, label: o.label }))} showSearch={searchBox(options.objects.length)} onChange={(o: string) => set({ object: o, values: {} })} /></Row>
      {str(action.object) && <Row label="Fields" error={wrong.values}><Values target={str(action.object)} source={object} aliases={aliases} creating check={check} value={(action.values ?? {}) as Record<string, unknown>} onChange={(values) => set({ values })} /></Row>}
    </>;
    case 'start_workflow': { const list = options.workflows.filter((w) => w.object === object || w.key === action.definitionKey); const key = str(action.definitionKey); return (
      <Row label="Workflow" need error={wrong.definitionKey} extra="Nothing starts when this workflow is not published or already runs on the record.">
        <Select placeholder="Workflow" notFoundContent={`No workflows for ${(def?.plural ?? 'these records').toLowerCase()}`} value={key || undefined} options={[...list.map((w) => ({ value: w.key, label: w.name })), ...(key && !list.some((w) => w.key === key) ? [{ value: key, label: 'A workflow that no longer exists' }] : [])]} showSearch={searchBox(list.length)} onChange={(definitionKey: string) => set({ definitionKey })} />
      </Row>); }
    case 'generate_document': { const name = str(action.templateKey).toLowerCase(); const all = options.documentTemplates; const now = all.find((t) => t.id === action.templateId) ?? all.find((t) => t.name.toLowerCase() === name); return <>
      <Row label="Template" need error={check && !now ? 'Template is required.' : undefined}><Select placeholder="Template" notFoundContent="No document templates" value={now?.id} options={all.map((t) => ({ value: t.id, label: t.name }))} showSearch={searchBox(all.length)} onChange={(id: string) => set({ templateId: id, templateKey: all.find((t) => t.id === id)?.name })} /></Row>
      {text('title', 'Name of the document')}
    </>; }
    case 'webhook': return <>
      <Row label="Web address" need error={wrong.url} extra="It gets the record’s ID, the names of the changed fields and the time. No names and no health details."><Input value={str(action.url)} inputMode="url" maxLength={500} placeholder="https://" autoComplete="off" onChange={(e) => set({ url: e.target.value.trim() })} /></Row>
      <Row label="Name of the event" extra="Tells the receiving system what happened."><Input value={str(action.event)} maxLength={80} autoComplete="off" onChange={(e) => set({ event: e.target.value || undefined })} /></Row>
    </>;
    case 'wait': return <Row label="Length" need error={wrong.duration}><DurationInput label="Length" value={action.duration as Duration | undefined} onChange={(duration) => set({ duration })} /></Row>;
    default: return <Row label="What it does" need error={OLD_ACTION}><Select placeholder="Action" value={undefined} options={types.map((t) => ({ value: t.key, label: t.label }))} showSearch={searchBox(types.length)} onChange={onType} /></Row>;
  }
}
export const OnlyIfSwitch = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => <Checkbox checked={on} onChange={(e) => onChange(e.target.checked)}>Only when conditions are met</Checkbox>;
