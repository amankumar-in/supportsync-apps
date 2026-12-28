// Staff › Directory, the figures above the list (the Overview until 2026-12-26). Follows the BambooHR home for HR managers and the Medallion dashboard: counts that need action,
// each a link to the list behind it, then requests to decide and who is out.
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

function boxes(h: Home, me: string) {
  const c = h.canManage ? h.credentials : null;
  return {
    mine: shownCounts([
      { value: h.mine.worked_minutes, shown: hm(h.mine.worked_minutes ?? 0), label: 'worked this pay period', to: '/workforce/time' },
      { value: h.mine.training_overdue, label: 'of my training overdue', to: '/workforce/training', alert: true },
      { value: h.mine.training - h.mine.training_overdue, label: 'of my training to do', to: '/workforce/training' },
      { value: h.mine.certificates, label: 'of my credentials to fix', to: `/workforce/staff/${me}`, alert: true },
      { value: h.mine.time_off, label: 'of my time off ahead', to: '/workforce/time?tab=time-off' },
    ]),
    staff: h.canManage ? shownCounts([
      { value: h.staff.invited, label: 'invited', to: '/workforce/staff?status=invited' },
      { value: h.staff.onboarding, label: 'onboarding', to: '/workforce/staff?view=onboarding' },
      { value: h.staff.leaving, label: 'offboarding', to: '/workforce/staff?view=onboarding' },
      { value: h.staff.no_supervisor, label: 'without a supervisor', to: '/workforce/staff', alert: true },
    ]) : [],
    credentials: c ? shownCounts([
      { value: c.expired, label: 'expired credentials', to: '/workforce/credentials?state=expired', alert: true },
      { value: c.due_30, label: 'expiring within 30 days', to: '/workforce/credentials?state=due_30', alert: true },
      { value: c.due_60 + c.due_90, label: 'expiring within 90 days', to: '/workforce/credentials?state=due_90' },
      { value: c.pending_verification, label: 'to verify', to: '/workforce/credentials?state=pending_verification' },
      { value: c.incomplete, label: 'incomplete licenses', to: '/workforce/credentials?state=incomplete', alert: true },
      { value: c.missing_evidence, label: 'missing proof', to: '/workforce/credentials?state=missing_evidence' },
      { value: h.screeningDue, label: 'exclusion checks due', to: '/workforce/credentials?tab=screening', alert: true },
      { value: h.openMatches, label: 'possible matches to review', to: '/workforce/credentials?tab=screening', alert: true },
    ]) : [],
    work: shownCounts([
      h.canManage && { value: h.training.overdue ?? 0, label: 'training overdue', to: '/workforce/training', alert: true },
      h.canManage && { value: h.training.due ?? 0, label: 'training due', to: '/workforce/training' },
      { value: h.training.pending_verification ?? 0, label: 'certificates to verify', to: '/workforce/training?tab=verify' },
      { value: h.timeOff.toDecide, label: 'time off to decide', to: '/workforce/time?tab=time-off&state=decide', alert: true },
    ]),
  };
}

export interface Figure { key: string; text: string; to: string; alert: boolean }
/** What needs this person, and for who manages staff the whole agency: one count to a phrase, each a link to the list behind it. */
export function useStaffFigures() {
  const home = useWorkforce<Home>('home');
  const { meta } = useMeta();
  const h = home.data;
  if (!h) return { error: home.error as Error | null, figures: [] as Figure[], unconfirmed: [] as string[] };
  const shown = boxes(h, meta.user.id);
  const figures: Figure[] = [...shown.mine, ...shown.staff, ...shown.credentials, ...shown.work].map((c) => ({ key: c.label, text: `${c.shown ?? c.value} ${c.label}`, to: c.to, alert: Boolean(c.alert) && c.value! > 0 }));
  return { error: home.error as Error | null, figures, unconfirmed: h.canManage ? h.notConfirmed : [] };
}

/** The counts in one line above the list of staff. A phone keeps them in the page's “…” menu, so that the list comes first. */
export function StaffFigures({ error, figures, unconfirmed }: ReturnType<typeof useStaffFigures>) {
  if (error) return <div className="ss-gap-bottom"><Notice of={[{ tone: 'bad', title: 'Could not load what needs attention', why: error.message }]} /></div>;
  if (!figures.length && !unconfirmed.length) return null;
  return (
    <p className="wf-figures ss-gap-bottom">
      {figures.map((f) => <Link key={f.key} to={f.to} className={f.alert ? 'wf-figure wf-figure-alert' : 'wf-figure'}>{f.text}</Link>)}
      {unconfirmed.length > 0 && <Link to="/workforce/settings" className="wf-figure wf-figure-alert">Staff settings to confirm</Link>}
    </p>
  );
}

/** The old address of the overview: its figures stand above the Directory now, and who is off stands on Time off. */
export function StaffHomePage() { return <Navigate replace to="/workforce/staff" />; }
