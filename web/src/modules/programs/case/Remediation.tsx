// Asthma remediation item by item: approved with amount and dates, installed after written notice where the home changes for good, and open until all of it is delivered.
import { Button, Form, Input, InputNumber } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatMoney } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useSaveRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, FieldInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Nothing, Section, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { FormPanel, need, type Values } from '../FormPanel';
import { day, type CaseWorkView } from './data';

const TONE: Record<string, Tone> = { proposed: 'none', approved: 'info', partial: 'warn', delivered: 'good', cancelled: 'none' };
const FIELDS = ['item', 'quantity', 'cost', 'status', 'approval_reference', 'approved_from', 'approved_to', 'permanent', 'owner_notice_on', 'member_notice_on', 'delivered_quantity', 'delivered_on', 'address', 'notes'] as const;

export function Remediation({ d }: { d: CaseWorkView }) {
  const { can, option } = useMeta(); const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const phone = useSize() === 'phone'; const rows = d.remediation; if (!rows) return null;
  const add = can('remediation_item.create') && d.episode.stage !== 'closed' && <Button size="small" onClick={() => setOpen('new')}>Add item</Button>; const total = rows.filter((r) => r.status !== 'cancelled').reduce((n, r) => n + Number(r.cost ?? 0), 0);
  return (
    <Section title="Remediation items" count={rows.length} extra={rows.length > 0 && add}>
      <DataTable<RecordRow> rowKey="id" dataSource={rows} pagination={false} opens={{ run: setOpen }} cards={['cost', 'status']} locale={{ emptyText: <Nothing title="No remediation items" action={add} /> }} columns={[
        { title: 'Item', key: 'item', render: (_, r) => <><b>{String(r.item)}</b>{Boolean(r.approval_reference) && <small className="pr-sub">{String(r.approval_reference)}</small>}</> },
        ...(phone ? [] : [{ title: 'Approved dates', key: 'dates', render: (_: unknown, r: RecordRow) => (r.approved_from ? `${formatDate(day(r.approved_from))} to ${formatDate(day(r.approved_to))}` : <span className="pr-quiet">Not approved yet</span>) }]),
        { title: 'Delivered', key: 'done', align: 'right', render: (_, r) => `${Number(r.delivered_quantity ?? 0)} of ${Number(r.quantity)}` },
        { title: 'Cost', key: 'cost', align: 'right', render: (_, r) => formatMoney(r.cost) },
        { title: 'Status', key: 'status', render: (_, r) => <><Status tone={TONE[String(r.status)] ?? 'none'}>{option('remediation_status', r.status)?.label ?? String(r.status)}</Status>{Boolean(r.charge_id) && <small className="pr-sub"><Link to={`/o/service_line/${String(r.charge_id)}`}>Charge {r._labels?.charge_id}</Link></small>}</> },
      ]} />
      {rows.length > 1 && <p className="pr-total">Total {formatMoney(total)}</p>}
      {open && <ItemPanel row={open === 'new' ? null : open} d={d} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function ItemPanel({ row, d, onClose }: { row: RecordRow | null; d: CaseWorkView; onClose: () => void }) {
  const save = useSaveRecord('remediation_item'); const { can } = useMeta();
  const run = (v: Values) => save.mutateAsync({ id: row?.id, values: { ...(row ? {} : { member_id: d.episode.member_id, episode_id: d.episode.id }), ...Object.fromEntries(FIELDS.filter((k) => k in v).map((k) => [k, k === 'permanent' ? v[k] === 'yes' : v[k] ?? null])) } });
  return (
    <FormPanel title={row ? String(row.item) : 'Add item'} ok={row ? 'Save item' : 'Add item'} done={row ? 'Item saved' : 'Item added'} readOnly={Boolean(row) && !can('remediation_item.edit')} onClose={onClose} run={run}
      initial={row ? { ...Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? undefined])), permanent: row.permanent === true ? 'yes' : row.permanent === false ? 'no' : undefined, status: ['partial', 'delivered'].includes(String(row.status)) ? 'approved' : row.status } : { quantity: 1, status: 'proposed' }}><ItemFields today={d.today} /></FormPanel>
  );
}
function ItemFields({ today }: { today: string }) {
  const form = Form.useFormInstance(); const v = (Form.useWatch([], form) ?? {}) as Values; const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('remediation_item', k)!} />;
  return (
    <>
      <Form.Item name="item" label="Item" rules={need('Item')}><Input maxLength={160} /></Form.Item>
      <div className="pr-pair"><Form.Item name="quantity" label="Quantity" rules={need('Quantity')}><InputNumber min={1} precision={0} className="ss-full" /></Form.Item><Form.Item name="cost" label="Total cost" rules={need('Total cost')}>{f('cost')}</Form.Item></div>
      <Form.Item name="permanent" label="Is it a permanent change to the home?" rules={need('Answer')}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>
      <Form.Item name="address" label="Address"><Input maxLength={240} /></Form.Item>
      <Form.Item name="status" label="Approval" rules={need('Approval')}><Choose options={[{ value: 'proposed', label: 'Not yet' }, { value: 'approved', label: 'Approved' }, { value: 'cancelled', label: 'Canceled' }]} /></Form.Item>
      {v.status === 'approved' && (
        <>
          <Form.Item name="approval_reference" label="Plan’s approval" rules={need('Plan’s approval')}><Input maxLength={160} placeholder="Number, or the letter and its date" /></Form.Item>
          <div className="pr-pair"><Form.Item name="approved_from" label="Approved from" rules={need('Approved from')}><DateInput /></Form.Item><Form.Item name="approved_to" label="Approved to" rules={need('Approved to')}><DateInput /></Form.Item></div>
          {v.permanent === 'yes' && <div className="pr-pair"><Form.Item name="owner_notice_on" label="Written notice to the owner" extra="Needed before it is installed."><DateInput disabledDate={(x) => x.format('YYYY-MM-DD') > today} /></Form.Item><Form.Item name="member_notice_on" label="Written notice to the member"><DateInput disabledDate={(x) => x.format('YYYY-MM-DD') > today} /></Form.Item></div>}
          <div className="pr-pair"><Form.Item name="delivered_quantity" label="Delivered so far"><InputNumber min={0} max={v.quantity ?? undefined} precision={0} className="ss-full" /></Form.Item>{Number(v.delivered_quantity) > 0 && <Form.Item name="delivered_on" label="Delivered on" rules={need('Delivered on')}><DateInput disabledDate={(x) => x.format('YYYY-MM-DD') > today} /></Form.Item>}</div>
        </>
      )}
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
    </>
  );
}
