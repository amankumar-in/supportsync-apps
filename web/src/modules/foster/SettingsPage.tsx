// Foster care settings: the license that turns it on, the limits the agency works to, and its own requirements. A limit from
// the state's standards can be shortened here and never lengthened.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, InputNumber, Skeleton, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';

interface Data { settings: Record<string, unknown> & { on: boolean; confirmed_by_name: string | null; confirmed_at: string | null }; law: Record<string, number>; can_edit: boolean; can_rates: boolean }
const LICENSE: Ask[] = [{ key: 'license_number', label: 'License number', type: 'text', required: true }, { key: 'license_name', label: 'Name on the license', type: 'text', required: true }, { key: 'license_from', label: 'License effective date', type: 'date', required: true }, { key: 'licensing_office', label: 'Licensing office', type: 'text' }];

export function SettingsPage() {
  const { refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null);
  const q = useQuery({ queryKey: ['foster', 'settings'], queryFn: () => api<Data>('/api/foster/settings') }); if (!q.data) return <div className="ss-page"><Skeleton active /></div>; const d = q.data; const s = d.settings;
  const save = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await api('/api/foster/settings', { method: 'PUT', json: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])) }); void message.success('Foster care settings saved'); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); } };
  const turnOn = () => setDialog({ label: 'Turn on foster care', asks: [...LICENSE.map((a) => ({ ...a, initial: s[a.key] })), { key: 'confirmed', label: 'I confirm that this agency holds this foster family agency license', type: 'boolean', required: true }], run: async (v) => { await api('/api/foster/settings/on', { json: { ...v, licensing_office: v.licensing_office ?? null, confirmed: v.confirmed === true } }); await refresh(); void message.success('Foster care is on'); } });
  const turnOff = () => modal.confirm({ title: 'Turn off foster care?', content: 'Its screens are hidden. Records stay on file.', okText: 'Turn off', onOk: () => api('/api/foster/settings/off', { json: {} }).then(async () => { await refresh(); }, (e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.')) });
  const number = (key: string, label: string, unit: string, extra?: string, optional = false) => <Form.Item name={key} label={label} extra={extra} rules={optional ? [] : [{ required: true, message: `${label} is required.` }]}><InputNumber min={1} max={1000} suffix={unit} className="ss-full" /></Form.Item>;
  const law = (key: string, unit: string, word = 'Highest allowed') => `${word}: ${d.law[key]}${unit}`;
  const general = (
    <Form form={form} layout="vertical" requiredMark="optional" initialValues={s} disabled={!d.can_edit} onFinish={(v) => void save(v as Record<string, unknown>)} className="cp-settings">
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Typography.Title level={5}>License</Typography.Title>
      <div className="cp-two">
        <Form.Item name="license_number" label="License number" rules={[{ required: true, message: 'License number is required.' }]}><Input maxLength={60} /></Form.Item><Form.Item name="license_name" label="Name on the license" rules={[{ required: true, message: 'Name on the license is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="license_from" label="License effective date"><DateInput /></Form.Item><Form.Item name="licensing_office" label="Licensing office"><Input maxLength={200} /></Form.Item>
      </div>
      {s.confirmed_by_name && <Typography.Paragraph type="secondary">Confirmed by {s.confirmed_by_name}, {formatDate(s.confirmed_at)}</Typography.Paragraph>}
      <Typography.Title level={5}>Staff</Typography.Title>
      <div className="cp-two"><Form.Item name="supervisor_id" label="Foster care supervisor"><UserInput /></Form.Item>{number('children_per_worker', 'Children per social worker', 'children', law('children_per_worker', ''))}</div>
      <Typography.Title level={5}>Deadlines</Typography.Title>
      <div className="cp-two">{number('intake_days', 'Complete intake within', 'days', law('intake_days', ' days'))}{number('plan_update_months', 'Update the needs and services plan every', 'months', law('plan_update_months', ' months'))}{number('first_aid_days', 'CPR and first aid within', 'days', law('first_aid_days', ' days after approval'))}</div>
      <Typography.Title level={5}>Training</Typography.Title>
      <div className="cp-two">{number('preapproval_hours', 'Before approval', 'hours', law('preapproval_hours', ' hours', 'Lowest allowed'))}{number('annual_hours', 'Each year', 'hours', law('annual_hours', ' hours', 'Lowest allowed'))}</div>
      <Typography.Title level={5}>Visits</Typography.Title>
      <div className="cp-two">{number('child_visit_days', 'Visit each child every', 'days', undefined, true)}{number('home_visit_days', 'Visit each home every', 'days', undefined, true)}<Form.Item name="visit_source" label="Source" extra="Source of the visit frequency (rule or contract). Visit tasks aren’t created without it."><Input maxLength={300} /></Form.Item></div>
    </Form>
  );
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={1} className="ss-page-title">Foster care settings</Typography.Title>{d.can_edit && (s.on ? <div className="fc-tools l-mid l-flex l-wrap l-g8"><Button onClick={turnOff}>Turn off</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></div> : <Button type="primary" onClick={turnOn}>Turn on</Button>)}</header>
      {!s.on ? <Alert type="info" showIcon title="Foster care is off. Turn it on only if your agency holds a foster family agency license." /> : (
        <Tabs destroyOnHidden={false} items={[{ key: 'general', label: 'General', children: general }, { key: 'requirements', label: 'Agency requirements', children: <ObjectListPage object="foster_rule" embedded /> }, ...(d.can_rates ? [{ key: 'rates', label: 'Rates', children: <ObjectListPage object="foster_rate" embedded openCreated /> }] : [])]} />
      )}
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
