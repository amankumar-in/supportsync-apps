// /dashboards/:id: one dashboard with its filters, widgets and what can be done with it.
import { Button, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Head, Nothing, Notice, Page } from '../../ui/Page';
import type { SavedDashboard } from './api';
import { DashboardView } from './Dashboard';
import { usePrintRecord } from './print';
import { ScheduleDrawer } from './ScheduleForm';
import { useShelf } from './shelf';

const BACK = { to: '/reports?tab=dashboards', label: 'Dashboards' };
export function DashboardPage() {
  const { id } = useParams(); const navigate = useNavigate(); const { can } = useMeta(); const [schedule, setSchedule] = useState(false); const shelf = useShelf(() => navigate(BACK.to));
  const board = useQuery({ queryKey: ['reports', 'dashboard', id], queryFn: () => api<SavedDashboard>(`/api/dashboards/${id}`), retry: false }); const d = board.data; usePrintRecord('dashboard', d?.id);
  if (!d) return <Page open className="rp-page"><Head title="Dashboard" back={BACK} tab="Dashboard" />{board.error ? <Nothing title="Dashboard not found">It was deleted, or it is not shared with you.</Nothing> : <Skeleton active paragraph={{ rows: 8 }} />}</Page>;
  const item = { kind: 'dashboard' as const, id: d.id, name: d.name, favorite: Boolean(d.favorite), archived: Boolean(d.archived_at), official: Boolean(d.official_at), shared: d.visibility === 'shared', library: Boolean(d.library_key), canChange: d.canChange, isHome: d.isHome };
  return (
    <Page open className="rp-page">
      <Notice of={[d.archived_at && { tone: 'info', title: 'Archived', why: 'It’s hidden from lists and its schedules are paused.', action: d.canChange && <Button size="small" onClick={() => void shelf.archive(item, false)}>Restore</Button> }]} />
      <DashboardView dashboard={d} back={BACK} menu={[{ type: 'divider' }, ...shelf.items(item, can('reports.build') && can('data.export') ? [{ key: 'schedule', label: 'Schedule', onClick: () => setSchedule(true) }] : [])]} />
      <ScheduleDrawer open={schedule} target={{ kind: 'dashboard', id: d.id, name: d.name }} onClose={(done) => { setSchedule(false); if (done) navigate('/reports?view=schedules'); }} />
    </Page>
  );
}
