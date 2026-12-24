// What SupportSync runs for a customer, on its organization in the sales workspace (SCRM-238). Read from the operator console;
// nothing about members.
import { useQuery } from '@tanstack/react-query';
import { Card, Descriptions, Tag } from 'antd';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { count, formatDate } from '../../lib/format';
import { isCompany, useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';

interface Program { plan: string; program: string; level: string; status: string; live: boolean }
interface Account {
  agencies: Array<{ id: string; name: string; status: string; kind: string; package: string | null; termEnd: string | null; seats: { used: number; max: number | null }; programs: Program[]; onboarding: { status: string; target_on: string | null; done: number; total: number } | null }>;
  requests: Array<{ kind: string; requested_at: string; opportunity: string }>;
  renewal: { id: string; close_date: string | null } | null;
}
const STATE: Record<string, string> = { active: 'Active', read_only: 'Read-only', suspended: 'Suspended', closed: 'Closed', on_hold: 'On hold', complete: 'Complete' };

export function CustomerAccount({ organizationId }: { organizationId: string }) {
  const { meta, can } = useMeta();
  const { data } = useQuery({ queryKey: ['sales-account', organizationId], enabled: isCompany(meta) && can('opportunity.view'), queryFn: () => api<Account>(`/api/sales/account?organization=${organizationId}`) });
  if (!data || !(data.agencies.length || data.requests.length || data.renewal)) return null;
  return (
    <>
      {data.agencies.map((a) => (
        <Card key={a.id} size="small" title={a.name} className="ss-gap-bottom">
          <Descriptions size="small" column={1} items={[
            { key: 'status', label: 'Status', children: STATE[a.status] ?? a.status },
            { key: 'package', label: 'Package', children: a.package ?? 'None' },
            { key: 'end', label: 'Term ends', children: a.termEnd ? formatDate(a.termEnd) : 'No end date' },
            { key: 'seats', label: 'Seats', children: a.seats.max === null ? count(a.seats.used, 'seat') : `${a.seats.used} of ${a.seats.max} used` },
            { key: 'onboarding', label: 'Onboarding', children: a.onboarding ? `${STATE[a.onboarding.status] ?? a.onboarding.status}, ${a.onboarding.done} of ${a.onboarding.total} steps done${a.onboarding.target_on ? `, go-live ${formatDate(a.onboarding.target_on)}` : ''}` : 'Not started' },
          ]} />
          {a.programs.length > 0 && <DataTable<Program> opens={null} size="small" pagination={false} rowKey={(r) => `${r.plan}:${r.program}`} dataSource={a.programs} columns={[
            { title: 'Program', key: 'program', render: (_, r) => <strong>{r.program}</strong> }, { title: 'Health plan', dataIndex: 'plan' }, { title: 'Readiness', dataIndex: 'level' },
            { title: 'Go-live', key: 'status', render: (_, r) => <Tag color={r.live ? 'green' : 'default'}>{r.status}</Tag> },
          ]} />}
        </Card>
      ))}
      {data.requests.map((r) => <p key={`${r.kind}${r.requested_at}`}>{r.kind === 'demo' ? 'Demo' : 'New agency'} requested {formatDate(r.requested_at)}: {r.opportunity}</p>)}
      {data.renewal && <p>Renewal: <Link to={`/o/opportunity/${data.renewal.id}`}>{data.renewal.close_date ? formatDate(data.renewal.close_date) : 'open'}</Link></p>}
    </>
  );
}
