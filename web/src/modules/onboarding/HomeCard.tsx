// On the administrator's Home while onboarding is open: one quiet line with how far along it is and the next step.
import { Button, Progress } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Section } from '../../ui/Page';
import type { StepsAnswer } from '../setup/home/SetupSteps';
import type { ClientOnboarding } from './GettingStartedPage';
import '../../styles/home.css';

/** The agency's onboarding plan while it is not finished; null when there is none, undefined while that is not known. */
export function useOpenPlan(enabled = true) {
  const { data } = useQuery({ queryKey: ['onboarding', 'mine'], queryFn: () => api<ClientOnboarding>('/api/onboarding'), staleTime: 60_000, enabled });
  return !data ? undefined : data.project && data.project.status !== 'complete' ? data.project : null;
}

export function OnboardingHomeLine() {
  const { data } = useQuery({ queryKey: ['onboarding', 'mine'], queryFn: () => api<ClientOnboarding>('/api/onboarding'), staleTime: 60_000 });
  const p = data?.project;
  if (!p || p.status === 'complete') return null;
  return (
    <Section title="Getting started" extra={<Link to="/getting-started"><Button size="small">Open plan</Button></Link>}>
      <div className="hm-start">
        <span>{p.done} of {p.total} steps done</span>
        <Progress percent={p.total ? Math.round((p.done / p.total) * 100) : 0} showInfo={false} size="small" aria-label="Steps done" />
        {p.next && <span className="hm-next">Next: {p.next.title}{p.next.due_on ? `, ${formatDate(p.next.due_on)}` : ''}</span>}
      </div>
    </Section>
  );
}

/** On top of the administrator's Home until the agency is set up: how far it is and the next step, so that a first day does not look like an empty one. */
export function SetupHomeLine() {
  const { data } = useQuery({ queryKey: ['setup-steps'], queryFn: () => act<StepsAnswer>('show_setup_steps') });
  const plan = useOpenPlan();
  // While the onboarding plan is open it holds these steps, and is the one list with the one figure (R-053).
  if (plan !== null || !data || data.done >= data.total) return null;
  const next = data.steps.find((s) => s.key === data.next);
  return (
    <Section title="Set up your agency" extra={<Link to="/admin?tab=steps"><Button size="small">All steps</Button></Link>}>
      <div className="hm-start">
        <span>{data.done} of {data.total} steps done</span>
        <Progress percent={Math.round((data.done / data.total) * 100)} showInfo={false} size="small" aria-label="Setup steps done" />
        {next && <Link to={next.to}><Button type="primary">{next.label}</Button></Link>}
      </div>
    </Section>
  );
}
