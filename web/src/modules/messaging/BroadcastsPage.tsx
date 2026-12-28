// Broadcasts: one approved message to a list of partners, or of members and leads where the agency turned that on.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { States } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import { BroadcastForm } from './BroadcastForm';
import { AUDIENCE, sentWords, STATUS, type Broadcast, type Picked } from './broadcasts';
import { errorText } from './data';
import { CHANNEL_NAME } from './templates';
import '../../styles/messaging.css';

const TABS: Array<[string, string, string[]]> = [['all', 'All', []], ['open', 'Scheduled and sending', ['draft', 'scheduled', 'sending']], ['done', 'Finished', ['sent', 'cancelled']]];
export function BroadcastsPage() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const mayView = can('broadcast.view'); const tab = params.get('tab') ?? 'all'; const picked = (useLocation().state as { people?: Picked } | null)?.people ?? null; const creating = can('broadcast.create') && (params.get('new') === '1' || Boolean(params.get('group')));
  const list = useQuery({ queryKey: ['messaging', 'broadcasts'], queryFn: () => api<{ broadcasts: Broadcast[] }>('/api/messaging/broadcasts'), refetchInterval: 10_000, enabled: mayView }); const change = (patch: Record<string, string | null>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const old = params.get('b'); if (old) return <Navigate to={`/messages/broadcasts/${old}`} replace />;
  if (!mayView) return <Page cards parts className="msg-ground"><Nothing title="Your role cannot see broadcasts" /></Page>;
  if (list.error) return <Page cards parts className="msg-ground"><Nothing title="Broadcasts could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{errorText(list.error)}</Nothing></Page>;
  if (!list.data) return <Page cards parts className="msg-ground"><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  const all = list.data.broadcasts; const of = (states: string[]) => (states.length ? all.filter((b) => states.includes(b.status)) : all);
  return (
    <Page cards parts className="msg-ground">
      <Head title="Broadcasts" tab="Broadcasts" actions={can('broadcast.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => change({ new: '1' })}>New broadcast</Button>} />
      {all.length > 0 && <States value={tab} go={(key) => change({ tab: key === 'all' ? null : key })} options={TABS.map(([value, label, states]) => ({ value, label, count: states.length ? of(states).length : undefined }))} />}
      <DataTable<Broadcast> opens={{ to: (b) => `/messages/broadcasts/${b.id}` }} rowKey="id" dataSource={of(TABS.find(([k]) => k === tab)?.[2] ?? [])} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Audience', 'Sent']} locale={{ emptyText: all.length ? <Nothing sign="check" title={tab === 'open' ? 'Nothing scheduled or sending' : 'No finished broadcasts'} /> : <Nothing sign="send" title="No broadcasts">One approved message to many people at once.</Nothing> }} columns={[
        { title: 'Name', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <Status tone={STATUS[v]?.tone ?? 'none'}>{STATUS[v]?.label ?? 'Unknown'}</Status> }, { title: 'Audience', dataIndex: 'audience', render: (v: string) => AUDIENCE[v] }, { title: 'Channel', dataIndex: 'channel', render: (v: string) => CHANNEL_NAME[v] },
        { title: 'Sent', align: 'right', render: (_, b) => sentWords(b) }, { title: 'Skipped', dataIndex: 'skipped_count', align: 'right', render: (v: number | null) => v ?? 0 }, { title: 'Not delivered', dataIndex: 'failed_count', align: 'right', render: (v: number | null) => (v ? <strong className="ss-due is-late">{v}</strong> : 0) },
        { title: 'Date', render: (_, b) => formatDateTime(b.scheduled_at ?? b.started_at ?? b.created_at) }, { title: 'Created by', dataIndex: 'created_by_name', render: (v: string | null) => v ?? 'Not recorded' },
      ]} />
      {creating && <BroadcastForm picked={picked} group={params.get('group')} campaign={params.get('campaign')} onClose={() => change({ new: null, group: null, campaign: null })} onStarted={(id) => { void list.refetch(); navigate(`/messages/broadcasts/${id}`, { replace: true }); }} />}
    </Page>
  );
}
