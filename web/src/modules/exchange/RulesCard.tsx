// The agency's own rules for plan files: who approves, who gets the tasks, how long each plan takes to answer. Precedent: the
// general settings page of a clearinghouse account (Waystar): one short form, saved as a whole.
import { Alert, App, Button, Form, InputNumber, Select, Skeleton, Switch, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { UserInput } from '../../platform/FieldInput';
import { useSchemas, useSettings } from './data';
import { errorText } from './shared';
import type { Options, Settings } from './types';

export function RulesCard({ options }: { options: Options }) {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useSettings(); const schemas = useSchemas(); const [busy, setBusy] = useState(false); const [form] = Form.useForm<Settings>();
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />; if (q.error || !q.data) return <Alert type="error" showIcon title="Could not load rules" description={errorText(q.error)} />;
  const { settings, canEdit } = q.data; const plans = options.profiles.filter((p) => !p.is_reference && p.payer_id).map((p) => ({ id: p.payer_id!, name: options.payers.find((x) => x.id === p.payer_id)?.name ?? p.name }));
  const services = (schemas.data?.files.find((f) => f.id === 'CS_RTF')?.columns ?? []).filter((c) => c.format === 'ind1').map((c) => ({ value: c.id, label: c.label.split(': ').slice(1).join(': ') || c.label })); const cs = options.programs.filter((p) => p.type === 'cs');
  const save = async (v: Partial<Settings>) => {
    setBusy(true); const clean = <T,>(o: Record<string, T> | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, x]) => x !== undefined && x !== null && x !== ''));
    try { await api('/api/exchange/settings', { method: 'PUT', json: { ...v, taskAssigneeId: v.taskAssigneeId ?? null, ackDays: clean(v.ackDays), repeatReferralStatus: clean(v.repeatReferralStatus), csServiceByProgram: clean(v.csServiceByProgram) } }); message.success('Rules saved'); void client.invalidateQueries({ queryKey: ['exchange'] }); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="exch-panel">
      <Form form={form} layout="vertical" disabled={!canEdit} initialValues={settings} onFinish={(v) => void save(v)}>
        <Form.Item name="requireSecondApprover" label="A second person approves each file" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="taskAssigneeId" label="Tasks about plan files go to" extra="Without a name, they go to the member’s care manager."><UserInput /></Form.Item>
        <Form.Item name="reviewScore" label="Smallest match score that a person reviews" rules={[{ required: true, message: 'Match score is required.' }]}><InputNumber min={40} max={100} /></Form.Item>
        {plans.map((p) => (
          <section key={p.id} aria-label={p.name}>
            <Typography.Title level={5}>{p.name}</Typography.Title>
            <Form.Item name={['ackDays', p.id]} label="Days until the plan confirms a sent file" extra="After that, the sender gets a task."><InputNumber min={1} max={60} placeholder="Not confirmed" /></Form.Item>
            <Form.Item name={['repeatReferralStatus', p.id]} label="Repeat the last referral status when nothing changed" valuePropName="checked" extra="Turn on only if the plan asks for it."><Switch /></Form.Item>
          </section>
        ))}
        {cs.length > 0 && <Typography.Title level={5}>Community Supports</Typography.Title>}
        {cs.map((p) => <Form.Item key={p.id} name={['csServiceByProgram', p.id]} label={`Service that ${p.name} delivers`}><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={services} /></Form.Item>)}
        {canEdit && <Button type="primary" htmlType="submit" loading={busy}>Save</Button>}
      </Form>
    </div>
  );
}
