// Small parts the prescribing screens share: the status word, the table of prescriptions, a question that needs a reason, and
// the dialog for a request a pharmacy made.
import { App, Form, Input, Modal, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Nothing, Status } from '../../ui/Page';
import { act, problem, TONE, type Person, type RxRow } from './types';

export function RxStatus({ value }: { value: unknown }) {
  const { option } = useMeta();
  return <Status tone={TONE[String(value)] ?? 'none'}>{option('rx_status', value)?.label ?? String(value ?? '')}</Status>;
}

export function RxTable({ rows, loading, member, empty = 'No prescriptions' }: { rows: RxRow[]; loading?: boolean; member?: boolean; empty?: string }) {
  return <DataTable<RxRow> className="pg-rows" when={(r) => formatDate(r.written_on)} rowKey="id" loading={loading} dataSource={rows} opens={{ to: (r) => `/prescriptions/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={member ? ['Status', 'Written'] : ['Member', 'Status']} locale={{ emptyText: <Nothing sign="check" title={empty} /> }} columns={[
    { title: 'Medication', render: (_, r) => <strong>{[r.name, r.strength].filter(Boolean).join(' ')}</strong> },
    ...(member ? [] : [{ title: 'Member', render: (_: unknown, r: RxRow) => (r._labels as Record<string, string> | undefined)?.member_id ?? '' }]),
    { title: 'Directions', render: (_, r) => String(r.directions ?? '') },
    { title: 'Status', render: (_, r) => <RxStatus value={r.status} /> },
    { title: 'Prescriber', dataIndex: 'prescriber' },
    { title: 'Written', render: (_, r) => formatDate(r.written_on) },
    { title: 'Number', dataIndex: 'number' },
  ]} />;
}

/** "30 tablets", "5 mL": only what can be counted takes a plural. */
export const amountWords = (n: number, unit: string): string => `${n} ${n === 1 || !unit || /^(ml|mg|mcg|g)$/i.test(unit) ? unit : unit === 'patch' ? 'patches' : unit === 'suppository' ? 'suppositories' : `${unit}s`}`;
export function ReasonDialog({ title, ok, keep = 'Cancel', label = 'Reason', danger, extra, onClose, run }: { title: string; ok: string; /** The way out, where "Cancel" could mean the thing itself. */ keep?: string; label?: string; danger?: boolean; extra?: ReactNode; onClose: () => void; run: (values: Record<string, unknown>) => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await run(v); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={title} okText={ok} cancelText={keep} okButtonProps={{ loading: busy, danger }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Form.Item name="reason" label={label} validateStatus={failed ? 'error' : undefined} help={failed ?? undefined} rules={[{ required: true, message: `${label} is required.` }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        {extra}
      </Form>
    </Modal>
  );
}

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
/** A renewal or change a pharmacy asked for by phone, fax or mail. */
export function RequestDialog({ member, prescribers, onClose }: { member?: string; prescribers: Person[]; onClose: () => void }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const memberId = (Form.useWatch('member_id', form) as string | undefined) ?? member;
  const meds = useRecords('medication', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], pageSize: 100 }, Boolean(memberId));
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await act('record_pharmacy_request', { ...v, member_id: memberId }); void message.success('Request recorded'); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Record pharmacy request" okText="Record request" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ kind: 'renewal', received_on: agencyToday(), received_how: 'phone', prescriber_id: prescribers.length === 1 ? prescribers[0]!.id : undefined }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        {!member && <Form.Item name="member_id" label="Member" rules={need('Member')}><LookupInput object="member" /></Form.Item>}
        <Form.Item name="medication_id" label="Medication" rules={need('Medication')}><Select showSearch={searchBox(meds.data?.records.length ?? 0)} options={(meds.data?.records ?? []).map((m) => ({ value: m.id, label: [m.name, m.dose].filter(Boolean).join(', ') }))} notFoundContent="No current medications" /></Form.Item>
        <Form.Item name="kind" label="Request type" rules={need('Request type')}><PicklistInput picklist="rx_request_kind" /></Form.Item>
        <Form.Item name="prescriber_id" label="Prescriber" rules={need('Prescriber')}><Select options={prescribers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Form.Item name="received_on" label="Received" rules={need('Received')}><DateInput what="Received" max="today" /></Form.Item>
        <Form.Item name="received_how" label="Received by" rules={need('Received by')}><Select options={[{ value: 'phone', label: 'Phone' }, { value: 'fax', label: 'Fax' }, { value: 'mail', label: 'Mail' }]} /></Form.Item>
        <Form.Item name="message" label="Pharmacy request" validateStatus={failed ? 'error' : undefined} help={failed ?? undefined} rules={need('Pharmacy request')}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
