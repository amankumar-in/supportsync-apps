// Home: one page for every role (WorkHome: the day, then one list of what waits for this person). Under it, only for those who read them: the
// supervisor's figures and the dashboard a person pinned or an administrator chose for the role. Nothing the role may not see is asked for.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { OnboardingHomeLine } from '../modules/onboarding/HomeCard';
import type { SavedDashboard } from '../modules/reports/api';
import { DashboardView } from '../modules/reports/Dashboard';
import { SupervisorHome } from './SupervisorHome';
import { WorkHome } from './WorkHome';
import '../styles/home.css';

export function HomePage() {
  const { meta, can } = useMeta(); const canReports = can('reports.view');
  const home = useQuery({ queryKey: ['reports', 'home-dashboard'], queryFn: () => api<{ dashboard: SavedDashboard | null; chosen: boolean; canBuild: boolean }>('/api/dashboards/home'), enabled: canReports, retry: false });
  // Supervisors read the supervisor's figures (CM-S19), unless they pinned a dashboard of their own.
  const supervisor = meta.role.key === 'supervisor' && !home.data?.chosen;
  // Who works with members has the day and the waiting list as their Home: figures stand under it only when they pinned a dashboard themselves.
  const care = ['care_manager', 'clinician', 'trainee', 'intake_coordinator'].includes(meta.role.based_on ?? meta.role.key) && !home.data?.chosen;
  const dashboard = supervisor || care ? null : home.data?.dashboard;
  const below = (
    <>
      {canReports && home.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
      {home.error && <Alert type="warning" showIcon title="Dashboard could not be loaded" description={(home.error as Error).message} />}
      {supervisor && !home.isLoading && <div className="hm-figures"><SupervisorHome /></div>}
      {dashboard && <div className="hm-figures"><DashboardView dashboard={dashboard} embedded extraActions={<Link to="/reports?tab=dashboards"><Button>Dashboards</Button></Link>} onChanged={() => void home.refetch()} /></div>}
      {can('setup.agency') && <OnboardingHomeLine />}
    </>
  );
  return <WorkHome below={below} />;
}
