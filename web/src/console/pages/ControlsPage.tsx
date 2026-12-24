// What is switched off right now and why, feature flags, what agencies ask for and do not hold, and their requests about packages.
// Precedents: LaunchDarkly (flags with owner, targeting, removal date), PagerDuty (what is off, since when, by whom).
import { Alert, Button, Drawer, Form, Input, InputNumber, Modal, Select, Space, Switch, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator, useOptions, type ConsoleOption } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import type { Tenant } from './AgenciesPage';
import { AiVersions } from './AiVersions';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Off { id: string; key: string; feature: string | null; plan_id: string | null; program: string | null; cell: string | null; agency_id: string | null; agency: string | null; reason: string; on_at: string; on_by_name: string; off_at: string | null; off_by_name: string | null; off_reason: string | null; /** Turned off by the agency itself, which alone turns it on again. */ own: boolean }
interface Flag { key: string; name: string; description: string | null; type: string; owner_name: string; on_for_all: boolean; percent: number; remove_by: string | null; late: boolean; archived_at: string | null; rules: Array<{ scope: string; value: string; is_on: boolean }> }
interface Controls { switches: Array<{ key: string; name: string }>; features: ConsoleOption[]; cells: Array<{ id: string; agency_id: string; plan_id: string; program: string; name: string }>; history: Off[]; flags: Flag[]; types: ConsoleOption[]; scopes: ConsoleOption[]; denied: Array<{ key: string; agency: string; agency_id: string; role: string; n: number; last: string }> }
interface Ask { id: string; agency: string; text: string; asked_by_name: string; asked_at: string; done_at: string | null; done_by_name: string | null; answer: string | null }
export function ControlsPage() {
  const query = useConsole<Controls>(['controls'], '/api/console/controls'); const me = useOperator().data; const asks = useConsole<{ requests: Ask[] }>(['package-requests'], '/api/console/package-requests', { enabled: Boolean(me?.keys.includes('entitlements.edit')), retry: false }); const may = me?.keys.includes('flags.change') ?? false; const [params, setParams] = useSearchParams(); const open = asks.data?.requests.filter((r) => !r.done_at).length ?? 0;
  return (
    <Page><PageHead title="Controls" />
      <QueryState query={query}>{(c) => <Tabs activeKey={params.get('tab') ?? 'switches'} onChange={(tab) => setParams(tab === 'switches' ? {} : { tab }, { replace: true })} destroyOnHidden items={[
        { key: 'switches', label: 'Off switches', children: <Switches c={c} may={may} /> }, { key: 'ai', label: 'AI versions', children: <AiVersions /> }, { key: 'packages', label: 'Packages', children: <Holdings kind="packages" /> }, { key: 'gates', label: 'Sending gates', children: <Holdings kind="gates" /> }, ...(me?.scopeAgencyId ? [] : [{ key: 'flags', label: 'Flags', children: <Flags c={c} may={may} /> }]), { key: 'asked', label: 'Requested, not in package', children: <Denied c={c} /> }, ...(asks.data ? [{ key: 'requests', label: open ? `Package requests (${open})` : 'Package requests', children: <Requests rows={asks.data.requests} /> }] : []),
      ]} />}</QueryState>
    </Page>
  );
}
interface Held { key: string; agency: string; agencyId: string; name: string; on: boolean; from: string | null; to: string | null; order: string | null }
interface GateRow { key: string; agency: string; agencyId: string; name: string; open: boolean; evidence: string | null; needs: string | null }
function Holdings({ kind }: { kind: 'packages' | 'gates' }) {
  const query = useConsole<{ packages: Held[]; gates: GateRow[] }>(['controls', 'holdings'], '/api/console/controls/holdings');
  const page = { pageSize: 50, hideOnSinglePage: true };
  return (
    <QueryState query={query}>{(d) => (kind === 'packages'
      ? <DataTable<Held> cards={['Module', 'Agency']} rowKey="key" pagination={page} opens={{ to: (r) => `/console/agencies/${r.agencyId}?tab=package` }} dataSource={d.packages} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No packages' }} columns={[
          { title: 'Agency', render: (_, r) => <strong>{r.agency}</strong> }, { title: 'Module', dataIndex: 'name' }, { title: 'State', render: (_, r) => <Tag tone={r.on ? 'good' : 'none'}>{r.on ? 'Held' : 'Off'}</Tag> },
          { title: 'From', render: (_, r) => (r.from ? formatDate(r.from) : '') }, { title: 'To', render: (_, r) => (r.to ? formatDate(r.to) : '') }, { title: 'Order reference', render: (_, r) => r.order ?? '' }]} />
      : <DataTable<GateRow> cards={['Gate', 'Agency']} rowKey="key" pagination={page} opens={{ to: (r) => `/console/agencies/${r.agencyId}?tab=sending` }} dataSource={d.gates} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No gates' }} columns={[
          { title: 'Agency', render: (_, r) => <strong>{r.agency}</strong> }, { title: 'Gate', dataIndex: 'name' }, { title: 'State', render: (_, r) => <Tag tone={r.open ? 'good' : 'warn'}>{r.open ? 'Open' : 'Closed'}</Tag> },
          { title: 'On record', render: (_, r) => r.evidence ?? '' }, { title: 'Still needed', render: (_, r) => r.needs ?? '' }]} />)}</QueryState>
  );
}
function Switches({ c, may }: { c: Controls; may: boolean }) {
  const { save, busy, problem, clear } = useSave(); const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? []; const [form] = Form.useForm(); const [open, setOpen] = useState<Off | 'new' | null>(null); const on = c.history.filter((h) => !h.off_at);
  const name = (h: Pick<Off, 'key' | 'feature'>) => c.features.find((f) => f.value === h.feature)?.label ?? c.switches.find((s) => s.key === h.key)?.name ?? h.key;
  const place = (h: Off) => (h.agency ? `${h.agency}${h.cell ? `, ${h.cell}` : ''}` : 'All agencies'); const what = Form.useWatch('key', form) as string | undefined; const agency = Form.useWatch('agencyId', form) as string | undefined; const cells = c.cells.filter((x) => x.agency_id === agency);
  const submit = async (v: { key?: string; feature?: string; agencyId?: string; cell?: string; reason: string }) => {
    const back = open !== 'new' && open; const cell = c.cells.find((x) => x.id === v.cell);
    const body = back ? { key: back.key, agencyId: back.agency_id, feature: back.feature, cell: back.plan_id ? { plan_id: back.plan_id, program: back.program } : null, on: false, reason: v.reason } : { key: v.key, agencyId: v.agencyId === 'all' ? null : v.agencyId, feature: v.feature && v.feature !== 'all' ? v.feature : null, cell: cell ? { plan_id: cell.plan_id, program: cell.program } : null, on: true, reason: v.reason };
    if (await save('/api/console/switches', 'POST', body, back ? `${name(back)} back on` : 'Turned off')) setOpen(null);
  };
  return (
    <>
      {may && <Button danger className="ss-gap-bottom" onClick={() => { clear(); setOpen('new'); }}>Turn off a feature</Button>}
      <DataTable<Off> rowKey="id" pagination={false} opens={null} dataSource={on} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing is turned off' }} columns={[{ title: 'Turned off now', render: (_, h) => <strong>{name(h)}</strong> }, { title: 'For', render: (_, h) => (h.agency ? place(h) : <Tag tone="bad">All agencies</Tag>) }, { title: 'Reason', dataIndex: 'reason' }, { title: 'Since', render: (_, h) => formatDateTime(h.on_at) }, { title: 'By', dataIndex: 'on_by_name' }, ...(may ? [{ title: '', key: 'do', render: (_: unknown, h: Off) => !h.own && <Button size="small" onClick={() => { clear(); setOpen(h); }}>Turn back on</Button> }] : [])]} />
      {c.history.length > on.length && <DataTable<Off> className="ss-gap-top" rowKey="id" size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={null} dataSource={c.history.filter((h) => h.off_at)} scroll={{ x: 'max-content' }} columns={[{ title: 'Earlier', render: (_, h) => name(h) }, { title: 'For', render: (_, h) => place(h) }, { title: 'Off', render: (_, h) => `${formatDateTime(h.on_at)}, ${h.on_by_name}` }, { title: 'Reason', dataIndex: 'reason' }, { title: 'Turned back on', render: (_, h) => `${formatDateTime(h.off_at)}, ${h.off_by_name}` }]} />}
      <Modal open={Boolean(open)} title={open === 'new' ? 'Turn off a feature' : open ? `Turn ${name(open).toLowerCase().replace(/\bai\b/g, 'AI')} back on` : ''} okText={open === 'new' ? 'Turn off' : 'Turn on'} okButtonProps={{ danger: open === 'new' }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(null)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" preserve={false} onFinish={(v) => void submit(v)}>
        {open === 'new' && <><Form.Item name="key" label="What" rules={[{ required: true, message: 'Choose what to turn off.' }]}><Select options={c.switches.map((s) => ({ value: s.key, label: s.name }))} /></Form.Item>{what === 'ai' && <Form.Item name="feature" label="AI feature" initialValue="all"><Select options={[{ value: 'all', label: 'All AI features' }, ...c.features]} /></Form.Item>}<Form.Item name="agencyId" label="For" rules={[{ required: true, message: 'Choose an agency or all agencies.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={[{ value: 'all', label: 'All agencies' }, ...agencies.map((a) => ({ value: a.id, label: a.name }))]} onChange={() => form.setFieldValue('cell', undefined)} /></Form.Item>{what === 'ai' && cells.length > 0 && <Form.Item name="cell" label="Health plan and program"><Select allowClear placeholder="All health plans and programs" options={cells.map((x) => ({ value: x.id, label: x.name }))} /></Form.Item>}</>}
        <Form.Item name="reason" label={open === 'new' ? 'Reason, shown to staff' : 'Reason'} rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={500} /></Form.Item></Form></Modal>
    </>
  );
}
function Flags({ c, may }: { c: Controls; may: boolean }) {
  const [open, setOpen] = useState<Flag | 'new' | null>(null); const late = c.flags.filter((f) => f.late).length; const type = (t: string) => c.types.find((x) => x.value === t)?.label ?? t;
  return (
    <>
      {may && <Button type="primary" icon={<Icon name="plus" />} className="ss-gap-bottom" onClick={() => setOpen('new')}>New flag</Button>}{late > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${late} ${late === 1 ? 'flag is' : 'flags are'} past the removal date`} />}
      <DataTable<Flag> rowKey="key" dataSource={c.flags} opens={{ run: setOpen }} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No flags' }} columns={[{ title: 'Flag', render: (_, f) => <strong>{f.name}</strong> }, { title: 'Key', dataIndex: 'key' }, { title: 'Type', render: (_, f) => type(f.type) }, { title: 'On for', render: (_, f) => (f.archived_at ? <Tag tone="none">Archived</Tag> : f.on_for_all ? <Tag tone="good">Everyone</Tag> : [f.percent ? `${f.percent}% of agencies` : null, f.rules.filter((r) => r.is_on).length ? `${f.rules.filter((r) => r.is_on).length} chosen` : null].filter(Boolean).join(', ') || <Tag tone="none">Off</Tag>) }, { title: 'Owner', dataIndex: 'owner_name' }, { title: 'Remove by', render: (_, f) => <>{formatDate(f.remove_by)}{f.late && <> <Tag tone="bad">Past</Tag></>}</> }]} />
      {open && <FlagDrawer key={open === 'new' ? 'new' : open.key} flag={open === 'new' ? null : open} c={c} may={may} onClose={() => setOpen(null)} />}
    </>
  );
}
function FlagDrawer({ flag, c, may, onClose }: { flag: Flag | null; c: Controls; may: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const operators = useOptions().data?.operators ?? []; const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? []; const type = Form.useWatch('type', form) as string | undefined;
  const submit = async (v: Record<string, unknown>) => { if (await save(flag ? `/api/console/flags/${flag.key}` : '/api/console/flags', flag ? 'PUT' : 'POST', { ...v, description: v.description || null, remove_by: v.remove_by || null, percent: v.percent ?? 0, rules: v.rules ?? [] }, 'Flag saved')) onClose(); };
  return (
    <Drawer open size={640} title={flag?.name ?? 'New flag'} onClose={onClose} extra={may && !flag?.archived_at && <Space>{flag && <Button loading={busy} onClick={async () => { if (await save(`/api/console/flags/${flag.key}`, 'DELETE', undefined, 'Flag archived')) onClose(); }}>Archive</Button>}<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" disabled={!may || Boolean(flag?.archived_at)} initialValues={flag ?? { type: 'release', on_for_all: false, percent: 0, rules: [] }} onFinish={(v) => void submit(v)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>{!flag && <Form.Item name="key" label="Key" rules={[{ required: true, message: 'Key is required.' }]}><Input maxLength={61} /></Form.Item>}
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={1000} /></Form.Item><Form.Item name="type" label="Type"><Select options={c.types} /></Form.Item><Form.Item name="owner_name" label="Owner" rules={[{ required: true, message: 'Owner is required.' }]}><Select showSearch options={operators.map((o) => ({ value: o.name, label: o.name }))} /></Form.Item>
        <Form.Item name="remove_by" label="Remove by" rules={type === 'release' ? [{ required: true, message: 'A release flag needs a removal date.' }] : []}><DayInput /></Form.Item><Form.Item name="on_for_all" label="On for everyone" valuePropName="checked"><Switch /></Form.Item><Form.Item name="percent" label="Share of agencies"><InputNumber min={0} max={100} suffix="%" /></Form.Item>
        <Form.List name="rules">{(fields, { add, remove }) => <Form.Item label="Chosen agencies, roles or people">{fields.map((f) => <Space key={f.key} align="baseline" wrap><Form.Item name={[f.name, 'scope']} noStyle rules={[{ required: true }]}><Select aria-label="Kind" className="pc-filter" options={c.scopes} /></Form.Item><Form.Item noStyle shouldUpdate>{({ getFieldValue }) => <Form.Item name={[f.name, 'value']} noStyle rules={[{ required: true, message: 'Choose one.' }]}>{getFieldValue(['rules', f.name, 'scope']) === 'agency' ? <Select aria-label="Agency" className="pc-filter" showSearch={{ optionFilterProp: 'label' }} options={agencies.map((a) => ({ value: a.id, label: a.name }))} /> : <Input aria-label="Value" />}</Form.Item>}</Form.Item><Form.Item name={[f.name, 'is_on']} noStyle valuePropName="checked"><Switch aria-label="On" /></Form.Item><Button type="text" onClick={() => remove(f.name)}>Remove</Button></Space>)}<div><Button size="small" onClick={() => add({ scope: 'agency', is_on: true })}>Add</Button></div></Form.Item>}</Form.List>
      </Form>
    </Drawer>
  );
}
function Denied({ c }: { c: Controls }) { const modules = useOptions().data?.modules ?? []; return <DataTable<Controls['denied'][number]> rowKey={(d) => `${d.key}|${d.agency_id}|${d.role}`} dataSource={c.denied} opens={{ to: (d) => `/console/agencies/${d.agency_id}?tab=package` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing in the last 30 days' }} columns={[{ title: 'Module', render: (_, d) => <strong>{modules.find((m) => m.key === d.key)?.name ?? d.key}</strong> }, { title: 'Agency', dataIndex: 'agency' }, { title: 'Role', render: (_, d) => d.role.replace(/_/g, ' ') }, { title: 'Times', align: 'right', render: (_, d) => formatNumber(d.n) }, { title: 'Last', render: (_, d) => formatDate(d.last) }]} />; }
function Requests({ rows }: { rows: Ask[] }) {
  const { save, busy, problem, clear } = useSave(); const [open, setOpen] = useState<Ask | null>(null); const [form] = Form.useForm();
  return <><DataTable<Ask> rowKey="id" dataSource={rows} opens={{ run: (r) => { clear(); setOpen(r); } }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No requests' }} columns={[{ title: 'Agency', render: (_, r) => <strong>{r.agency}</strong> }, { title: 'Request', dataIndex: 'text' }, { title: 'Asked', render: (_, r) => `${r.asked_by_name}, ${formatDateTime(r.asked_at)}` }, { title: 'Answer', render: (_, r) => r.answer ?? <Tag tone="warn">Open</Tag> }]} />
    <Modal open={Boolean(open)} title={open?.agency} okText="Send answer" footer={open?.done_at ? null : undefined} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(null)} destroyOnHidden><Problem error={problem} /><p>{open?.text}</p>{open?.done_at ? <p>{open.answer}</p> : <Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/package-requests/${open!.id}/done`, 'POST', v, 'Answer sent')) setOpen(null); }}><Form.Item name="answer" label="Answer" rules={[{ required: true, whitespace: true, message: 'Answer is required.' }]}><Input.TextArea maxLength={2000} /></Form.Item></Form>}</Modal></>;
}
