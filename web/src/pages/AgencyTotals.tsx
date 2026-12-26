// The executive director's Home begins with the agency's totals (api modules/home/agency-totals.ts). No names; a small number is said as "Fewer than".
// Precedent: the overview of Stripe's and Mercury's Home: a few figures in a row, each opening what it is made of.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useMeta } from '../lib/meta';
import { Figures, Panel } from '../ui/Page';

interface Total { key: string; label: string; value: number | null; by: string; parts: Array<{ label: string; value: number | null }>; under?: number; limit?: number }
const said = (v: number | null, under?: number) => (v === null ? (under ? `Fewer than ${under}` : 'Not shown') : formatNumber(v));
/** The list behind a figure, for whoever may open it. */
const LISTS: Record<string, { to: string; may: string; label: string }> = {
  active: { to: '/o/episode?f=stage:enrolled', may: 'episode.view', label: 'Open the cases' }, referrals: { to: '/referrals', may: 'referral.view', label: 'Open the referrals' },
  late: { to: '/tasks?view=all', may: 'task.view', label: 'Open the tasks' }, unpaid: { to: '/billing/claims', may: 'claim.view', label: 'Open the claims' },
};

const useDirector = () => { const { meta, can } = useMeta(); return (meta.role.based_on ?? meta.role.key) === 'executive_director' && can('reports.view'); };
export const useAgencyTotals = () => { const director = useDirector(); return useQuery({ queryKey: ['home', 'agency-totals'], queryFn: () => api<{ totals: Total[] }>('/api/home/agency-totals'), enabled: director }); };
/** What needs the director's eye, for the first sentence of Home: the late tasks of the whole agency. */
export function useAgencyLate(): number | null { const director = useDirector(); const q = useAgencyTotals(); return director ? q.data?.totals.find((t) => t.key === 'late')?.value ?? null : null; }

export function AgencyTotals() {
  const { can } = useMeta(); const director = useDirector(); const q = useAgencyTotals();
  const [open, setOpen] = useState<string | null>(null);
  if (!director) return null;
  const shown = q.data?.totals.find((t) => t.key === open); const list = shown ? LISTS[shown.key] : undefined;
  return (
    <Panel title="Your agency" className="hm-agency">
      {q.isPending ? <Skeleton active title={false} paragraph={{ rows: 2 }} />
        : q.error || !q.data ? <Alert type="error" showIcon title="The totals could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} />
          : <Figures label="Your agency" items={q.data.totals.map((t) => ({ key: t.key, label: t.label, value: said(t.value, t.under), late: t.key === 'late' && Boolean(t.value), on: open === t.key, onPick: () => setOpen(open === t.key ? null : t.key) }))} />}
      {/* Why a figure is not shown: said once. The rule counts people, not records (reports/suppress.ts): 12 late tasks about 9 members are not shown. */}
      {q.data?.totals.some((t) => t.value === null || t.parts.some((p) => p.value === null)) && <p className="hm-why">A figure about fewer than {q.data.totals[0]?.limit ?? 11} people is not shown exactly, so that no person can be told from a number.</p>}
      {shown && (
        <div className="hm-made">
          <h3 className="hm-sub">{shown.label}: {shown.by.charAt(0).toLowerCase() + shown.by.slice(1)}</h3>
          {shown.parts.length ? <dl className="hm-facts">{shown.parts.map((p) => <div key={p.label}><dt>{p.label}</dt><dd>{said(p.value)}</dd></div>)}</dl> : <p className="dy-none">None</p>}
          {list && can(list.may) && <Link to={list.to}>{list.label}</Link>}
        </div>
      )}
    </Panel>
  );
}
