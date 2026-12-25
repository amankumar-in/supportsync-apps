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

// A count of zero is left out: the page shows what there is to do. A box without a number is not drawn, its heading included.
interface Count { value: number | null | undefined; label: string; to: string; alert?: boolean; keep?: boolean; /** The value as it is written, when it is not a plain count. */ shown?: string }
const shownCounts = (counts: Array<Count | false>) => counts.filter((c): c is Count => Boolean(c) && (c as Count).value != null && ((c as Count).value !== 0 || Boolean((c as Count).keep)));

function Box({ label, title, counts }: { label: string; title?: string; counts: Count[] }) {
  if (!counts.length) return null;
  return (
    <section aria-label={label}>
      {title && <Typography.Title level={5}>{title}</Typography.Title>}
      <div className="wf-figures">
        {counts.map((c) => (
          <div key={c.label} className={`wf-figure${c.alert && c.value! > 0 ? ' wf-figure-alert' : ''}`}><Link to={c.to}><span className="wf-figure-value">{c.shown ?? c.value}</span></Link><span className="wf-figure-label">{c.label}</span></div>
        ))}
      </div>
    </section>
  );
}

function boxes(h: Home, me: string) {
  const c = h.canManage ? h.credentials : null;
  return {
    mine: shownCounts([
      { value: h.mine.worked_minutes, shown: hm(h.mine.worked_minutes ?? 0), label: 'Worked this pay period', to: '/workforce/time' },
      { value: h.mine.training_overdue, label: 'My training overdue', to: '/workforce/training', alert: true },
      { value: h.mine.training - h.mine.training_overdue, label: 'My training to do', to: '/workforce/training' },
      { value: h.mine.certificates, label: 'My credentials to fix', to: `/workforce/staff/${me}`, alert: true },
      { value: h.mine.time_off, label: 'My time off ahead', to: '/workforce/time-off' },
    ]),
    staff: h.canManage ? shownCounts([
      { value: h.staff.active, label: 'Active staff', to: '/workforce/staff', keep: true },
      { value: h.staff.invited, label: 'Invited', to: '/workforce/staff?status=invited' },
      { value: h.staff.onboarding, label: 'Onboarding', to: '/workforce/onboarding' },
      { value: h.staff.leaving, label: 'Offboarding', to: '/workforce/onboarding' },
      { value: h.staff.no_supervisor, label: 'No supervisor', to: '/workforce/staff', alert: true },
    ]) : [],
    credentials: c ? shownCounts([
      { value: c.expired, label: 'Expired credentials', to: '/workforce/credentials?state=expired', alert: true },
      { value: c.due_30, label: 'Expire within 30 days', to: '/workforce/credentials?state=due_30', alert: true },
      { value: c.due_60 + c.due_90, label: 'Expire within 90 days', to: '/workforce/credentials?state=due_90' },
      { value: c.pending_verification, label: 'Pending verification', to: '/workforce/credentials?state=pending_verification' },
      { value: c.incomplete, label: 'Incomplete licenses', to: '/workforce/credentials?state=incomplete', alert: true },
      { value: c.missing_evidence, label: 'Missing proof', to: '/workforce/credentials?state=missing_evidence' },
      { value: h.screeningDue, label: 'Exclusion checks due', to: '/workforce/credentials?tab=screening', alert: true },
      { value: h.openMatches, label: 'Possible matches to review', to: '/workforce/credentials?tab=screening', alert: true },
    ]) : [],
    work: shownCounts([
      h.canManage && { value: h.training.overdue ?? 0, label: 'Training overdue', to: '/workforce/training', alert: true },
      h.canManage && { value: h.training.due ?? 0, label: 'Training due', to: '/workforce/training' },
      { value: h.training.pending_verification ?? 0, label: 'Certificates to verify', to: '/workforce/training?tab=verify' },
      { value: h.timeOff.toDecide, label: 'Pending time off requests', to: '/workforce/time-off', alert: true },
    ]),
  };
}

export function StaffHomePage() {
  const home = useWorkforce<Home>('home');
  const { meta } = useMeta();
  const h = home.data;
  const shown = h ? boxes(h, meta.user.id) : null;
  const unconfirmed = h?.canManage ? h.notConfirmed : [];
  const nothing = h && shown && !Object.values(shown).some((list) => list.length) && !h.timeOff.upcoming.length && !unconfirmed.length;
  return (
    <StaffPageFrame title="Staff overview">
      {home.error ? <Notice of={[{ tone: 'bad', title: 'Could not load the overview', why: (home.error as Error).message }]} /> : !h || !shown ? <Skeleton active paragraph={{ rows: 6 }} /> : (
        <div className="wf-stack">
          {nothing && <Typography.Paragraph>Nothing needs you right now. <Link to="/workforce/time-off">Time off</Link> · <Link to={`/workforce/staff/${meta.user.id}`}>My profile</Link> · <Link to="/workforce/staff">Directory</Link></Typography.Paragraph>}
          <Box label="Mine" title="Mine" counts={shown.mine} />
          <Box label="Staff" counts={shown.staff} />
          <Box label="Credentials" counts={shown.credentials} />
          <Box label="Training and time off" counts={shown.work} />
          {unconfirmed.length > 0 && <Notice of={[{ tone: 'warn', title: 'Settings not confirmed', why: <>{unconfirmed.join(', ')}. <Link to="/workforce/settings">Open settings</Link></> }]} />}
          {h.timeOff.upcoming.length > 0 && <section aria-label="Upcoming time off">
            <Typography.Title level={5}>Upcoming time off</Typography.Title>
            <DataTable opens={null} size="small" rowKey="id" pagination={false} dataSource={h.timeOff.upcoming}
              columns={[
                { title: 'Staff member', key: 'who', render: (_, r) => <Link to={`/workforce/staff/${r.user_id}`}>{r.person ?? r.name ?? ''}</Link> },
                { title: 'Start date', key: 's', render: (_, r) => formatDate(r.start_date) },
                { title: 'End date', key: 'e', render: (_, r) => formatDate(r.end_date) },
              ]} />
          </section>}
        </div>
      )}
    </StaffPageFrame>
  );
}
