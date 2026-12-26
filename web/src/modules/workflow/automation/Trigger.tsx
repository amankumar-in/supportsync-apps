// Where a rule starts. Precedent: the "when to run" step of the leading record automation builder: one choice, then only what that choice needs.
import { Form, Input, InputNumber, Select } from 'antd';
import { useMeta } from '../../../lib/meta';
import type { FieldDef, ObjectDef } from '../../../lib/types';
import { FieldInput, TimeInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import type { BuilderOptions, Trigger } from '../types';
import { triggerProblem } from './data';

const OWNER: FieldDef = { key: 'owner_id', label: 'Owner', type: 'user' }; const MADE: FieldDef[] = [{ key: 'created_at', label: 'Created', type: 'datetime' }, { key: 'updated_at', label: 'Last modified', type: 'datetime' }];
const FIRST: Record<string, Trigger> = {
  record_created: { type: 'record_created' }, record_updated: { type: 'record_updated' }, record_deleted: { type: 'record_deleted' }, conditions_met: { type: 'conditions_met' }, field_changed: { type: 'field_changed', field: '' }, stage_changed: { type: 'stage_changed' }, date_reached: { type: 'date_reached', field: '' },
  schedule: { type: 'schedule', frequency: 'daily', time: '08:00' }, inactivity: { type: 'inactivity', days: 14 }, platform_event: { type: 'platform_event', event: '' }, comment_added: { type: 'comment_added' }, button: { type: 'button', label: '' }, incoming_call: { type: 'incoming_call' },
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, value) => ({ value, label }));

export function TriggerForm({ def, value, onChange, options, check, conditions, disabled, only }: { /** Only these starts, for a rule with several. */ only?: string[]; def: ObjectDef; value: Trigger; onChange: (t: Trigger) => void; options: BuilderOptions; check?: boolean; conditions: boolean; disabled?: boolean }) {
  const { picklist } = useMeta(); const own = def.fields.filter((f) => f.type !== 'json' && !f.sensitive); const fields = [...own.filter((f) => f.key !== 'owner_id'), OWNER]; const dates = [...own.filter((f) => ['date', 'datetime'].includes(f.type)), ...MADE];
  const stage = def.fields.find((f) => f.key === def.stageField); const stages = (picklist(stage?.picklist)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const events = options.events.filter((e) => e.object === def.key);
  const kinds = options.triggerTypes.filter((k) => (!only || only.includes(k.key)) && (k.key !== 'stage_changed' || stage) && (k.key !== 'platform_event' || events.length) && (k.key !== 'comment_added' || def.key === 'task')).map((k) => ({ value: k.key, label: k.label }));
  const problem = check ? triggerProblem(value, def, conditions) : null; const wrong = { validateStatus: problem ? 'error' as const : undefined, help: problem ?? undefined }; const watched = value.type === 'field_changed' ? fields.find((f) => f.key === value.field) : undefined; const one = watched && { ...watched, type: watched.type === 'multipicklist' ? 'picklist' as const : watched.type };
  const known = kinds.some((k) => k.value === value.type);
  return (
    <Form layout="vertical" component="div" disabled={disabled} className="au-start">
      <Form.Item label="Starts when" required validateStatus={known ? undefined : 'error'} help={known ? undefined : 'This start comes from an older version. Choose again.'}><Select aria-label="Starts when" value={known ? value.type : undefined} options={kinds} showSearch={searchBox(kinds.length)} onChange={(type: string) => onChange(FIRST[type]!)} /></Form.Item>
      {value.type === 'field_changed' && <Form.Item label="Field" required {...wrong}><Select aria-label="Field" placeholder="Field" value={value.field || undefined} options={fields.map((f) => ({ value: f.key, label: f.label }))} showSearch={searchBox(fields.length)} onChange={(field: string) => onChange({ type: 'field_changed', field })} /></Form.Item>}
      {value.type === 'field_changed' && one && <div className="au-two">
        <Form.Item label="From" extra="Empty means any value."><FieldInput field={one} value={value.from ?? undefined} onChange={(from) => onChange({ ...value, from: from ?? undefined })} /></Form.Item>
        <Form.Item label="To" extra="Empty means any value."><FieldInput field={one} value={value.to ?? undefined} onChange={(to) => onChange({ ...value, to: to ?? undefined })} /></Form.Item>
      </div>}
      {value.type === 'stage_changed' && stage && <div className="au-two">
        <Form.Item label={`${stage.label} from`}><Select aria-label={`${stage.label} from`} allowClear placeholder="Any" value={value.from} options={stages} showSearch={searchBox(stages.length)} onChange={(from?: string) => onChange({ ...value, from })} /></Form.Item>
        <Form.Item label={`${stage.label} to`}><Select aria-label={`${stage.label} to`} allowClear placeholder="Any" value={value.to} options={stages} showSearch={searchBox(stages.length)} onChange={(to?: string) => onChange({ ...value, to })} /></Form.Item>
      </div>}
      {value.type === 'date_reached' && <>
        <Form.Item label="Date" required {...wrong}><Select aria-label="Date" placeholder="Date field" value={value.field || undefined} options={dates.map((f) => ({ value: f.key, label: f.label }))} showSearch={searchBox(dates.length)} onChange={(field: string) => onChange({ ...value, field })} /></Form.Item>
        <Form.Item label="Timing" required extra="Once for each record and date. Dates more than 7 days ago are left out."><Choose label="Timing" disabled={disabled} value={value.offset?.amount ? value.offset.direction : 'on'} options={[{ value: 'before', label: 'Before' }, { value: 'on', label: 'On the date' }, { value: 'after', label: 'After' }]} onChange={(m) => onChange({ ...value, offset: m === 'on' ? undefined : { amount: value.offset?.amount || 1, unit: value.offset?.unit ?? 'calendar_days', direction: m as 'before' | 'after' } })} /></Form.Item>
        {value.offset?.amount ? <Form.Item label="Length" required><div className="au-length l-flex l-g8"><InputNumber min={1} max={3650} precision={0} aria-label="Length" value={value.offset.amount} onChange={(n) => onChange({ ...value, offset: { ...value.offset!, amount: Number(n) || 1 } })} /><Select aria-label="Unit" value={value.offset.unit} options={[{ value: 'calendar_days', label: 'calendar days' }, { value: 'business_days', label: 'business days' }, { value: 'hours', label: 'hours' }]} onChange={(unit) => onChange({ ...value, offset: { ...value.offset!, unit } })} /></div></Form.Item> : null}
      </>}
      {value.type === 'schedule' && <>
        <Form.Item label="How often" required><Choose label="How often" disabled={disabled} value={value.frequency} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }]} onChange={(frequency) => onChange({ ...value, frequency: frequency as 'daily' | 'weekly', weekday: frequency === 'weekly' ? value.weekday ?? 1 : undefined })} /></Form.Item>
        <div className="au-two">{value.frequency === 'weekly' && <Form.Item label="Day" required><Select aria-label="Day" value={value.weekday ?? 1} options={DAYS} showSearch={false} onChange={(weekday) => onChange({ ...value, weekday })} /></Form.Item>}<Form.Item label="Time" required {...wrong}><TimeInput value={value.time} onChange={(time) => onChange({ ...value, time: time ?? '' })} /></Form.Item></div>
      </>}
      {value.type === 'inactivity' && <Form.Item label="Days without a change" required {...wrong}><InputNumber min={1} max={3650} precision={0} value={value.days} onChange={(days) => onChange({ type: 'inactivity', days: Number(days) || 0 })} /></Form.Item>}
      {value.type === 'platform_event' && <Form.Item label="Event" required {...wrong}><Select aria-label="Event" placeholder="Event" value={value.event || undefined} options={events.map((e) => ({ value: e.key, label: e.label }))} showSearch={searchBox(events.length)} onChange={(event: string) => onChange({ type: 'platform_event', event })} /></Form.Item>}
      {value.type === 'platform_event' && events.find((e) => e.key === value.event)?.form && <Form.Item label="Form"><Select aria-label="Form" allowClear placeholder="Any form" value={value.form} options={options.forms.map((f) => ({ value: f.key, label: f.name }))} showSearch={searchBox(options.forms.length)} onChange={(form?: string) => onChange({ ...value, form })} /></Form.Item>}
      {value.type === 'button' && <Form.Item label="Name of the button" required {...wrong} extra={`Shown on each ${def.label.toLowerCase()} to people who may change it.`}><Input maxLength={40} value={value.label} onChange={(e) => onChange({ type: 'button', label: e.target.value })} /></Form.Item>}
    </Form>
  );
}
