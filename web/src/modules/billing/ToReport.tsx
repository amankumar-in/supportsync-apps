// Billing's figures are reports of the report library. "Billing reports" opens its Billing folder, and ?report= opens the agency's copy of one by its library name.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { Navigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Page } from '../../ui/Page';
import type { ReportSummary } from '../reports/api';
import { LoadError, NoAccess } from './shared';

/** The tabs this page had, for links people saved. */
const TABS: Record<string, string> = { aging: 'ar_aging', denials: 'denial_rate', appeals: 'appeals', unbilled: 'unbilled_charges', payments: 'payments_by_payer', authorizations: 'authorization_utilization', productivity: 'services_per_staff', holds: 'charges_by_status' };

export function BillingReportsPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const allowed = can('reports.view'); const tab = params.get('tab') ?? '';
  const home = useQuery({ queryKey: ['reports', 'home'], queryFn: () => api<{ reports: ReportSummary[]; folders: Array<{ id: string; name: string }> }>('/api/reports/home'), enabled: allowed });
  if (!allowed) return <Page><NoAccess what="see billing reports" /></Page>;
  if (tab === 'expected') return <Navigate replace to="/billing/expected-charges" />;
  if (home.error) return <Page><LoadError error={home.error} onRetry={() => void home.refetch()} title="Could not open the report" /></Page>;
  if (!home.data) return <Page><Skeleton active /></Page>;
  const report = params.get('report') ?? TABS[tab]; const found = report ? home.data.reports.find((r) => r.library_key === report) : null; if (found) return <Navigate replace to={`/reports/${found.id}`} />;
  const folder = home.data.folders.find((f) => f.name === 'Billing');
  return <Navigate replace to={folder ? `/reports?tab=reports&folder=${folder.id}` : '/reports?tab=reports'} />;
}
