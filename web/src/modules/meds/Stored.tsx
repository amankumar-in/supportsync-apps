// Stored medications, shift counts of controlled substances, and entries waiting for a second person.
// Precedents: PointClickCare controlled substance count; the centrally stored medication record of Title 22 § 80075.
import { DrugName } from '../../platform/DrugName';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber, Modal, Select, Skeleton, Space } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { States } from '../../platform/Views';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';
import { belongsTo } from '../../lib/belongs';
import { useWayBack, type WayBack } from '../../lib/way-back';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, Nothing, Notice, Page, Panel, Status, Sums } from '../../ui/Page';
import { About, Late, MedStatus, problem, Unread } from './parts';
import { amountOf, type Person } from './types';

interface Row { id: string; number: string; name: string; strength: string | null; unit: string; member: string | null; program: string | null; controlled: string | null; storage: string | null; on_hand: number; days_left: number | null; expires_on: string | null; expired: boolean; order_open: boolean | null; last_counted_on: string | null; waiting: boolean }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const others = (people: Person[], me: string) => people.filter((p) => p.id !== me).map((p) => ({ value: p.id, label: p.name }));

const NONE = <span className="ss-empty">—</span>;
const daysTo = (on: string) => { const n = dayjs(on.slice(0, 10)).diff(dayjs(agencyToday()), 'day'); return n <= 0 ? 'Expires today' : n === 1 ? 'Expires tomorrow' : `Expires in ${n} days`; };

export function StoredList() {
  const { meta, option } = useMeta(); const [show, setShow] = useState('all'); const [find, setFind] = useState(''); const soon = agencyToday().slice(0, 7);
  const q = useQuery({ queryKey: ['meds', 'stored'], queryFn: () => api<{ rows: Row[] }>('/api/meds/stored') }); const all = q.data?.rows ?? []; const refill = (meta.agency.settings.meds as { refill_days?: number } | undefined)?.refill_days ?? 7;
  const views: Record<string, (r: Row) => boolean> = { all: () => true, controlled: (r) => Boolean(r.controlled), low: (r) => r.days_left !== null && r.days_left <= refill, expired: (r) => r.expired || r.order_open === false }; const rows = all.filter(views[show]!).filter((r) => !find || [r.name, r.number, r.member].some((v) => v?.toLowerCase().includes(find.toLowerCase())));
  const options = [['all', 'All'], ['controlled', 'Controlled'], ['low', 'Running low'], ['expired', 'Expired or stopped']].map(([value, label]) => ({ value: value!, label: label!, count: value === 'all' ? undefined : all.filter(views[value!]!).length, late: value === 'expired' }));
  return (
    <>
      <States value={show} options={options} go={setShow} />
      <section className="pg-sheet">
      <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Medication, number, or member" aria-label="Search stored medications" value={find} onChange={(e) => setFind(e.target.value)} /><span className="ls-sort-slot" /></div>
      <DataTable<Row> className="pg-rows" when={(r) => amountOf(r.on_hand, option('med_unit', r.unit)?.label ?? r.unit)} rowKey="id" loading={q.isLoading} dataSource={rows} opens={{ to: (r) => `/medications/stored/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Member', 'On hand', 'Expiration']} locale={{ emptyText: q.error ? problem(q.error, 'Stored medications could not be loaded.') : <Nothing sign="check" title="No stored medications" /> }} columns={[
        { title: 'Medication', render: (_, r) => <span className="md-tags"><strong className="md-wrap">{[r.name, r.strength].filter(Boolean).join(' ')}</strong>{r.controlled && <Status tone="warn">Controlled</Status>}</span>, sorter: (a, b) => a.name.localeCompare(b.name) }, { title: 'Member', render: (_, r) => r.member ?? 'Agency stock' }, { title: 'On hand', align: 'right', render: (_, r) => <span className="md-tags">{amountOf(r.on_hand, option('med_unit', r.unit)?.label ?? r.unit)}{r.waiting && <Status tone="warn">Waiting for witness</Status>}</span>, sorter: (a, b) => a.on_hand - b.on_hand },
        ...(all.some((r) => r.days_left !== null) ? [{ title: 'Days left', align: 'right' as const, render: (_: unknown, r: Row) => (r.days_left === null ? NONE : r.days_left <= refill ? <Status tone="warn">{r.days_left}</Status> : r.days_left), sorter: (a: Row, b: Row) => (a.days_left ?? 9999) - (b.days_left ?? 9999) }] : []), { title: 'Expiration', render: (_, r) => <span className="md-tags">{r.expires_on ? formatDate(r.expires_on) : NONE}{r.expired ? <Late>Expired</Late> : r.expires_on?.startsWith(soon) && <Status tone="warn">{daysTo(r.expires_on)}</Status>}{r.order_open === false && <Status tone="warn">Order stopped</Status>}</span> }, { title: 'Storage', render: (_, r) => r.storage || NONE }, { title: 'Last count', render: (_, r) => (r.last_counted_on ? formatDate(r.last_counted_on) : NONE) }, { title: 'Number', dataIndex: 'number' },
      ]} />
      </section>
    </>
  );
}

export function ReceiveDrawer({ programs, onClose, onSaved }: { programs: Person[]; onClose: () => void; onSaved: (r: RecordRow) => void }) {
  const { meta } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [failed, setFailed] = useState<string | null>(null); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>;
  const staff = useQuery({ queryKey: ['meds', 'form', undefined], queryFn: () => api<{ staff: Person[] }>('/api/meds/form') }); const orders = useQuery({ queryKey: ['meds', 'orders-of', v.member_id], queryFn: () => listRecords('med_order', { filters: [{ field: 'member_id', op: 'eq', value: v.member_id }, { field: 'status', op: 'in', value: ['active', 'held', 'unchecked', 'unsigned'] }], pageSize: 100 }), enabled: Boolean(v.member_id) }); const list = orders.data?.records ?? [];
  const fill = (id: string | null) => { const o = list.find((x) => x.id === id); if (o) form.setFieldsValue({ name: o.name, strength: o.strength, unit: o.stock_unit ?? o.dose_unit, controlled_schedule: o.controlled_schedule, prescriber_name: o.prescriber_name, program_id: o.program_id }); };
  const save = async (x: Record<string, unknown>) => { setBusy(true); setFailed(null); try { onSaved((await api<{ record: RecordRow }>('/api/meds/stored', { json: x })).record); } catch (e) { setFailed(problem(e)); document.querySelector('.md-drawer .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); } }; const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open size={640} rootClassName="md-drawer" className="ss-form-drawer" title="Receive medication" onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Receive medication</Button></div>}>
      <Form form={form} layout="vertical" scrollToFirstError onValuesChange={() => setDirty(true)} onFinish={(x) => void save(x as Record<string, unknown>)} initialValues={{ received_on: agencyToday(), program_id: programs.length === 1 ? programs[0]!.id : undefined }}>
        <Notice of={[failed && { tone: 'bad', title: failed }]} />
        <div className="md-two">
          <Form.Item name="member_id" label="Member" extra="Leave empty for agency stock and samples."><LookupInput object="member" /></Form.Item>{Boolean(v.member_id) && <Form.Item name="order_id" label="Medication order"><Select allowClear onChange={fill} options={list.map((o) => ({ value: o.id, label: `${String(o.name)}, ${String(o.number)}` }))} notFoundContent="No open orders" /></Form.Item>}
          <Form.Item name="program_id" label="Program" rules={need('Program')}><Select options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item><Form.Item name="site_id" label="Site"><LookupInput object="site" /></Form.Item>
          <Form.Item name="name" label="Medication" rules={need('Medication')}><DrugName kind="drug" /></Form.Item><Form.Item name="strength" label="Strength"><Input maxLength={60} /></Form.Item><Form.Item name="quantity" label="Quantity" rules={need('Quantity')}><InputNumber min={0} className="ss-full" /></Form.Item><Form.Item name="unit" label="Unit" rules={need('Unit')}><PicklistInput picklist="med_unit" /></Form.Item>
          <Form.Item name="controlled_schedule" label="Controlled substance"><PicklistInput picklist="med_schedule_class" /></Form.Item><Form.Item name="received_on" label="Received" rules={need('Received')}><DateInput what="Received" max="today" /></Form.Item><Form.Item name="rx_number" label="Prescription number"><Input maxLength={60} /></Form.Item><Form.Item name="pharmacy" label="Pharmacy"><Input maxLength={160} /></Form.Item>
          <Form.Item name="prescriber_name" label="Prescriber"><Input maxLength={160} /></Form.Item><Form.Item name="filled_on" label="Date filled"><DateInput /></Form.Item><Form.Item name="expires_on" label="Expiration date"><DateInput /></Form.Item><Form.Item name="refills" label="Refills"><InputNumber min={0} max={99} className="ss-full" /></Form.Item><Form.Item name="lot_number" label="Lot number"><Input maxLength={60} /></Form.Item><Form.Item name="storage" label="Storage"><Input maxLength={160} placeholder="Locked cabinet, shelf 2" /></Form.Item>
        </div>
        <Form.Item name="custody" label="Custody and control instructions"><Input maxLength={1000} /></Form.Item>
        {Boolean(v.controlled_schedule) && <Form.Item name="second_id" label="Second person" extra="They confirm the quantity from their own sign-in." rules={need('Second person')}><Select showSearch={searchBox(staff.data?.staff.length ?? 0)} options={others(staff.data?.staff ?? [], meta.user.id)} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

interface Entry { id: string; type: string; quantity: string; balance: string; at: string; reason: string | null; given_to: string | null; by_name: string | null; witness: string | null; witness_status: string | null }
const MOVES: Array<{ type: string; label: string; manage?: boolean; danger?: boolean }> = [{ type: 'wasted', label: 'Record waste' }, { type: 'returned', label: 'Return to pharmacy' }, { type: 'released', label: 'Send with the member' }, { type: 'brought_back', label: 'Record returned medication' }, { type: 'count', label: 'Correct the balance', manage: true }, { type: 'destroyed', label: 'Destroy', manage: true, danger: true }];
interface Stored { record: RecordRow; entries: Entry[]; staff: Person[]; can: { give: boolean; manage: boolean } }
export function StoredPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['meds', 'stored', id], queryFn: () => api<Stored>(`/api/meds/stored/${id}`) }); const { can } = useMeta(); const back = useWayBack(belongsTo(q.data?.record, can, 'med_supply') ?? { to: '/medications?tab=stored', label: 'Medications' });
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (!q.data) return <Unread what="Stored medication" back={back} error={q.error} retry={() => void q.refetch()} />;
  return <StoredDocument d={q.data} back={back} />;
}

function StoredDocument({ d, back }: { d: Stored; back: WayBack }) {
  const { meta, option } = useMeta(); const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null);
  const r = d.record; const unit = option('med_unit', r.unit)?.label ?? ''; const controlled = Boolean(r.controlled_schedule); const labels = (r._labels ?? {}) as Record<string, string>; const name = [r.name, r.strength].filter(Boolean).join(' ');
  const start = (m: (typeof MOVES)[number]) => { const second = m.type === 'destroyed' || (controlled && m.type !== 'count'); const asks: Ask[] = [{ key: 'quantity', label: m.type === 'count' ? 'Counted' : 'Quantity', type: 'number', required: true, initial: ['destroyed', 'returned'].includes(m.type) ? Number(r.on_hand) : undefined }, ...(m.type === 'released' ? [{ key: 'given_to', label: 'Given to', type: 'text' as const, required: true }] : []), ...(['wasted', 'destroyed', 'returned', 'count'].includes(m.type) ? [{ key: 'reason', label: 'Reason', type: 'text' as const, required: true }] : []), ...(second ? [{ key: 'second_id', label: 'Second person', type: 'picklist' as const, options: others(d.staff, meta.user.id), required: true, help: 'They confirm it from their own sign-in.' }] : [])];
    setDialog({ label: m.label, danger: m.danger, asks, run: async (v) => { await api(`/api/meds/stored/${r.id}/entries`, { json: { ...v, type: m.type } }); void message.success('Saved'); } }); };
  const moves = d.can.give ? MOVES.filter((m) => (!m.manage || d.can.manage) && (r.status === 'stored' || (m.type === 'brought_back' && r.status === 'released')) && !(m.type === 'count' && controlled)) : [];
  const expired = Boolean(r.expires_on) && String(r.expires_on).slice(0, 10) < agencyToday() && r.status === 'stored';
  return (
    <Page cards parts>
      <Head title={name} tab={`Stored medication ${String(r.number)}`} status={<MedStatus list="med_supply_status" value={r.status} />} back={back}
        about={r.member_id ? <About id={String(r.member_id)} name={labels.member_id ?? 'Member'} tab="medicines"><span>Stored medication {String(r.number)}</span></About> : <span className="pg-who"><span>Agency stock</span><span>Stored medication {String(r.number)}</span></span>}
        actions={moves.length > 0 ? <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: moves.flatMap((m) => [...(m.danger ? [{ type: 'divider' as const }] : []), { key: m.type, label: m.label, danger: m.danger, onClick: () => start(m) }]) }}><Button type="primary">Record entry <Icon name="down" size={12} /></Button></Dropdown> : undefined} />
      <Notice of={[expired && { tone: 'bad', title: `This medication expired ${formatDate(r.expires_on)}.` }]} />
      <Sums of={[['On hand', amountOf(r.on_hand, unit)], ['Expiration date', <span key="e" className="md-day-whole">{formatDate(r.expires_on) || 'Not recorded'}</span>, expired ? 'bad' : undefined], Boolean(r.last_counted_on) && ['Last count', <span key="c" className="md-day-whole">{formatDate(r.last_counted_on)}</span>]]} />
      <Columns side={<>
        {Boolean(r.order_id) && <Panel title="Linked records"><ul className="md-links l-list l-grid l-g8"><li><Link to={`/medications/orders/${String(r.order_id)}`}>Medication order {labels.order_id}</Link></li></ul></Panel>}
        <Panel title="Container"><Facts items={([['Prescription number', String(r.rx_number ?? '')], ['Pharmacy', String(r.pharmacy ?? '')], ['Prescriber', String(r.prescriber_name ?? '')], ['Date filled', formatDate(r.filled_on)], ['Refills', r.refills === null || r.refills === undefined ? '' : String(r.refills)], ['Lot number', String(r.lot_number ?? '')], ['Program', labels.program_id ?? ''], ['Site', labels.site_id ?? ''], ['Storage', String(r.storage ?? '')], ['Custody and control instructions', String(r.custody ?? '')], ['Received', formatDate(r.received_on)]] as Array<[string, string]>).filter(([, v]) => v)} /></Panel>
      </>}>
        <Panel title="Entries">
          <DataTable<Entry> className="pg-rows" rowKey="id" dataSource={d.entries} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Quantity', 'Balance']} locale={{ emptyText: 'No entries' }} columns={[{ title: 'Entry', render: (_, e) => <b>{option('med_movement_type', e.type)?.label}</b> }, { title: 'Time', render: (_, e) => formatDateTime(e.at) }, { title: 'Quantity', align: 'right', render: (_, e) => `${Number(e.quantity) > 0 ? '+' : ''}${Number(e.quantity)}` }, { title: 'Balance', align: 'right', render: (_, e) => Number(e.balance) }, { title: 'Recorded by', dataIndex: 'by_name' }, { title: 'Second person', render: (_, e) => e.witness && <span className="md-tags">{e.witness} <MedStatus list="witness_status" value={e.witness_status} /></span> }, { title: 'Reason', render: (_, e) => [e.reason, e.given_to].filter(Boolean).join('. ') }]} />
        </Panel>
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </Page>
  );
}

// ----- Counts -----
interface CountLine { supply_id: string; number: string; name: string; strength: string | null; unit: string; expected: number; counted: number }
export function Counts({ canManage }: { canManage: boolean }) {
  const { meta } = useMeta(); const [seen, setSeen] = useState<RecordRow | null>(null); const [resolving, setResolving] = useState(false);
  const q = useQuery({ queryKey: ['meds', 'counts'], queryFn: () => listRecords('med_count', { pageSize: 200, sort: [{ field: 'at', dir: 'desc' }] }) }); const label = (r: RecordRow, k: string) => (r._labels as Record<string, string> | undefined)?.[k] ?? '';
  return (
    <>
      <DataTable<RecordRow> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} opens={{ run: setSeen }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Program']} locale={{ emptyText: q.error ? problem(q.error, 'Counts could not be loaded.') : <Nothing sign="check" title="No counts" /> }} columns={[{ title: 'Counted', render: (_, r) => <strong>{formatDateTime(r.at)}</strong> }, { title: 'Program', render: (_, r) => label(r, 'program_id') }, { title: 'Status', render: (_, r) => <MedStatus list="med_count_status" value={r.status} /> }, { title: 'Counted by', render: (_, r) => label(r, 'counted_by') }, { title: 'Second person', render: (_, r) => label(r, 'second_id') }, { title: 'Number', dataIndex: 'number' }]} />
      {seen && !resolving && <Modal open title={`Count ${String(seen.number)}`} width={640} onCancel={() => setSeen(null)} footer={<div className="md-foot"><Button onClick={() => setSeen(null)}>Close</Button>{seen.status === 'difference' && canManage && seen.counted_by !== meta.user.id && <Button type="primary" onClick={() => setResolving(true)}>Resolve difference</Button>}</div>}><p><MedStatus list="med_count_status" value={seen.status} /></p><CountLines lines={(seen.lines as CountLine[] | null) ?? []} />{Boolean(seen.resolution) && <p>{String(seen.resolution)}</p>}</Modal>}
      {seen && resolving && <StepDialog step={{ label: 'Resolve difference', warning: 'The balance becomes the amount both people counted.', asks: [{ key: 'resolution', label: 'What was found', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/counts/${seen.id}/resolve`, { json: v }); } }} onClose={() => { setResolving(false); setSeen(null); }} />}
    </>
  );
}
const CountLines = ({ lines }: { lines: CountLine[] }) => <DataTable<CountLine> rowKey="supply_id" dataSource={lines} opens={null} pagination={false} scroll={{ x: 'max-content' }} columns={[{ title: 'Medication', render: (_, l) => <strong>{[l.name, l.strength].filter(Boolean).join(' ')}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'On record', align: 'right', dataIndex: 'expected' }, { title: 'Counted', align: 'right', render: (_, l) => (l.counted === l.expected ? l.counted : <Status tone="bad">{l.counted}</Status>) }]} />;

export function CountDrawer({ programs, onClose }: { programs: Person[]; onClose: () => void }) {
  const { meta } = useMeta(); const { message, modal } = App.useApp(); const [program, setProgram] = useState(programs.length === 1 ? programs[0]!.id : undefined); const [counted, setCounted] = useState<Record<string, number | null>>({}); const [second, setSecond] = useState<string>(); const [recount, setRecount] = useState<string[]>([]); const [sure, setSure] = useState(false); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['meds', 'sheet', program], queryFn: () => api<{ rows: Array<{ id: string; number: string; name: string; strength: string | null; unit: string; storage: string | null }>; staff: Person[] }>(`/api/meds/counts/sheet?program_id=${program}`), enabled: Boolean(program) }); const rows = q.data?.rows ?? []; const full = rows.length > 0 && rows.every((r) => counted[r.id] !== null && counted[r.id] !== undefined);
  const save = async () => { setBusy(true); setFailed(null); try { const r = await api<{ recount?: string[] }>('/api/meds/counts', { json: { program_id: program, second_id: second, recounted: recount.length > 0 && sure, lines: rows.map((x) => ({ supply_id: x.id, counted: counted[x.id] })) } }); if (r.recount) { setRecount(r.recount); setSure(false); } else { void message.success('Count saved. The second person confirms it from their own sign-in.'); onClose(); } } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  const close = () => (Object.keys(counted).length ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open size={960} rootClassName="md-drawer" className="ss-form-drawer" title="Count controlled substances" onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!full || !second || (recount.length > 0 && !sure)} onClick={() => void save()}>Save count</Button></div>}>
      <Notice of={[failed && { tone: 'bad', title: failed }, recount.length > 0 && { tone: 'warn', title: 'The marked medications do not match the record. Count them again.' }]} />
      <div className="md-two"><label className="md-field">Program<Select className="ss-full" value={program} onChange={(v) => { setProgram(v); setCounted({}); setRecount([]); }} options={programs.map((p) => ({ value: p.id, label: p.name }))} /></label><label className="md-field">Second person<Select className="ss-full" showSearch={searchBox(q.data?.staff.length ?? 0)} value={second} onChange={setSecond} options={others(q.data?.staff ?? [], meta.user.id)} /></label></div>
      <DataTable className="ss-gap-top" rowKey="id" loading={q.isFetching} dataSource={rows} opens={null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: program ? 'No controlled substances' : 'Select a program' }} columns={[{ title: 'Medication', render: (_, r) => <><strong>{[r.name, r.strength].filter(Boolean).join(' ')}</strong> {recount.includes(r.id) && <Status tone="bad">Count again</Status>}</> }, { title: 'Number', dataIndex: 'number' }, { title: 'Storage', dataIndex: 'storage' }, { title: 'Counted', render: (_, r) => <InputNumber min={0} className="md-count" aria-label={`Counted, ${r.name} ${r.number}`} value={counted[r.id] ?? null} onChange={(v) => { setCounted({ ...counted, [r.id]: v }); setSure(false); }} suffix={r.unit} /> }]} />
      {recount.length > 0 && <Checkbox className="ss-gap-top" checked={sure} onChange={(e) => setSure(e.target.checked)}>Both people counted again, and these are the amounts</Checkbox>}
    </Drawer>
  );
}

// ----- Waiting for me -----
interface Waiting { id: string; kind: 'dose' | 'movement' | 'count'; what: string; detail?: string; quantity?: string; unit?: string; reason?: string | null; number: string; at: string; by_name: string; lines?: CountLine[] }
export function ToConfirm() {
  const { option } = useMeta(); const { message } = App.useApp(); const [refuse, setRefuse] = useState<Waiting | null>(null); const [open, setOpen] = useState<Waiting | null>(null); const q = useQuery({ queryKey: ['meds', 'confirm'], queryFn: () => api<{ items: Waiting[] }>('/api/meds/confirm') });
  const answer = async (w: Waiting, agree: boolean, reason?: unknown) => { await api('/api/meds/confirm', { json: { kind: w.kind, id: w.id, agree, reason: reason ?? null } }); }; const say = (w: Waiting) => (w.kind === 'movement' ? `${option('med_movement_type', w.detail)?.label ?? ''}, ${amountOf(w.quantity, option('med_unit', w.unit)?.label ?? '')}${w.reason ? `. ${w.reason}` : ''}` : w.kind === 'dose' ? w.detail : `${w.lines?.length ?? 0} counted`); const confirm = (w: Waiting) => void answer(w, true).then(() => { setOpen(null); void message.success('Confirmed'); }, (e: unknown) => void message.error(problem(e)));
  return (
    <>
      <DataTable<Waiting> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.items ?? []} opens={{ run: setOpen, when: (w) => w.kind === 'count' }} pagination={false} scroll={{ x: 'max-content' }} cards={['Entry', 'Time']} locale={{ emptyText: q.error ? problem(q.error, 'Entries could not be loaded.') : <Nothing sign="check" title="Nothing to confirm" /> }} columns={[{ title: 'Medication', render: (_, w) => <strong>{w.what}</strong> }, { title: 'Entry', render: (_, w) => say(w) }, { title: 'Number', dataIndex: 'number' }, { title: 'Time', render: (_, w) => formatDateTime(w.at) }, { title: 'Recorded by', dataIndex: 'by_name' }, { title: 'Actions', align: 'right', render: (_, w) => <Space wrap><Button onClick={() => setRefuse(w)}>Do not confirm</Button><Button onClick={() => (w.kind === 'count' ? setOpen(w) : confirm(w))}>{w.kind === 'count' ? 'Review' : 'Confirm'}</Button></Space> }]} />
      {open && <Modal open title={`Count ${open.number}`} width={640} okText="Confirm" onOk={() => confirm(open)} onCancel={() => setOpen(null)}><CountLines lines={open.lines ?? []} /></Modal>}
      {refuse && <StepDialog step={{ label: 'Do not confirm', danger: true, asks: [{ key: 'reason', label: 'Reason', type: 'textarea', required: true }], run: (v) => answer(refuse, false, v.reason) }} onClose={() => setRefuse(null)} />}
    </>
  );
}
