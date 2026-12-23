// What was delivered under a Community Supports service, before any charge: days, amount, who gave it, and the evidence. A canceled or partial delivery keeps the need open.
import { Button, Form, Input, InputNumber } from 'antd';
import { useState } from 'react';
import { formatDate, formatMoney } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useSaveRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, FieldInput, LookupInput, UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Nothing, Section, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { FormPanel, need, type Values } from '../FormPanel';
import { day, type CaseProgram, type CaseWorkView } from './data';

const TONE: Record<string, Tone> = { delivered: 'good', partial: 'warn', cancelled: 'none', refused: 'none' };
const FIELDS = ['outcome', 'delivered_on', 'delivered_to', 'quantity', 'unit', 'cost', 'staff_id', 'evidence', 'document_id', 'note_id', 'address', 'household_ids', 'reason'] as const;
const GIVEN = ['quantity', 'unit', 'cost', 'evidence', 'document_id', 'note_id', 'household_ids'];

export function Deliveries({ d }: { d: CaseWorkView }) {
  const { can, option, personName } = useMeta(); const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const phone = useSize() === 'phone'; const rows = d.deliveries; if (!rows) return null;
  const amount = (r: RecordRow) => (r.quantity ? `${Number(r.quantity)} ${(option('delivery_unit', r.unit)?.label ?? '').toLowerCase()}` : ''); const add = can('service_delivery.create') && Boolean(d.episode.service_key) && !['closed'].includes(d.episode.stage) && <Button size="small" onClick={() => setOpen('new')}>Record delivery</Button>;
  return (
    <Section title="Services delivered" count={rows.length} extra={rows.length > 0 && add}>
      <DataTable<RecordRow> rowKey="id" dataSource={rows} pagination={rows.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} opens={{ run: setOpen }} cards={['amount', 'outcome']}
        locale={{ emptyText: <Nothing title="No deliveries" action={add}>{d.episode.service_key ? undefined : 'The case has no service yet. Choose it on the episode first.'}</Nothing> }} columns={[
          { title: 'Days', key: 'days', render: (_, r) => <b>{formatDate(day(r.delivered_on))}{day(r.delivered_to) && day(r.delivered_to) !== day(r.delivered_on) ? ` to ${formatDate(day(r.delivered_to))}` : ''}</b> },
          { title: 'Quantity', key: 'amount', render: (_, r) => <>{amount(r) || <span className="pr-quiet">None</span>}{Number(r.cost) > 0 && <small className="pr-sub">{formatMoney(r.cost)}</small>}</> },
          ...(phone ? [] : [{ title: 'Staff', key: 'staff', render: (_: unknown, r: RecordRow) => personName(r.staff_id) }]),
          { title: 'Outcome', key: 'outcome', render: (_, r) => <><Status tone={TONE[String(r.outcome)] ?? 'none'}>{option('delivery_outcome', r.outcome)?.label ?? String(r.outcome)}</Status>{r.need_open === true && <small className="pr-sub">Need still open</small>}</> },
        ]} />
      {open && <DeliveryPanel row={open === 'new' ? null : open} d={d} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function DeliveryPanel({ row, d, onClose }: { row: RecordRow | null; d: CaseWorkView; onClose: () => void }) {
  const save = useSaveRecord('service_delivery'); const { can, meta } = useMeta();
  const run = (v: Values) => { const none = ['cancelled', 'refused'].includes(v.outcome); return save.mutateAsync({ id: row?.id, values: { ...(row ? {} : { member_id: d.episode.member_id, episode_id: d.episode.id }), ...Object.fromEntries(FIELDS.map((k) => [k, (none && GIVEN.includes(k)) || (v.outcome === 'delivered' && k === 'reason') ? null : v[k] ?? null])) } }); };
  return (
    <FormPanel title={row ? 'Delivery' : `Record delivery: ${d.program?.service?.label ?? ''}`} ok={row ? 'Save delivery' : 'Record delivery'} done={row ? 'Delivery saved' : 'Delivery recorded'} readOnly={Boolean(row) && !can('service_delivery.edit')} onClose={onClose} run={run}
      initial={row ? Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? undefined])) : { outcome: 'delivered', delivered_on: d.today, staff_id: meta.user.id }}><DeliveryFields row={row} today={d.today} memberId={d.episode.member_id} /></FormPanel>
  );
}
function DeliveryFields({ row, today, memberId }: { row: RecordRow | null; today: string; memberId: string }) {
  const form = Form.useFormInstance(); const v = (Form.useWatch([], form) ?? {}) as Values; const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('service_delivery', k)!} />; const given = v.outcome !== 'cancelled' && v.outcome !== 'refused'; const later = (x: { format: (f: string) => string }) => x.format('YYYY-MM-DD') > today; const mine = [{ field: 'member_id', op: 'eq' as const, value: memberId }];
  // The server wants one proof of any of the three kinds, so the question stands once.
  const proof = [{ validator: () => (v.evidence?.trim() || v.document_id || v.note_id ? Promise.resolve() : Promise.reject(new Error('Describe the evidence, or attach a document or the note.'))) }];
  return (
    <>
      <Form.Item name="outcome" label="Outcome" rules={need('Outcome')}><Choose options={[{ value: 'delivered', label: 'Delivered' }, { value: 'partial', label: 'Partly' }, { value: 'cancelled', label: 'Canceled' }, { value: 'refused', label: 'Refused' }]} /></Form.Item>
      <div className="pr-pair"><Form.Item name="delivered_on" label={given ? 'First day' : 'Day'} rules={need(given ? 'First day' : 'Day')}><DateInput disabledDate={later} /></Form.Item>{given && <Form.Item name="delivered_to" label="Last day"><DateInput disabledDate={later} /></Form.Item>}</div>
      {given && <div className="pr-pair"><Form.Item name="quantity" label="Quantity" rules={need('Quantity')}><InputNumber min={0.01} className="ss-full" /></Form.Item><Form.Item name="unit" label="Unit" rules={need('Unit')}>{f('unit')}</Form.Item></div>}
      {given && <Form.Item name="cost" label="Cost">{f('cost')}</Form.Item>}
      <Form.Item name="staff_id" label="Staff" rules={need('Staff')}><UserInput /></Form.Item>
      {v.outcome !== 'delivered' && <Form.Item name="reason" label={v.outcome === 'partial' ? 'What is still missing' : 'Reason'} rules={v.outcome === 'partial' ? [] : need('Reason')}><Input maxLength={300} /></Form.Item>}
      {given && (
        <>
          <Form.Item name="evidence" label="Evidence" dependencies={['document_id', 'note_id']} rules={proof}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} placeholder="What shows that it was delivered" /></Form.Item>
          <Form.Item name="document_id" label="Evidence document"><LookupInput object="document" filters={mine} initialLabel={row?._labels?.document_id} /></Form.Item>
          <Form.Item name="note_id" label="Note"><LookupInput object="note" filters={mine} initialLabel={row?._labels?.note_id} /></Form.Item>
          <Form.Item name="household_ids" label="Household members who also received it"><FieldInput field={{ ...field('service_delivery', 'household_ids')!, placeholder: 'Search members' }} /></Form.Item>
        </>
      )}
      <Form.Item name="address" label="Address of the service"><Input maxLength={240} /></Form.Item>
    </>
  );
}

/** Housing use follows the member and the household from case to case and year to year. */
export function HousingUse({ rows }: { rows: CaseProgram['housing'] }) {
  const { option } = useMeta();
  return <ul className="pr-past">{rows.map((u) => <li key={u.service}><b>{u.label}</b><span>{[...u.quantity.map((x) => `${x.amount} ${(option('delivery_unit', x.unit)?.label ?? '').toLowerCase()}`), u.cost > 0 && formatMoney(u.cost)].filter(Boolean).join(', ')}</span><small>{formatDate(u.first)} to {formatDate(u.last)}{u.household ? ', with use by the household' : ''}</small></li>)}</ul>;
}
