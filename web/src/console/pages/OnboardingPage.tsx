import { Progress, Segmented, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { HEALTH, type Project } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { PageHead, QueryState } from '../bits';
import { Page, Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

const RANK = { late: 0, at_risk: 1, on_track: 2, complete: 3 };

export function OnboardingPage() {
  const query = useConsole<{ projects: Project[] }>(['onboarding'], '/api/console/onboarding');
  const [show, setShow] = useState<'open' | 'complete'>('open');
  return (
    <Page>
      <PageHead title="Onboarding" actions={<Segmented value={show} onChange={setShow} options={[{ value: 'open', label: 'Open' }, { value: 'complete', label: 'Complete' }]} />} />
      <QueryState query={query}>
        {({ projects }) => (
          <DataTable<Project> cards={['Status', 'Next step', 'Go-live date', 'Past due', 'Steps done']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} opens={{ to: (p) => `/console/agencies/${p.agency_id}?tab=onboarding` }} dataSource={projects.filter((p) => (p.status === 'complete') === (show === 'complete')).sort((a, b) => RANK[a.health] - RANK[b.health])} locale={{ emptyText: 'No onboarding projects' }} columns={[
            { title: 'Agency', render: (_, p) => <strong>{p.agency_name}</strong>, sorter: (a, b) => a.agency_name.localeCompare(b.agency_name) },
            { title: 'Status', render: (_, p) => (p.status === 'on_hold' ? <Tag tone="none">On hold</Tag> : <Tag tone={toneOf(HEALTH[p.health].color)}>{HEALTH[p.health].label}</Tag>) },
            { title: 'Stage', render: (_, p) => p.stage ?? '' },
            { title: 'Steps done', width: 180, render: (_, p) => <><Typography.Text>{p.done} of {p.total}</Typography.Text><Progress percent={p.total ? Math.round((p.done / p.total) * 100) : 0} size="small" showInfo={false} aria-label="Steps done" /></> },
            { title: 'Next step', render: (_, p) => (p.next ? <>{p.next.title}<br /><Typography.Text type="secondary">{p.next.side === 'client' ? 'Client' : 'SupportSync'}{p.next.due_on ? ` · ${formatDate(p.next.due_on)}` : ''}</Typography.Text></> : '') },
            { title: 'Past due', align: 'right', render: (_, p) => (p.late ? `${p.late} (${p.late_client} client)` : '') },
            { title: 'Go-live date', sorter: (a, b) => (a.target_on ?? '9').localeCompare(b.target_on ?? '9'), render: (_, p) => formatDate(p.target_on) },
            { title: 'Owner', render: (_, p) => p.owner_name ?? '' },
          ]} />
        )}
      </QueryState>
    </Page>
  );
}
