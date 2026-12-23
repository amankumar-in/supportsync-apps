// Home: the person's default dashboard (the one they pinned, else their role's) with their tasks.
// People whose role does not include reports get their tasks only.
import { DraftsCard } from '../modules/ai/Drafts';
import { MyDayCard } from '../modules/tasks/MyDay';
import { ArrowRightOutlined, DashboardOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Empty, List, Skeleton, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Link, Navigate } from 'react-router';
import { api } from '../lib/api';
import { formatDate, agencyToday, agencyHour } from '../lib/format';
import { useMeta } from '../lib/meta';
import { useRecords } from '../lib/records';
import type { SavedDashboard } from '../modules/reports/api';
import { DashboardView } from '../modules/reports/Dashboard';
import { recordPath } from '../platform/FieldValue';
import { MyWork } from './MyWork';
import { SupervisorHome } from './SupervisorHome';
import { OnboardingHomeCard } from '../modules/onboarding/HomeCard';

function MyTasks() {
  const { can, object: getObject } = useMeta();
  const allowed = can('task.view') && Boolean(getObject('task'));
  const tasks = useRecords('task', { filters: [{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 12 }, allowed);
  const today = agencyToday();
  if (!allowed) return null;
  return (
    <Card title="My tasks" size="small" extra={<Link to="/o/task">All tasks <ArrowRightOutlined /></Link>} className="ss-home-card">
      {tasks.isLoading ? <Skeleton active /> : !tasks.data?.records.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tasks" /> : (
        <List
          size="small" dataSource={tasks.data.records}
          renderItem={(task) => (
            <List.Item extra={task.due_date ? <Tag color={String(task.due_date) < today ? 'red' : String(task.due_date) === today ? 'gold' : undefined}>{String(task.due_date) < today ? 'Overdue · ' : ''}{formatDate(task.due_date)}</Tag> : null}>
              <Link to={recordPath('task', task.id)}>{String(task.subject)}</Link>
            </List.Item>
          )}
        />
      )}
    </Card>
  );
}

export function HomePage() {
  const { meta, can } = useMeta();
  // Care staff and intake land on My Work, a list of what to do now (CM-S01), not a chart dashboard.
  const workHome = ['care_manager', 'clinician', 'trainee', 'intake_coordinator'].includes(meta.role.key);
  // Supervisors land on the supervisor dashboard (CM-S19).
  const supervisorHome = meta.role.key === 'supervisor';

  const hour = agencyHour();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const canReports = can('reports.view');
  const home = useQuery({ queryKey: ['reports', 'home-dashboard'], queryFn: () => api<{ dashboard: SavedDashboard | null; canBuild: boolean }>('/api/dashboards/home'), enabled: canReports && !workHome && !supervisorHome, retry: false });
  const dashboard = home.data?.dashboard;
  const hasTasksWidget = dashboard?.definition.widgets.some((w) => w.kind === 'tasks');
  // Billers land on the billing work queue (research BL-S01), which is Billing home.
  if (meta.role.key === 'billing_specialist') return <Navigate to="/billing" replace />;
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">{greeting}, {meta.user.name.split(' ')[0]}</Typography.Title>
          <Typography.Text type="secondary">{dayjs(agencyToday()).format('dddd, MMMM D, YYYY')} · {workHome ? 'My Work' : supervisorHome ? 'Supervisor dashboard' : `${meta.agency.name}${dashboard ? ` · ${dashboard.name}` : ''}`}</Typography.Text>
        </div>
        {canReports && !workHome && !supervisorHome && <Link to="/reports?view=dashboards"><Button icon={<DashboardOutlined />}>Dashboards</Button></Link>}
      </header>
      {can('setup.agency') && <OnboardingHomeCard />}
      {(can('calendar_event.view') || can('task.view')) && <div className="ss-gap-bottom"><MyDayCard only={workHome ? 'appointments' : undefined} /></div>}
      <DraftsCard />
      {workHome ? <MyWork /> : supervisorHome ? <SupervisorHome /> : (<>
      {canReports && home.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
      {canReports && home.error && <Alert className="ss-gap-bottom" type="warning" showIcon title="Dashboard could not be loaded" description={(home.error as Error).message} />}
      {dashboard && <DashboardView dashboard={dashboard} embedded onChanged={() => void home.refetch()} />}
      {(!dashboard || !hasTasksWidget) && !home.isLoading && <div className={dashboard ? 'ss-gap-top' : undefined}><MyTasks /></div>}
      {canReports && !home.isLoading && !home.error && !dashboard && <Empty className="ss-dash-empty" description="No home dashboard"><Link to="/reports?view=dashboards"><Button type="primary">Select dashboard</Button></Link></Empty>}
      </>)}
    </div>
  );
}
