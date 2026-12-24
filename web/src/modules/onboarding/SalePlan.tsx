// The onboarding project of a won sale (SCRM-237): owner, go-live date, dated steps and what sales learned.
import { useQuery } from '@tanstack/react-query';
import { Card, Collapse, Descriptions, Typography } from 'antd';
import { api } from '../../lib/api';
import { count, formatDate } from '../../lib/format';
import { isCompany, useMeta } from '../../lib/meta';

import type { RecordRow } from '../../lib/types';

interface Plan {
  owner: string | null; started_on: string; target_on: string; handover: { items: Array<[string, string]> } | null;
  stages: Array<{ name: string; tasks: Array<{ title: string; side: 'client' | 'supportsync'; due_on: string }> }>;
}

export function SalePlan({ opportunity }: { opportunity: RecordRow }) {
  const { meta } = useMeta();
  const won = isCompany(meta) && opportunity.pipeline === 'new_agency' && opportunity.result === 'won';
  const query = useQuery({ queryKey: ['sale-plan', opportunity.id], enabled: won, queryFn: () => api<{ plan: Plan | null }>(`/api/sales/onboarding-plan?opportunity=${opportunity.id}`) });
  const plan = query.data?.plan;
  if (!won || !plan) return null;
  return (
    <Card size="small" title="Onboarding" className="ss-full ss-gap-bottom">
      <Descriptions size="small" column={1} items={[
        { key: 'owner', label: 'Owner', children: plan.owner ?? 'Not assigned' },
        { key: 'start', label: 'Start date', children: formatDate(plan.started_on) },
        { key: 'target', label: 'Go-live date', children: formatDate(plan.target_on) },
        ...(plan.handover?.items ?? []).map(([label, value]) => ({ key: label, label, children: value })),
      ]} />
      <Collapse ghost size="small" items={plan.stages.map((s) => ({
        key: s.name,
        label: <><Typography.Text strong>{s.name}</Typography.Text> <Typography.Text type="secondary">· {count(s.tasks.length, 'step')} · due by {formatDate(s.tasks.map((t) => t.due_on).sort().at(-1) ?? '')}</Typography.Text></>,
        children: s.tasks.map((t) => <div key={t.title}>{t.title} <Typography.Text type="secondary">· {t.side === 'client' ? 'Agency' : 'SupportSync'} · {formatDate(t.due_on)}</Typography.Text></div>),
      }))} />
    </Card>
  );
}
