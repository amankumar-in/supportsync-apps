// Batches: the claim files, split by where each stands. Follows the submission queue of the leading clearinghouses: what waits to be sent
// comes first, and for each file sent the answers are counted in its row. Older links with ?show= still open the right tab.
import { PageSwitch } from '../../shell/PageSwitch';
import { App, Button, Input, Modal, Tabs, Tag, type TableProps } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { fromAgencyWall } from '../../lib/agencyTime';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { Icon } from '../../ui/Icon';
import { Count, Head, MoreActions, Notice, Nothing, Page, Status } from '../../ui/Page';
import { AckImportDrawer } from './AckImport';
import { useBillingRefresh, useSettings } from './data';
import { useMakeBatches } from './makeBatches';
import { AgeTag, count, errorText, FilterFold, label, LoadError, Money, NoAccess, PickTag, paths, useListExport } from './shared';
import type { Batch } from './types';
import { PayerFilter, usePayers } from './payerFilter';

const TABS = ['ready', 'waiting', 'answered', 'problems', 'all'] as const;
type Tab = (typeof TABS)[number];
const OLD: Record<string, Tab> = { prepared: 'ready', acknowledged: 'answered' };
const STATES: Record<Tab, string[] | null> = { ready: ['prepared', 'stopped'], waiting: ['transmitted'], answered: ['acknowledged'], problems: ['failed', 'rejected'], all: null };
const EMPTY: Record<Tab, string> = { ready: 'No batches ready to send', waiting: 'No batches waiting for the payer', answered: 'No answered batches', problems: 'No failed or rejected batches', all: 'No batches' };
const filtersOf = (tab: Tab): Filter[] => (STATES[tab] ? [{ field: 'status', op: 'in', value: STATES[tab] }] : []);

/** How the payer answered the claims of a batch, counted. */
export function answers(b: Batch): string {
  const yes = Number(b.accepted_count ?? 0); const no = Number(b.rejected_count ?? 0); const open = Math.max(0, Number(b.claim_count ?? 0) - yes - no);
  if (!b.sent_at || b.usage_indicator !== 'Production') return ''; if (!yes && !no) return b.ack_999_result ? 'File accepted' : b.ack_ta1_result ?? 'None yet';
  return [yes && `${yes} accepted`, no && `${no} rejected`, open && `${open} waiting`].filter(Boolean).join(', ');
}

/** Where a batch stands, with what the payer said about its claims: "Acknowledged" alone would hide a rejected or an unanswered one. */
export function BatchStatus({ batch: b }: { batch: Batch }) {
  const yes = Number(b.accepted_count ?? 0); const no = Number(b.rejected_count ?? 0); const open = Math.max(0, Number(b.claim_count ?? 0) - yes - no);
  if (b.status !== 'acknowledged') return <PickTag list="billing_batch_status" value={b.status} />;
  if (no) return <Status tone="bad">{`${count(no, 'claim')} rejected`}</Status>;
  return open ? <Status tone="info">{yes ? `${count(open, 'claim')} not answered` : 'File accepted, claims not answered'}</Status> : <Status tone="good">All claims accepted</Status>;
}

export function BatchesPage() { return useMeta().can('claim.view') ? <BatchList /> : <Page><NoAccess what="see claim batches" /></Page>; }
function BatchList() {
  const { can, meta } = useMeta(); const tz = meta.agency.timezone; const { message } = App.useApp(); const refresh = useBillingRefresh(); const settings = useSettings(); const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? params.get('show') ?? ''; const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : OLD[asked] ?? 'ready'; const payer = params.get('payer'); const from = params.get('from'); const to = params.get('to');
  const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [importing, setImporting] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const narrow = (changes: Record<string, string | null | undefined>) => { setParams((now) => { const next = new URLSearchParams(now); next.delete('show'); next.set('tab', tab); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }); setPage(1); };
  const unanswered = tab === 'waiting' && params.get('unanswered') === '1';
  const payers = usePayers(); const canSubmit = can('billing.submit'); const filters: Filter[] = [...filtersOf(tab), ...(unanswered ? [{ field: 'unacknowledged', op: 'in' as const, value: ['yes'] }] : []), ...payers.filter(payer), ...(from && to ? [{ field: 'created_at', op: 'between' as const, value: [fromAgencyWall(dayjs(from).startOf('day'), tz), fromAgencyWall(dayjs(to).endOf('day'), tz)] }] : [])];
  const files = useListExport(); const list = useRecords('billing_batch', { q: q || undefined, filters, sort: [{ field: 'created_at', dir: tab === 'waiting' ? 'asc' : 'desc' }], page, pageSize: 25 });
  const ready = useRecords('billing_batch', { filters: filtersOf('ready'), pageSize: 1 }).data?.total; const waiting = useRecords('billing_batch', { filters: filtersOf('waiting'), pageSize: 1 }).data?.total; const problems = useRecords('billing_batch', { filters: filtersOf('problems'), pageSize: 1 }).data?.total;
  const { batchAll } = useMakeBatches(async (_, run) => { setBusy(true); try { await run(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); refresh(); } });
  const rows = (list.data?.records ?? []) as Batch[]; const filtered = Boolean(q || payer || from || unanswered); const usage = settings.data?.settings.edi.usageIndicator;
  const columns: NonNullable<TableProps<Batch>['columns']> = [
    { title: 'Batch', key: 'n', render: (_, b) => <><b className="ss-keep">{b.number}</b>{b.usage_indicator !== 'Production' && <span className="bl-under">Test file</span>}</> },
    { title: 'Payer', key: 'p', render: (_, b) => label(b, 'payer_id') },
    ...(tab !== 'problems' && tab !== 'all' ? [] : [{ title: 'Status', key: 's', render: (_: unknown, b: Batch) => <BatchStatus batch={b} /> }]),
    ...((tab === 'ready' || tab === 'problems') && rows.some((b) => b.error) ? [{ title: 'Problem', key: 'e', render: (_: unknown, b: Batch) => <span className="bl-needs">{b.error}</span> }] : []),
    ...(tab === 'ready' ? [] : [{ title: 'Payer’s answer', key: 'a', render: (_: unknown, b: Batch) => <span className={b.rejected_count ? 'bl-attention' : undefined}>{answers(b)}</span> }]),
    { title: 'Created', key: 'cr', render: (_, b) => <span className="bl-nowrap">{formatDateTime(b.created_at)}</span> },
    ...(tab === 'ready' ? [] : [{ title: 'Sent', key: 'sent', render: (_: unknown, b: Batch) => b.sent_at && <><span className="bl-nowrap">{formatDateTime(b.sent_at)}</span><span className="bl-under">{label(b, 'sent_by', '')}</span></> }]),
    ...(tab === 'waiting' ? [{ title: 'Waiting', key: 'age', render: (_: unknown, b: Batch) => <AgeTag since={b.sent_at} /> }] : []),
    { title: 'Submission method', key: 'tr', render: (_, b) => <PickLabel list="billing_transport" value={b.transport} /> },
    { title: 'Claims', key: 'c', align: 'right', render: (_, b) => b.claim_count ?? 0 },
    { title: 'Charged', key: 't', align: 'right', render: (_, b) => <Money value={b.total_charge} /> },
  ];
  const waits = useQuery({ queryKey: ['coverage-waiting'], enabled: can('service_line.view') && tab === 'ready', queryFn: () => act<{ charges: number; dates: Uncovered[] }>('count_charges_waiting_for_coverage', {}) });
  const unchecked = waits.data?.charges ?? 0; const [checking, setChecking] = useState(false); const [listing, setListing] = useState(false); const go = useNavigate();
  const checkAll = async () => {
    setChecking(true);
    try {
      const out = await act<{ batches: string[]; members: number }>('check_coverage_of_waiting_charges', {});
      void message.success(`Checking ${count(out.members, 'member')}`); go(`/eligibility?batch=${out.batches[0]}`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The check could not be started.'); } finally { setChecking(false); }
  };
  const tabOf = (key: Tab, words: string, n?: number, late?: boolean) => ({ key, label: <>{words}{n ? <Count n={n} tone={late ? 'late' : undefined} /> : null}</> });
  const importItem = { key: 'import', label: 'Import acknowledgment', onClick: () => setImporting(true) };
  return (
    <Page className="ss-list">
      <Head title="Batches" about={<PageSwitch />} actions={<><MoreActions items={[...(can('billing.post') ? [importItem] : []), ...files('billing_batch', { q: q || undefined, filters, sort: [{ field: 'created_at', dir: tab === 'waiting' ? 'asc' : 'desc' }] }, ['number', 'payer_id', 'route', 'transport', 'status', 'claim_count', 'total_charge', 'created_at', 'sent_at', 'sent_by', 'ack_999_result', 'accepted_count', 'rejected_count'])]} />{canSubmit && <Button type="primary" loading={busy} onClick={() => void batchAll()}>Create batches</Button>}</>} />
      <Notice of={[usage === 'T' && { tone: 'warn', title: 'Files are marked as tests', why: 'Payers do not pay claims in test files. An administrator changes this in Billing setup, under Connections.' },
        unchecked > 0 && { tone: 'warn', title: `${count(unchecked, 'charge')} ${unchecked === 1 ? 'waits' : 'wait'} for an eligibility check`, why: 'A claim is created after eligibility is checked for the date of service.', action: <Button size="small" onClick={() => setListing(true)}>Review dates</Button> }]} />
      <Modal open={listing} width={720} title="Dates of service without an eligibility check" onCancel={() => setListing(false)} okText="Check eligibility" confirmLoading={checking} onOk={() => void checkAll()} footer={can('eligibility.run') ? undefined : null}>
        <DataTable<Uncovered> rowKey="id" size="middle" dataSource={waits.data?.dates ?? []} opens={{ to: (r) => `/billing/charges?charge=${r.id}` }} cards={['Date of service', 'Payer']} pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
          columns={[{ title: 'Member', render: (_, r) => <b>{r.member}</b> }, { title: 'Date of service', render: (_, r) => formatDate(r.service_date) }, { title: 'Payer', dataIndex: 'payer' }]} />
      </Modal>
      <Tabs className="ss-view-tabs" activeKey={tab} onChange={(k) => narrow({ tab: k, unanswered: null })} items={[tabOf('ready', 'Ready to send', ready), tabOf('waiting', 'Submitted', waiting), tabOf('answered', 'Payer responded'), tabOf('problems', 'Problems', problems, true), tabOf('all', 'All')]} />
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Batch or file name" aria-label="Search batches" value={text} onChange={(e) => setText(e.target.value)} />
        <FilterFold active={[payer, from].filter(Boolean).length}>
          <PayerFilter value={payer} onChange={(v) => narrow({ payer: v })} />
          <DatePicker.RangePicker aria-label="Created between" format={DATE_FORMATS} placeholder={['Created from', 'to']} value={from && to ? [dayjs(from), dayjs(to)] : null} onChange={(d) => narrow({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />
        </FilterFold>
        {unanswered && <Tag closable onClose={() => narrow({ unanswered: null })}>Not acknowledged</Tag>}
        {filtered && <Button type="text" onClick={() => { setText(''); narrow({ payer: null, from: null, to: null, unanswered: null }); }}>Clear</Button>}
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load batches" /> : (
        <DataTable<Batch> rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }} opens={{ to: (b) => paths.batch(b.id) }}
          cards={tab === 'ready' ? ['Payer', 'Problem', 'Submission method', 'Claims', 'Charged'] : tab === 'waiting' ? ['Payer', 'Waiting', 'Payer’s answer', 'Claims', 'Charged'] : ['Payer', 'Status', 'Payer’s answer', 'Sent', 'Charged']}
          locale={{ emptyText: <Nothing title={filtered ? 'No batches found' : EMPTY[tab]} /> }}
          pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false, showTotal: (t) => count(t, 'batch', 'batches') }} />
      )}
      <AckImportDrawer open={importing} onClose={() => setImporting(false)} />
    </Page>
  );
}
interface Uncovered { id: string; member: string; payer: string; service_date: string }
function PickLabel({ list, value }: { list: string; value: unknown }) { const { option } = useMeta(); return <>{value ? option(list, value)?.label ?? String(value) : ''}</>; }
