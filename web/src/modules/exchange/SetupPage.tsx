// Setup of health plan files: one plan setup per plan, the agency's rules, the connections and the state layout.
// Precedent: the payer enrollment list of the leading clearinghouses: a table of plans with what is confirmed, each opening its own page.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select, Switch } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { Choose, searchBox } from '../../ui/Choose';
import { Fold, Folds, Notice, Nothing, Page, Section, Status } from '../../ui/Page';
import { useLeave, useUnsavedView } from '../../platform/Views';
import { States } from '../billing/PaymentsFrame';
import { useSize } from '../../ui/size';
import { ExchangeFrame } from './Frame';
import '../../styles/intake.css';
import '../../styles/exchange.css';
import { count, errorText, FormDialog, FormError, Loaded, NoAccess, required } from '../billing/shared';
import { useExchangeRefresh, useOptions, useSchemas, useSettings } from './data';
import { nameOf, paths, ProfileTag } from './shared';
import type { ConnectionOption, FileKind, Options, ProfileOption, SchemaColumn, Settings } from './types';

const TABS = ['plans', 'rules', 'connections', 'layout'];
/** The view File setup of Health plan files. */
export function FileSetup() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const options = useOptions(); const o = options.data; const newFor = params.get('newFor'); const [adding, setAdding] = useState<'setup' | 'connection' | null>(newFor ? 'setup' : null); const navigate = useNavigate(); const refresh = useExchangeRefresh(); const wide = useSize() !== 'phone'; const leave = useLeave();
  if (!can('exchange_file.view')) return <Page><NoAccess what="see health plan files" /></Page>;
  const tab = TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : 'plans'; const close = () => { setAdding(null); if (newFor) setParams((now) => { const next = new URLSearchParams(now); next.delete('newFor'); return next; }, { replace: true }); };
  const parts = [{ value: 'plans', label: 'Plans' }, { value: 'rules', label: 'Rules' }, ...(o?.can.seeConnections ? [{ value: 'connections', label: 'Connections' }] : []), { value: 'layout', label: 'State layout' }];
  const shown = <Loaded query={options} rows={6} title="Could not load the setup">{(d) => <>{tab === 'plans' && <Plans options={d} />}{tab === 'rules' && <Rules options={d} />}{tab === 'connections' && d.can.seeConnections && <Connections options={d} />}{tab === 'layout' && <StateLayout />}</>}</Loaded>;
  return (
    <ExchangeFrame bare={wide || tab === 'rules'} actions={tab === 'plans' && o?.can.createSetup ? <Button type="primary" onClick={() => setAdding('setup')}>Add plan setup</Button> : tab === 'connections' && can('exchange_connection.create') ? <Button type="primary" onClick={() => setAdding('connection')}>Add connection</Button> : undefined}>
      {wide ? <div className="ri-layout"><nav className="ri-views" aria-label="File setup">{parts.map((x) => <button key={x.value} type="button" className={x.value === tab ? 'ri-view is-on' : 'ri-view'} aria-current={x.value === tab ? 'page' : undefined} onClick={() => leave(() => setParams((now) => { const next = new URLSearchParams(now); if (x.value === 'plans') next.delete('tab'); else next.set('tab', x.value); return next; }))}>{x.label}</button>)}</nav><section className={tab === 'rules' ? 'exch-parts' : 'ri-main'} aria-label={parts.find((x) => x.value === tab)?.label}>{shown}</section></div>
        : <><States value={tab} options={parts} />{shown}</>}
      {o && adding === 'setup' && <AddSetup options={o} payer={newFor} onClose={close} />}
      {adding === 'connection' && <RecordForm object="exchange_connection" open defaults={{ route: 'sftp', usage: 'T' }} title="Add connection" onClose={close} onSaved={(r: { id: string }) => { refresh(); void navigate(paths.connection(r.id)); }} />}
    </ExchangeFrame>
  );
}

function Plans({ options }: { options: Options }) {
  const dated = options.profiles.some((p) => p.confirmed_on); const plan = (id: string | null) => options.payers.find((p) => p.id === id)?.name;
  return <DataTable<ProfileOption> className="pg-rows" rowKey="id" dataSource={options.profiles} opens={{ to: (p) => paths.plan(p.id) }} pagination={false} scroll={{ x: 'max-content' }} cards={['Status', 'Files', 'Confirmed on']} locale={{ emptyText: <Nothing sign="file" title="No plan setups" /> }} columns={[
    { title: 'Setup', key: 'n', render: (_, p) => <><b>{p.name}</b><span className="bl-under">{plan(p.payer_id) ?? 'For all plans'}</span></> }, { title: 'Status', key: 's', render: (_, p) => <ProfileTag status={p.status} /> },
    { title: 'Files', key: 'f', render: (_, p) => <span title={p.enabled.map((k) => nameOf(options, k)).join(', ')}>{count(p.enabled.length, 'file type')}</span> }, ...(dated ? [{ title: 'Confirmed on', key: 'c', render: (_: unknown, p: ProfileOption) => formatDate(p.confirmed_on) }] : []),
  ]} />;
}

function AddSetup({ options, payer, onClose }: { options: Options; payer: string | null; onClose: () => void }) {
  const navigate = useNavigate(); const refresh = useExchangeRefresh(); const free = options.payers.filter((p) => !options.profiles.some((x) => x.payer_id === p.id)); const copies = options.profiles.filter((p) => !p.is_reference); const only = free.length === 1 ? free[0]!.id : undefined;
  return (
    <FormDialog<{ payerId?: string; from: string; copy?: string; name?: string }> title="Add plan setup" ok="Add" initial={{ payerId: free.some((p) => p.id === payer) ? payer! : only, from: 'statewide' }} onClose={onClose} onSave={async (v) => {
      const name = v.name?.trim() || `${options.payers.find((p) => p.id === v.payerId)?.name ?? 'Sample plan'} files`; const { profile } = await api<{ profile: { id: string } }>('/api/exchange/profiles', { json: { name, payerId: v.payerId ?? null, from: v.from === 'copy' ? { copy: v.copy } : v.from } }); refresh(); void navigate(paths.plan(profile.id));
    }}>
      {(form) => <>
        <Form.Item name="payerId" label="Health plan" rules={[required('Health plan')]}><Select placeholder="Select" showSearch={searchBox(free.length)} notFoundContent="All plans have a setup" options={free.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Form.Item name="from" label="Start from" rules={[required('Start from')]}><Choose options={[{ value: 'statewide', label: 'State layout' }, ...(copies.length ? [{ value: 'copy', label: 'Another setup' }] : []), { value: 'blank', label: 'Blank' }, ...(options.sampleOffered ? [{ value: 'sample', label: 'Sample plan' }] : [])]} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a, b) => a.from !== b.from}>{() => (form.getFieldValue('from') === 'copy' ? <Form.Item name="copy" label="Setup to copy" rules={[required('Setup to copy')]}><Select placeholder="Select" options={copies.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item> : null)}</Form.Item>
        <Form.Item name="name" label="Name"><Input maxLength={120} placeholder="Plan name and “files”" /></Form.Item>
      </>}
    </FormDialog>
  );
}

const clean = <T,>(o: Record<string, T> | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, x]) => x !== undefined && x !== null && (x as unknown) !== '')) as Record<string, T>;
const nulls = (o: Record<string, string | null | undefined> | undefined) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, v ?? null]));
/** The agency's own rules: who approves, who hears about files, how contacts are reported. Saved as a whole. */
function Rules({ options }: { options: Options }) {
  const query = useSettings();
  return <Loaded query={query} rows={8} title="Could not load the rules">{(d) => <RulesForm key={JSON.stringify(d.settings)} options={options} settings={d.settings} canEdit={d.canEdit} />}</Loaded>;
}
function RulesForm({ options, settings, canEdit }: { options: Options; settings: Settings; canEdit: boolean }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const refresh = useExchangeRefresh(); const schemas = useSchemas(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [touched, setTouched] = useState(false); useUnsavedView(touched);
  const plans = options.profiles.filter((p) => !p.is_reference && p.payer_id).map((p) => ({ id: p.payer_id!, name: options.payers.find((x) => x.id === p.payer_id)?.name ?? p.name })); const methods = (picklist('outreach_method')?.options ?? []).filter((m) => m.active !== false); const cs = options.programs.filter((p) => p.type === 'cs');
  const services = (schemas.data?.files.find((f) => f.id === 'CS_RTF')?.columns ?? []).filter((c) => c.format === 'ind1').map((c) => ({ value: c.id, label: c.label.split(': ').slice(1).join(': ') || c.label }));
  const save = async (v: Partial<Settings>) => {
    setBusy(true); setError(null);
    try { await api('/api/exchange/settings', { method: 'PUT', json: { ...v, taskAssigneeId: v.taskAssigneeId ?? null, backupId: v.backupId ?? null, ackDays: clean(v.ackDays), repeatReferralStatus: clean(v.repeatReferralStatus), csServiceByProgram: clean(v.csServiceByProgram), crosswalks: { outreachMethod: nulls(v.crosswalks?.outreachMethod), interactionMethod: nulls(v.crosswalks?.interactionMethod) } } }); message.success('Saved'); setTouched(false); refresh(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const number = (name: string, label: string, unit: string | undefined, min: number, max: number, extra?: string) => <Form.Item name={name} label={label} extra={extra} rules={[required(label)]}><InputNumber min={min} max={max} precision={0} suffix={unit} className="exch-number" /></Form.Item>;
  return (
    <Form form={form} className="pg-main" layout="vertical" requiredMark="optional" disabled={!canEdit} initialValues={settings} onValuesChange={() => setTouched(true)} onFinish={(v) => void save(v as Partial<Settings>)}>
      <Section title="Approval and tasks">
        <Form.Item name="requireSecondApprover" label="Require second approval" valuePropName="checked"><Switch /></Form.Item>
        <div className="bl-form-row"><Form.Item name="taskAssigneeId" label="Assign tasks to"><UserInput /></Form.Item><Form.Item name="backupId" label="Backup"><UserInput /></Form.Item></div>
        <div className="bl-form-row">{number('reminderDays', 'Reminder before a file is due', 'days', 1, 30)}{number('inboundGraceDays', 'Late file task after', 'business days', 0, 30)}</div>
        <div className="bl-form-row">{number('reviewScore', 'Minimum score for a possible match', 'of 100', 40, 100, 'Members with this score or more are offered as possible matches.')}{number('maxFileMb', 'Maximum file size', 'MB', 1, 50)}</div>
      </Section>
      {plans.length > 0 && <Section title="By health plan">{plans.map((p) => <div className="bl-form-row" key={p.id}>
        <Form.Item name={['ackDays', p.id]} label={`${p.name}: time to confirm a file`}><InputNumber min={1} max={60} precision={0} placeholder="Not confirmed" suffix="days" className="exch-number" /></Form.Item>
        <Form.Item name={['repeatReferralStatus', p.id]} label={`${p.name}: repeat an unchanged referral status`} valuePropName="checked"><Switch /></Form.Item></div>)}</Section>}
      <Section title="Contact methods in files">
        {methods.map((m) => <div className="bl-form-row" key={m.value}>
          <Form.Item name={['crosswalks', 'outreachMethod', m.value]} label={`${m.label}: outreach`}><Select allowClear placeholder="Not confirmed" options={[{ value: 'In-Person', label: 'In person' }, { value: 'Telephonic/electronic', label: 'Telephonic or electronic' }]} /></Form.Item>
          <Form.Item name={['crosswalks', 'interactionMethod', m.value]} label={`${m.label}: member contact`}><Select allowClear placeholder="Not counted" options={[{ value: 'in_person', label: 'In person' }, { value: 'remote', label: 'Telephonic or video' }]} /></Form.Item></div>)}
      </Section>
      {cs.length > 0 && <Section title="Community Supports services">{cs.map((p) => <Form.Item key={p.id} name={['csServiceByProgram', p.id]} label={p.name}><Select allowClear placeholder="Select" showSearch={searchBox(services.length)} options={services} /></Form.Item>)}</Section>}
      <FormError>{error}</FormError>
      {canEdit && <Button className="exch-save" type="primary" htmlType="submit" loading={busy}>Save</Button>}
    </Form>
  );
}

interface Way { transaction: string; route: string | null; connectionId: string | null; usage: 'T' | 'P' | null; certified: boolean; missing: string[] }
interface Partners { payers: Array<{ payerId: string; payer: string; transactions: Way[] }>; recent: Array<{ transaction: string; direction: string; route: string; file_name: string | null; ok: boolean; message: string | null; at: string }> }
function Connections({ options }: { options: Options }) {
  const { option } = useMeta(); const query = useQuery({ queryKey: ['edi', 'partners'], queryFn: () => api<Partners>('/api/edi/partners') }); const label = (list: string, v: string | null) => (v ? option(list, v)?.label ?? v : '');
  return <>
    <DataTable<ConnectionOption> className="pg-rows" rowKey="id" dataSource={options.connections} opens={{ to: (c) => paths.connection(c.id) }} pagination={false} scroll={{ x: 'max-content' }} cards={['Status', 'Method', 'Sending']} locale={{ emptyText: <Nothing sign="link" title="No connections" /> }} columns={[
      { title: 'Connection', key: 'n', render: (_, c) => <><b>{c.name}</b><span className="bl-under">{options.payers.find((p) => p.id === c.payer_id)?.name}</span></> }, { title: 'Method', key: 'm', render: (_, c) => label('edi_route', c.route) },
      { title: 'Status', key: 's', render: (_, c) => (c.status === 'inactive' ? <Status tone="none">Inactive</Status> : c.offered_fingerprint ? <Status tone="warn">New fingerprint</Status> : c.last_test_ok ? <Status tone="good">Test passed</Status> : c.last_tested_at ? <Status tone="bad">Test failed</Status> : <Status tone="none">Not tested</Status>) },
      { title: 'Sending', key: 'x', render: (_, c) => label('exchange_plan_send', c.send_plan_files ?? 'off') }, { title: 'Last test', key: 't', render: (_, c) => formatDateTime(c.last_tested_at) },
    ]} />
    <Loaded query={query} title="Could not load transactions">{(d) => { const lines = d.payers.flatMap((p) => p.transactions.filter((t) => t.route).map((t) => ({ ...t, key: `${p.payerId}-${t.transaction}`, payer: p.payer }))); return <Folds>
      <Fold title="Transactions by payer" summary={count(lines.length, 'transaction')}><DataTable<(typeof lines)[number]> rowKey="key" dataSource={lines} opens={{ to: (r) => paths.connection(r.connectionId!), when: (r) => Boolean(r.connectionId) }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Payer', 'Mode', 'Missing']} locale={{ emptyText: <Nothing title="No transactions" /> }} columns={[
        { title: 'Transaction', key: 't', render: (_, r) => <><b>{label('edi_transaction', r.transaction)}</b><span className="bl-under">{label('edi_route', r.route)}</span></> }, { title: 'Payer', key: 'p', render: (_, r) => r.payer }, { title: 'Mode', key: 'u', render: (_, r) => (r.usage === 'P' ? <Status tone="good">Production</Status> : <Status tone="none">Test</Status>) }, { title: 'Missing', key: 'm', render: (_, r) => <span className="bl-needs">{r.missing.join('; ')}</span> }]} /></Fold>
      <Fold title="Recent transfers" summary={count(d.recent.length, 'transfer')}><DataTable<Partners['recent'][number]> rowKey={(r) => `${r.at}-${r.file_name}`} dataSource={d.recent} opens={null} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Date', 'Result']} locale={{ emptyText: <Nothing title="No transfers" /> }} columns={[
        { title: 'File', key: 'f', render: (_, r) => <><b>{r.file_name ?? label('edi_transaction', r.transaction)}</b><span className="bl-under">{r.direction === 'out' ? 'Sent' : 'Received'}, {label('edi_transaction', r.transaction)}</span></> }, { title: 'Date', key: 'd', render: (_, r) => <span className="bl-nowrap">{formatDateTime(r.at)}</span> }, { title: 'Result', key: 'r', render: (_, r) => <span className={r.ok ? 'bl-needs' : 'bl-attention'}>{r.message}</span> }]} /></Fold>
    </Folds>; }}</Loaded>
  </>;
}

/** The state's file layout, column by column, with its page in the guide. */
function StateLayout() {
  const query = useSchemas(); const [kind, setKind] = useState<FileKind>('MIF'); const [q, setQ] = useState(''); const file = query.data?.files.find((f) => f.id === kind); const find = q.trim().toLowerCase();
  const columns = useMemo(() => (file?.columns ?? []).filter((c) => !find || `${c.label} ${c.id} ${c.codes ?? ''}`.toLowerCase().includes(find)), [file, find]);
  return <Loaded query={query} rows={8} title="Could not load the state layout">{(d) => <>
    <Notice of={[{ tone: 'info', title: file?.sourceTitle ?? '', why: file?.cadenceAsPrinted }]} />
    <div className="ss-list-toolbar"><Select aria-label="File type" value={kind} onChange={setKind} options={d.files.map((f) => ({ value: f.id, label: f.name }))} /><Input className="ss-list-search" allowClear placeholder="Column, code or list" aria-label="Search columns" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <DataTable<SchemaColumn> className="pg-rows" rowKey="id" opens={null} dataSource={columns} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Requirement', 'Format']} locale={{ emptyText: <Nothing title="No columns found" /> }} columns={[
      { title: 'Column', key: 'c', render: (_, c) => <><b className="bl-needs">{c.label}</b><span className="bl-under">{c.id}</span></> }, { title: 'Requirement', key: 'r', render: (_, c) => <><Status tone={c.requirement === 'Yes' ? 'bad' : c.requirement === 'Conditional' ? 'warn' : 'none'}>{c.requirementLabel}</Status>{c.conditionText && <span className="bl-under bl-wrap">When {c.conditionText}</span>}</> },
      { title: 'Format', key: 'f', render: (_, c) => <><span className="bl-needs">{c.codes ? (d.codeLists[c.codes] ?? []).map((x) => (x.code === x.meaning ? x.code : `${x.code} ${x.meaning}`)).join('; ') : c.formatText}</span></> }, { title: 'Page', key: 'p', align: 'right', render: (_, c) => c.page }]} />
  </>}</Loaded>;
}
