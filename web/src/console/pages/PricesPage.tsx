// The price book and the sponsors. It starts empty, and an old price is kept beside the one that replaced it. Precedent: Stripe prices.
import { Button, Checkbox, Col, Form, Input, InputNumber, Modal, Row, Select, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { money } from './AgencyUsage';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Price { id: string; item: string; unit: string; seat_type: string | null; seat_name: string | null; amount: number; state: string | null; from_on: string; to_on: string | null; note: string | null; made_by_name: string; made_at: string }
interface Sponsor { id: string; name: string; counsel_reference: string | null; counsel_by_name: string | null; counsel_at: string | null; agencies: number }
interface Data { prices: Price[]; sponsors: Sponsor[]; units: Array<{ value: string; label: string }>; seat_types: Array<{ value: string; label: string }>; today: string }
const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const clean = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : x]));
export function PricesPage() {
  const query = useConsole<Data>(['prices'], '/api/console/prices'); const may = useOperator().data?.keys.includes('entitlements.edit') ?? false; const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'prices'; const [price, setPrice] = useState<Price | 'new' | null>(null); const [sponsor, setSponsor] = useState<Sponsor | 'new' | null>(null); const [old, setOld] = useState(false);
  return (
    <Page>
      <PageHead title="Price book" actions={may ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => (tab === 'prices' ? setPrice('new') : setSponsor('new'))}>{tab === 'prices' ? 'New price' : 'New sponsor'}</Button> : undefined} />
      <QueryState query={query}>{(d) => <>
        <Tabs activeKey={tab} onChange={(t) => setParams(t === 'prices' ? {} : { tab: t }, { replace: true })} items={[
          { key: 'prices', label: 'Prices', children: <><Checkbox className="ss-gap-bottom" checked={old} onChange={(e) => setOld(e.target.checked)}>Show earlier prices</Checkbox><DataTable<Price> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No prices' }} dataSource={d.prices.filter((p) => old || !p.to_on || p.to_on >= d.today)} opens={may ? { run: setPrice } : null} columns={[{ title: 'Item', render: (_, p) => <strong>{p.item}</strong> }, { title: 'Unit', render: (_, p) => `${d.units.find((u) => u.value === p.unit)?.label ?? p.unit}${p.seat_name ? `, ${p.seat_name}` : ''}` }, { title: 'Amount', align: 'right', render: (_, p) => money(p.amount) }, { title: 'State', render: (_, p) => p.state ?? 'All' }, { title: 'Starts', render: (_, p) => formatDate(p.from_on) }, { title: 'Ends', render: (_, p) => formatDate(p.to_on) }, { title: 'Entered by', dataIndex: 'made_by_name' }]} /></> },
          { key: 'sponsors', label: 'Sponsors', children: <DataTable<Sponsor> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No sponsors' }} dataSource={d.sponsors} opens={may ? { run: setSponsor } : null} columns={[{ title: 'Sponsor', render: (_, s) => <strong>{s.name}</strong> }, { title: 'Counsel review', render: (_, s) => (s.counsel_reference ? `${s.counsel_reference}, ${s.counsel_by_name}, ${formatDateTime(s.counsel_at)}` : <Tag tone="warn">Not on file</Tag>) }, { title: 'Agencies', align: 'right', render: (_, s) => formatNumber(s.agencies) }]} /> },
        ]} />
        {price && <PriceDialog d={d} from={price === 'new' ? null : price} onClose={() => setPrice(null)} />}{sponsor && <SponsorDialog value={sponsor === 'new' ? null : sponsor} onClose={() => setSponsor(null)} />}
      </>}</QueryState>
    </Page>
  );
}
function PriceDialog({ d, from, onClose }: { d: Data; from: Price | null; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const unit = Form.useWatch('unit', form) as string | undefined;
  return <Modal open title={from ? `Change the price of ${from.item}` : 'New price'} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={from ? { item: from.item, unit: from.unit, seat_type: from.seat_type ?? undefined, state: from.state ?? undefined } : { unit: 'agency' }} onFinish={(v) => void save('/api/console/prices', 'POST', clean(from ? { item: from.item, unit: from.unit, seat_type: from.seat_type, state: from.state, ...v } : v), 'Price saved').then((r) => { if (r) onClose(); })}>
      <Form.Item name="item" label="Item" rules={need('Item')}><Input maxLength={200} disabled={Boolean(from)} /></Form.Item><Row gutter={16}><Col span={12}><Form.Item name="unit" label="Unit" rules={need('Unit')}><Select options={d.units} disabled={Boolean(from)} /></Form.Item></Col>{unit === 'seat' && <Col span={12}><Form.Item name="seat_type" label="Seat type"><Select allowClear options={d.seat_types} disabled={Boolean(from)} /></Form.Item></Col>}</Row>
      <Row gutter={16}><Col span={12}><Form.Item name="amount" label="Amount" rules={need('Amount')}><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item></Col><Col span={12}><Form.Item name="state" label="State"><Input maxLength={2} placeholder="All" disabled={Boolean(from)} /></Form.Item></Col></Row><Form.Item name="from_on" label="Starts" rules={need('Starts')}><DayInput /></Form.Item><Form.Item name="note" label="Note"><Input maxLength={500} /></Form.Item>
    </Form></Modal>;
}
function SponsorDialog({ value, onClose }: { value: Sponsor | null; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title={value?.name ?? 'New sponsor'} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" initialValues={{ name: value?.name, counsel_reference: value?.counsel_reference }} onFinish={(v) => void save('/api/console/sponsors', 'POST', { id: value?.id ?? null, ...clean(v) }, 'Sponsor saved').then((r) => { if (r) onClose(); })}><Form.Item name="name" label="Name" rules={need('Name')}><Input maxLength={200} /></Form.Item><Form.Item name="counsel_reference" label="Reference of counsel’s review"><Input maxLength={200} /></Form.Item></Form></Modal>;
}
