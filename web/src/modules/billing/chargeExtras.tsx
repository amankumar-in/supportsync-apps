// The drug on a charge, a hold a person puts on it, and expected charges for booked visits.
import { MedicineBoxOutlined, PauseCircleOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Segmented, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { csvName, ReportCard } from './reportShared';
import { count, errorText, LoadError, Money, paths, saveCsv } from './shared';
import type { Charge } from './types';

export function ChargeHoldButton({ charge, show }: { charge: Charge; show: boolean }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ reason: string; note?: string }>();
  if (!show) return null;
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); try { await act(name, { charge_id: charge.id, ...input }); message.success(done); setOpen(false); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  if (charge.manual_hold) return <Button icon={<PlayCircleOutlined />} loading={busy} onClick={() => void run('release_charge', {}, 'Charge released')}>Release hold</Button>;
  return (
    <>
      <Button icon={<PauseCircleOutlined />} onClick={() => setOpen(true)}>Hold</Button>
      <Modal open={open} title="Put charge on hold" okText="Hold" confirmLoading={busy} onCancel={() => setOpen(false)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void run('hold_charge', { reason: v.reason, note: v.note || null }, 'Charge on hold')}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><PicklistInput picklist="hold_reason" /></Form.Item>
          <Form.Item name="note" label="Waiting for"><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

interface Drug { ndc: string | null; quantity?: number | null; unit?: string | null }
export function ChargeDrugButton({ charge, show }: { charge: Charge; show: boolean }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<Drug>();
  // Drug codes start with J or Q; others show the button once a drug is on file.
  if (!show || !(charge.ndc || /^[JQ]/.test(String(charge.service_code ?? '')))) return null;
  const save = async (v: Drug) => { setBusy(true); try { await act('set_charge_drug', { charge_id: charge.id, ...v }); message.success(v.ndc ? 'Drug saved' : 'Drug removed'); setOpen(false); refresh(); } catch (e) { const f = e instanceof ApiError ? e.fields[0]?.path : undefined; if (f) form.setFields([{ name: f as keyof Drug, errors: [errorText(e)] }]); else message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <>
      <Button icon={<MedicineBoxOutlined />} onClick={() => setOpen(true)}>{charge.ndc ? 'Edit drug' : 'Add drug'}</Button>
      <Modal open={open} title="Drug" confirmLoading={busy} onCancel={() => setOpen(false)} destroyOnHidden
        footer={[charge.ndc && <Button key="r" danger loading={busy} onClick={() => void save({ ndc: null })}>Remove</Button>, <Button key="c" onClick={() => setOpen(false)}>Cancel</Button>, <Button key="s" type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>]}>
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void save(v)} initialValues={{ ndc: charge.ndc ?? '', quantity: charge.ndc_quantity ?? null, unit: charge.ndc_unit ?? null }}>
          <Form.Item name="ndc" label="NDC" extra="11 digits, 5-4-2" rules={[{ required: true, message: 'NDC is required.' }]}><Input maxLength={14} inputMode="numeric" /></Form.Item>
          <div className="bl-drug-row">
            <Form.Item name="quantity" label="Quantity" rules={[{ required: true, message: 'Quantity is required.' }]}><InputNumber min={0} className="ss-full" /></Form.Item>
            <Form.Item name="unit" label="Unit" rules={[{ required: true, message: 'Unit is required.' }]}><PicklistInput picklist="drug_unit" /></Form.Item>
          </div>
        </Form>
      </Modal>
    </>
  );
}

/** Moves a member's unapplied credit to another member, for example when one person paid for both. */
export function TransferCreditButton({ memberId, credit }: { memberId: string; credit: number }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ to_member_id: string; amount: number; reason: string }>();
  const save = async (v: { to_member_id: string; amount: number; reason: string }) => { setBusy(true); try { await act('transfer_member_credit', { from_member_id: memberId, ...v }); message.success('Credit transferred'); setOpen(false); refresh(); } catch (e) { const f = e instanceof ApiError ? e.fields[0]?.path : undefined; if (f) form.setFields([{ name: f as 'amount', errors: [errorText(e)] }]); else message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>Transfer credit</Button>
      <Modal open={open} title="Transfer credit" okText="Transfer" confirmLoading={busy} onCancel={() => setOpen(false)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void save(v)} initialValues={{ amount: credit }}>
          <Form.Item name="to_member_id" label="To member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" /></Form.Item>
          <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} max={credit} precision={2} prefix="$" className="ss-full" /></Form.Item>
          <Form.Item name="reason" label="Reason" extra="Shown on both accounts. Do not name the other member." rules={[{ required: true, message: 'Reason is required.' }]}><Input maxLength={150} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

interface Visit { event_id: string; start: string; date: string; member_id: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; charge: number | null; expected: number | null; missing: string | null }
interface Expected { from: string; to: string; weeks: Array<{ from: string; to: string; visits: number; priced: number; charge: number; expected: number }>; visits: Visit[]; hidden: number }
export function ExpectedChargesTab() {
  const [days, setDays] = useState(28); const [only, setOnly] = useState<'all' | 'missing'>('all');
  const q = useQuery({ queryKey: ['billing', 'expected', days], queryFn: () => act<Expected>('get_expected_charges', { days }) }); const r = q.data; const missing = r?.visits.filter((v) => v.missing && v.missing !== 'Self-pay') ?? []; const shown = only === 'missing' ? missing : r?.visits ?? [];
  const exportCsv = r?.visits.length ? () => saveCsv(csvName('expected-charges', r.from, r.to), ['Date', 'Member number', 'Code', 'Modifiers', 'Units', 'Payer', 'Charge', 'Expected', 'Missing'], r.visits.map((v) => [v.date, v.member_number, v.code, v.modifiers.join(' '), v.units, v.payer, v.charge, v.expected, v.missing])) : null;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load expected charges" />;
  return (
    <ReportCard title="Expected charges" about={r ? `${formatDate(r.from)} to ${formatDate(r.to)}` : undefined} onExport={exportCsv} controls={<Segmented value={days} onChange={setDays} options={[{ value: 14, label: '2 weeks' }, { value: 28, label: '4 weeks' }, { value: 84, label: '12 weeks' }]} />}>
      <div className="bl-stack">
        <DataTable opens={null} size="small" rowKey="from" loading={q.isPending} dataSource={r?.weeks ?? []} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Week', render: (_, w) => `${formatDate(w.from)} – ${formatDate(w.to)}` }, { title: 'Visits', align: 'right', dataIndex: 'visits' }, { title: 'With a price', align: 'right', dataIndex: 'priced' },
            { title: 'Charges', align: 'right', render: (_, w) => <Money value={w.charge} /> }, { title: 'Expected payment', align: 'right', render: (_, w) => <Money value={w.expected} /> },
          ]} />
        <Segmented value={only} onChange={setOnly} options={[{ value: 'all', label: `Visits ${r?.visits.length ?? ''}` }, { value: 'missing', label: `Missing setup ${missing.length}` }]} className="bl-fit" />
        <DataTable<Visit> opens={{ to: (v) => `/calendar?date=${v.date}&event=${v.event_id}` }} size="small" rowKey={(v) => `${v.event_id}|${v.start}|${v.member_id}`} loading={q.isPending} dataSource={shown} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: only === 'missing' ? 'No visits missing setup' : 'No billable visits' }}
          columns={[
            { title: 'Member', render: (_, v) => <Link to={paths.record('member', v.member_id)}><strong>{v.member}</strong></Link> }, { title: 'Visit', render: (_, v) => formatDateTime(v.start) }, { title: 'Code', render: (_, v) => <span className="bl-code">{[v.code, ...v.modifiers].filter(Boolean).join(' ')}</span> }, { title: 'Units', align: 'right', dataIndex: 'units' },
            { title: 'Payer', dataIndex: 'payer' }, { title: 'Charge', align: 'right', render: (_, v) => (v.charge === null ? '' : <Money value={v.charge} />) }, { title: 'Expected payment', align: 'right', render: (_, v) => (v.expected === null ? '' : <Money value={v.expected} />) },
            { title: 'Missing', render: (_, v) => (v.missing ? <Tag color={v.missing === 'Self-pay' ? 'default' : 'orange'} variant="filled">{v.missing}</Tag> : '') },
          ]} />
        {Boolean(r?.hidden) && <p className="bl-hint">{count(r!.hidden, 'visit')} not shown: you do not have access to the member.</p>}
      </div>
    </ReportCard>
  );
}
