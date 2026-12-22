// On the administrator's home page while onboarding is open: how far along it is and the next step.
import { Button, Card, Progress, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import type { ClientOnboarding } from './GettingStartedPage';
import '../../styles/onboarding.css';

export function OnboardingHomeCard() {
  const { data } = useQuery({ queryKey: ['onboarding', 'mine'], queryFn: () => api<ClientOnboarding>('/api/onboarding'), staleTime: 60_000 });
  const p = data?.project;
  if (!p) return null;
  return (
    <Card size="small" className="ss-gap-bottom" title="Getting started" extra={<Link to="/getting-started"><Button size="small" type="primary">Open plan</Button></Link>}>
      <div className="ob-summary-row">
        <div className="ob-progress"><Typography.Text>{p.done} of {p.total} steps done</Typography.Text><Progress percent={p.total ? Math.round((p.done / p.total) * 100) : 0} showInfo={false} aria-label="Steps done" /></div>
        {p.next && <Space orientation="vertical" size={0}><Typography.Text type="secondary">Next step</Typography.Text><span>{p.next.title}{p.next.due_on ? ` · ${formatDate(p.next.due_on)}` : ''}</span></Space>}
      </div>
    </Card>
  );
}
