// On the administrator's Home while onboarding is open: one quiet line with how far along it is and the next step.
import { Button, Progress } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Section } from '../../ui/Page';
import type { ClientOnboarding } from './GettingStartedPage';
import '../../styles/home.css';

export function OnboardingHomeLine() {
  const { data } = useQuery({ queryKey: ['onboarding', 'mine'], queryFn: () => api<ClientOnboarding>('/api/onboarding'), staleTime: 60_000 });
  const p = data?.project;
  if (!p) return null;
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
