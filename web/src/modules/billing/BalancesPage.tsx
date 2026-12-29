// Money left on charges, and what waits for a second person: open balances chosen together for one write-off request, and the write-offs and refunds to approve.
// What is open stands on the tray of Billing with its total, and beside it what is old: the aging of a receivables page (Stripe's and Midday's invoices).
import { HomeFrame, States } from './PaymentsFrame';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { Service } from './Service';
import { count, FormDialog, LoadError, Money, money, MoreFilters, paths, PickTag, ReasonField, ReasonModal, usePhone, type ReasonRequest, useExportMenu } from './shared';
import type { LedgerEntry } from './types';
import { WriteOffMany } from './WriteOff';
import { askedPayer, PayerFilter } from './payerFilter';

interface Balance { id: string; number: string; member_id: string; member_name: string; payer_name: string | null; claim_id: string | null; claim_number: string | null; service_date: string; service_code: string | null; charge: number; balance: number; self_pay: boolean; age_days: number }
type Pending = LedgerEntry & { claim_number: string | null; member_name: string | null };
interface Requests { requests: Pending[]; canApprove: boolean; twoPeople: boolean }

const TILES = ['open', 'old', 'older', 'approve'] as const; type Tile = (typeof TILES)[number];
/** From how many days on a tile counts a balance. */
const SINCE: Partial<Record<Tile, number>> = { old: 60, older: 90 };
const listOf = (asked: Record<string, unknown>) => () => act<{ balances: Balance[]; total: number | null }>('list_open_balances', asked);
export function BalancesPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const canAsk = can('billing.request_write_off'); const canDecide = can('billing.write_off'); const lists = can('service_line.view');
  const pending = useBilling<Requests>(['write-offs-pending'], '/write-offs/pending', { enabled: canAsk || canDecide }); const named = params.get('tab') as Tile | null; const tab: Tile = !lists ? 'approve' : named && TILES.includes(named) ? named : 'open';
  const whole = useQuery({ queryKey: ['billing', 'open-balances', undefined, null, undefined, undefined], queryFn: listOf({}), enabled: lists }); const amounts = can('rate.view');
  // The figures are those of all balances, whatever is filtered under them.
  const tile = (key: Tile, label: string) => { const rows = (whole.data?.balances ?? []).filter((r) => r.age_days >= (SINCE[key] ?? 0)); return { value: key, label, count: whole.data ? rows.length : undefined, sum: whole.data ? amounts ? rows.reduce((s, r) => s + r.balance, 0) : null : undefined }; };
  if (!lists && !canAsk && !canDecide) return null;
  const waiting = pending.data?.requests.length ?? 0;
  return (
    <HomeFrame>
      <States value={tab} options={[lists && tile('open', 'Not paid'), lists && tile('old', '60 days or older'), lists && tile('older', '90 days or older'), (canAsk || canDecide) && { value: 'approve' as const, label: 'To approve', count: waiting, sum: lists && !amounts ? null : (pending.data?.requests ?? []).reduce((s, r) => s + size(r), 0) }]} />
      {tab !== 'approve' ? <Open key={tab} canAsk={canAsk} since={SINCE[tab]} /> : <ToApprove query={pending} />}
    </HomeFrame>
  );
}

function Open({ canAsk, since }: { canAsk: boolean; /** The days the chosen tile starts from. */ since?: number }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const phone = usePhone(); const [payer, setPayer] = useState<string>(); const [upTo, setUpTo] = useState<number | null>(null); const [aged, setAge] = useState<number>(); const age = since ?? aged; const [owed, setOwed] = useState<string>(); const [chosen, setChosen] = useState<string[]>([]); const [asking, setAsking] = useState(false);
  const { can } = useMeta(); const amounts = can('rate.view'); const files = useExportMenu(); const asked = { ...askedPayer(payer), ...(upTo ? { max_balance: upTo } : {}), ...(age ? { min_age_days: age } : {}), ...(owed ? { self_pay: owed === 'member' } : {}) };
  const list = useQuery({ queryKey: ['billing', 'open-balances', payer, upTo, age, owed], queryFn: listOf(asked) });
  const rows = list.data?.balances ?? []; const picked = rows.filter((r) => chosen.includes(r.id)); const sum = picked.reduce((s, r) => s + r.balance, 0); const on = [payer, upTo, aged, owed].filter(Boolean).length; const narrow = <T,>(set: (v: T) => void) => (v: T) => { set(v); setChosen([]); };
  const filters = [
    <PayerFilter key="p" value={payer} onChange={narrow(setPayer)} />, <Select key="o" allowClear className="bl-filter" placeholder="Owed by" aria-label="Owed by" value={owed} onChange={narrow(setOwed)} options={[{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }]} />,
    ...(amounts ? [<InputNumber key="b" className="bl-filter" min={0.01} precision={2} prefix="$" placeholder="Balance up to" aria-label="Balance up to" value={upTo} onChange={narrow(setUpTo)} />] : []), ...(since ? [] : [<Select key="a" allowClear className="bl-filter" placeholder="Age" aria-label="Age" value={aged} onChange={narrow(setAge)} options={[30, 60, 90, 120, 180, 365].map((d) => ({ value: d, label: `${d} days or older` }))} />]),
  ];
  return (
    <>
      <div className="ss-list-toolbar">{phone ? <MoreFilters active={on}>{filters}</MoreFilters> : <>{filters.slice(0, 2)}<MoreFilters active={[upTo, aged].filter(Boolean).length}>{filters.slice(2)}</MoreFilters></>}{on > 0 && <Button type="text" onClick={() => { setPayer(undefined); setUpTo(null); setAge(undefined); setOwed(undefined); setChosen([]); }}>Clear</Button>}<span className="ls-sort-slot" /><span className="ss-toolbar-spacer" />{rows.length > 0 && <MoreActions label="More actions for these balances" items={files('/api/billing/lists/open-balances/file', () => asked)} />}</div>
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected balances"><b>{picked.length} selected, {money(sum)}</b><Button size="small" onClick={() => setAsking(true)}>Request write-off</Button><span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setChosen([])}>Clear</Button></div>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load open balances" /> : (
        <DataTable<Balance> opens={{ to: (r) => (r.claim_id ? paths.claim(r.claim_id) : `${paths.charges}?tab=all&charge=${r.id}`) }} rowKey="id" loading={list.isPending} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Charge', 'Owed by', 'Age', 'Balance']} locale={{ emptyText: <Nothing sign={on ? 'search' : 'check'} title={on ? 'Nothing found' : 'No open balances'} /> }}
          rowSelection={canAsk ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (r) => ({ 'aria-label': `Select charge ${r.number}` }) as unknown as Record<string, unknown> } : undefined} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (k) => amounts ? `${count(k, 'balance')}, ${money(list.data?.total ?? 0)}` : count(k, 'balance') }} columns={[
            { title: 'Member', key: 'm', render: (_, r) => <b className="ss-keep">{r.member_name}</b>, sorter: (a, b) => a.member_name.localeCompare(b.member_name) }, { title: 'Charge', key: 'n', render: (_, r) => <><span className="ss-keep">{r.number}</span>{phone ? <span className="bl-under">{formatDate(r.service_date)}, {count(r.age_days, 'day')}</span> : r.service_code && <span className="bl-under"><Service row={r} short inline /></span>}</> },
            { title: 'Service date', key: 'd', render: (_, r) => formatDate(r.service_date), sorter: (a, b) => a.service_date.localeCompare(b.service_date) }, { title: 'Age', key: 'a', render: (_, r) => count(r.age_days, 'day'), sorter: (a, b) => a.age_days - b.age_days }, { title: 'Owed by', key: 'p', render: (_, r) => (r.self_pay ? 'Member' : r.payer_name ?? '') },
            { title: 'Claim', key: 'c', render: (_, r) => r.claim_number ?? 'None' }, ...(amounts ? [{ title: 'Balance', key: 'b', align: 'right' as const, render: (_: unknown, r: Balance) => <Money value={r.balance} strong />, sorter: (a: Balance, b: Balance) => a.balance - b.balance }] : []),
          ]} />
      )}
      {asking && <WriteOffMany n={picked.length} total={sum} onClose={() => setAsking(false)} onRun={async (reason, notes) => {
        const r = await act<{ requested: number; skipped: Array<{ reason: string }> }>('request_write_offs', { service_line_ids: picked.map((x) => x.id), reason, notes }); refresh(); if (!r.requested && r.skipped.length) throw new Error(r.skipped[0]!.reason);
        setChosen([]); message[r.skipped.length ? 'warning' : 'success'](`${count(r.requested, 'write-off')} sent for approval${r.skipped.length ? `. ${r.skipped.length} left out: ${r.skipped[0]!.reason}` : ''}`, r.skipped.length ? 8 : 4);
      }} />}
    </>
  );
}

const size = (r: LedgerEntry) => Math.abs(Number(r.amount ?? 0));
function ToApprove({ query }: { query: { data?: Requests; error: unknown; isLoading: boolean; refetch: () => unknown } }) {
  const { personName, meta } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const [chosen, setChosen] = useState<string[]>([]); const [approving, setApproving] = useState<Pending[] | null>(null); const [deny, setDeny] = useState<ReasonRequest | null>(null);
  const data = query.data; const rows = data?.requests ?? []; const twoPeople = data?.twoPeople !== false; const mayDecide = (r: Pending) => Boolean(data?.canApprove) && !(twoPeople && r.requested_by === meta.user.id); const picked = rows.filter((r) => chosen.includes(r.id)); const sum = (list: Pending[]) => list.reduce((s, r) => s + size(r), 0); const words = (r: Pending) => (r.type === 'refund' ? 'refund' : 'write-off');
  const decide = async (list: Pending[], yes: boolean, note: string) => {
    if (list.length === 1) await billingPost(`/write-offs/${list[0]!.id}/${yes ? 'approve' : 'reject'}`, note ? { note } : {});
    else { const r = await act<{ done: number; failed: Array<{ reason: string }> }>('decide_write_offs', { ids: list.map((x) => x.id), approve: yes, ...(note ? { note } : {}) }); if (r.failed.length) { refresh(); setChosen([]); message.warning(`${r.done} ${yes ? 'approved' : 'denied'}, ${r.failed.length} not changed: ${r.failed[0]!.reason}`, 8); return; } }
    setChosen([]); refresh(); message.success(`${list.length === 1 ? (list[0]!.type === 'refund' ? 'Refund' : 'Write-off') : count(list.length, 'request')} of ${money(sum(list))} ${yes ? 'approved' : 'denied'}`);
  };
  const askDeny = (list: Pending[]) => setDeny({ title: list.length === 1 ? `Deny ${words(list[0]!)}` : `Deny ${count(list.length, 'request')}`, okText: 'Deny', danger: true, onSubmit: (why) => decide(list, false, why) });
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the requests" />;
  return (
    <>
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected requests"><b>{picked.length} selected, {money(sum(picked))}</b><Button data-saves size="small" onClick={() => setApproving(picked)}>Approve</Button><Button size="small" onClick={() => askDeny(picked)}>Deny</Button><span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setChosen([])}>Clear</Button></div>}
      <DataTable<Pending> opens={{ to: (r) => (r.claim_id ? paths.claim(r.claim_id) : r.member_id ? paths.record('member', String(r.member_id)) : null) }} rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Type', 'Amount', 'Note to approver', 'Requested by', 'Decision']} locale={{ emptyText: <Nothing title="Nothing to approve" /> }}
        rowSelection={data?.canApprove ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (r) => ({ disabled: !mayDecide(r), 'aria-label': `Select ${r.number}` }) as unknown as Record<string, unknown> } : undefined} columns={[
          { title: 'Member', key: 'm', render: (_, r) => <><b className="ss-keep">{r.member_name ?? 'No member'}</b>{r.claim_id && <span className="bl-under"><Link to={paths.claim(r.claim_id)}>{r.claim_number}</Link></span>}</> },
          { title: 'Type', key: 't', render: (_, r) => (r.type === 'refund' ? 'Member refund' : <>Write-off<span className="bl-under"><PickTag list="write_off_reason" value={r.write_off_reason} /></span></>) }, { title: 'Note to approver', key: 'n', render: (_, r) => <span className="bl-needs">{r.notes ?? ''}</span> },
          { title: 'Requested by', key: 'b', render: (_, r) => <>{personName(r.requested_by) || 'Unknown'}<span className="bl-under">{formatDate(r.created_at)}</span></> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={size(r)} strong /> },
          { title: 'Decision', key: 'd', render: (_, r) => (mayDecide(r) ? <span className="bl-row"><Button data-saves size="small" onClick={() => setApproving([r])}>Approve</Button><MoreActions label={`More actions for ${r.number}`} items={[{ key: 'no', label: 'Deny', danger: true, onClick: () => askDeny([r]) }]} /></span> : <Status tone="none">{r.requested_by === meta.user.id ? 'Another person decides' : 'Waiting'}</Status>) },
        ]} />
      {approving && <FormDialog<{ note?: string }> title={approving.length === 1 ? `Approve ${words(approving[0]!)}` : `Approve ${count(approving.length, 'request')}`} ok={`Approve ${money(sum(approving))}`} about="This is posted to the ledger under your name. Only a reversing entry can undo it." onClose={() => setApproving(null)} onSave={(v) => decide(approving, true, v.note?.trim() ?? '')}><ReasonField name="note" label="Note" optional /></FormDialog>}
      <ReasonModal request={deny} onClose={() => setDeny(null)} />
    </>
  );
}

/** Kept here so that the field stands once: how a payer gets its money back. */
export const ReturnFields = () => (
  <>
    <Form.Item name="method" label="Return method" rules={[{ required: true, message: 'Return method is required.' }]}><Select placeholder="Select" options={['Check', 'EFT', 'Payer portal', 'Offset against payer'].map((m) => ({ value: m, label: m }))} /></Form.Item>
    <Form.Item name="proof" label="Proof of return" extra="A check number, a confirmation number or the name of the document." rules={[{ required: true, whitespace: true, message: 'Proof of return is required.' }]}><Input maxLength={250} /></Form.Item>
  </>
);
