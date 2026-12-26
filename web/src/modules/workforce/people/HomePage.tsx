// Staff › Directory, the figures above the list (the Overview until 2026-12-26). Follows the BambooHR home for HR managers and the Medallion dashboard: counts that need action,
// each a link to the list behind it, then requests to decide and who is out.
import { Typography } from 'antd';
import { Link, Navigate } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { hm } from '../../time/types';
import { useWorkforce } from './shared';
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
      { value: h.mine.time_off, label: 'My time off ahead', to: '/workforce/time?tab=time-off' },
    ]),
    staff: h.canManage ? shownCounts([
      { value: h.staff.invited, label: 'Invited', to: '/workforce/staff?status=invited' },
      { value: h.staff.onboarding, label: 'Onboarding', to: '/workforce/staff?view=onboarding' },
      { value: h.staff.leaving, label: 'Offboarding', to: '/workforce/staff?view=onboarding' },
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
      { value: h.timeOff.toDecide, label: 'Pending time off requests', to: '/workforce/time?tab=time-off&state=decide', alert: true },
    ]),
  };
}

/** What needs this person, and for who manages staff the whole agency, above the list of staff. Nothing to do draws nothing. */
export function StaffFigures() {
  const home = useWorkforce<Home>('home');
  const { meta } = useMeta();
  const h = home.data;
  if (home.error) return <div className="ss-gap-bottom"><Notice of={[{ tone: 'bad', title: 'Could not load what needs attention', why: (home.error as Error).message }]} /></div>;
  if (!h) return null;
  const shown = boxes(h, meta.user.id); const unconfirmed = h.canManage ? h.notConfirmed : [];
  if (!Object.values(shown).some((list) => list.length) && !unconfirmed.length) return null;
  return (
    <div className="wf-stack l-flex l-col l-g16 ss-gap-bottom">
      <Box label="Mine" title={h.canManage ? 'Mine' : undefined} counts={shown.mine} />
      <Box label="Staff" counts={shown.staff} />
      <Box label="Credentials" counts={shown.credentials} />
      <Box label="Training and time off" counts={shown.work} />
      {unconfirmed.length > 0 && <Notice of={[{ tone: 'warn', title: 'Settings not confirmed', why: <>{unconfirmed.join(', ')}. <Link to="/workforce/settings">Staff settings</Link></> }]} />}
    </div>
  );
}

/** The old address of the overview: its figures stand above the Directory now, and who is off stands on Time off. */
export function StaffHomePage() { return <Navigate replace to="/workforce/staff" />; }
