// Health plan files: what is due, the rows that wait for a person, deliveries that need work, and every file. Precedent: the file and batch
// status lists of the leading clearinghouses (docs/requirements/screen-precedents.md): overdue is a status of its row, never a banner or a tile.
import { Button, Input, Select, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Notice, Nothing, Page, Status, type Tone } from '../../ui/Page';
import { withQuery } from '../../platform/Views';
import { States } from '../billing/PaymentsFrame';
import { count, FilterFold, Loaded, LoadError, NoAccess } from '../billing/shared';
import '../../styles/exchange.css';
import { useLog, useOptions, useOverview } from './data';
import { DeliveryList } from './Deliveries';
import { ExchangeFrame, useExchangeView } from './Frame';
import { FileSetup } from './SetupPage';
import { ReviewList } from './Review';
import { FileStatus, nameOf, paths, period } from './shared';
import { PrepareFile, ReceiveFile, RecordByHand, type Start } from './start';
import type { CalendarItem, FileRow, Options, Overview } from './types';

const TABS = ['due', 'rows', 'deliveries', 'files'] as const;
type Tab = (typeof TABS)[number];
const OLD: Record<string, Tab> = { overview: 'due', review: 'rows', log: 'files' };

export function ExchangePage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const { view } = useExchangeView(); const old = view === 'setup' ? null : params.get('tab'); const file = params.get('file');
  if (!can('exchange_file.view')) return <Page><NoAccess what="see health plan files" /></Page>;
  // Links in tasks and messages written before the pages had addresses of their own.
  if (file) return <Navigate replace to={paths.file(file)} />;
  if (old === 'setup') return <Navigate replace to={params.get('profile') ? paths.plan(params.get('profile')!) : withQuery(paths.setup, params.get('newFor') ? `newFor=${params.get('newFor')}` : '')} />;
  if (old === 'settings' || old === 'connections') return <Navigate replace to={paths.setupTab(old === 'settings' ? 'rules' : 'connections')} />;
  return view === 'setup' ? <FileSetup /> : <Files />;
}

function Files() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const options = useOptions(); const overview = useOverview(); const o = options.data; const c = overview.data?.counts;
  const asked = params.get('tab') ?? ''; const start: Start = { kind: params.get('kind'), payer: params.get('payer'), from: params.get('from'), to: params.get('to') };
  const [open, setOpen] = useState<{ what: 'receive' | 'prepare' | 'hand'; start: Start } | null>(asked === 'receive' || asked === 'send' ? { what: asked === 'send' ? 'prepare' : 'receive', start } : null);
  const rows = can('exchange_file.edit') || can('exchange_file.create'); const tab: Tab = TABS.includes(asked as Tab) && (asked !== 'rows' || rows) ? (asked as Tab) : OLD[asked] && (OLD[asked] !== 'rows' || rows) ? OLD[asked]! : 'due';
  const go = (key: string) => setParams(key === 'due' ? {} : { tab: key }); const close = () => { setOpen(null); if (asked === 'receive' || asked === 'send') setParams({}, { replace: true }); };
  const items = [...(o?.can.send ? [{ key: 'hand', label: 'Record a manual file', onClick: () => setOpen({ what: 'hand', start: {} }) }] : [])];
  return (
    <ExchangeFrame actions={<><MoreActions items={items}>{o?.can.receive && <Button onClick={() => setOpen({ what: 'receive', start: {} })}>Receive file</Button>}</MoreActions>{o?.can.send && o.can.receive && <Button type="primary" onClick={() => setOpen({ what: 'prepare', start: {} })}>Prepare file</Button>}</>}>
      <States<Tab> value={tab} go={go} options={[{ value: 'due', label: 'Due', count: c?.overdue, late: true }, rows && { value: 'rows', label: 'Rows to review', count: c?.review }, { value: 'deliveries', label: 'Deliveries', count: c?.deliveries, late: true }, { value: 'files', label: 'All files' }]} />
      <Loaded query={options} title="Could not load health plan files">{(opts) => <>
        {tab === 'due' && <Loaded query={overview} rows={8} title="Could not load the calendar">{(d) => <Due data={d} options={opts} open={(what, s) => setOpen({ what, start: s })} />}</Loaded>}
        {tab === 'rows' && <ReviewList options={opts} />}
        {tab === 'deliveries' && <DeliveryList options={opts} />}
        {tab === 'files' && <Log options={opts} />}
      </>}</Loaded>
      {o && open?.what === 'receive' && <ReceiveFile options={o} start={open.start} onClose={close} />}
      {o && open?.what === 'prepare' && <PrepareFile options={o} start={open.start} onClose={close} />}
      {o && open?.what === 'hand' && <RecordByHand options={o} onClose={close} />}
    </ExchangeFrame>
  );
}

const STAGE: Record<string, [Tone, string]> = { building: ['info', 'In progress'], errors: ['warn', 'Errors to fix'], ready: ['info', 'Ready to send'], sent: ['info', 'Sent'], received: ['good', 'Received'], reported: ['good', 'Confirmed by plan'], rejected: ['bad', 'Rejected by plan'], overdue: ['bad', 'Overdue'] };
const stageTag = (i: CalendarItem) => { const [tone, words] = STAGE[i.stage] ?? (['none', i.direction === 'inbound' ? 'Expected' : 'Not started'] as [Tone, string]); return <Status tone={tone}>{i.stage === 'errors' ? `${count(i.rowsToFix, 'row')} to fix` : words}</Status>; };

function Due({ data, options, open }: { data: Overview; options: Options; open: (what: 'receive' | 'prepare', start: Start) => void }) {
  const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const show = params.get('show') === 'all' ? 'all' : 'open'; const payer = params.get('payer'); const kind = params.get('kind');
  const set = (k: string, v?: string | null) => setParams((now) => { const next = new URLSearchParams(now); if (v) next.set(k, v); else next.delete(k); return next; });
  const rows = data.calendar.filter((i) => (show === 'all' || i.state !== 'done') && (!payer || i.payerId === payer) && (!kind || i.kind === kind)); const start = (i: CalendarItem): Start => ({ kind: i.kind, payer: i.payerId, from: i.periodStart, to: i.periodEnd });
  const unsure = rows.length > 1 && rows.every((i) => !i.timingConfirmed); const may = (i: CalendarItem) => Boolean(i.file) || (options.can.receive && (i.direction === 'inbound' || options.can.send)); const plans = [...new Map(data.calendar.map((i) => [i.payerId, i.payerName])).entries()];
  return <>
    <Notice of={[!data.calendar.length && !options.profiles.some((p) => p.payer_id) && { tone: 'info', title: 'No health plan has a file setup', action: options.can.createSetup && <Button size="small" onClick={() => void navigate(paths.setup)}>Set up files</Button> }]} />
    <div className="ss-list-toolbar">
      <Select aria-label="Status" value={show} onChange={(v) => set('show', v === 'all' ? v : null)} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      <FilterFold active={[payer, kind].filter(Boolean).length}>
        {plans.length > 1 && <Select allowClear aria-label="Health plan" placeholder="Health plan" value={payer ?? undefined} onChange={(v) => set('payer', v)} showSearch={searchBox(plans.length)} options={plans.map(([value, label]) => ({ value, label }))} />}
        <Select allowClear aria-label="File type" placeholder="File type" value={kind ?? undefined} onChange={(v) => set('kind', v)} options={options.files.map((f) => ({ value: f.id, label: f.name }))} />
      </FilterFold>
    </div>
    {unsure && <p className="ss-quiet">The plans have not confirmed these due dates.</p>}
    <DataTable<CalendarItem> className="pg-rows" rowKey="key" dataSource={rows} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Status', ...(plans.length > 1 ? ['Health plan'] : []), 'Due']} locale={{ emptyText: <Nothing sign="check" title="No files due" /> }}
      opens={{ when: may, run: (i) => (i.file ? void navigate(paths.file(i.file.id)) : open(i.direction === 'inbound' ? 'receive' : 'prepare', start(i))) }}
      columns={[
        { title: 'File', key: 'f', render: (_, i) => <><b>{i.kindName}</b><span className="bl-under">{i.direction === 'inbound' ? 'From the plan' : 'To the plan'}{i.file ? `, ${i.file.number}` : ''}</span></> },
        { title: 'Health plan', key: 'p', render: (_, i) => i.payerName },
        { title: 'Due', key: 'd', render: (_, i) => <><span className="bl-nowrap"><span className="exch-due">Due </span>{i.windowStart && i.windowStart !== i.due ? `${formatDate(i.windowStart)} – ` : ''}{formatDate(i.due)}</span>{!i.timingConfirmed && !unsure && <span className="bl-under">Due date not confirmed</span>}</> },
        { title: 'Period', key: 'r', render: (_, i) => <span className="bl-nowrap">{period(i.periodStart, i.periodEnd)}</span> },
        { title: 'Status', key: 's', render: (_, i) => stageTag(i) },
      ]} />
  </>;
}

function Log({ options }: { options: Options }) {
  const { picklist } = useMeta(); const [params, setParams] = useSearchParams(); const get = (k: string) => params.get(k) ?? undefined; const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const set = (changes: Record<string, string | null | undefined>) => { setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k); return next; }); setPage(1); };
  const [from, to] = [get('from'), get('to')]; const list = useLog({ direction: get('direction'), kind: get('kind'), payerId: get('payer'), status: get('status'), from, to, q, page, pageSize: 25 }); const active = ['direction', 'kind', 'payer', 'status', 'from'].filter(get).length; const statuses = picklist('exchange_file_status')?.options ?? [];
  const columns: NonNullable<TableProps<FileRow>['columns']> = [
    { title: 'File', key: 'n', render: (_, f) => <><b>{nameOf(options, f.kind)}{(f.version ?? 1) > 1 ? `, version ${f.version}` : ''}</b><span className="bl-under">{[f.direction === 'inbound' ? 'From the plan' : 'To the plan', f.number, f.practice && !f.deleted_at && 'practice'].filter(Boolean).join(', ')}</span></> },
    { title: 'Health plan', key: 'p', render: (_, f) => f.payer_name }, { title: 'Period', key: 'r', render: (_, f) => <span className="bl-nowrap">{period(f.period_start, f.period_end)}</span> },
    { title: 'Status', key: 's', render: (_, f) => (f.deleted_at ? <Status tone="none">Removed</Status> : <FileStatus file={{ ...f, practice: null }} />) },
    { title: 'Date', key: 'c', render: (_, f) => <span className="bl-nowrap">{formatDate(f.delivered_at ?? f.created_at)}</span> },
    { title: 'Rows', key: 'w', align: 'right', render: (_, f) => f.row_count }, { title: 'Rows to fix', key: 'e', align: 'right', render: (_, f) => (f.deleted_at ? null : f.rows_to_fix || null) },
  ];
  return <>
    <div className="ss-list-toolbar">
      <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="File name, number or hash" aria-label="Search files" value={text} onChange={(e) => setText(e.target.value)} />
      <FilterFold active={active}>
        <Select allowClear aria-label="Direction" placeholder="Direction" value={get('direction')} onChange={(v: string) => set({ direction: v })} options={(picklist('exchange_direction')?.options ?? []).map((x) => ({ value: x.value, label: x.label }))} />
        <Select allowClear aria-label="File type" placeholder="File type" value={get('kind')} onChange={(v: string) => set({ kind: v })} options={options.files.map((f) => ({ value: f.id as string, label: f.name }))} />
        <Select allowClear aria-label="Health plan" placeholder="Health plan" value={get('payer')} onChange={(v: string) => set({ payer: v })} showSearch={searchBox(options.payers.length)} options={options.payers.map((p) => ({ value: p.id, label: p.name }))} />
        <Select allowClear aria-label="Status" placeholder="Status" value={get('status')} onChange={(v: string) => set({ status: v })} showSearch={searchBox(statuses.length)} options={statuses.map((x) => ({ value: x.value, label: x.label }))} />
        <DatePicker.RangePicker className="exch-range" aria-label="Period" format={DATE_FORMATS} placeholder={['Period', 'to']} value={from && to ? [dayjs(from), dayjs(to)] : null} onChange={(d) => set({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />
      </FilterFold>
      {(active > 0 || q) && <Button type="text" onClick={() => { setText(''); set({ direction: null, kind: null, payer: null, status: null, from: null, to: null }); }}>Clear</Button>}
    </div>
    {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load files" /> : <DataTable<FileRow> className="pg-rows" rowKey="id" loading={list.isLoading} dataSource={list.data?.files ?? []} columns={columns} scroll={{ x: 'max-content' }} opens={{ to: (f) => paths.file(f.id) }} cards={['Period', 'Status']} locale={{ emptyText: <Nothing sign={active || q ? 'search' : 'check'} title={active || q ? 'No files found' : 'No files'} /> }}
      pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false, showTotal: (t) => count(t, 'file') }} />}
  </>;
}
