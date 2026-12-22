// Orders and results as a work queue: what needs a signature, what is out, what came back. Precedent: athenaOne clinical inbox.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Segmented, Space, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { StatusTag } from '../foster/CaseFrame';
import { OrderDrawer } from './OrderDrawer';
import { labelOf } from './types';

type Row = RecordRow & { flag: string | null };
interface Data { rows: Row[]; counts: Record<string, number> | null; can_create: boolean }
const TABS: Array<[string, string]> = [['sign', 'To sign'], ['open', 'Open'], ['review', 'Results to review'], ['overdue', 'Overdue'], ['closed', 'Closed']];

export function OrderTable({ rows, loading, tab, member }: { rows: Row[]; loading: boolean; tab?: string; member?: boolean }) {
  const { personName } = useMeta();
  return <DataTable<Row> rowKey="id" loading={loading} dataSource={rows} opens={{ to: (r) => `/orders/${r.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: tab === 'review' ? 'No results to review' : 'No orders' }} columns={[
    { title: 'Ordered', render: (_, r) => <><strong className="cp-record">{String(r.summary ?? '')}</strong> {r.priority !== 'routine' && <StatusTag list="order_priority" value={r.priority} />}</> }, ...(member ? [] : [{ title: 'Member', render: (_: unknown, r: Row) => labelOf(r, 'member_id') }]), { title: 'Number', dataIndex: 'number' }, { title: 'Type', render: (_, r) => <StatusTag list="order_type" value={r.type} /> },
    { title: 'Status', render: (_, r) => <Space size={4}><StatusTag list="order_status" value={r.status} />{r.flag && !['normal', 'unknown'].includes(r.flag) && <StatusTag list="lab_flag" value={r.flag} />}{tab === 'overdue' && <Tag color="red">Overdue</Tag>}</Space> }, { title: 'Provider', dataIndex: 'ordering_name' }, { title: 'Order date', render: (_, r) => formatDate(r.ordered_on), sorter: (a, b) => String(a.ordered_on).localeCompare(String(b.ordered_on)) }, { title: 'Due', render: (_, r) => formatDate(r.due_on), sorter: (a, b) => String(a.due_on).localeCompare(String(b.due_on)) }, { title: 'Responsible staff', render: (_, r) => personName(r.responsible_id) },
  ]} />;
}

export function OrdersPage() {
  const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [find, setFind] = useState(''); const [adding, setAdding] = useState(false);
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab')! : 'open'; const q = useQuery({ queryKey: ['orders', 'list', tab, mine, find], queryFn: () => api<Data>(`/api/orders?${new URLSearchParams({ tab, mine: String(mine), ...(find ? { search: find } : {}) })}`), placeholderData: (old) => old }); const [last, setLast] = useState<Record<string, number>>({}); const counts = q.data?.counts ?? last;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Orders and results</Typography.Title>{q.data?.can_create && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New order</Button>}</header>
      <Tabs activeKey={tab} onChange={(k) => { setLast(counts); setParams(k === 'open' ? {} : { tab: k }, { replace: true }); }} items={TABS.map(([key, label]) => ({ key, label: counts[key] ? `${label} (${counts[key]})` : label }))} />
      <div className="cp-bar"><Space wrap><Segmented value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All orders' }, { value: 'mine', label: 'My orders' }]} /><Input.Search allowClear className="cp-filter" placeholder="Search orders" aria-label="Search orders" onSearch={setFind} /></Space></div>
      <OrderTable rows={q.data?.rows ?? []} loading={q.isLoading} tab={tab} />
      {adding && <OrderDrawer onClose={() => setAdding(false)} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
    </div>
  );
}
