// What one agency uses against its limits, and the order it signed. Precedents: Stripe billing meters (use, limit, alert), Atlassian's billing
// page (users against the plan) and Salesforce order products. Nothing here charges, and no limit stops work.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Col, Descriptions, Form, Input, InputNumber, Modal, Progress, Row, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { fetchBytes, saveBytes } from '../../modules/documents/api';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, errorText, useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { MoreActions, Section, Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

export interface UsageLine { meter: string; name: string; dim: string; label: string; n: number; max: number | null; warn_percent: number | null; state: 'ok' | 'near' | 'over' | 'no_limit' | 'not_defined' | 'not_counted' | 'failed' }
export interface OrderLine { id: string; item: string; unit: string; quantity: number; amount: number | null; from_on: string; to_on: string | null; order_ref: string; sponsor: string | null; made_by_name: string }
interface Option { value: string; label: string }
interface Data { usage: { period: string; lines: UsageLine[]; months: string[] }; this_month: string; seat_types: Array<{ key: string; name: string; used: number; max: number | null }>; order: OrderLine[]; units: Option[]; meters: Option[]; settings: { active_member: string | null; seat_counting: string | null; over_limit: string | null }; choices: { active_member: Option[]; seat_counting: Option[] }; notices: Array<{ meter: string; dim: string; period: string; level: string; n: number; max: number; at: string }>; sponsors: Array<{ id: string; name: string }> }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (p: string) => `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}`;
export const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const STATE: Record<UsageLine['state'], [string, string | undefined]> = { ok: ['Within limit', 'green'], near: ['Close to limit', 'gold'], over: ['Over limit', 'red'], no_limit: ['No limit', undefined], not_defined: ['Not defined', 'gold'], not_counted: ['Not counted', undefined], failed: ['Count failed', 'red'] };
const UNKNOWN = ['not_defined', 'not_counted', 'failed'];
/** A small amount of storage is written in the unit that shows it. */
export const amountOf = (meter: string, n: number | null) => (n === null ? '' : meter !== 'storage' ? formatNumber(n) : n === 0 ? '0' : n >= 1 ? `${formatNumber(n)} GB` : n >= 1 / 1024 ? `${formatNumber(n * 1024)} MB` : `${formatNumber(Math.ceil(n * 1024 * 1024))} KB`);
const title = (l: UsageLine) => (l.dim ? l.label[0]!.toUpperCase() + l.label.slice(1) : l.name);
/** Meters with their parts under them. Used by the console and by the agency's own page. */
export function UsageTable({ lines, onOpen }: { lines: UsageLine[]; onOpen?: (l: UsageLine) => void }) {
  return <DataTable<UsageLine & { children?: UsageLine[] }> rowKey={(l) => `${l.meter}|${l.dim}`} size="small" pagination={false} opens={onOpen ? { run: onOpen } : null} scroll={{ x: 'max-content' }} dataSource={lines.filter((l) => !l.dim).map((l) => { const parts = lines.filter((x) => x.meter === l.meter && x.dim); return parts.length ? { ...l, children: parts } : l; })} columns={[
    { title: 'Meter', render: (_, l) => (l.dim ? title(l) : <strong>{title(l)}</strong>) }, { title: 'Used', align: 'right', render: (_, l) => (UNKNOWN.includes(l.state) ? '' : amountOf(l.meter, l.n)) }, { title: 'Limit', align: 'right', render: (_, l) => amountOf(l.meter, l.max) },
    { title: '', width: 140, render: (_, l) => (l.max && !UNKNOWN.includes(l.state) ? <Progress size="small" showInfo={false} percent={Math.min(100, (100 * l.n) / l.max)} status={l.state === 'over' ? 'exception' : 'normal'} /> : null) }, { title: 'Status', render: (_, l) => (l.dim && l.max === null ? null : <Tag tone={toneOf(STATE[l.state][1])}>{STATE[l.state][0]}</Tag>) },
  ]} />;
}
export function OrderTable({ rows, units, onEnd }: { rows: OrderLine[]; units: Option[]; onEnd?: (l: OrderLine) => void }) {
  const noAmount = onEnd ? 'Not entered' : 'Set by your agreement';
  return <DataTable<OrderLine> rowKey="id" size="small" pagination={false} opens={null} scroll={{ x: 'max-content' }} dataSource={rows} locale={{ emptyText: 'No order lines' }} columns={[
    { title: 'Item', render: (_, l) => <strong>{l.item}</strong> }, { title: 'Unit', render: (_, l) => units.find((u) => u.value === l.unit)?.label ?? l.unit }, { title: 'Quantity', align: 'right', render: (_, l) => formatNumber(l.quantity) }, { title: 'Amount', align: 'right', render: (_, l) => (l.amount === null ? noAmount : money(l.amount)) }, { title: 'Starts', render: (_, l) => formatDate(l.from_on) }, { title: 'Ends', render: (_, l) => formatDate(l.to_on) }, { title: 'Order', dataIndex: 'order_ref' }, ...(rows.some((l) => l.sponsor) ? [{ title: 'Paid by', render: (_: unknown, l: OrderLine) => l.sponsor ?? 'Agency' }] : []),
    ...(onEnd ? [{ title: '', key: 'do', render: (_: unknown, l: OrderLine) => (l.to_on ? null : <Button size="small" onClick={() => onEnd(l)}>End</Button>) }] : []),
  ]} />;
}

export function UsageTab({ id, manage }: { id: string; manage: boolean }) {
  const [month, setMonth] = useState<string | null>(null); const query = useConsole<Data>(['agency', id, 'usage', month ?? ''], `/api/console/agencies/${id}/usage${month ? `?month=${month}` : ''}`); const [limit, setLimit] = useState<Partial<UsageLine> | null>(null); const [open, setOpen] = useState<'line' | 'settings' | 'check' | null>(null); const [end, setEnd] = useState<OrderLine | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const get = async (p: string) => { setProblem(null); try { const f = await fetchBytes(`/api/console/agencies/${id}/usage/invoice?month=${p}`); saveBytes(f.data, f.type, f.name); } catch (e) { setProblem(errorText(e)); } };
  return (
    <QueryState query={query}>{(d) => <>
      <Problem error={problem} />
      <Section title={<Space>Usage<Select size="small" value={d.usage.period} onChange={setMonth} options={[...new Set([d.this_month, ...d.usage.months])].map((p) => ({ value: p, label: monthName(p) }))} /></Space>} extra={<Space><MoreActions items={[{ key: 'inputs', label: 'Download invoice inputs', onClick: () => void get(d.usage.period) }, { key: 'check', label: 'Reconcile', onClick: () => setOpen('check') }]} />{manage && <Button onClick={() => setLimit({})}>Set limit</Button>}</Space>}>
        <UsageTable lines={d.usage.lines} onOpen={manage ? setLimit : undefined} />
      </Section>
      <Section title="Signed order" extra={manage && <Button size="small" onClick={() => setOpen('line')}>Add line</Button>}><OrderTable rows={d.order} units={d.units} onEnd={manage ? setEnd : undefined} /></Section>
      <Section title="Counting" extra={manage && <Button size="small" onClick={() => setOpen('settings')}>Edit</Button>}><Descriptions size="small" column={1} items={[{ key: 'm', label: 'Active member definition', children: d.choices.active_member.find((c) => c.value === d.settings.active_member)?.label ?? 'Not decided' }, { key: 's', label: 'Seats in a month', children: d.choices.seat_counting.find((c) => c.value === d.settings.seat_counting)?.label ?? 'Not decided' }, { key: 'o', label: 'Over a limit', children: d.settings.over_limit ?? 'Not decided' }]} /></Section>
      {d.notices.length > 0 && <Section title="Limit notices"><DataTable rowKey={(n) => `${n.meter}${n.dim}${n.period}${n.level}`} size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={null} dataSource={d.notices} columns={[{ title: 'Meter', render: (_, n) => <strong>{d.meters.find((m) => m.value === n.meter)?.label}</strong> }, { title: 'Notice', render: (_, n) => (n.level === 'over' ? 'Over limit' : 'Close to limit') }, { title: 'Used', align: 'right', render: (_, n) => `${amountOf(n.meter, n.n)} of ${amountOf(n.meter, n.max)}` }, { title: 'Sent', render: (_, n) => formatDateTime(n.at) }]} /></Section>}
      {limit && <LimitDialog id={id} d={d} line={limit} onClose={() => setLimit(null)} />}{open === 'line' && <LineDialog id={id} d={d} onClose={() => setOpen(null)} />}{open === 'settings' && <SettingsDialog id={id} d={d} onClose={() => setOpen(null)} />}{open === 'check' && <Reconcile id={id} period={d.usage.period} manage={manage} onClose={() => setOpen(null)} />}{end && <EndDialog id={id} line={end} onClose={() => setEnd(null)} />}
    </>}</QueryState>
  );
}
const required = (label: string) => [{ required: true, message: `${label} is required.` }];
const clean = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : x]));
function LimitDialog({ id, d, line, onClose }: { id: string; d: Data; line: Partial<UsageLine>; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const meter = Form.useWatch('meter', form) as string | undefined; const parts = meter === 'seats' ? d.seat_types.map((t) => ({ value: t.key, label: t.name })) : d.usage.lines.filter((l) => l.meter === meter && l.dim).map((l) => ({ value: l.dim, label: l.label })); const none = Form.useWatch('none', form) as boolean | undefined;
  const submit = async (v: Record<string, unknown>) => { const { none: off, ...rest } = v; if (await save(`/api/console/agencies/${id}/usage/limits`, 'PUT', { ...clean(rest), max: off ? null : v.max }, 'Limit saved')) onClose(); };
  return <Modal open title="Limit" okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ meter: line.meter, dim: line.dim || undefined, max: line.max ?? undefined, warn_percent: line.warn_percent ?? 80 }} onFinish={(v) => void submit(v)}>
      <Form.Item name="meter" label="Meter" rules={required('Meter')}><Select options={d.meters} onChange={() => form.setFieldValue('dim', undefined)} /></Form.Item>{parts.length > 0 && <Form.Item name="dim" label={meter === 'seats' ? 'Seat type' : 'Part'}><Select allowClear placeholder="All" options={parts} /></Form.Item>}
      <Form.Item name="none" valuePropName="checked"><Checkbox>No limit</Checkbox></Form.Item>{!none && <Row gutter={16}><Col span={12}><Form.Item name="max" label={meter === 'storage' ? 'Limit (GB)' : 'Limit'} rules={required('Limit')}><InputNumber className="ss-full" min={0} /></Form.Item></Col><Col span={12}><Form.Item name="warn_percent" label="Notice at"><InputNumber className="ss-full" min={1} max={100} suffix="%" /></Form.Item></Col></Row>}
      <Form.Item name="order_ref" label="Order reference"><Input maxLength={200} /></Form.Item><Form.Item name="reason" label="Reason" dependencies={['order_ref']} rules={[({ getFieldValue }) => ({ validator: (_, v) => (String(v ?? '').trim() || String(getFieldValue('order_ref') ?? '').trim() ? Promise.resolve() : Promise.reject(new Error('Order reference or reason is required.'))) })]}><Input maxLength={1000} /></Form.Item>
    </Form></Modal>;
}
function LineDialog({ id, d, onClose }: { id: string; d: Data; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="Order line" okText="Add" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ quantity: 1, unit: 'agency' }} onFinish={(v) => void save(`/api/console/agencies/${id}/order`, 'POST', clean(v), 'Order line added').then((r) => { if (r) onClose(); })}>
      <Form.Item name="item" label="Item" rules={required('Item')}><Input maxLength={200} /></Form.Item><Row gutter={16}><Col span={12}><Form.Item name="unit" label="Unit" rules={required('Unit')}><Select options={d.units} /></Form.Item></Col><Col span={12}><Form.Item name="quantity" label="Quantity" rules={required('Quantity')}><InputNumber className="ss-full" min={0} /></Form.Item></Col></Row>
      <Form.Item name="amount" label="Amount on the signed order"><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item><Row gutter={16}><Col span={12}><Form.Item name="from_on" label="Starts" rules={required('Starts')}><DayInput /></Form.Item></Col><Col span={12}><Form.Item name="to_on" label="Ends"><DayInput /></Form.Item></Col></Row>
      <Form.Item name="order_ref" label="Order reference" rules={required('Order reference')}><Input maxLength={200} /></Form.Item>{d.sponsors.length > 0 && <Form.Item name="sponsor_id" label="Paid by"><Select allowClear placeholder="Agency" options={d.sponsors.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>}
    </Form></Modal>;
}
function EndDialog({ id, line, onClose }: { id: string; line: OrderLine; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title={`End ${line.item}`} okText="End" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={400} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void save(`/api/console/agencies/${id}/order/${line.id}/end`, 'POST', v, 'Order line ended').then((r) => { if (r) onClose(); })}><Form.Item name="on" label="Last day" rules={required('Last day')}><DayInput /></Form.Item></Form></Modal>;
}
function SettingsDialog({ id, d, onClose }: { id: string; d: Data; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="Counting" okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" initialValues={{ ...d.settings, active_member: d.settings.active_member ?? undefined, seat_counting: d.settings.seat_counting ?? undefined }} onFinish={(v) => void save(`/api/console/agencies/${id}/usage/settings`, 'PUT', clean(v), 'Counting saved').then((r) => { if (r) onClose(); })}>
    <Form.Item name="active_member" label="Active member definition"><Select allowClear placeholder="Not decided" options={d.choices.active_member} /></Form.Item><Form.Item name="seat_counting" label="Seats in a month"><Select allowClear placeholder="Not decided" options={d.choices.seat_counting} /></Form.Item><Form.Item name="over_limit" label="Over a limit, from the contract"><Input.TextArea rows={2} maxLength={500} /></Form.Item></Form></Modal>;
}
interface Check { meter: string; name: string; metered: number; recounted: number | null; vendor: number | null; off: boolean }
const VENDOR = ['texts', 'ai_requests', 'ai_units', 'billing'];
function Reconcile({ id, period, manage, onClose }: { id: string; period: string; manage: boolean; onClose: () => void }) {
  const [tolerance, setTolerance] = useState(5); const { save, problem } = useSave(); const q = useQuery({ queryKey: ['console', 'agency', id, 'reconcile', period, tolerance], queryFn: () => capi<{ rows: Check[] }>(`/api/console/agencies/${id}/usage/reconcile?month=${period}&tolerance=${tolerance}`), retry: false }); const vendor = (meter: string, n: number | null) => { if (n !== null) void save(`/api/console/agencies/${id}/usage/vendor`, 'PUT', { meter, period, n }, 'Vendor count saved'); };
  return <Modal open title={`Reconcile ${monthName(period)}`} footer={<Button onClick={onClose}>Close</Button>} onCancel={onClose} width={760} destroyOnHidden><Problem error={problem ?? q.error} />
    {q.data?.rows.some((r) => r.off) && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Differences: ${q.data.rows.filter((r) => r.off).map((r) => r.name).join(', ')}`} />}
    <Space className="ss-gap-bottom"><Typography.Text>Allowed difference from the vendor</Typography.Text><InputNumber min={0} max={100} suffix="%" value={tolerance} onChange={(v) => setTolerance(v ?? 0)} aria-label="Allowed difference from the vendor" /></Space>
    <DataTable<Check> rowKey="meter" size="small" loading={q.isLoading} pagination={false} opens={null} scroll={{ x: 'max-content' }} dataSource={q.data?.rows ?? []} columns={[{ title: 'Meter', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Meter count', align: 'right', render: (_, r) => amountOf(r.meter, r.metered) }, { title: 'Recounted', align: 'right', render: (_, r) => amountOf(r.meter, r.recounted) }, { title: 'Vendor’s count', align: 'right', render: (_, r) => (!VENDOR.includes(r.meter) ? '' : manage ? <InputNumber size="small" min={0} defaultValue={r.vendor ?? undefined} aria-label={`Vendor’s count, ${r.name}`} onBlur={(e) => { const v = e.target.value.replace(/,/g, ''); if (v !== '' && Number(v) !== r.vendor) vendor(r.meter, Number(v)); }} /> : formatNumber(r.vendor)) }, { title: 'Result', render: (_, r) => <Tag tone={r.off ? 'bad' : 'good'}>{r.off ? 'Different' : 'Matches'}</Tag> }]} />
  </Modal>;
}
