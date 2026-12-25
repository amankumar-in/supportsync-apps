// Home: one page for every role (WorkHome: the day, then one list of what waits for this person). Under it, only for those who read them: the
// supervisor's figures and the dashboard a person pinned or an administrator chose for the role. Nothing the role may not see is asked for.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { OnboardingHomeLine } from '../modules/onboarding/HomeCard';
import { widgetRunKey, type SavedDashboard, type WidgetAnswer } from '../modules/reports/api';
import { DashboardView } from '../modules/reports/Dashboard';
import { SupervisorHome, useSupervisorChoice } from './SupervisorHome';
import { WorkHome } from './WorkHome';
import '../styles/home.css';

export function HomePage() {
  const { meta, can } = useMeta(); const canReports = can('reports.view');
  const client = useQueryClient(); const chosen = useSupervisorChoice();
  const home = useQuery({
    queryKey: ['reports', 'home-dashboard'], enabled: canReports, retry: false,
    queryFn: async () => {
      const r = await api<{ dashboard: SavedDashboard | null; answers?: Record<string, WidgetAnswer>; chosen: boolean; canBuild: boolean }>('/api/dashboards/home');
      // The figures came with the page: each widget finds its own and does not ask.
      const board = r.dashboard; if (board) for (const w of board.definition.widgets) { const got = r.answers?.[w.id]; if (got) client.setQueryData(widgetRunKey(w, board, { filters: board.definition.filters ?? {}, compare: board.definition.compare ?? undefined }), got); }
      return r;
    },
  });
  // Supervisors read the supervisor's figures (CM-S19), unless they pinned a dashboard of their own.
  const supervisor = meta.role.key === 'supervisor' && !home.data?.chosen; const dashboard = supervisor ? null : home.data?.dashboard;
  const below = (
    <>
      {canReports && home.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
      {home.error && <Alert type="warning" showIcon title="Dashboard could not be loaded" description={(home.error as Error).message} />}
      {supervisor && !home.isLoading && <div className="hm-figures"><SupervisorHome part="rest" {...chosen} /></div>}
      {dashboard && <div className="hm-figures"><DashboardView dashboard={dashboard} embedded extraActions={<Link to="/reports?tab=dashboards"><Button>Dashboards</Button></Link>} onChanged={() => void home.refetch()} /></div>}
      {can('setup.agency') && <OnboardingHomeLine />}
    </>
  );
  return <WorkHome below={below} beside={supervisor && !home.isLoading && <SupervisorHome part="cases" {...chosen} />} />;
}
