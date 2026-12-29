// Member accounts: who owes the agency money, and the statements, receipts, card payments, refunds and till around it.
// Precedent: patient balances, receipts and day-end close in Tebra and athenahealth. Hidden while member billing is off.
import { Button, Select } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import type { ViewDef } from '../../platform/Views';
import { Facts, MoreActions, Nothing, Page } from '../../ui/Page';
import { BillFrame } from './PaymentsFrame';
import { useBilling } from './data';
import { BUCKETS, BUCKET_LABEL, type AccountRow, type Accounts } from './memberData';
import { PaymentLogTab } from './MemberCards';
import { PaymentModal, ReceiptsTab } from './MemberPayment';
import { RefundsTab, useRefunds } from './MemberRefunds';
import { SearchBox, Toolbar, useFilters, type Filters } from './memberShared';
import { CreateStatements, StatementsTab } from './MemberStatements';
import { count, LoadError, Money, money, NoAccess, paths, useExportMenu } from './shared';
import { TillTab } from './Till';

const TABS = ['accounts', 'statements', 'receipts', 'cards', 'refunds', 'till'] as const; type Tab = (typeof TABS)[number];
const VIEWS: Array<ViewDef<Tab>> = [{ key: 'accounts', label: 'Balances' }, { key: 'statements', label: 'Statements' }, { key: 'receipts', label: 'Receipts' }, { key: 'cards', label: 'Card payments' }, { key: 'refunds', label: 'Refunds' }, { key: 'till', label: 'Till' }];
export function MemberAccountsPage() {
  const { can } = useMeta(); const files = useExportMenu(); const [params] = useSearchParams(); const filters = useFilters(); const [paying, setPaying] = useState(false); const [making, setMaking] = useState(false);
  const allowed = can('billing.post') || can('service_line.view'); const q = useBilling<Accounts>(['member-accounts'], '/member-accounts', { enabled: allowed }); const d = q.data; const refunds = useRefunds({ all: false }, Boolean(d?.on));
  if (!allowed) return <Page><NoAccess what="see member accounts" /></Page>;
  const old = params.get('member'); if (old) return <Navigate replace to={paths.memberAccount(old)} />;
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'accounts'; 
  return (
    <BillFrame<Tab> title="Member accounts" by="tab" views={d?.on ? VIEWS : undefined} count={{ accounts: d?.accounts.length, refunds: refunds.data?.refunds.length }} bare={Boolean(d?.on) && tab === 'till'} actions={d?.on && <><MoreActions items={[...(d.can_take ? [{ key: 's', label: 'Make statements', onClick: () => setMaking(true) }] : []), ...(tab === 'accounts' && d.accounts.length ? files('/api/billing/lists/member-accounts/file', () => ({})) : [])]} />{d.can_take && <Button type="primary" onClick={() => setPaying(true)}>Take payment</Button>}</>}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load member accounts" /> : d && !d.on ? <Nothing sign="billing" title="Member billing is off" action={d.can_set_up && <Link className="ant-btn ant-btn-primary" to={paths.setupAt('member')}>Set up member billing</Link>}>{d.can_set_up ? 'With it on, members get statements and pay here.' : 'An administrator turns it on in Billing setup.'}</Nothing> : <>
        <div key={tab} className={tab === 'till' ? 'pg-main' : undefined}>{tab === 'accounts' ? <Balances data={d} filters={filters} /> : tab === 'statements' ? <StatementsTab filters={filters} /> : tab === 'receipts' ? <ReceiptsTab filters={filters} canTake={Boolean(d?.can_take)} /> : tab === 'cards' ? <PaymentLogTab filters={filters} /> : tab === 'refunds' ? <RefundsTab filters={filters} /> : <TillTab filters={filters} canTake={Boolean(d?.can_take)} />}</div>
      </>}
      {paying && <PaymentModal open onClose={() => setPaying(false)} />}{making && <CreateStatements onClose={() => setMaking(false)} />}
    </BillFrame>
  );
}

function Balances({ data, filters }: { data?: Accounts; filters: Filters }) {
  const age = filters.get('age'); const find = (filters.get('q') ?? '').toLowerCase(); const all = data?.accounts ?? []; const rows = all.filter((a) => (!age || a.bucket === age) && (!find || `${a.name} ${a.number}`.toLowerCase().includes(find))); const prior = all.some((a) => a.prior_total);
  return (
    <>
      <Toolbar on={age ? 1 : 0} search={<SearchBox filters={filters} placeholder="Member" label="Search member accounts" />}><Select allowClear className="bl-filter" placeholder="Oldest charge" aria-label="Oldest charge" value={age ?? undefined} onChange={(v?: string) => filters.set({ age: v ?? null })} options={BUCKETS.map((b) => ({ value: b, label: BUCKET_LABEL[b] }))} /></Toolbar>
      {data && all.length > 0 && <div className="bl-totals ss-gap-bottom"><Facts items={[['Owed', <b key="o">{money(data.totals.owes)}</b>], data.totals.unapplied > 0.004 && ['Credit', money(data.totals.unapplied)]]} /></div>}
      <DataTable<AccountRow> className="pg-rows" opens={{ to: (a) => paths.memberAccount(a.member_id) }} rowKey="member_id" loading={!data} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Balance due', 'Oldest charge', 'Credit']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'member') }} locale={{ emptyText: <Nothing sign={age || find ? 'search' : 'check'} title={age || find ? 'Nothing found' : 'No member balances'} /> }} columns={[
        { title: 'Member', key: 'm', sorter: (x, y) => x.name.localeCompare(y.name), render: (_, a) => <><b className="ss-keep">{a.name}</b><span className="bl-under">{a.number}{a.statement_hold ? ', statements held' : ''}</span></> }, { title: 'Charges', key: 'n', align: 'right', dataIndex: 'charges' },
        { title: 'Oldest charge', key: 'd', sorter: (x, y) => x.oldest_days - y.oldest_days, render: (_, a) => (a.charges ? count(a.oldest_days, 'day') : null) }, ...(prior ? [{ title: 'Prior system', key: 'p', align: 'right' as const, render: (_: unknown, a: AccountRow) => <Money value={a.prior_total} /> }] : []),
        { title: 'Credit', key: 'c', align: 'right', render: (_, a) => <Money value={a.unapplied_credit} /> }, { title: 'Balance due', key: 'o', align: 'right', defaultSortOrder: 'descend', sorter: (x, y) => x.owes - y.owes, render: (_, a) => <Money value={a.owes} strong /> },
      ]} />
    </>
  );
}
