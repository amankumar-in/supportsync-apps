// The whole-plan templates of the agency: program, who they fit, version, and whether a clinician reviewed them.
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Input, Select } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Status } from '../../../ui/Page';
import { LoadError, usePickLabel } from '../shared';
import { queryRows } from './data';
import type { PlanSet } from './StartPlanPage';

export function PlanSets() {
  const label = usePickLabel(); const [q, setQ] = useState(''); const [status, setStatus] = useState<'open' | 'retired'>('open'); const query = useQuery({ queryKey: ['records', 'care_plan_set', 'all'], queryFn: () => queryRows<PlanSet>('care_plan_set', { pageSize: 500, sort: [{ field: 'name', dir: 'asc' }] }) });
  const who = (t: PlanSet) => [t.population ? label('ecm_population', t.population) : null, t.condition].filter(Boolean).join(', '); const rows = (query.data ?? []).filter((t) => (status === 'retired') === (t.status === 'retired') && `${t.name} ${who(t)} ${label('program_type', t.program_type)}`.toLowerCase().includes(q.trim().toLowerCase()));
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <section className="pg-sheet">
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<SearchOutlined />} placeholder="Search" aria-label="Search plan templates" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Published and draft' }, { value: 'retired', label: 'Retired' }]} />
      </div>
      <DataTable<PlanSet> rowKey="id" loading={query.isLoading} dataSource={rows} opens={{ to: (t) => `/care-plans/templates/${t.id}` }} pagination={false} scroll={{ x: 820 }} locale={{ emptyText: 'No plan templates' }} columns={[
        { title: 'Template', render: (_, t) => <strong>{t.name}</strong> }, { title: 'Program', render: (_, t) => label('program_type', t.program_type) }, { title: 'For', render: (_, t) => who(t) }, { title: 'Goals', align: 'right', width: 80, render: (_, t) => t.goals?.length ?? 0 }, { title: 'Version', align: 'right', width: 90, dataIndex: 'version' },
        { title: 'Status', width: 120, render: (_, t) => <Status tone={t.status === 'active' ? 'good' : 'none'}>{label('plan_set_status', t.status)}</Status> }, { title: 'Clinical review', width: 190, render: (_, t) => (t.reviewed_on ? `${t.reviewed_by_name}, ${formatDate(t.reviewed_on)}` : <Status tone="warn">Not reviewed</Status>) },
      ]} />
    </section>
  );
}
