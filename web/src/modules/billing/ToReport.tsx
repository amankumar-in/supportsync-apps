// Billing's figures are reports of the report library. This finds the agency's copy of one by its library name and opens it, with the period, payer and program carried over.
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { api } from '../../lib/api';
import type { ReportSummary } from '../reports/api';
import { LoadError } from './shared';
import { Skeleton } from 'antd';
import { Page } from '../../ui/Page';

export function ToReport({ report }: { report: string | null }) {
  const home = useQuery({ queryKey: ['reports', 'home'], queryFn: () => api<{ reports: ReportSummary[]; folders: Array<{ id: string; name: string }> }>('/api/reports/home') });
  if (home.error) return <Page><LoadError error={home.error} onRetry={() => void home.refetch()} title="Could not open the report" /></Page>;
  if (!home.data) return <Page><Skeleton active /></Page>;
  const found = report ? home.data.reports.find((r) => r.library_key === report) : null; if (found) return <Navigate replace to={`/reports/${found.id}`} />;
  const folder = home.data.folders.find((f) => f.name === 'Billing');
  return <Navigate replace to={folder ? `/reports?tab=reports&folder=${folder.id}` : '/reports?tab=reports'} />;
}
