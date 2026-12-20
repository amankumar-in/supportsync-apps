// /dashboards/:id: one dashboard with its title, favorite, schedule, copy and delete.
import { ArrowLeftOutlined, ClockCircleOutlined, CopyOutlined, DeleteOutlined, HomeOutlined, MoreOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Result, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { SavedDashboard } from './api';
import { DashboardView } from './Dashboard';
import { ScheduleDialog } from './Schedules';

export function DashboardPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const [schedule, setSchedule] = useState(false);
  const board = useQuery({ queryKey: ['reports', 'dashboard', id], queryFn: () => api<SavedDashboard>(`/api/dashboards/${id}`), retry: false });
  if (board.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 8 }} /></div>;
  if (board.error || !board.data) return <div className="ss-page"><Result status="404" title="Dashboard not found" subTitle="It may have been deleted, or it is not shared with you." extra={<Link to="/reports?view=dashboards"><Button type="primary">Back to dashboards</Button></Link>} /></div>;
  const dashboard = board.data;
  const refresh = () => client.invalidateQueries({ queryKey: ['reports'] });
  const call = async (run: () => Promise<unknown>, done: string) => { try { await run(); message.success(done); await refresh(); } catch (error) { message.error((error as Error).message); } };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div className="ss-rb-head">
          <Link to="/reports?view=dashboards"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to dashboards" /></Link>
          <div>
            <Typography.Title level={3} className="ss-page-title">{dashboard.name}</Typography.Title>
            <Space wrap size={[6, 4]}>
              <Tag>{dashboard.visibility === 'shared' ? 'Shared' : 'Only me'}</Tag>
              {dashboard.isHome && <Tag color="blue" icon={<HomeOutlined />}>My home page</Tag>}
              {dashboard.description && <Typography.Text type="secondary">{dashboard.description}</Typography.Text>}
            </Space>
          </div>
        </div>
      </header>
      <DashboardView
        dashboard={dashboard}
        extraActions={(
          <>
            <Tooltip title={dashboard.favorite ? 'Remove from favorites' : 'Add to favorites'}><Button icon={dashboard.favorite ? <StarFilled className="ss-star-on" /> : <StarOutlined />} aria-pressed={dashboard.favorite} aria-label={dashboard.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => void call(() => api(`/api/dashboards/${dashboard.id}/favorite`, { json: { on: !dashboard.favorite } }), dashboard.favorite ? 'Removed from favorites' : 'Added to favorites')} /></Tooltip>
            <Dropdown trigger={['click']} menu={{ items: [
              { key: 'home', label: dashboard.isHome ? 'Stop using as my home page' : 'Use as my home page', icon: <HomeOutlined />, onClick: () => void call(() => api('/api/dashboards/home', { json: { dashboardId: dashboard.isHome ? null : dashboard.id } }), dashboard.isHome ? 'Your home page follows your role again' : 'This is now your home page') },
              ...(can('reports.build') && can('data.export') ? [{ key: 'schedule', label: 'Send on a schedule', icon: <ClockCircleOutlined />, onClick: () => setSchedule(true) }] : []),
              ...(can('reports.build') ? [{ key: 'copy', label: 'Make a copy', icon: <CopyOutlined />, onClick: async () => { try { const copy = await api<{ id: string }>(`/api/dashboards/${dashboard.id}/duplicate`, { json: {} }); message.success('Copy made. It is private to you.'); await refresh(); navigate(`/dashboards/${copy.id}`); } catch (error) { message.error((error as Error).message); } } }] : []),
              ...(dashboard.canChange ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, icon: <DeleteOutlined />, onClick: () => modal.confirm({ title: `Delete “${dashboard.name}”?`, content: 'People who use it as their home page go back to their role’s dashboard.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await call(() => api(`/api/dashboards/${dashboard.id}`, { method: 'DELETE' }), 'Dashboard deleted'); navigate('/reports?view=dashboards'); } }) }] : []),
            ] }}>
              <Button icon={<MoreOutlined />} aria-label="More actions" />
            </Dropdown>
          </>
        )}
      />
      <ScheduleDialog open={schedule} target={{ kind: 'dashboard', id: dashboard.id, name: dashboard.name }} onClose={(done) => { setSchedule(false); if (done) navigate('/reports/schedules'); }} />
    </div>
  );
}
