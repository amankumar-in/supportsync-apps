// Member accounts: who owes the agency money, and the statements, receipts, card payments, refunds and till around it.
// Precedent: patient balances, receipts and day-end close in Tebra and athenahealth. Hidden while member billing is off.
import { Select } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ListHead, Named, NewButton, ViewSwitch } from '../../ui/ListBar';
import { Facts, MoreActions, Nothing, Notice, Page } from '../../ui/Page';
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
export function MemberAccountsPage() {
  const { can } = useMeta(); const files = useExportMenu(); const [params, setParams] = useSearchParams(); const filters = useFilters(); const [paying, setPaying] = useState(false); const [making, setMaking] = useState(false);
  const allowed = can('billing.post') || can('service_line.view'); const q = useBilling<Accounts>(['member-accounts'], '/member-accounts', { enabled: allowed }); const d = q.data; const refunds = useRefunds({ all: false }, Boolean(d?.on));
  if (!allowed) return <Page><NoAccess what="see member accounts" /></Page>;
  const old = params.get('member'); if (old) return <Navigate replace to={paths.memberAccount(old)} />;
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'accounts';
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Member accounts" view={d?.on ? <ViewSwitch value={tab} onChange={(t) => setParams(t === 'accounts' ? {} : { tab: t })} views={[{ key: 'accounts', name: 'Balances', count: d?.accounts.length }, { key: 'statements', name: 'Statements' }, { key: 'receipts', name: 'Receipts' }, { key: 'cards', name: 'Card payments' }, { key: 'refunds', name: 'Refunds', count: refunds.data?.refunds.length || undefined }, { key: 'till', name: 'Till' }]} /> : <ViewSwitch value="accounts" views={[{ key: 'accounts', name: 'Member accounts' }]} />} actions={d?.on && <><MoreActions items={[...(d.can_take ? [{ key: 's', label: 'Make statements', onClick: () => setMaking(true) }] : []), ...(tab === 'accounts' && d.accounts.length ? files('/api/billing/lists/member-accounts/file', () => ({})) : [])]} />{d.can_take && <NewButton words="Take payment" onClick={() => setPaying(true)} />}</>} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load member accounts" /> : d && !d.on ? <Notice of={[{ tone: 'info', title: 'Member billing is off', why: d.can_set_up ? undefined : 'An administrator turns it on in Billing setup.', action: d.can_set_up && <Link className="ant-btn ant-btn-default ant-btn-sm" to={paths.setupAt('member')}>Set up member billing</Link> }]} /> : <>
        <div key={tab}>{tab === 'accounts' ? <Balances data={d} filters={filters} /> : tab === 'statements' ? <StatementsTab filters={filters} /> : tab === 'receipts' ? <ReceiptsTab filters={filters} canTake={Boolean(d?.can_take)} /> : tab === 'cards' ? <PaymentLogTab filters={filters} /> : tab === 'refunds' ? <RefundsTab filters={filters} /> : <TillTab filters={filters} canTake={Boolean(d?.can_take)} />}</div>
      </>}
      {paying && <PaymentModal open onClose={() => setPaying(false)} />}{making && <CreateStatements onClose={() => setMaking(false)} />}
    </Page>
  );
}

function Balances({ data, filters }: { data?: Accounts; filters: Filters }) {
  const age = filters.get('age'); const find = (filters.get('q') ?? '').toLowerCase(); const all = data?.accounts ?? []; const rows = all.filter((a) => (!age || a.bucket === age) && (!find || `${a.name} ${a.number}`.toLowerCase().includes(find))); const prior = all.some((a) => a.prior_total);
  return (
    <>
      <Toolbar on={age ? 1 : 0} search={<SearchBox filters={filters} placeholder="Member" label="Search member accounts" />}><Select allowClear className="bl-filter" placeholder="Oldest charge" aria-label="Oldest charge" value={age ?? undefined} onChange={(v?: string) => filters.set({ age: v ?? null })} options={BUCKETS.map((b) => ({ value: b, label: BUCKET_LABEL[b] }))} /></Toolbar>
      {data && all.length > 0 && <div className="bl-totals"><Facts items={[['Owed', <b key="o">{money(data.totals.owes)}</b>], data.totals.unapplied > 0.004 && ['Credit', money(data.totals.unapplied)]]} /></div>}
      <DataTable<AccountRow> opens={{ to: (a) => paths.memberAccount(a.member_id) }} rowKey="member_id" loading={!data} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Balance due', 'Oldest charge', 'Credit']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'member') }} locale={{ emptyText: <Nothing title={age || find ? 'Nothing found' : 'No member balances'} /> }} columns={[
        { title: 'Member', key: 'm', sorter: (x, y) => x.name.localeCompare(y.name), render: (_, a) => <Named name={a.name} number={`${a.number}${a.statement_hold ? ', statements held' : ''}`} /> }, { title: 'Charges', key: 'n', align: 'right', dataIndex: 'charges' },
        { title: 'Oldest charge', key: 'd', sorter: (x, y) => x.oldest_days - y.oldest_days, render: (_, a) => (a.charges ? count(a.oldest_days, 'day') : '') }, ...(prior ? [{ title: 'Prior system', key: 'p', align: 'right' as const, render: (_: unknown, a: AccountRow) => <Money value={a.prior_total} /> }] : []),
        { title: 'Credit', key: 'c', align: 'right', render: (_, a) => <Money value={a.unapplied_credit} blank /> }, { title: 'Balance due', key: 'o', align: 'right', defaultSortOrder: 'descend', sorter: (x, y) => x.owes - y.owes, render: (_, a) => <Money value={a.owes} strong /> },
      ]} />
    </>
  );
}
