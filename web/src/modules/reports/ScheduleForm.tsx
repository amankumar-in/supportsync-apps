// Setting up a schedule: how often, to whom, and only when there is something to say. Precedent: Salesforce report subscriptions and Looker's schedule panel.
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { TimePicker } from '../../platform/pickers';
import { Choose, searchBox } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { PERIODS, useReportsHome, useSavedReport, type Schedule, type ScheduleSpec } from './api';
import { count } from './format';

const pick = (names: string[], from = 0) => names.map((label, i) => ({ value: i + from, label }));
const DAYS = pick(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
const MONTHS = pick(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], 1);
const MONTH_DAYS = [...Array.from({ length: 31 }, (_, i) => ({ value: i + 1 as number | 'last', label: i < 28 ? `Day ${i + 1}` : `Day ${i + 1} or last day` })), { value: 'last' as const, label: 'Last day of the month' }];

export interface ScheduleTarget { kind: 'report' | 'dashboard'; id: string; name: string; isPack?: boolean }
interface FormValues {
  name: string; frequency: ScheduleSpec['frequency']; time: dayjs.Dayjs; weekdaysOnly?: boolean; weekdays?: number[]; dayOfMonth?: number | 'last'; monthOfQuarter?: number; month?: number;
  format: 'pdf' | 'xlsx' | 'csv'; users?: string[]; roles?: string[]; via: string[]; mode: 'always' | 'rows' | 'alert'; alertMeasure?: string; alertOp?: 'gt' | 'gte' | 'lt' | 'lte'; alertValue?: number; alertRepeat?: boolean; period?: string | null;
}
const monthly = (f?: string) => f === 'monthly' || f === 'quarterly' || f === 'annually';
const specOf = (v: FormValues): ScheduleSpec => ({
  frequency: v.frequency, time: (v.time ?? dayjs('07:00', 'HH:mm')).format('HH:mm'), weekdaysOnly: v.frequency === 'daily' ? Boolean(v.weekdaysOnly) : undefined, weekdays: v.frequency === 'weekly' ? (v.weekdays?.length ? v.weekdays : [1]) : undefined,
  dayOfMonth: monthly(v.frequency) ? v.dayOfMonth ?? 1 : undefined, monthOfQuarter: v.frequency === 'quarterly' ? v.monthOfQuarter ?? 1 : undefined, month: v.frequency === 'annually' ? v.month ?? 1 : undefined,
});

export function ScheduleDrawer({ open, target, schedule, onClose }: { open: boolean; target: ScheduleTarget; schedule?: Schedule | null; onClose: (saved: boolean) => void }) {
  const { message, modal } = App.useApp(); const { meta } = useMeta(); const client = useQueryClient(); const home = useReportsHome(); const [form] = Form.useForm<FormValues>();
  const v = Form.useWatch([], form) as FormValues | undefined; const [saving, setSaving] = useState(false); const [touched, setTouched] = useState(false);
  const report = useSavedReport(open && target.kind === 'report' ? target.id : undefined); const isPack = target.isPack || report.data?.kind === 'pack'; const single = target.kind === 'report' && !isPack;
  const measures = (single ? report.data?.definition.measures ?? [] : []).map((m) => ({ value: m.id, label: m.label?.trim() || (m.fn === 'count' ? 'Records' : m.id) }));
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name })); const roles = (home.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }));
  const spec = v?.frequency ? specOf(v) : null; const to = { users: v?.users ?? [], roles: v?.roles ?? [] }; const chosen = to.users.length + to.roles.length > 0;
  const next = useQuery({ queryKey: ['reports', 'schedule-preview', spec], queryFn: () => api<{ description: string; timezone: string; runs: string[] }>('/api/reports/schedules/preview', { json: { spec } }), enabled: open && Boolean(spec), placeholderData: (was) => was });
  const check = useQuery({ queryKey: ['reports', 'schedule-recipients', target.kind, target.id, to], queryFn: () => api<{ people: number; without: Array<{ id: string; name: string; why: string }> }>('/api/reports/schedules/recipients', { json: { targetKind: target.kind, targetId: target.id, recipients: to } }), enabled: open && chosen, placeholderData: (was) => was });
  const without = chosen ? check.data?.without ?? [] : [];

  const s = schedule;
  const initial: FormValues = {
    name: s?.name ?? target.name, frequency: s?.spec.frequency ?? 'monthly', time: dayjs(s?.spec.time ?? '07:00', 'HH:mm'), weekdaysOnly: s?.spec.weekdaysOnly ?? false, weekdays: s?.spec.weekdays ?? [1], dayOfMonth: s?.spec.dayOfMonth ?? 1, monthOfQuarter: s?.spec.monthOfQuarter ?? 1, month: s?.spec.month ?? 1,
    format: s?.format ?? 'pdf', users: s ? (s.recipients.users ?? []).filter((id) => people.some((p) => p.value === id)) : [meta.user.id], roles: s?.recipients.roles ?? [], via: s ? [...(s.deliver_in_app ? ['app'] : []), ...(s.deliver_email ? ['email'] : [])] : ['app'],
    mode: s?.alert ? 'alert' : s?.only_if_rows ? 'rows' : 'always', alertMeasure: s?.alert?.measure, alertOp: s?.alert?.op ?? 'gt', alertValue: s?.alert?.value, alertRepeat: s?.alert?.repeat ?? false, period: typeof s?.filters?.date === 'string' ? s.filters.date : null,
  };
  const close = () => { if (touched) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: () => { setTouched(false); onClose(false); } }); else onClose(false); };
  const submit = async (x: FormValues) => {
    setSaving(true);
    try {
      const json = {
        name: x.name.trim(), targetKind: target.kind, targetId: target.id, spec: specOf(x), format: single ? x.format : 'pdf', recipients: { users: x.users ?? [], roles: x.roles ?? [] }, deliverInApp: x.via.includes('app'), deliverEmail: x.via.includes('email'), onlyIfRows: x.mode === 'rows',
        alert: x.mode === 'alert' && x.alertMeasure ? { measure: x.alertMeasure, op: x.alertOp ?? 'gt', value: x.alertValue ?? 0, repeat: Boolean(x.alertRepeat) } : null, filters: x.period ? { date: x.period } : null,
      };
      if (s) await api(`/api/reports/schedules/${s.id}`, { method: 'PATCH', json }); else await api('/api/reports/schedules', { json });
      void message.success(s ? 'Schedule saved' : 'Schedule created'); setTouched(false); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(true);
    } catch (error) { void message.error((error as Error).message); } finally { setSaving(false); }
  };

  return (
    <Drawer open={open} onClose={close} size={640} className="ss-form-drawer" title={s ? 'Edit schedule' : `Schedule ${target.name}`} destroyOnHidden footer={<div className="rp-foot l-mid l-flex l-g8"><span /><Button onClick={close}>Cancel</Button><Button type="primary" loading={saving} onClick={() => form.submit()}>{s ? 'Save schedule' : 'Create schedule'}</Button></div>}>
      <Form form={form} layout="vertical" initialValues={initial} onValuesChange={() => setTouched(true)} onFinish={(x) => void submit(x)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="frequency" label="Frequency" rules={[{ required: true, message: 'Frequency is required.' }]}><Choose options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'annually', label: 'Annually' }]} /></Form.Item>
        <div className="rp-pair">
          {v?.frequency === 'weekly' && <Form.Item name="weekdays" label="Days" rules={[{ required: true, message: 'Days are required.' }]}><Select mode="multiple" options={DAYS} showSearch={false} /></Form.Item>}
          {v?.frequency === 'annually' && <Form.Item name="month" label="Month" rules={[{ required: true, message: 'Month is required.' }]}><Select options={MONTHS} showSearch={searchBox(12)} /></Form.Item>}
          {v?.frequency === 'quarterly' && <Form.Item name="monthOfQuarter" label="Month of the quarter" rules={[{ required: true, message: 'Month of the quarter is required.' }]}><Select options={pick(['First month', 'Second month', 'Third month'], 1)} /></Form.Item>}
          {monthly(v?.frequency) && <Form.Item name="dayOfMonth" label="Day" rules={[{ required: true, message: 'Day is required.' }]}><Select options={MONTH_DAYS} showSearch={searchBox(32)} /></Form.Item>}
          <Form.Item name="time" label="Time" rules={[{ required: true, message: 'Time is required.' }]} extra={next.data ? `Next: ${formatDateTime(next.data.runs[0]!)}` : undefined}><TimePicker use12Hours format="h:mm A" minuteStep={15} needConfirm={false} allowClear={false} /></Form.Item>
        </div>
        {v?.frequency === 'daily' && <Form.Item name="weekdaysOnly" valuePropName="checked"><Checkbox>Monday to Friday only</Checkbox></Form.Item>}
        <Form.Item name="users" label="People" extra="People, roles or both. One is needed." dependencies={['roles']} rules={[({ getFieldValue }) => ({ validator: (_, value?: string[]) => (value?.length || getFieldValue('roles')?.length ? Promise.resolve() : Promise.reject(new Error('Choose people or roles.'))) })]}><Select mode="multiple" options={people} showSearch={{ optionFilterProp: 'label' }} placeholder="Select people" /></Form.Item>
        <Form.Item name="roles" label="Everyone with the role"><Select mode="multiple" options={roles} showSearch={searchBox(roles.length)} placeholder="Select roles" /></Form.Item>
        <Notice of={[without.length > 0 && { tone: 'warn', title: `${without.length} of ${count(check.data!.people, 'recipient')} will not get this ${target.kind}`, why: <>{without.slice(0, 6).map((p) => <span key={p.id} className="l-block">{p.name}: {p.why}</span>)}{without.length > 6 && <span className="l-block">And {without.length - 6} more</span>}</> }]} />
        <Form.Item name="via" label="Send by" rules={[{ required: true, type: 'array', min: 1, message: 'Send by is required.' }]} extra={v?.via?.includes('email') ? 'The email has a sign-in link, not the report.' : undefined}><Checkbox.Group options={[{ value: 'app', label: 'Notification in the app' }, { value: 'email', label: 'Email' }]} /></Form.Item>
        <div className="rp-pair">
          <Form.Item name="period" label="Period"><Select allowClear placeholder={`Same as the ${isPack ? 'pack' : target.kind}`} options={PERIODS} showSearch={searchBox(PERIODS.length)} /></Form.Item>
          {single && <Form.Item name="format" label="File" rules={[{ required: true, message: 'File is required.' }]}><Choose options={[{ value: 'pdf', label: 'PDF' }, { value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></Form.Item>}
        </div>
        {single && <Form.Item name="mode" label="Send" rules={[{ required: true, message: 'Delivery is required.' }]}><Choose options={[{ value: 'always', label: 'Every time' }, { value: 'rows', label: 'When there are records' }, { value: 'alert', label: 'When a number crosses a limit' }]} /></Form.Item>}
        {single && v?.mode === 'alert' && <>
          <div className="rp-three">
            <Form.Item name="alertMeasure" label="Number" rules={[{ required: true, message: 'Number is required.' }]}><Select placeholder="Select" options={measures} showSearch={searchBox(measures.length)} /></Form.Item>
            <Form.Item name="alertOp" label="Is" rules={[{ required: true, message: 'Condition is required.' }]}><Select options={[{ value: 'gt', label: 'More than' }, { value: 'gte', label: 'At least' }, { value: 'lt', label: 'Less than' }, { value: 'lte', label: 'At most' }]} /></Form.Item>
            <Form.Item name="alertValue" label="Limit" rules={[{ required: true, message: 'Limit is required.' }]}><InputNumber /></Form.Item>
          </div>
          <Form.Item name="alertRepeat" valuePropName="checked"><Checkbox>Send again at every run while it is past the limit</Checkbox></Form.Item>
        </>}
      </Form>
    </Drawer>
  );
}
