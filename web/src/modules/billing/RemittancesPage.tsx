// Remittances: what payers say they paid, split by what is left to do: lines to post, lines without a charge, payments the bank has not shown yet.
// Follows the remittance lists of the leading claim products: claims posted and claims to post stand in each row. Older links with ?show= still work.
import { App, Button, Input, InputNumber, Select, Tabs } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Head, MoreActions, Nothing, Page } from '../../ui/Page';
import { listAll, useAll } from './data';
import { whyOpen } from './remitShared';
import { Service } from './Service';
import { count, errorText, label, LoadError, Money, MoreFilters, NoAccess, paths, PickTag, saveCsv, usePhone, usePickLabel } from './shared';
import type { RemitLine, Remittance } from './types';

type Tab = 'post' | 'unmatched' | 'deposit' | 'all';
const TABS: Tab[] = ['post', 'unmatched', 'deposit', 'all'];
const OF: Record<Exclude<Tab, 'unmatched'>, Filter[]> = { post: [{ field: 'to_post', op: 'eq', value: true }], deposit: [{ field: 'status', op: 'ne', value: 'reconciled' }], all: [] };
const EMPTY: Record<Tab, string> = { post: 'Nothing to post', unmatched: 'Every line has its charge', deposit: 'Every payment is reconciled', all: 'No remittances yet' };
/** Older links, and the lists that now have a page of their own. */
const MOVED: Record<string, string> = { credits: paths.unapplied, batches: paths.paymentBatches, deposits: paths.deposits, 'to-post': paths.remittances, unmatched: `${paths.remittances}?tab=unmatched`, unreconciled: `${paths.remittances}?tab=deposit`, all: `${paths.remittances}?tab=all` };

export function RemittancesPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const batch = params.get('batch'); const moved = MOVED[params.get('show') ?? ''];
  if (batch) return <Navigate replace to={paths.paymentBatch(batch)} />;
  if (params.get('add') === '1') return <Navigate replace to={paths.addRemittance} />;
  if (moved) return <Navigate replace to={moved} />;
  return can('remittance.view') ? <List /> : <Page><NoAccess what="see remittances" /></Page>;
}

const KEYS = ['payer', 'status', 'source', 'from', 'to', 'least', 'most'] as const; type Key = (typeof KEYS)[number];
function List() {
  const { can, picklist } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const phone = usePhone(); const pick = usePickLabel(); const [params, setParams] = useSearchParams(); const lines = can('remittance_line.view');
  const asked = params.get('tab') as Tab; const tab: Tab = TABS.includes(asked) && (asked !== 'unmatched' || lines) ? asked : 'post'; const p = Object.fromEntries(KEYS.map((k) => [k, params.get(k)])) as Record<Key, string | null>;
  const [text, setText] = useState(params.get('q') ?? ''); const [q, setQ] = useState(text); const [page, setPage] = useState(1); const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const update = (changes: Partial<Record<Key | 'tab', string | null>>) => { setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }); setPage(1); };
  const filters: Filter[] = [
    ...(p.payer ? [{ field: 'payer_id', op: 'eq' as const, value: p.payer }] : []), ...(p.status ? [{ field: 'status', op: 'eq' as const, value: p.status }] : []), ...(p.source ? [{ field: 'source', op: 'eq' as const, value: p.source }] : []),
    ...(p.from && p.to ? [{ field: 'payment_date', op: 'between' as const, value: [p.from, p.to] }] : []), ...(p.least ? [{ field: 'total_paid', op: 'gte' as const, value: Number(p.least) }] : []), ...(p.most ? [{ field: 'total_paid', op: 'lte' as const, value: Number(p.most) }] : []),
  ];
  const of = (t: Tab) => (t === 'unmatched' ? [] : OF[t]); const ask = { q: q || undefined, filters: [...of(tab), ...filters], sort: [{ field: 'payment_date', dir: tab === 'post' ? 'asc' as const : 'desc' as const }, { field: 'number', dir: 'desc' as const }] };
  const list = useRecords('remittance', { ...ask, page, pageSize: 50 }, tab !== 'unmatched'); const toPost = useRecords('remittance', { filters: OF.post, pageSize: 1 }); const toBank = useRecords('remittance', { filters: OF.deposit, pageSize: 1 }); const open = useRecords('remittance_line', { filters: [{ field: 'service_line_id', op: 'is_empty' }], pageSize: 1 }, lines);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view')); const rows = (list.data?.records ?? []) as Remittance[]; const on = filters.length; const names = (payers.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const options = (k: string) => (picklist(k)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const one = (key: Key, name: string, list: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} onChange={(v?: string) => update({ [key]: v ?? null })} showSearch={searchBox(list.length)} options={list} />;
  const main = [one('payer', 'Payer', names), <DatePicker.RangePicker key="d" aria-label="Payment date" format={DATE_FORMATS} placeholder={['Paid from', 'to']} value={p.from && p.to ? [dayjs(p.from), dayjs(p.to)] : null} onChange={(d) => update({ from: d?.[0]?.format('YYYY-MM-DD') ?? null, to: d?.[1]?.format('YYYY-MM-DD') ?? null })} />];
  const money = (key: Key, name: string) => <InputNumber key={key} className="ss-full" min={0} precision={2} prefix="$" placeholder={name} aria-label={name} value={p[key] ? Number(p[key]) : null} onChange={(v) => update({ [key]: v ? String(v) : null })} />;
  const rest = [one('status', 'Status', options('remit_status')), one('source', 'Came as', options('remit_source')), money('least', 'Paid at least'), money('most', 'Paid at most')]; const restOn = [p.status, p.source, p.least, p.most].filter(Boolean).length;
  const clear = () => { setText(''); setQ(''); update(Object.fromEntries(KEYS.map((k) => [k, null]))); };
  const exportCsv = async () => {
    setBusy(true);
    try {
      const all = await listAll<Remittance>('remittance', ask, 10000);
      saveCsv(`remittances-${agencyToday()}.csv`, ['Number', 'Payer', 'Check or EFT number', 'Payment date', 'Method', 'Came as', 'Paid', 'Paid on claims', 'Provider adjustments', 'Claims posted', 'Claims to post', 'Posted', 'Not posted', 'Status', 'Deposit date', 'Deposit amount', 'Deposit reference'],
        all.map((r) => [r.number, label(r, 'payer_id', ''), r.payment_reference, r.payment_date, pick('payment_method', r.payment_method), pick('remit_source', r.source), r.total_paid, r.claims_paid, r.provider_adjustment_total, r.claims_done, r.claims_waiting, r.posted, r.unposted, pick('remit_status', r.status), r.deposit_date, r.deposit_amount, r.deposit_reference]));
      message.success(`${count(all.length, 'remittance')} exported`);
    } catch (e) { message.error(errorText(e, 'Export failed.')); } finally { setBusy(false); }
  };
  const tabs = [{ key: 'post', label: <>To post{toPost.data?.total ? <Count n={toPost.data.total} /> : null}</> }, ...(lines ? [{ key: 'unmatched', label: <>Lines without a charge{open.data?.total ? <Count n={open.data.total} /> : null}</> }] : []), { key: 'deposit', label: <>Not reconciled{toBank.data?.total ? <Count n={toBank.data.total} /> : null}</> }, { key: 'all', label: 'All' }];
  return (
    <Page className="ss-list">
      <Head title="Remittances" actions={<><MoreActions items={[...(tab === 'unmatched' ? [] : [{ key: 'x', label: 'Export', disabled: busy, onClick: () => void exportCsv() }]), ...(can('billing_transaction.view') ? [{ key: 'p', label: 'Posted payments', onClick: () => navigate(paths.posted) }] : []), { key: 'u', label: 'Unapplied money', onClick: () => navigate(paths.unapplied) }, ...(can('payment_batch.view') ? [{ key: 'b', label: 'Payment batches', onClick: () => navigate(paths.paymentBatches) }] : []), ...(can('bank_deposit.view') ? [{ key: 'd', label: 'Bank deposits', onClick: () => navigate(paths.deposits) }] : []), { key: 'r', label: 'Posting rules', onClick: () => navigate(paths.postingRules) }]} />{can('billing.post') && <Button type="primary" onClick={() => navigate(paths.addRemittance)}>Add remittance</Button>}</>} />
      <Tabs className="ss-view-tabs" activeKey={tab} onChange={(t) => update({ tab: t === 'post' ? null : t })} items={tabs} />
      {tab === 'unmatched' ? <Unmatched /> : <>
        <div className="ss-list-toolbar">
          <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Number or check" aria-label="Search remittances" value={text} onChange={(e) => setText(e.target.value)} />
          {phone ? <MoreFilters active={on}>{main}{rest}</MoreFilters> : <>{main}<MoreFilters active={restOn}>{rest}</MoreFilters></>}{(on > 0 || q) && <Button type="text" onClick={clear}>Clear</Button>}
        </div>
        {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load remittances" /> : (
          <DataTable<Remittance> opens={{ to: (r) => paths.remittance(r.id) }} rowKey="id" loading={list.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Paid', 'Paid on', 'Claims', 'Status']} locale={{ emptyText: <Nothing title={on || q ? 'Nothing found' : EMPTY[tab]} /> }}
            pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'remittance') }} columns={[
              { title: 'Remittance', key: 'n', render: (_, r) => <><b className="ss-keep">{r.number}</b><span className="bl-under">{pick('remit_source', r.source)}</span></> },
              { title: 'Payer', key: 'p', render: (_, r) => <><span className="bl-payer">{label(r, 'payer_id', r.payer_name_on_file ?? 'No payer')}</span>{r.payment_reference && <span className="bl-under">{pick('payment_method', r.payment_method)} {r.payment_reference}</span>}</> },
              { title: 'Paid on', key: 'd', render: (_, r) => <span className="ss-keep">{formatDate(r.payment_date)}</span> },
              { title: 'Claims', key: 'c', render: (_, r) => <ClaimsLeft r={r} /> },
              { title: 'Status', key: 's', render: (_, r) => <PickTag list="remit_status" value={r.status} fallback="New" /> },
              ...(tab === 'deposit' ? [{ title: 'Deposit', key: 'b', align: 'right' as const, render: (_: unknown, r: Remittance) => (r.deposit_amount === null || r.deposit_amount === undefined ? 'None yet' : <Money value={r.deposit_amount} />) }] : [{ title: 'Not posted', key: 'u', align: 'right' as const, render: (_: unknown, r: Remittance) => (Math.abs(Number(r.unposted ?? 0)) > 0.004 ? <Money value={r.unposted} /> : 'None') }]),
              { title: 'Paid', key: 'a', align: 'right', render: (_, r) => <Money value={r.total_paid} strong /> },
            ]} />
        )}
      </>}
    </Page>
  );
}

function ClaimsLeft({ r }: { r: Remittance }) {
  const done = Number(r.claims_done ?? 0); const left = Number(r.claims_waiting ?? 0); if (!done && !left) return <>None</>;
  return <>{left ? `${left} to post` : `${done} posted`}{left > 0 && done > 0 && <span className="bl-under">{done} posted</span>}</>;
}

function Unmatched() {
  const [page, setPage] = useState(1); const list = useRecords('remittance_line', { filters: [{ field: 'service_line_id', op: 'is_empty' }], sort: [{ field: 'created_at', dir: 'desc' }], page, pageSize: 50 });
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load the lines" />;
  return (
    <DataTable<RemitLine> opens={{ to: (l) => `${paths.remittance(l.remittance_id)}?tab=unmatched` }} rowKey="id" loading={list.isLoading} dataSource={(list.data?.records ?? []) as RemitLine[]} scroll={{ x: 'max-content' }} cards={['Paid', 'Service', 'Why']} locale={{ emptyText: <Nothing title={EMPTY.unmatched} /> }}
      pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'line') }} columns={[
        { title: 'Name from payer', key: 'm', render: (_, l) => <><b className="ss-keep">{l.patient_name ?? 'No name'}</b><span className="bl-under">{l.claim_number_on_file ?? l.payer_claim_number ?? ''}</span></> }, { title: 'Remittance', key: 'r', render: (_, l) => label(l, 'remittance_id', '') },
        { title: 'Service', key: 's', render: (_, l) => <>{formatDate(l.service_date)}<span className="bl-under"><Service row={l} short inline /></span></> }, { title: 'Why', key: 'w', render: (_, l) => <span className="bl-needs">{whyOpen(l)}</span> },
        { title: 'Billed', key: 'b', align: 'right', render: (_, l) => <Money value={l.billed} /> }, { title: 'Paid', key: 'p', align: 'right', render: (_, l) => <Money value={l.paid} strong /> },
      ]} />
  );
}
