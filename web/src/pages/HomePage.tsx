// Home: the day first (what is late, the schedule, the tasks), then what the person's role works from: My work for care staff and
// intake, the supervisor's figures, the dashboard they pinned (else their role's), or what waits for them by what their role may do (nurse, prescriber,
// privacy officer and roles an agency made). Billers land on the billing work queue. Nothing the role may not see is asked for or shown.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Link, Navigate } from 'react-router';
import { api } from '../lib/api';
import { agencyToday, formatClock, formatNumber, zoned } from '../lib/format';
import { isCompany, useMeta } from '../lib/meta';
import { MyDanger } from '../modules/crisis/CrisisMark';
import { DraftsCard } from '../modules/ai/Drafts';
import { OnboardingHomeLine, SetupHomeLine } from '../modules/onboarding/HomeCard';
import type { SavedDashboard } from '../modules/reports/api';
import { DashboardView } from '../modules/reports/Dashboard';
import { MyDayAgenda, useMyDay, type Day } from '../modules/tasks/MyDay';
import { Head, Lead, Page, Section } from '../ui/Page';
import { AgencyTotals } from './AgencyTotals';
import { MyWeek, MyWork } from './MyWork';
import { SupervisorHome } from './SupervisorHome';
import { Waiting } from './Waiting';
import '../styles/home.css';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "Call Denise; Renew the authorization; and 3 more." */
const some = (names: string[], all = names.length) => { const shown = names.slice(0, 2); const rest = Math.max(all, names.length) - shown.length; return rest > 0 ? `${shown.join('; ')}; and ${rest} more` : shown.join('; '); };

/** The one thing to know first: late work, then what is due today, then who comes next. */
function TodayLead({ day, at }: { day: Day; at: number }) {
  const late = day.tasks.filter((t) => t.overdue); const due = day.tasks.filter((t) => !t.overdue);
  const next = day.appointments.filter((a) => !a.all_day && ['scheduled', 'confirmed', 'checked_in'].includes(a.status) && Date.parse(a.end) > at).sort((a, b) => a.start.localeCompare(b.start))[0];
  // The numbers are the server's count: the lines loaded here stop at 200.
  const nLate = Math.max(late.length, day.counts?.tasks_overdue ?? 0); const nDue = Math.max(due.length, day.counts?.tasks_due ?? 0);
  if (nLate) return <Lead icon="late" tone="bad" title={nLate === 1 ? '1 task is late' : `${formatNumber(nLate)} tasks are late`} actions={<Link to="/tasks?due=overdue"><Button type="primary">Open late tasks</Button></Link>}>{some(late.map((t) => t.subject), nLate)}.{nDue > 0 && ` ${formatNumber(nDue)} more ${nDue === 1 ? 'is' : 'are'} due today.`}</Lead>;
  if (nDue) return <Lead icon="clock" tone="warn" title={nDue === 1 ? '1 task is due today' : `${formatNumber(nDue)} tasks are due today`} actions={<Link to="/tasks"><Button type="primary">Open tasks</Button></Link>}>{some(due.map((t) => t.subject), nDue)}.</Lead>;
  if (next) return <Lead icon="calendar" tone="here" title={`${next.member?.name ?? next.title}, ${formatClock(next.start)}`} actions={<Link to={`/calendar?date=${zoned(next.start).format('YYYY-MM-DD')}&event=${next.event_id}`}><Button type="primary">Open appointment</Button></Link>}>{next.member ? `Next appointment: ${next.title}.` : 'Next appointment.'} No tasks due.</Lead>;
  return null;
}

export function HomePage() {
  const { meta, can } = useMeta();
  // Care staff and intake land on My work, a list of what to do now (CM-S01), not a chart dashboard.
  const workHome = ['care_manager', 'clinician', 'trainee', 'intake_coordinator'].includes(meta.role.based_on ?? meta.role.key);
  // Supervisors land on the supervisor dashboard (CM-S19).
  const supervisorHome = meta.role.key === 'supervisor';
  const canReports = can('reports.view');
  const home = useQuery({ queryKey: ['reports', 'home-dashboard'], queryFn: () => api<{ dashboard: SavedDashboard | null; chosen: boolean; canBuild: boolean }>('/api/dashboards/home'), enabled: canReports, retry: false });
  const schedule = can('calendar_event.view'); const tasks = can('task.view');
  const day = useMyDay(schedule || tasks); const c = day.data?.counts;
  // Billers land on the billing work queue (research BL-S01), which is Billing home.
  // What the person pinned, or an administrator chose for the role, comes before the screen the role has by itself.
  const chosen = Boolean(home.data?.chosen && home.data.dashboard); const ownScreen = workHome || supervisorHome;
  if (meta.role.key === 'billing_specialist' && !chosen) return canReports && home.isLoading ? <Page><Skeleton active paragraph={{ rows: 8 }} /></Page> : <Navigate to="/billing" replace />;
  const dashboard = home.data?.dashboard; const all = <Link to="/reports?tab=dashboards"><Button>Dashboards</Button></Link>;
  return (
    <Page>
      <Head
        title={dayjs(agencyToday()).format('dddd, MMMM D')}
        about={c && <>{schedule && <span>{count(c.appointments, 'appointment')}</span>}{tasks && <span>{count(c.tasks_due + c.tasks_overdue, 'task')} due</span>}</>}
      />
      <MyDanger />
      {can('setup.agency') && !isCompany(meta) && <><SetupHomeLine /><OnboardingHomeLine /></>}
      {day.data && <TodayLead day={day.data} at={day.dataUpdatedAt} />}
      <AgencyTotals />
      {(schedule || tasks) && (
        <div className={schedule && (tasks || workHome) ? 'hm-two' : undefined}>
          {schedule && <Section title={isCompany(meta) ? 'Today’s meetings' : 'Schedule'} extra={<Link to="/calendar">Open calendar</Link>}><MyDayAgenda only="appointments" max={7} /></Section>}
          {workHome ? <Section title="This week"><MyWeek /></Section> : tasks && <Section title="Tasks" extra={<Link to="/tasks">All tasks</Link>}><MyDayAgenda only="tasks" max={7} /></Section>}
        </div>
      )}
      <DraftsCard />
      {ownScreen && !chosen ? (canReports && home.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : workHome ? <><Waiting only /><MyWork /></> : <><Waiting only not={['stays', 'cosign', 'approvals']} /><SupervisorHome /></>) : !canReports ? <Waiting /> : (
        <div className="hm-figures">
          {home.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
          {home.error && <Alert type="warning" showIcon title="Dashboard could not be loaded" description={(home.error as Error).message} />}
          {dashboard && <Waiting only />}
          {dashboard && <DashboardView dashboard={dashboard} embedded extraActions={all} onChanged={() => void home.refetch()} />}
          {!home.isLoading && !home.error && !dashboard && <Waiting />}
        </div>
      )}
      {can('setup.agency') && isCompany(meta) && <OnboardingHomeLine />}
    </Page>
  );
}
