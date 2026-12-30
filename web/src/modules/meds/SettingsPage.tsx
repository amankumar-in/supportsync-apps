// Medications and orders in Admin: which programs give medications, the agency's own time limits, when members see results, the
// labs it has an interface agreement with, checks that come due while a member takes a medication, and what staff can order.
import { useOpened } from '../../lib/opened';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { PicklistInput } from '../../platform/FieldInput';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { PartTabs } from '../../platform/Views';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { AgreementDialog, Agreements } from './LabAgreements';
import { MedStatus, problem } from './parts';
import type { MedSettings, Person } from './types';

interface Data { settings: MedSettings; can_edit: boolean; managers: Person[]; prescribers: Person[]; programs: Person[] }
const options = (p: Person[]) => p.map((x) => ({ value: x.id, label: x.name }));
const RELEASE = [{ value: 'after_review', label: 'After a provider reviews them' }, { value: 'immediate', label: 'As soon as they are final' }];
const BY_TYPE: Array<['lab' | 'imaging' | 'point_of_care', string]> = [['lab', 'Lab results'], ['imaging', 'Imaging results'], ['point_of_care', 'Point-of-care test results']];

export function SettingsPage() {
  const { can, refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [tab, setTab] = useState('general'); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null); const [set, setSet] = useState<RecordRow | 'new' | null>(null); const [agreement, setAgreement] = useState<RecordRow | 'new' | null>(null);
  const q = useQuery({ queryKey: ['meds', 'settings'], queryFn: () => api<Data>('/api/meds/settings') });
  if (q.error && !q.data) return <Page cards parts className="is-setup"><Head title="Medications and orders" /><Nothing title="The settings could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing></Page>;
  if (!q.data) return <Page cards parts className="is-setup"><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  const d = q.data; const s = d.settings; const manages = can('meds.manage');
  const put = async (v: Record<string, unknown>, done: string) => { setBusy(true); setFailed(null); try { await api('/api/meds/settings', { method: 'PUT', json: v }); await refresh(); await q.refetch(); void message.success(done); } catch (e) { setFailed(problem(e)); window.scrollTo({ top: 0 }); } finally { setBusy(false); } };
  const empty = (x: unknown) => (x === undefined || x === '' ? null : x);
  const save = (on: boolean) => { const v = form.getFieldsValue(true) as Record<string, unknown> & { by_type?: Record<string, string> }; const { on: _on, by_type, result_release_by_type: _old, ...rest } = v; void _on; void _old; void put({ ...Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, empty(x)])), result_release_by_type: Object.fromEntries(BY_TYPE.map(([k]) => [k, by_type?.[k] && by_type[k] !== 'default' ? by_type[k] : null])), on }, on && !s.on ? 'Medication administration is on' : 'Settings saved'); };
  const off = () => modal.confirm({ title: 'Turn off medication administration?', content: 'Its screens are hidden. Records stay on file.', okText: 'Turn off', onOk: () => put({ on: false }, 'Medication administration is off') });
  // `forOn`: needed before medications can be turned on, so it does not read as optional; saving without it is still possible while they are off.
  const number = (name: string, label: string, unit: string, max = 1440, needed = false, forOn = false) => <Form.Item name={name} label={label} required={needed || forOn} rules={needed ? [{ required: true, message: `${label} is required.` }] : []}><InputNumber min={0} max={max} suffix={unit} className="ss-full" /></Form.Item>;
  const general = (
    <Form form={form} layout="vertical" initialValues={{ ...s, by_type: Object.fromEntries(BY_TYPE.map(([k]) => [k, s.result_release_by_type?.[k] ?? 'default'])) }} disabled={!d.can_edit} className="pg-asks">
      <Section title="Medication administration">
        <Form.Item name="programs" label="Programs that give medications" required><Select mode="multiple" optionFilterProp="label" options={options(d.programs)} /></Form.Item>
        {number('before_minutes', 'A dose can be given early by', 'minutes', 1440, false, true)}{number('after_minutes', 'A dose is late after', 'minutes', 1440, false, true)}{number('follow_up_minutes', 'Check the effect of an as needed dose after', 'minutes', 1440, false, true)}
      </Section>
      <Section title="Reminders">
        {number('refill_days', 'Ask for a refill when this much is left', 'days', 60, true)}{number('injection_reminder_days', 'Remind before a long-acting injection is due', 'days', 60, true)}
      </Section>
      <Section title="Staff and new orders">
        <Form.Item name="manager_id" label="Medication manager"><Select allowClear showSearch={searchBox(d.managers.length)} options={options(d.managers)} /></Form.Item><Form.Item name="phone_sign_days" label="Signed copy of a phone order due within"><InputNumber min={1} max={90} suffix="days" className="ss-full" /></Form.Item>
        <Form.Item name="second_check" valuePropName="checked"><Checkbox>A second person checks each new order before the first dose</Checkbox></Form.Item>
        <Form.Item name="community_care" valuePropName="checked"><Checkbox>The agency is a licensed community care facility (Title 22, section 80075)</Checkbox></Form.Item>
      </Section>
      <Section title="Orders and results">
        <Form.Item name="results_reviewer_id" label="Reviewer for results ordered outside the agency"><Select allowClear showSearch={searchBox(d.prescribers.length)} options={options(d.prescribers)} /></Form.Item><Form.Item name="overdue_days" required rules={[{ required: true, message: 'Enter when a result becomes overdue.' }]} label="A result is overdue after"><InputNumber min={1} max={365} suffix="days" className="ss-full" /></Form.Item>
      </Section>
      <Section title="When members see results in the app">
        <Form.Item name="result_release" required label="Default rule"><Select aria-label="Default rule" options={RELEASE} /></Form.Item>
        {BY_TYPE.map(([k, label]) => <Form.Item key={k} name={['by_type', k]} label={label} required><Select options={[{ value: 'default', label: 'Default rule' }, ...RELEASE]} /></Form.Item>)}
        <p className="md-quiet">A restricted result is shared only after a provider reviews it and chooses to share it.</p>
      </Section>
    </Form>
  );
  const keeps = d.can_edit && tab === 'general' && <Button type="primary" loading={busy} onClick={() => save(s.on)}>Save</Button>;
  const main = tab === 'general' ? d.can_edit && (s.on ? <MoreActions items={[{ key: 'off', label: 'Turn off medications', danger: true, onClick: off }]} /> : <Button loading={busy} onClick={() => save(true)}>Turn on medications</Button>)
    : tab === 'labs' && manages ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAgreement('new')}>New agreement</Button> : tab === 'sets' && manages ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setSet('new')}>New order set</Button> : null;
  return (
    <Page cards parts className="is-setup">
      <Head title="Medications and orders" tab="Medications and orders" status={<Status tone={s.on ? 'good' : 'none'}>{s.on ? 'Medications on' : 'Medications off'}</Status>} actions={main || undefined} save={keeps} />
      <Notice of={[failed && { tone: 'bad', title: failed }, !failed && !s.on && tab === 'general' && { tone: 'info', title: 'To turn on medication administration, choose the programs and enter your agency’s time limits.' }]} />
      <PartTabs activeKey={tab} onChange={(k) => { setTab(k); setFailed(null); }} items={[{ key: 'general', label: 'General', children: general },
        ...(can('lab_agreement.view') ? [{ key: 'labs', label: 'Labs', children: <Agreements onOpen={manages ? setAgreement : null} onAdd={() => setAgreement('new')} /> }] : []),
        ...(can('med_monitoring.view') ? [{ key: 'monitoring', label: 'Monitoring rules', children: <section className="pg-sheet"><ObjectListPage object="med_monitoring" embedded /></section> }] : []),
        ...(can('order_item.view') ? [{ key: 'items', label: 'Order list', children: <section className="pg-sheet"><ObjectListPage object="order_item" embedded /></section> }, { key: 'sets', label: 'Order sets', children: <OrderSets onOpen={manages ? setSet : null} onAdd={() => setSet('new')} /> }] : [])]} />
      {agreement && <AgreementDialog record={agreement === 'new' ? null : agreement} onClose={() => setAgreement(null)} />}
      {set && <SetDialog record={set === 'new' ? null : set} onClose={() => setSet(null)} />}
    </Page>
  );
}

const useSets = () => ({ sets: useQuery({ queryKey: ['meds', 'order-sets'], queryFn: () => listRecords('order_set', { pageSize: 200 }) }), items: useQuery({ queryKey: ['meds', 'order-items'], queryFn: () => listRecords('order_item', { pageSize: 200 }) }) });

function OrderSets({ onOpen, onAdd }: { onOpen: ((r: RecordRow) => void) | null; onAdd: () => void }) {
  const { sets, items } = useSets(); const all = items.data?.records ?? [];
  return <DataTable<RecordRow> rowKey="id" loading={sets.isLoading} dataSource={sets.data?.records ?? []} opens={onOpen ? { run: onOpen } : null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: sets.error ? problem(sets.error, 'Order sets could not be loaded.') : <Nothing sign="list" title="No order sets" action={onOpen && <Button type="primary" icon={<Icon name="plus" />} onClick={onAdd}>New order set</Button>}>An order set holds tests that are often ordered together.</Nothing> }} columns={[{ title: 'Name', render: (_, r) => <strong>{String(r.name)}</strong> }, { title: 'Type', render: (_, r) => <MedStatus list="order_type" value={r.type} /> }, { title: 'Tests or items', render: (_, r) => <span className="md-wrap">{((r.item_ids as string[] | null) ?? []).flatMap((id) => all.find((i) => i.id === id)?.name ?? []).join(', ')}</span> }, { title: 'Active', render: (_, r) => (r.active === false ? 'No' : 'Yes') }]} />;
}

function SetDialog({ record, onClose }: { record: RecordRow | null; onClose: () => void }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null); const type = (Form.useWatch('type', form) as string | undefined) ?? String(record?.type ?? 'lab'); const { items } = useSets(); const asOpened = useOpened(record);
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { if (record) await api(`/api/o/order_set/${record.id}`, { method: 'PATCH', json: asOpened(v) }); else await api('/api/o/order_set', { json: v }); void message.success('Order set saved'); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={record ? 'Edit order set' : 'New order set'} okText="Save order set" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={record ? { name: record.name, type: record.type, item_ids: record.item_ids ?? [], reason: record.reason, active: record.active !== false } : { type: 'lab', active: true }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Notice of={[failed && { tone: 'bad', title: failed }]} />
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item><Form.Item name="type" rules={[{ required: true, message: 'Order type is required.' }]} label="Order type"><PicklistInput picklist="order_type" /></Form.Item><Form.Item name="item_ids" label="Tests or items" rules={[{ required: true, type: 'array', min: 1, message: 'Tests or items is required.' }]}><Select mode="multiple" optionFilterProp="label" options={(items.data?.records ?? []).filter((i) => i.type === type).map((i) => ({ value: i.id, label: String(i.name) }))} notFoundContent="Add tests on the Order list tab" /></Form.Item><Form.Item name="reason" label="Reason for the order"><Input maxLength={300} /></Form.Item><Form.Item name="active" valuePropName="checked"><Checkbox>Active</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
