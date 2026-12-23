// Medications and orders in Admin: which programs give medications, the agency's own time limits, checks that come due while a
// member takes a medication, and what staff can order.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { PicklistInput } from '../../platform/FieldInput';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { StatusTag } from '../foster/CaseFrame';
import type { MedSettings, Person } from './types';

interface Data { settings: MedSettings; can_edit: boolean; managers: Person[]; prescribers: Person[]; programs: Person[] }
const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.'); const options = (p: Person[]) => p.map((x) => ({ value: x.id, label: x.name }));

export function SettingsPage() {
  const { can, refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [tab, setTab] = useState('general'); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const q = useQuery({ queryKey: ['meds', 'settings'], queryFn: () => api<Data>('/api/meds/settings') });
  if (!q.data) return <div className="ss-page"><Skeleton active /></div>; const d = q.data; const s = d.settings;
  const put = async (v: Record<string, unknown>, done: string) => { setBusy(true); setProblem(null); try { await api('/api/meds/settings', { method: 'PUT', json: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])) }); await refresh(); void message.success(done); } catch (e) { setProblem(text(e)); } finally { setBusy(false); } };
  const save = (on: boolean) => { const v = form.getFieldsValue(true) as Record<string, unknown>; const { on: _on, ...rest } = v; void _on; void put({ ...rest, on }, on && !s.on ? 'Medication administration is on' : 'Settings saved'); };
  const off = () => modal.confirm({ title: 'Turn off medication administration?', content: 'Its screens are hidden. Records stay on file.', okText: 'Turn off', onOk: () => put({ on: false }, 'Medication administration is off') });
  const number = (name: string, label: string, unit: string, max = 1440, needed = false) => <Form.Item name={name} label={label} rules={needed ? [{ required: true, message: `${label} is required.` }] : []}><InputNumber min={0} max={max} suffix={unit} className="ss-full" /></Form.Item>;
  const general = (
    <Form form={form} layout="vertical" initialValues={s} disabled={!d.can_edit} className="cp-settings">
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Typography.Title level={5}>Medication administration</Typography.Title>
      <Form.Item name="programs" label="Programs that give medications"><Select mode="multiple" optionFilterProp="label" options={options(d.programs)} /></Form.Item>
      <div className="cp-two">{number('before_minutes', 'A dose can be given early by', 'minutes')}{number('after_minutes', 'A dose is late after', 'minutes')}{number('follow_up_minutes', 'Check the effect of an as needed dose after', 'minutes')}{number('refill_days', 'Ask for a refill when this much is left', 'days', 60, true)}{number('injection_reminder_days', 'Remind before a long-acting injection is due', 'days', 60, true)}<Form.Item name="manager_id" label="Medication manager"><Select allowClear options={options(d.managers)} /></Form.Item><Form.Item name="phone_sign_days" label="Signed copy of a phone order due within"><InputNumber min={1} max={90} suffix="days" className="ss-full" /></Form.Item></div>
      <Form.Item name="second_check" valuePropName="checked"><Checkbox>A second person checks each new order before the first dose</Checkbox></Form.Item>
      <Form.Item name="community_care" valuePropName="checked"><Checkbox>The agency is a licensed community care facility (Title 22, section 80075)</Checkbox></Form.Item>
      <Typography.Title level={5}>Orders and results</Typography.Title>
      <div className="cp-two"><Form.Item name="results_reviewer_id" label="Reviewer for results ordered outside the agency"><Select allowClear options={options(d.prescribers)} /></Form.Item><Form.Item name="overdue_days" rules={[{ required: true, message: 'A result is overdue after is required.' }]} label="A result is overdue after"><InputNumber min={1} max={365} suffix="days" className="ss-full" /></Form.Item></div>
      <Form.Item name="result_release" required label="Members see results in the app"><Radio.Group options={[{ value: 'after_review', label: 'After a provider reviews them' }, { value: 'immediate', label: 'As soon as they are final' }]} /></Form.Item>
    </Form>
  );
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Medications and orders</Typography.Title>{d.can_edit && tab === 'general' && <div className="fc-tools">{s.on ? <Button onClick={off}>Turn off</Button> : <Button loading={busy} onClick={() => save(true)}>Turn on medications</Button>}<Button type="primary" loading={busy} onClick={() => save(s.on)}>Save</Button></div>}</header>
      {!s.on && <Alert type="info" showIcon className="ss-gap-bottom" title="Medication administration is off. To turn it on, choose the programs and enter your agency’s time limits." />}
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: 'general', label: 'General', children: general }, ...(can('med_monitoring.view') ? [{ key: 'monitoring', label: 'Monitoring rules', children: <ObjectListPage object="med_monitoring" embedded /> }] : []), ...(can('order_item.view') ? [{ key: 'items', label: 'Order list', children: <ObjectListPage object="order_item" embedded /> }, { key: 'sets', label: 'Order sets', children: <OrderSets /> }] : [])]} />
    </div>
  );
}

function OrderSets() {
  const { can } = useMeta(); const [edit, setEdit] = useState<RecordRow | 'new' | null>(null); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const type = Form.useWatch('type', form) as string | undefined; const change = can('meds.manage');
  const sets = useQuery({ queryKey: ['meds', 'order-sets'], queryFn: () => listRecords('order_set', { pageSize: 200 }) }); const items = useQuery({ queryKey: ['meds', 'order-items'], queryFn: () => listRecords('order_item', { pageSize: 200 }) }); const all = items.data?.records ?? [];
  const save = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { if (edit === 'new') await api('/api/o/order_set', { json: v }); else await api(`/api/o/order_set/${(edit as RecordRow).id}`, { method: 'PATCH', json: v }); setEdit(null); } catch (e) { setProblem(text(e)); } finally { setBusy(false); } };
  return (
    <>
      <div className="cp-bar"><span />{change && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setProblem(null); setEdit('new'); }}>New order set</Button>}</div>
      <DataTable<RecordRow> rowKey="id" loading={sets.isLoading} dataSource={sets.data?.records ?? []} opens={{ run: (r) => { setProblem(null); setEdit(r); }, when: () => change }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No order sets' }} columns={[{ title: 'Name', render: (_, r) => <strong>{String(r.name)}</strong> }, { title: 'Type', render: (_, r) => <StatusTag list="order_type" value={r.type} /> }, { title: 'Tests or items', render: (_, r) => <span className="cp-record">{((r.item_ids as string[] | null) ?? []).flatMap((id) => all.find((i) => i.id === id)?.name ?? []).join(', ')}</span> }, { title: 'Active', render: (_, r) => (r.active === false ? 'No' : 'Yes') }]} />
      {edit && <Modal open title={edit === 'new' ? 'New order set' : 'Edit order set'} okText="Save" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={() => setEdit(null)} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark="optional" preserve={false} initialValues={edit === 'new' ? { type: 'lab', active: true } : { name: edit.name, type: edit.type, item_ids: edit.item_ids ?? [], reason: edit.reason, active: edit.active !== false }} onFinish={(v) => void save(v as Record<string, unknown>)}>
          {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item><Form.Item name="type" rules={[{ required: true, message: 'Order type is required.' }]} label="Order type"><PicklistInput picklist="order_type" /></Form.Item><Form.Item name="item_ids" label="Tests or items" rules={[{ required: true, type: 'array', min: 1, message: 'Tests or items is required.' }]}><Select mode="multiple" optionFilterProp="label" options={all.filter((i) => i.type === type).map((i) => ({ value: i.id, label: String(i.name) }))} notFoundContent="Add tests on the Order list tab" /></Form.Item><Form.Item name="reason" label="Reason for the order"><Input maxLength={300} /></Form.Item><Form.Item name="active" valuePropName="checked"><Checkbox>Active</Checkbox></Form.Item>
        </Form>
      </Modal>}
    </>
  );
}
