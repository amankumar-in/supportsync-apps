// Money left on charges, and what waits for a second person: open balances chosen together for one write-off request, and the write-offs and refunds to approve.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Cut, ListHead, Named, ViewSwitch } from '../../ui/ListBar';
import { MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { Service } from './Service';
import { count, FormDialog, LoadError, Money, money, MoreFilters, NoAccess, paths, PickTag, ReasonField, ReasonModal, type ReasonRequest, useExportMenu, phoneLine, usePhone } from './shared';
import type { LedgerEntry } from './types';
import { WriteOffMany } from './WriteOff';
import { askedPayer, PayerFilter } from './payerFilter';

interface Balance { id: string; number: string; member_id: string; member_name: string; payer_name: string | null; claim_id: string | null; claim_number: string | null; service_date: string; service_code: string | null; charge: number; balance: number; self_pay: boolean; age_days: number; line_status: string; claim_status: string | null }
type Pending = LedgerEntry & { claim_number: string | null; member_name: string | null };
interface Requests { requests: Pending[]; canApprove: boolean; twoPeople: boolean }

export function BalancesPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const canAsk = can('billing.request_write_off'); const canDecide = can('billing.write_off'); const lists = can('service_line.view');
  const pending = useBilling<Requests>(['write-offs-pending'], '/write-offs/pending', { enabled: canAsk || canDecide }); const tab = params.get('tab') === 'approve' || !lists ? 'approve' : 'open';
  const unpaid = useQuery({ queryKey: ['billing', 'open-balances'], queryFn: () => act<{ balances: Balance[] }>('list_open_balances', {}), enabled: lists }).data?.balances.length;
  if (!lists && !canAsk && !canDecide) return <Page><NoAccess what="see open balances" /></Page>;
  const waiting = pending.data?.requests.length ?? 0;
  const views = <ViewSwitch value={tab} onChange={(t) => setParams(t === 'open' ? {} : { tab: t })} views={[lists && { key: 'open', name: 'Not paid', count: unpaid }, (canAsk || canDecide) && { key: 'approve', name: 'To approve', count: waiting }]} />;
  return <Page className="ss-list ls-led">{tab === 'open' ? <Open canAsk={canAsk} views={views} /> : <><ListHead title="Open balances" view={views} /><ToApprove query={pending} /></>}</Page>;
}

/** What somebody does about a balance now. */
const todo = (r: Balance) => (r.self_pay ? 'Bill the member' : r.line_status === 'denied' ? 'Work the denial' : r.line_status === 'paid' ? 'Ask the payer for the rest' : r.claim_status === 'adjudicated' ? 'Follow up with the payer' : 'Waiting for the payer');

function Open({ canAsk, views }: { canAsk: boolean; views: ReactNode }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [payer, setPayer] = useState<string>(); const [upTo, setUpTo] = useState<number | null>(null); const [age, setAge] = useState<number>(); const [owed, setOwed] = useState<string>(); const [chosen, setChosen] = useState<string[]>([]); const [asking, setAsking] = useState(false);
  const phone = usePhone(); const { can } = useMeta(); const amounts = can('rate.view'); const files = useExportMenu(); const asked = { ...askedPayer(payer), ...(upTo ? { max_balance: upTo } : {}), ...(age ? { min_age_days: age } : {}), ...(owed ? { self_pay: owed === 'member' } : {}) };
  const list = useQuery({ queryKey: ['billing', 'open-balances', payer, upTo, age, owed], queryFn: () => act<{ balances: Balance[]; total: number | null }>('list_open_balances', asked) });
  const rows = list.data?.balances ?? []; const picked = rows.filter((r) => chosen.includes(r.id)); const sum = picked.reduce((s, r) => s + r.balance, 0); const on = [payer, upTo, age, owed].filter(Boolean).length; const narrow = <T,>(set: (v: T) => void) => (v: T) => { set(v); setChosen([]); };
  const filters = [
    <PayerFilter key="p" value={payer} onChange={narrow(setPayer)} />, <Select key="o" allowClear className="bl-filter" placeholder="Owed by" aria-label="Owed by" value={owed} onChange={narrow(setOwed)} options={[{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }]} />,
    ...(amounts ? [<InputNumber key="b" className="bl-filter" min={0.01} precision={2} prefix="$" placeholder="Balance up to" aria-label="Balance up to" value={upTo} onChange={narrow(setUpTo)} />] : []), <Select key="a" allowClear className="bl-filter" placeholder="Age" aria-label="Age" value={age} onChange={narrow(setAge)} options={[30, 60, 90, 120, 180, 365].map((d) => ({ value: d, label: `${d} days or older` }))} />,
  ];
  const clear = on > 0 && <Button type="text" onClick={() => { setPayer(undefined); setUpTo(null); setAge(undefined); setOwed(undefined); setChosen([]); }}>Clear</Button>;
  return (
    <>
      <ListHead title="Open balances" view={views} actions={rows.length > 0 && <MoreActions label="More actions for these balances" items={files('/api/billing/lists/open-balances/file', () => asked)} />}>
        <MoreFilters active={on}>{filters}</MoreFilters>{clear}
      </ListHead>
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected balances"><b>{picked.length} selected, {money(sum)}</b><Button size="small" onClick={() => setAsking(true)}>Request write-off</Button><span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setChosen([])}>Clear</Button></div>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load open balances" /> : (
        <DataTable<Balance> when={(r) => formatDate(r.service_date)} opens={{ to: (r) => (r.claim_id ? paths.claim(r.claim_id) : `${paths.charges}?tab=all&charge=${r.id}`) }} rowKey="id" loading={list.isPending} dataSource={rows} scroll={{ x: 'max-content' }} cards={['What to do', 'Owed by']} locale={{ emptyText: <Nothing title={on ? 'Nothing found' : 'No open balances'} /> }}
          rowSelection={canAsk ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (r) => ({ 'aria-label': `Select charge ${r.number}` }) as unknown as Record<string, unknown> } : undefined} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (k) => amounts ? `${count(k, 'balance')}, ${money(list.data?.total ?? 0)}` : count(k, 'balance') }} columns={[
            { title: 'Member', key: 'm', render: (_, r) => <Named name={r.member_name} number={r.number} />, sorter: (a, b) => a.member_name.localeCompare(b.member_name) },
            { title: 'What to do', key: 'w', className: 'ls-wide', render: (_, r) => (phone ? phoneLine(todo(r) === 'Waiting for the payer' ? null : todo(r), r.claim_number ?? r.number) : <Cut>{todo(r)}</Cut>) },
            { title: 'Owed by', key: 'p', render: (_, r) => (r.self_pay ? 'Member' : r.payer_name ?? '') }, { title: 'Claim', key: 'c', render: (_, r) => r.claim_number ?? '' }, { title: 'Service', key: 'n', render: (_, r) => r.service_code && <Service row={r} short inline /> },
            { title: 'Service date', key: 'd', render: (_, r) => <span className="ss-keep">{formatDate(r.service_date)}</span>, sorter: (a, b) => a.service_date.localeCompare(b.service_date) }, { title: 'Age', key: 'a', render: (_, r) => <span className="ss-keep">{count(r.age_days, 'day')}</span>, sorter: (a, b) => a.age_days - b.age_days },
            ...(amounts ? [{ title: 'Balance', key: 'b', align: 'right' as const, render: (_: unknown, r: Balance) => <Money value={r.balance} strong />, sorter: (a: Balance, b: Balance) => a.balance - b.balance }] : []),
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
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected requests"><b>{picked.length} selected, {money(sum(picked))}</b><Button data-saves size="small" onClick={() => setApproving(picked)}>Approve</Button><Button size="small" onClick={() => askDeny(picked)}>Deny</Button><span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setChosen([])}>Clear</Button></div>}
      <DataTable<Pending> opens={{ to: (r) => (r.claim_id ? paths.claim(r.claim_id) : r.member_id ? paths.record('member', String(r.member_id)) : null) }} rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Note to approver', 'Type', 'Requested by', 'Decision']} locale={{ emptyText: <Nothing title="Nothing to approve" /> }}
        rowSelection={data?.canApprove ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (r) => ({ disabled: !mayDecide(r), 'aria-label': `Select ${r.number}` }) as unknown as Record<string, unknown> } : undefined} columns={[
          { title: 'Member', key: 'm', render: (_, r) => <><Named name={r.member_name ?? 'No member'} number={r.claim_id && <Link to={paths.claim(r.claim_id)}>{r.claim_number}</Link>} /></> },
          { title: 'Type', key: 't', render: (_, r) => (r.type === 'refund' ? 'Member refund' : <Cut>Write-off <PickTag list="write_off_reason" value={r.write_off_reason} /></Cut>) }, { title: 'Note to approver', key: 'n', className: 'ls-wide', render: (_, r) => <Cut>{r.notes ?? ''}</Cut> },
          { title: 'Requested by', key: 'b', render: (_, r) => <Named name={personName(r.requested_by) || 'Unknown'} number={formatDate(r.created_at)} /> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={size(r)} strong /> },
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
