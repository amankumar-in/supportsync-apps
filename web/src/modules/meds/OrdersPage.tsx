// Orders and results as a work queue: what needs a signature, what is out, what came back, and what arrived that belongs to no
// order yet. Precedent: the athenahealth clinical inbox and Epic's In Basket (critical and abnormal results first).
import { useQuery } from '@tanstack/react-query';
import { Button, Input } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { PartsFrame } from '../../platform/PartsFrame';
import { Narrow, States } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Page } from '../../ui/Page';
import { OrderDrawer } from './OrderDrawer';
import { Late, MedStatus, problem } from './parts';
import { labelOf } from './types';
import { AskAdmin } from '../../platform/denied';

type Row = RecordRow & { flag: string | null };
interface Data { rows: Row[]; counts: Record<string, number> | null; unmatched: number | null; can_create: boolean }
interface Unmatched { id: string; number: string; received_at: string; sender: string | null; person_name: string | null; member: string | null; tests: string[]; restricted: number; order_number: string | null }
const TABS: Array<[string, string, string]> = [['sign', 'To sign', 'No orders to sign'], ['open', 'Open', 'No open orders'], ['review', 'Results to review', 'No results to review'], ['unmatched', 'Unmatched results', 'No unmatched results'], ['overdue', 'Overdue', 'No overdue orders'], ['closed', 'Closed', 'No closed orders']];
const late = (r: Row) => Boolean(r.due_on) && String(r.due_on).slice(0, 10) < agencyToday() && !['completed', 'cancelled', 'final', 'corrected'].includes(String(r.status));

export function OrderTable({ rows, loading, empty = 'No orders', member }: { rows: Row[]; loading?: boolean; empty?: string; /** Inside one member's record: no member column. */ member?: boolean }) {
  const { personName, option } = useMeta();
  return <DataTable<Row> className="pg-rows" when={(r) => (r.due_on ? `Due ${formatDate(r.due_on)}` : null)} rowKey="id" loading={loading} dataSource={rows} opens={{ to: (r) => `/orders/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={member ? ['Status', 'Due'] : ['Member', 'Status', 'Due']} locale={{ emptyText: <Nothing sign="check" title={empty} /> }} columns={[
    { title: 'Ordered', render: (_, r) => <><strong className="md-title">{String(r.summary ?? '')}</strong> {r.priority !== 'routine' && <MedStatus list="order_priority" value={r.priority} />}</> },
    ...(member ? [] : [{ title: 'Member', render: (_: unknown, r: Row) => labelOf(r, 'member_id') }]),
    { title: 'Status', render: (_, r) => <span className="md-tags"><MedStatus list="order_status" value={r.status} />{r.flag && !['normal', 'unknown'].includes(r.flag) && <MedStatus list="lab_flag" value={r.flag} />}</span> },
    { title: 'Due', render: (_, r) => (late(r) ? <span className="md-tags">{formatDate(r.due_on)} <Late /></span> : formatDate(r.due_on)), sorter: (a, b) => String(a.due_on).localeCompare(String(b.due_on)) },
    { title: 'Ordering provider', dataIndex: 'ordering_name' },
    { title: 'Order date', render: (_, r) => formatDate(r.ordered_on), sorter: (a, b) => String(a.ordered_on).localeCompare(String(b.ordered_on)) },
    { title: 'Responsible staff', render: (_, r) => personName(r.responsible_id) },
    { title: 'Type', render: (_, r) => option('order_type', r.type)?.label },
    { title: 'Number', dataIndex: 'number' },
  ]} />;
}

export function OrdersPage() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [find, setFind] = useState(''); const [adding, setAdding] = useState(false);
  const inbox = can('outside_record.view'); const tabs = TABS.filter(([k]) => k !== 'unmatched' || inbox);
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab')! : 'open'; const list = tab === 'unmatched' ? 'open' : tab;
  const q = useQuery({ queryKey: ['orders', 'list', list, mine, find], queryFn: () => api<Data>(`/api/orders?${new URLSearchParams({ tab: list, mine: String(mine), ...(find.trim() ? { search: find.trim() } : {}) })}`), placeholderData: (old) => old });
  const unmatched = useQuery({ queryKey: ['orders', 'unmatched'], queryFn: () => api<{ rows: Unmatched[] }>('/api/orders/unmatched'), enabled: tab === 'unmatched' });
  const [last, setLast] = useState<Record<string, number>>({}); const counts: Record<string, number> = { ...(q.data?.counts ?? last), ...(q.data?.unmatched != null ? { unmatched: q.data.unmatched } : last.unmatched ? { unmatched: last.unmatched } : {}) };
  if (q.error && !q.data) { const refused = (q.error as { status?: number }).status === 403; return <Page cards parts><Head title="Orders and results" /><Nothing title={refused ? 'Your role can’t open orders' : 'Orders could not be loaded'} action={refused ? undefined : <Button onClick={() => void q.refetch()}>Try again</Button>}>{refused ? <AskAdmin /> : problem(q.error, 'Check the connection and try again.')}</Nothing></Page>; }
  const links = [...(can('setup.agency') || can('meds.manage') ? [{ key: 'settings', label: <Link to="/admin/medications">Order settings</Link> }] : []), ...(inbox ? [{ key: 'outside', label: <Link to="/clinical/outside-records">Outside records</Link> }] : [])];
  const change = (k: string) => { setLast(counts); setParams(k === 'open' ? {} : { tab: k }, { replace: true }); };
  return (
    <PartsFrame title="Orders and results" actions={<><MoreActions items={links} />{q.data?.can_create && <Button type="primary" onClick={() => setAdding(true)}>New order</Button>}</>}
      between={<States value={tab} go={change} options={tabs.map(([key, label]) => ({ value: key, label, count: counts[key], late: key === 'overdue' }))} />}>
      {tab !== 'unmatched' && <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Test or number" aria-label="Search orders" value={find} onChange={(e) => setFind(e.target.value)} /><Narrow label="Whose orders" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Everyone’s orders' }, { value: 'mine', label: 'My orders' }]} /><span className="ls-sort-slot" /></div>}
      {tab !== 'unmatched' ? <OrderTable rows={q.data?.rows ?? []} loading={q.isLoading} empty={TABS.find(([k]) => k === tab)![2]} />
        : unmatched.error ? <Nothing title="Unmatched results could not be loaded" action={<Button onClick={() => void unmatched.refetch()}>Try again</Button>}>{problem(unmatched.error, 'Check the connection and try again.')}</Nothing>
          : <DataTable<Unmatched> rowKey="id" loading={unmatched.isLoading} dataSource={unmatched.data?.rows ?? []} opens={{ to: (r) => `/clinical/outside-records/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Name on the result', 'Hold reason']} locale={{ emptyText: 'No unmatched results' }} columns={[
            { title: 'Results', render: (_, r) => <strong className="md-wrap">{[...r.tests, ...(r.restricted ? [`${r.restricted} restricted`] : [])].join(', ')}</strong> },
            { title: 'Name on the result', render: (_, r) => r.person_name ?? 'No name' },
            { title: 'Hold reason', render: (_, r) => <MedStatus list="" tone="warn" value={!r.member ? 'Member not confirmed' : r.order_number ? `Order ${r.order_number} not filed` : 'No order number'} /> },
            ...(unmatched.data?.rows.some((r) => r.member) ? [{ title: 'Member', render: (_: unknown, r: Unmatched) => r.member ?? '' }] : []),
            { title: 'From', dataIndex: 'sender' },
            { title: 'Received', render: (_, r) => formatDateTime(r.received_at) },
            { title: 'Number', dataIndex: 'number' },
          ]} />}
      {adding && <OrderDrawer onClose={() => setAdding(false)} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
    </PartsFrame>
  );
}
