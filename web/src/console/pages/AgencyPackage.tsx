// What one agency holds: its package, a change that is planned, and single modules added or ended for it alone.
// Precedents: Salesforce company licenses; Stripe subscription schedules (what changes, from when, shown before it is confirmed).
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, Form, Input, Modal, Radio, Row, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { agencyToday, formatDate, formatNumber } from '../../lib/format';
import { Section, Status as Tag } from '../../ui/Page';
import { DataTable } from '../../platform/DataTable';
import { capi, useOptions, type Module } from '../api';
import { Problem } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { toneOf } from '../../ui/tone';

interface Grant { on: boolean; from?: string | null; to?: string | null; orderRef?: string | null; source?: string; reason?: string | null; closed?: string | null }
export interface Entitlements { packageKey?: string | null; packageVersion?: string | null; modules: Record<string, Grant>; next?: { from: string; packageKey?: string | null; packageVersion?: string | null; modules: Record<string, Grant> } | null }
interface Ending { module: string; name: string; stays: string; stops: string; open: Array<{ label: string; n: number; duty: boolean }> }
type Row_ = Module & { grant?: Grant };
/** `sold`: the package has it, and this agency never got it, because the module is newer than the agency. */
const stateOf = (r: Row_, held: Entitlements | null, sold: boolean): [string, string | undefined] => (r.neverGated ? ['Always included', undefined] : r.grant?.on && r.grant.from && r.grant.from > agencyToday() ? [`Starts ${formatDate(r.grant.from)}`, 'gold'] : !held || r.grant?.on ? ['Included', 'green'] : r.grant?.to ? [r.grant.closed || !r.finishable ? 'Ended, readable' : 'Ended, finishing open work', 'gold'] : sold ? ['In the package, not added', 'gold'] : ['Not included', undefined]);

export function PackageTab({ id, held, manage }: { id: string; held: Entitlements | null; manage: boolean }) {
  const options = useOptions().data; const { save, busy, problem, clear } = useSave(); const [open, setOpen] = useState(false); const [one, setOne] = useState<Row_ | null>(null); const pack = options?.packages.find((p) => p.key === held?.packageKey); const next = held?.next; const nextPack = options?.packages.find((p) => p.key === next?.packageKey);
  const rows = (options?.modules ?? []).filter((m) => m.scope === 'tenant').map((m) => ({ ...m, grant: held?.modules[m.key] }));
  return (
    <>
      {!open && !one && <Problem error={problem} />}
      {next && <Alert type="info" showIcon className="ss-gap-bottom" title={`${nextPack?.name ?? next.packageKey} from ${formatDate(next.from)}`} action={manage && <Button size="small" loading={busy} onClick={() => void save(`/api/console/agencies/${id}/package/scheduled`, 'DELETE', undefined, 'Change canceled')}>Cancel change</Button>} />}
      <Section title={pack ? `${pack.name}, version ${held?.packageVersion ?? ''}` : 'No package assigned'} extra={manage && <Button size="small" onClick={() => { clear(); setOpen(true); }}>Change package</Button>}><p><Typography.Text type="secondary">{pack && String(pack.version) !== held?.packageVersion ? `Version ${pack.version} is available` : held ? 'Current version' : 'All modules are available'}</Typography.Text></p></Section>
      <DataTable<Row_> rowKey="key" size="small" pagination={false} opens={manage && held ? { run: (r) => { clear(); setOne(r); }, when: (r) => !r.neverGated } : null} dataSource={rows} scroll={{ x: 'max-content' }} columns={[
        { title: 'Module', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Status', render: (_, r) => { const [t, c] = stateOf(r, held, Boolean(pack?.modules.includes(r.key))); return <Tag tone={toneOf(c)}>{t}</Tag>; } }, { title: 'Starts', render: (_, r) => formatDate(r.grant?.on ? r.grant.from : null) }, { title: 'Ends', render: (_, r) => formatDate(r.grant?.to) }, { title: 'Source', render: (_, r) => (r.grant?.source === 'manual' ? 'Added for this agency' : r.grant?.on ? 'Package' : '') }, { title: 'Order or reason', render: (_, r) => r.grant?.orderRef ?? r.grant?.reason ?? '' },
      ]} />
      {open && <ChangePackage id={id} held={held} onClose={() => setOpen(false)} />}{one && <ModuleDialog id={id} row={one} onClose={() => setOne(null)} />}
    </>
  );
}
function ChangePackage({ id, held, onClose }: { id: string; held: Entitlements | null; onClose: () => void }) {
  const options = useOptions().data; const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const key = Form.useWatch('packageKey', form) as string | undefined; const from = Form.useWatch('from', form) as string | undefined;
  const preview = useQuery({ queryKey: ['console', 'agency', id, 'preview', key, from], queryFn: () => capi<{ from: string; last_day: string; gained: string[]; lost: Ending[] }>(`/api/console/agencies/${id}/package/preview?package=${encodeURIComponent(key!)}${from ? `&from=${from}` : ''}`), enabled: Boolean(key), retry: false });
  const submit = async (v: Record<string, unknown>) => { if (await save(`/api/console/agencies/${id}/package`, 'POST', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || null])), from ? 'Package change saved' : 'Package changed')) onClose(); };
  return (
    <Modal open title="Change package" okText="Change" width={720} confirmLoading={busy} okButtonProps={{ disabled: preview.isFetching, danger: Boolean(preview.data?.lost.length) }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Problem error={problem ?? preview.error} />
      <Form form={form} layout="vertical" initialValues={{ packageKey: held?.packageKey ?? undefined }} onFinish={(v) => void submit(v)}>
        <Form.Item name="packageKey" label="Package" rules={[{ required: true, message: 'Package is required.' }]}><Select options={options?.packages.filter((p) => p.active).map((p) => ({ value: p.key, label: `${p.name}, version ${p.version}` }))} /></Form.Item>
        <Row gutter={16}><Col xs={24} sm={12}><Form.Item name="from" label="Starts"><DayInput /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="to" label="Ends"><DayInput /></Form.Item></Col></Row>
        <Form.Item name="orderRef" label="Order reference"><Input maxLength={200} /></Form.Item><Form.Item name="reason" label="Reason" rules={held || preview.data?.lost.length ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input maxLength={1000} /></Form.Item>
      </Form>
      {preview.data && <Typography.Paragraph>New package starts <strong>{formatDate(preview.data.from)}</strong>{preview.data.lost.length > 0 && <>. Last day of the modules below: <strong>{formatDate(preview.data.last_day)}</strong></>}</Typography.Paragraph>}
      {preview.data && preview.data.gained.length > 0 && <Typography.Paragraph>Added: {preview.data.gained.join(', ')}</Typography.Paragraph>}
      {preview.data && preview.data.lost.length > 0 && <DataTable<Ending> rowKey="module" size="small" pagination={false} opens={null} dataSource={preview.data.lost} columns={[{ title: 'Ends', render: (_, l) => <><strong>{l.name}</strong><div><Typography.Text type="secondary">{l.stays} {l.stops}</Typography.Text></div></> }, { title: 'Open work', render: (_, l) => (l.open.length ? l.open.map((o) => <div key={o.label}>{o.label[0]!.toUpperCase() + o.label.slice(1)}: {formatNumber(o.n)}{o.duty && <> <Tag tone="none">Must be finished</Tag></>}</div>) : 'None') }]} />}
    </Modal>
  );
}
function ModuleDialog({ id, row, onClose }: { id: string; row: Row_; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const on = Form.useWatch('on', form) as boolean | undefined; const to = Form.useWatch('to', form) as string | undefined; const ends = on === false || Boolean(to);
  const submit = async (v: Record<string, unknown>) => { if (await save(`/api/console/agencies/${id}/modules/${row.key}`, 'POST', { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || null])), on: v.on }, 'Module changed')) onClose(); };
  return (
    <Modal open title={row.name} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Problem error={problem} /><Typography.Paragraph type="secondary">{row.description}</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={{ on: !row.grant?.on, to: undefined }} onFinish={(v) => void submit(v)}>
        <Form.Item name="on"><Radio.Group options={[{ value: true, label: 'Included' }, { value: false, label: 'Ends today' }]} /></Form.Item>
        {on && <Space wrap><Form.Item name="from" label="Starts"><DayInput /></Form.Item><Form.Item name="to" label="Ends"><DayInput /></Form.Item></Space>}
        <Form.Item name="orderRef" label="Order reference"><Input maxLength={200} /></Form.Item><Form.Item name="reason" label="Reason" required={ends} dependencies={['orderRef']} rules={ends ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : [({ getFieldValue }) => ({ validator: (_, v) => (String(v ?? '').trim() || String(getFieldValue('orderRef') ?? '').trim() ? Promise.resolve() : Promise.reject(new Error('Order reference or reason is required.'))) })]}><Input maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}
