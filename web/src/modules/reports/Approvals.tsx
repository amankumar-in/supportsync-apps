// Reports that wait for a yes before they leave the agency. Shown as a tab of Approvals. The decision is made on the page of the request, beside the copy itself.
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Nothing } from '../../ui/Page';
import type { Release } from './api';
import { count } from './format';
import { ReleaseStatus } from './ReportView';

/** The old Reports, Outside-sharing approvals address (now Approvals, Report releases). */
export function ApprovalsPage() { return <Navigate to="/approvals?tab=releases" replace />; }

export function ReportReleases() {
  const list = useQuery({ queryKey: ['reports', 'releases'], queryFn: () => api<{ releases: Release[]; canApprove: boolean; canApproveNames: boolean; me: string }>('/api/reports/releases') });
  if (list.error) return <Nothing title="Could not load report releases">{(list.error as Error).message}</Nothing>;
  return (
    <DataTable<Release> opens={{ to: (r) => `/reports/releases/${r.id}` }} rowKey="id" loading={list.isLoading} dataSource={list.data?.releases ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No report releases' }} cards={['Status', 'For', 'Content']}
      columns={[
        { title: 'Report', key: 'n', render: (_, r) => <b>{r.report_name}</b> }, { title: 'For', dataIndex: 'recipient' }, { title: 'Content', key: 'c', render: (_, r) => (r.names_members ? `Names ${count(r.member_count ?? 0, 'member')}` : 'Totals') },
        { title: 'Requested by', key: 'b', render: (_, r) => r.requested_by_name ?? '' }, { title: 'Requested', key: 'd', render: (_, r) => formatDate(r.requested_at) }, { title: 'Decided by', key: 'x', render: (_, r) => r.decided_by_name ?? '' }, { title: 'Status', key: 's', render: (_, r) => <ReleaseStatus of={r.status} /> },
      ]} />
  );
}
