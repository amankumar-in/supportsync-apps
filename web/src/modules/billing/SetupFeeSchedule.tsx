// The agency's own fee schedule: its standard charge for each code and modifiers, by date of service (BILL-013).
// Follows Tebra's practice fee schedule: the billed charge comes from here when the agency's charge policy says so,
// while what each payer is expected to pay stays on the payer contract. Every change waits for a second person.
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Segmented, Table, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { useAll, useBillingRefresh, useSettings } from './data';
import { errorText, LoadError, Money, NothingHere } from './shared';
import { createRecord, patchRecord, pendingOf } from './setupData';

interface FeeRow extends RecordRow { id: string; service_code: string; modifier_1: string | null; modifier_2: string | null; modifier_3: string | null; modifier_4: string | null; description: string | null; amount: number; effective_from: string; effective_to: string | null }
const mods = (r: Pick<FeeRow, 'modifier_1' | 'modifier_2' | 'modifier_3' | 'modifier_4'>) => [r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4].filter(Boolean).join(' ');
const today = () => new Date().toISOString().slice(0, 10);
const inForce = (r: FeeRow, day: string) => r.effective_from <= day && (!r.effective_to || r.effective_to >= day);
const code = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);

export function SetupFeeSchedule({ readOnly }: { readOnly: boolean }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const settings = useSettings(true);
  const params = useMemo(() => ({ sort: [{ field: 'service_code', dir: 'asc' as const }] }), []);
  const query = useAll<FeeRow>('fee_schedule_item', params);
  const [show, setShow] = useState<'current' | 'all'>('current');
  const [editing, setEditing] = useState<FeeRow | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<Record<string, unknown>>();
  const canEdit = can('fee_schedule_item.edit') && !readOnly;
  const policy = settings.data?.settings.chargePolicy ?? 'contract';
  const rows = (query.data ?? []).filter((r) => show === 'all' || inForce(r, today()) || r.effective_from > today()).sort((a, b) => `${a.service_code} ${mods(a)}`.localeCompare(`${b.service_code} ${mods(b)}`) || b.effective_from.localeCompare(a.effective_from));

  const open = (row: FeeRow | null) => {
    form.resetFields();
    form.setFieldsValue(row ? { ...row, _source: '' } : { effective_from: today() });
    setEditing(row ?? 'new');
  };
  const save = async () => {
    let v: Record<string, unknown>;
    try { v = await form.validateFields(); } catch { return; }
    const values = { service_code: code(v.service_code), modifier_1: code(v.modifier_1), modifier_2: code(v.modifier_2), modifier_3: code(v.modifier_3), modifier_4: code(v.modifier_4), description: typeof v.description === 'string' && v.description.trim() ? v.description.trim() : null, amount: v.amount, effective_from: v.effective_from, effective_to: v.effective_to ?? null, _source: String(v._source ?? '').trim() };
    setBusy(true);
    try {
      const saved = editing === 'new' ? await createRecord('fee_schedule_item', values) : await patchRecord('fee_schedule_item', (editing as FeeRow).id, values);
      const pending = pendingOf(saved);
      if (pending) message.info(pending, 8); else message.success('Fee schedule saved');
      setEditing(null); refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="bl-stack">
      <Alert
        type={policy === 'fee_schedule' ? 'info' : 'warning'} showIcon
        title={policy === 'fee_schedule' ? 'Claims bill these charges' : 'Claims bill the payer contract’s charge, not this fee schedule'}
        description={policy === 'fee_schedule' ? 'Each claim line bills the agency’s standard charge for its code on the date of service. What the payer is expected to pay still comes from the payer contract. A code with no row here bills the contract’s charge and shows a warning.' : 'To bill these charges instead, change “Charge on claim lines” under Claim rules.'}
      />
      <div className="bl-row-spread">
        <Segmented value={show} onChange={(v) => setShow(v as 'current' | 'all')} options={[{ value: 'current', label: 'In force and starting later' }, { value: 'all', label: 'All, including ended' }]} aria-label="Which rows" />
        {canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open(null)}>Add a charge</Button>}
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <Table<FeeRow>
          className="bl-table" size="middle" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <NothingHere text="No standard charges yet. Add the agency’s charge for each code it bills." /> }}
          columns={[
            { title: 'Code', render: (_, r) => <span className="bl-code">{[r.service_code, mods(r)].filter(Boolean).join(' ')}</span> },
            { title: 'Description', render: (_, r) => r.description ?? <span className="ss-empty">—</span> },
            { title: 'Standard charge', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
            { title: 'From', render: (_, r) => formatDate(r.effective_from) },
            { title: 'To', render: (_, r) => (r.effective_to ? formatDate(r.effective_to) : <span className="bl-muted">No end</span>) },
            ...(canEdit ? [{ title: '', key: 'edit', render: (_: unknown, r: FeeRow) => <Button size="small" type="text" icon={<EditOutlined />} aria-label={`Change the charge for ${r.service_code} ${mods(r)}`} onClick={() => open(r)} /> }] : []),
          ]}
        />
      )}
      <Typography.Text type="secondary" className="bl-hint">Every change waits for a second person’s approval under Changes. A change from a later date ends the current charge the day before; claims already sent keep the charge they went out with.</Typography.Text>
      <Modal open={editing !== null} title={editing === 'new' ? 'Add a standard charge' : 'Change a standard charge'} okText="Send for approval" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={() => setEditing(null)} destroyOnHidden width={640}>
        <Form form={form} layout="vertical">
          <div className="bl-fee-codes">
            <Form.Item name="service_code" label="Code" rules={[{ required: true, message: 'Enter the code.' }]}><Input maxLength={5} /></Form.Item>
            <Form.Item name="modifier_1" label="Mod 1"><Input maxLength={2} aria-label="Modifier 1" /></Form.Item>
            <Form.Item name="modifier_2" label="Mod 2"><Input maxLength={2} aria-label="Modifier 2" /></Form.Item>
            <Form.Item name="modifier_3" label="Mod 3"><Input maxLength={2} aria-label="Modifier 3" /></Form.Item>
            <Form.Item name="modifier_4" label="Mod 4"><Input maxLength={2} aria-label="Modifier 4" /></Form.Item>
          </div>
          <div className="bl-fee-money">
            <Form.Item name="amount" label="Standard charge" rules={[{ required: true, message: 'Enter the charge.' }]}><InputNumber className="ss-full" min={0.01} precision={2} prefix="$" /></Form.Item>
            <Form.Item name="effective_from" label="From (date of service)" rules={[{ required: true, message: 'Enter the start.' }]}><DateInput /></Form.Item>
            <Form.Item name="effective_to" label="To"><DateInput /></Form.Item>
          </div>
          <Form.Item name="description" label="Description"><Input maxLength={200} /></Form.Item>
          <Form.Item name="_source" label="Source document and page" rules={[{ required: true, whitespace: true, message: 'Name where this charge comes from, for example the board-approved fee schedule.' }]}><Input maxLength={300} placeholder="For example: Fee schedule approved by the board 01/15/2026, page 2" /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
