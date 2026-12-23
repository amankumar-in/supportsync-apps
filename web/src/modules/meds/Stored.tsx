// Stored medications, shift counts of controlled substances, and entries waiting for a second person.
// Precedents: PointClickCare controlled substance count; the centrally stored medication record of Title 22 § 80075.
import { DownOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber, Modal, Select, Segmented, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { RecordBack } from '../../platform/RecordBack';
import { api, ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';
import { StatusTag } from '../foster/CaseFrame';
import { amountOf, type Person } from './types';

interface Row { id: string; number: string; name: string; strength: string | null; unit: string; member: string | null; program: string | null; controlled: string | null; storage: string | null; on_hand: number; days_left: number | null; expires_on: string | null; expired: boolean; order_open: boolean | null; last_counted_on: string | null; waiting: boolean }
const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.');
const others = (people: Person[], me: string) => people.filter((p) => p.id !== me).map((p) => ({ value: p.id, label: p.name }));

export function StoredList({ programs }: { programs: Person[] }) {
  const { meta, option } = useMeta(); const navigate = useNavigate(); const [show, setShow] = useState('all'); const [find, setFind] = useState(''); const [adding, setAdding] = useState(false); const soon = agencyToday().slice(0, 7);
  const q = useQuery({ queryKey: ['meds', 'stored'], queryFn: () => api<{ rows: Row[]; can: { give: boolean; manage: boolean } }>('/api/meds/stored') }); const all = q.data?.rows ?? []; const refill = (meta.agency.settings.meds as { refill_days?: number } | undefined)?.refill_days ?? 7;
  const views: Record<string, (r: Row) => boolean> = { all: () => true, controlled: (r) => Boolean(r.controlled), low: (r) => r.days_left !== null && r.days_left <= refill, expired: (r) => r.expired || r.order_open === false }; const rows = all.filter(views[show]!).filter((r) => !find || [r.name, r.number, r.member].some((v) => v?.toLowerCase().includes(find.toLowerCase())));
  return (
    <>
      <div className="cp-bar"><Space wrap><Segmented className="cp-scroll" value={show} onChange={(v) => setShow(String(v))} options={[['all', 'All'], ['controlled', 'Controlled'], ['low', 'Running low'], ['expired', 'Expired or stopped']].map(([value, label]) => ({ value: value!, label: `${label}${value !== 'all' && all.filter(views[value!]!).length ? ` (${all.filter(views[value!]!).length})` : ''}` }))} /><Input.Search allowClear className="cp-filter" placeholder="Search stored medications" aria-label="Search stored medications" onChange={(e) => setFind(e.target.value)} /></Space>{q.data?.can.give && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Receive medication</Button>}</div>
      <DataTable<Row> rowKey="id" loading={q.isLoading} dataSource={rows} opens={{ to: (r) => `/medications/stored/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No stored medications' }} columns={[
        { title: 'Medication', render: (_, r) => <><strong>{[r.name, r.strength].filter(Boolean).join(' ')}</strong> {r.controlled && <Tag color="orange">Controlled</Tag>}</>, sorter: (a, b) => a.name.localeCompare(b.name) }, { title: 'Number', dataIndex: 'number' }, { title: 'Member', render: (_, r) => r.member ?? 'Agency stock' }, { title: 'On hand', align: 'right', render: (_, r) => <>{amountOf(r.on_hand, option('med_unit', r.unit)?.label ?? r.unit)} {r.waiting && <Tag color="gold">Waiting for witness</Tag>}</>, sorter: (a, b) => a.on_hand - b.on_hand },
        { title: 'Days left', align: 'right', render: (_, r) => (r.days_left === null ? '' : r.days_left <= refill ? <Tag color="red">{r.days_left}</Tag> : r.days_left), sorter: (a, b) => (a.days_left ?? 9999) - (b.days_left ?? 9999) }, { title: 'Expiration', render: (_, r) => <>{formatDate(r.expires_on)} {r.expired ? <Tag color="red">Expired</Tag> : r.expires_on?.startsWith(soon) && <Tag color="gold">This month</Tag>}{r.order_open === false && <Tag color="orange">Order stopped</Tag>}</> }, { title: 'Storage', dataIndex: 'storage' }, { title: 'Last count', render: (_, r) => formatDate(r.last_counted_on) },
      ]} />
      {adding && <ReceiveDrawer programs={programs} onClose={() => setAdding(false)} onSaved={(r) => navigate(`/medications/stored/${r.id}`)} />}
    </>
  );
}

function ReceiveDrawer({ programs, onClose, onSaved }: { programs: Person[]; onClose: () => void; onSaved: (r: RecordRow) => void }) {
  const { meta } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>;
  const staff = useQuery({ queryKey: ['meds', 'form', undefined], queryFn: () => api<{ staff: Person[] }>('/api/meds/form') }); const orders = useQuery({ queryKey: ['meds', 'orders-of', v.member_id], queryFn: () => listRecords('med_order', { filters: [{ field: 'member_id', op: 'eq', value: v.member_id }, { field: 'status', op: 'in', value: ['active', 'held', 'unchecked', 'unsigned'] }], pageSize: 100 }), enabled: Boolean(v.member_id) }); const list = orders.data?.records ?? [];
  const fill = (id: string | null) => { const o = list.find((x) => x.id === id); if (o) form.setFieldsValue({ name: o.name, strength: o.strength, unit: o.dose_unit, controlled_schedule: o.controlled_schedule, prescriber_name: o.prescriber_name, program_id: o.program_id }); };
  const save = async (x: Record<string, unknown>) => { setBusy(true); setProblem(null); try { onSaved((await api<{ record: RecordRow }>('/api/meds/stored', { json: x })).record); } catch (e) { setProblem(text(e)); } finally { setBusy(false); } }; const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open size={640} className="ss-form-drawer" title="Receive medication" onClose={close} footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Receive medication</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" onValuesChange={() => setDirty(true)} onFinish={(x) => void save(x as Record<string, unknown>)} initialValues={{ received_on: agencyToday(), program_id: programs.length === 1 ? programs[0]!.id : undefined }}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <div className="cp-two">
          <Form.Item name="member_id" label="Member" extra="Leave empty for agency stock and samples."><LookupInput object="member" /></Form.Item>{Boolean(v.member_id) && <Form.Item name="order_id" label="Medication order"><Select allowClear onChange={fill} options={list.map((o) => ({ value: o.id, label: `${String(o.name)}, ${String(o.number)}` }))} notFoundContent="No open orders" /></Form.Item>}
          <Form.Item name="program_id" label="Program" rules={need('Program')}><Select options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item><Form.Item name="site_id" label="Site"><LookupInput object="site" /></Form.Item>
          <Form.Item name="name" label="Medication" rules={need('Medication')}><Input maxLength={200} /></Form.Item><Form.Item name="strength" label="Strength"><Input maxLength={60} /></Form.Item><Form.Item name="quantity" label="Quantity" rules={need('Quantity')}><InputNumber min={0} className="ss-full" /></Form.Item><Form.Item name="unit" label="Unit" rules={need('Unit')}><PicklistInput picklist="med_unit" /></Form.Item>
          <Form.Item name="controlled_schedule" label="Controlled substance"><PicklistInput picklist="med_schedule_class" /></Form.Item><Form.Item name="received_on" label="Received" rules={need('Received')}><DateInput /></Form.Item><Form.Item name="rx_number" label="Prescription number"><Input maxLength={60} /></Form.Item><Form.Item name="pharmacy" label="Pharmacy"><Input maxLength={160} /></Form.Item>
          <Form.Item name="prescriber_name" label="Prescriber"><Input maxLength={160} /></Form.Item><Form.Item name="filled_on" label="Date filled"><DateInput /></Form.Item><Form.Item name="expires_on" label="Expiration date"><DateInput /></Form.Item><Form.Item name="refills" label="Refills"><InputNumber min={0} max={99} className="ss-full" /></Form.Item><Form.Item name="lot_number" label="Lot number"><Input maxLength={60} /></Form.Item><Form.Item name="storage" label="Storage"><Input maxLength={160} placeholder="Locked cabinet, shelf 2" /></Form.Item>
        </div>
        <Form.Item name="custody" label="Custody and control instructions"><Input maxLength={1000} /></Form.Item>
        {Boolean(v.controlled_schedule) && <Form.Item name="second_id" label="Second person" extra="They confirm the quantity from their own sign-in." rules={need('Second person')}><Select showSearch={{ optionFilterProp: 'label' }} options={others(staff.data?.staff ?? [], meta.user.id)} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

interface Entry { id: string; type: string; quantity: string; balance: string; at: string; reason: string | null; given_to: string | null; by_name: string | null; witness: string | null; witness_status: string | null }
const MOVES: Array<{ type: string; label: string; manage?: boolean; danger?: boolean }> = [{ type: 'wasted', label: 'Record waste' }, { type: 'returned', label: 'Return to pharmacy' }, { type: 'released', label: 'Send with the member' }, { type: 'brought_back', label: 'Record brought back' }, { type: 'count', label: 'Correct the balance', manage: true }, { type: 'destroyed', label: 'Destroy', manage: true, danger: true }];
export function StoredPage() {
  const { id } = useParams(); const { meta, option } = useMeta(); const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null); const q = useQuery({ queryKey: ['meds', 'stored', id], queryFn: () => api<{ record: RecordRow; entries: Entry[]; staff: Person[]; can: { give: boolean; manage: boolean } }>(`/api/meds/stored/${id}`) }); const d = q.data; if (!d) return <div className="ss-page">{q.isError ? <Alert type="error" title="Stored medication not found" /> : <Skeleton active />}</div>;
  const r = d.record; const unit = option('med_unit', r.unit)?.label ?? ''; const controlled = Boolean(r.controlled_schedule); const labels = (r._labels ?? {}) as Record<string, string>; const facts: Array<[string, React.ReactNode]> = [['Member', r.member_id ? <Link key="m" to={`/o/member/${String(r.member_id)}?tab=med-record`}>{labels.member_id}</Link> : 'Agency stock'], ['Order', r.order_id ? <Link key="o" to={`/medications/orders/${String(r.order_id)}`}>{labels.order_id}</Link> : null], ['Prescription number', String(r.rx_number ?? '')], ['Pharmacy', String(r.pharmacy ?? '')], ['Prescriber', String(r.prescriber_name ?? '')], ['Date filled', formatDate(r.filled_on)], ['Expiration date', formatDate(r.expires_on)], ['Refills', r.refills === null ? '' : String(r.refills)], ['Lot number', String(r.lot_number ?? '')], ['Storage', String(r.storage ?? '')], ['Custody and control instructions', String(r.custody ?? '')], ['Received', formatDate(r.received_on)]];
  const start = (m: (typeof MOVES)[number]) => { const second = m.type === 'destroyed' || (controlled && m.type !== 'count'); const asks: Ask[] = [{ key: 'quantity', label: m.type === 'count' ? 'Counted' : 'Quantity', type: 'number', required: true, initial: ['destroyed', 'returned'].includes(m.type) ? Number(r.on_hand) : undefined }, ...(m.type === 'released' ? [{ key: 'given_to', label: 'Given to', type: 'text' as const, required: true }] : []), ...(['wasted', 'destroyed', 'returned', 'count'].includes(m.type) ? [{ key: 'reason', label: 'Reason', type: 'text' as const, required: true }] : []), ...(second ? [{ key: 'second_id', label: 'Second person', type: 'picklist' as const, options: others(d.staff, meta.user.id), required: true, help: 'They confirm it from their own sign-in.' }] : [])];
    setDialog({ label: m.label, danger: m.danger, asks, run: async (v) => { await api(`/api/meds/stored/${id}/entries`, { json: { ...v, type: m.type } }); void message.success(`${m.label}: saved`); } }); };
  const moves = d.can.give ? MOVES.filter((m) => (!m.manage || d.can.manage) && (r.status === 'stored' || (m.type === 'brought_back' && r.status === 'released')) && !(m.type === 'count' && controlled)) : [];
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><RecordBack object="med_supply" record={r} to="/medications?tab=stored" label="Stored medications" /><Typography.Title level={3} className="ss-page-title">{[r.name, r.strength].filter(Boolean).join(' ')} <StatusTag list="med_supply_status" value={r.status} /></Typography.Title></div>
        {moves.length > 0 && <Dropdown trigger={['click']} menu={{ items: moves.map((m) => ({ key: m.type, label: m.label, danger: m.danger, onClick: () => start(m) })) }}><Button type="primary">Record entry <DownOutlined /></Button></Dropdown>}</header>
      <p className="rx-balance"><strong>{Number(r.on_hand)}</strong> {amountOf(r.on_hand, unit).replace(/^\S+\s*/, '')} on hand</p>
      <dl className="cp-side rx-facts">{facts.filter(([, v]) => v).map(([label, v]) => <div key={label}><dt>{label}</dt><dd>{v}</dd></div>)}</dl>
      <Typography.Title level={5}>Entries</Typography.Title>
      <DataTable<Entry> rowKey="id" size="small" dataSource={d.entries} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} columns={[{ title: 'Time', render: (_, e) => formatDateTime(e.at) }, { title: 'Entry', render: (_, e) => <strong>{option('med_movement_type', e.type)?.label}</strong> }, { title: 'Quantity', align: 'right', render: (_, e) => `${Number(e.quantity) > 0 ? '+' : ''}${Number(e.quantity)}` }, { title: 'Balance', align: 'right', render: (_, e) => Number(e.balance) }, { title: 'Recorded by', dataIndex: 'by_name' }, { title: 'Second person', render: (_, e) => e.witness && <>{e.witness} <StatusTag list="witness_status" value={e.witness_status} /></> }, { title: 'Reason', render: (_, e) => [e.reason, e.given_to].filter(Boolean).join('. ') }]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

// ----- Counts -----
interface CountLine { supply_id: string; number: string; name: string; strength: string | null; unit: string; expected: number; counted: number }
export function Counts({ programs, canCount, canManage }: { programs: Person[]; canCount: boolean; canManage: boolean }) {
  const { meta } = useMeta(); const [counting, setCounting] = useState(false); const [seen, setSeen] = useState<RecordRow | null>(null); const [resolving, setResolving] = useState(false);
  const q = useQuery({ queryKey: ['meds', 'counts'], queryFn: () => listRecords('med_count', { pageSize: 200, sort: [{ field: 'at', dir: 'desc' }] }) }); const label = (r: RecordRow, k: string) => (r._labels as Record<string, string> | undefined)?.[k] ?? '';
  return (
    <>
      <div className="cp-bar"><span />{canCount && <Button type="primary" onClick={() => setCounting(true)}>Start count</Button>}</div>
      <DataTable<RecordRow> rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} opens={{ run: setSeen }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No counts' }} columns={[{ title: 'Counted', render: (_, r) => <strong>{formatDateTime(r.at)}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Program', render: (_, r) => label(r, 'program_id') }, { title: 'Counted by', render: (_, r) => label(r, 'counted_by') }, { title: 'Second person', render: (_, r) => label(r, 'second_id') }, { title: 'Status', render: (_, r) => <StatusTag list="med_count_status" value={r.status} /> }]} />
      {counting && <CountDrawer programs={programs} onClose={() => setCounting(false)} />}
      {seen && !resolving && <Modal open title={`Count ${String(seen.number)}`} width={640} onCancel={() => setSeen(null)} footer={seen.status === 'difference' && canManage && seen.counted_by !== meta.user.id ? <Button type="primary" onClick={() => setResolving(true)}>Resolve difference</Button> : null}><p><StatusTag list="med_count_status" value={seen.status} /></p><CountLines lines={(seen.lines as CountLine[] | null) ?? []} />{Boolean(seen.resolution) && <p>{String(seen.resolution)}</p>}</Modal>}
      {seen && resolving && <StepDialog step={{ label: 'Resolve difference', warning: 'The balance becomes the amount both people counted.', asks: [{ key: 'resolution', label: 'What was found', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/counts/${seen.id}/resolve`, { json: v }); } }} onClose={() => { setResolving(false); setSeen(null); }} />}
    </>
  );
}
const CountLines = ({ lines }: { lines: CountLine[] }) => <DataTable<CountLine> rowKey="supply_id" size="small" dataSource={lines} opens={null} pagination={false} scroll={{ x: 'max-content' }} columns={[{ title: 'Medication', render: (_, l) => <strong>{[l.name, l.strength].filter(Boolean).join(' ')}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'On record', align: 'right', dataIndex: 'expected' }, { title: 'Counted', align: 'right', render: (_, l) => (l.counted === l.expected ? l.counted : <Tag color="red">{l.counted}</Tag>) }]} />;

function CountDrawer({ programs, onClose }: { programs: Person[]; onClose: () => void }) {
  const { meta } = useMeta(); const { message, modal } = App.useApp(); const [program, setProgram] = useState(programs.length === 1 ? programs[0]!.id : undefined); const [counted, setCounted] = useState<Record<string, number | null>>({}); const [second, setSecond] = useState<string>(); const [recount, setRecount] = useState<string[]>([]); const [sure, setSure] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['meds', 'sheet', program], queryFn: () => api<{ rows: Array<{ id: string; number: string; name: string; strength: string | null; unit: string; storage: string | null }>; staff: Person[] }>(`/api/meds/counts/sheet?program_id=${program}`), enabled: Boolean(program) }); const rows = q.data?.rows ?? []; const full = rows.length > 0 && rows.every((r) => counted[r.id] !== null && counted[r.id] !== undefined);
  const save = async () => { setBusy(true); setProblem(null); try { const r = await api<{ recount?: string[] }>('/api/meds/counts', { json: { program_id: program, second_id: second, recounted: recount.length > 0 && sure, lines: rows.map((x) => ({ supply_id: x.id, counted: counted[x.id] })) } }); if (r.recount) { setRecount(r.recount); setSure(false); } else { void message.success('Count saved. The second person confirms it from their own sign-in.'); onClose(); } } catch (e) { setProblem(text(e)); } finally { setBusy(false); } };
  const close = () => (Object.keys(counted).length ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open size={640} className="ss-form-drawer" title="Count controlled substances" onClose={close} footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!full || !second || (recount.length > 0 && !sure)} onClick={() => void save()}>Save count</Button></Space>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <div className="cp-two"><label className="rx-field">Program<Select className="ss-full" value={program} onChange={(v) => { setProgram(v); setCounted({}); setRecount([]); }} options={programs.map((p) => ({ value: p.id, label: p.name }))} /></label><label className="rx-field">Second person<Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={second} onChange={setSecond} options={others(q.data?.staff ?? [], meta.user.id)} /></label></div>
      {recount.length > 0 && <Alert type="warning" showIcon className="ss-gap-top" title="The marked medications do not match the record. Count them again." />}
      <DataTable className="ss-gap-top" rowKey="id" size="small" loading={q.isFetching} dataSource={rows} opens={null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: program ? 'No controlled substances' : 'Choose a program' }} columns={[{ title: 'Medication', render: (_, r) => <><strong>{[r.name, r.strength].filter(Boolean).join(' ')}</strong> {recount.includes(r.id) && <Tag color="red">Count again</Tag>}</> }, { title: 'Number', dataIndex: 'number' }, { title: 'Storage', dataIndex: 'storage' }, { title: 'Counted', render: (_, r) => <InputNumber min={0} aria-label={`Counted, ${r.name} ${r.number}`} value={counted[r.id] ?? null} onChange={(v) => { setCounted({ ...counted, [r.id]: v }); setSure(false); }} suffix={r.unit} /> }]} />
      {recount.length > 0 && <Checkbox className="ss-gap-top" checked={sure} onChange={(e) => setSure(e.target.checked)}>Both people counted again, and these are the amounts</Checkbox>}
    </Drawer>
  );
}

// ----- Waiting for me -----
interface Waiting { id: string; kind: 'dose' | 'movement' | 'count'; what: string; detail?: string; quantity?: string; unit?: string; reason?: string | null; number: string; at: string; by_name: string; lines?: CountLine[] }
export function ToConfirm() {
  const { option } = useMeta(); const { message } = App.useApp(); const [refuse, setRefuse] = useState<Waiting | null>(null); const [open, setOpen] = useState<Waiting | null>(null); const q = useQuery({ queryKey: ['meds', 'confirm'], queryFn: () => api<{ items: Waiting[] }>('/api/meds/confirm') });
  const answer = async (w: Waiting, agree: boolean, reason?: unknown) => { await api('/api/meds/confirm', { json: { kind: w.kind, id: w.id, agree, reason: reason ?? null } }); }; const say = (w: Waiting) => (w.kind === 'movement' ? `${option('med_movement_type', w.detail)?.label ?? ''}, ${amountOf(w.quantity, option('med_unit', w.unit)?.label ?? '')}${w.reason ? `. ${w.reason}` : ''}` : w.kind === 'dose' ? w.detail : `${w.lines?.length ?? 0} counted`); const confirm = (w: Waiting) => void answer(w, true).then(() => { setOpen(null); void message.success('Confirmed'); }, (e: unknown) => void message.error(text(e)));
  return (
    <>
      <DataTable<Waiting> rowKey="id" loading={q.isLoading} dataSource={q.data?.items ?? []} opens={{ run: setOpen, when: (w) => w.kind === 'count' }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing to confirm' }} columns={[{ title: 'Medication', render: (_, w) => <strong>{w.what}</strong> }, { title: 'Entry', render: (_, w) => say(w) }, { title: 'Number', dataIndex: 'number' }, { title: 'Time', render: (_, w) => formatDateTime(w.at) }, { title: 'Recorded by', dataIndex: 'by_name' }, { title: '', fixed: 'right', render: (_, w) => <Space><Button size="small" onClick={() => setRefuse(w)}>Do not confirm</Button><Button size="small" type="primary" onClick={() => (w.kind === 'count' ? setOpen(w) : confirm(w))}>{w.kind === 'count' ? 'Review' : 'Confirm'}</Button></Space> }]} />
      {open && <Modal open title={`Count ${open.number}`} width={640} okText="Confirm" onOk={() => confirm(open)} onCancel={() => setOpen(null)}><CountLines lines={open.lines ?? []} /></Modal>}
      {refuse && <StepDialog step={{ label: 'Do not confirm', danger: true, asks: [{ key: 'reason', label: 'Reason', type: 'textarea', required: true }], run: (v) => answer(refuse, false, v.reason) }} onClose={() => setRefuse(null)} />}
    </>
  );
}
