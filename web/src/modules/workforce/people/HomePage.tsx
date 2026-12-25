// Staff › Overview. Follows the BambooHR home for HR managers and the Medallion dashboard: counts that need action,
// each a link to the list behind it, then requests to decide and who is out.
import { Skeleton, Typography } from 'antd';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { hm } from '../../time/types';
import { StaffPageFrame, useWorkforce } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Notice } from '../../../ui/Page';

interface Home {
  today: string; canManage: boolean; mine: { worked_minutes: number | null; training: number; training_overdue: number; certificates: number; time_off: number }; staff: { active: number; /** Added, but has not joined yet. */ invited: number; onboarding: number; leaving: number; no_supervisor: number };
  credentials: { total: number; expired: number; due_30: number; due_60: number; due_90: number; missing_evidence: number; incomplete: number; pending_verification: number; current: number } | null;
  screeningDue: number | null; openMatches: number | null; training: Record<string, number>; timeOff: { toDecide: number; upcoming: Array<{ id: string; user_id: string; name?: string; person?: string; type: string; start_date: string; end_date: string }> }; notConfirmed: string[];
}

// A count of zero is left out: the page shows what there is to do.
function Figure({ value, label, to, alert, keep }: { value: number | null | undefined; label: string; to: string; alert?: boolean; keep?: boolean }) {
  if (value == null || (value === 0 && !keep)) return null;
  return <div className={`wf-figure${alert && value > 0 ? ' wf-figure-alert' : ''}`}><Link to={to}><span className="wf-figure-value">{value}</span></Link><span className="wf-figure-label">{label}</span></div>;
}

export function StaffHomePage() {
  const home = useWorkforce<Home>('home');
  const { meta } = useMeta();
  const h = home.data;
  return (
    <StaffPageFrame title="Staff overview">
      {home.error ? <Notice of={[{ tone: 'bad', title: 'Could not load the overview', why: (home.error as Error).message }]} /> : !h ? <Skeleton active paragraph={{ rows: 6 }} /> : (
        <div className="wf-stack">
          <section aria-label="Mine">
            <Typography.Title level={5}>Mine</Typography.Title>
            <div className="wf-figures">
              {h.mine.worked_minutes != null && <div className="wf-figure"><Link to="/workforce/time"><span className="wf-figure-value">{hm(h.mine.worked_minutes)}</span></Link><span className="wf-figure-label">Worked this pay period</span></div>}
              <Figure value={h.mine.training_overdue} label="My training overdue" to="/workforce/training" alert />
              <Figure value={h.mine.training - h.mine.training_overdue} label="My training to do" to="/workforce/training" />
              <Figure value={h.mine.certificates} label="My credentials to fix" to={`/workforce/staff/${meta.user.id}`} alert />
              <Figure value={h.mine.time_off} label="My time off ahead" to="/workforce/time-off" keep />
            </div>
          </section>
          {h.canManage && <section aria-label="Staff" className="wf-figures">
            <Figure value={h.staff.active} label="Active staff" to="/workforce/staff" keep />
            <Figure value={h.staff.invited} label="Invited" to="/workforce/staff?status=invited" />
            <Figure value={h.staff.onboarding} label="Onboarding" to="/workforce/onboarding" />
            <Figure value={h.staff.leaving} label="Offboarding" to="/workforce/onboarding" />
            <Figure value={h.staff.no_supervisor} label="No supervisor" to="/workforce/staff" alert />
          </section>}
          {h.canManage && h.credentials && (
            <section aria-label="Credentials" className="wf-figures">
              <Figure value={h.credentials.expired} label="Expired credentials" to="/workforce/credentials?state=expired" alert />
              <Figure value={h.credentials.due_30} label="Expire within 30 days" to="/workforce/credentials?state=due_30" alert />
              <Figure value={h.credentials.due_60 + h.credentials.due_90} label="Expire within 90 days" to="/workforce/credentials?state=due_90" />
              <Figure value={h.credentials.pending_verification} label="Pending verification" to="/workforce/credentials?state=pending_verification" />
              <Figure value={h.credentials.incomplete} label="Incomplete licenses" to="/workforce/credentials?state=incomplete" alert />
              <Figure value={h.credentials.missing_evidence} label="Missing proof" to="/workforce/credentials?state=missing_evidence" />
              <Figure value={h.screeningDue} label="Exclusion checks due" to="/workforce/credentials?tab=screening" alert />
              <Figure value={h.openMatches} label="Possible matches to review" to="/workforce/credentials?tab=screening" alert />
            </section>
          )}
          <section aria-label="Training and time off" className="wf-figures">
            {h.canManage && <Figure value={h.training.overdue ?? 0} label="Training overdue" to="/workforce/training" alert />}
            {h.canManage && <Figure value={h.training.due ?? 0} label="Training due" to="/workforce/training" />}
            <Figure value={h.training.pending_verification ?? 0} label="Certificates to verify" to="/workforce/training?tab=verify" />
            <Figure value={h.timeOff.toDecide} label="Pending time off requests" to="/workforce/time-off" alert />
          </section>
          {h.canManage && h.notConfirmed.length > 0 && <Notice of={[{ tone: 'warn', title: 'Settings not confirmed', why: <>{h.notConfirmed.join(', ')}. <Link to="/workforce/settings">Open settings</Link></> }]} />}
          <section aria-label="Upcoming time off">
            <Typography.Title level={5}>Upcoming time off</Typography.Title>
            <DataTable opens={null} size="small" rowKey="id" pagination={false} dataSource={h.timeOff.upcoming} locale={{ emptyText: 'No upcoming time off' }}
              columns={[
                { title: 'Staff member', key: 'who', render: (_, r) => <Link to={`/workforce/staff/${r.user_id}`}>{r.person ?? r.name ?? ''}</Link> },
                { title: 'Start date', key: 's', render: (_, r) => formatDate(r.start_date) },
                { title: 'End date', key: 'e', render: (_, r) => formatDate(r.end_date) },
              ]} />
          </section>
        </div>
      )}
    </StaffPageFrame>
  );
}
