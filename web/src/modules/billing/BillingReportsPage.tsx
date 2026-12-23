// Billing reports: what is owed and how old it is, what payers refused, what is not billed yet, what came in,
// how authorizations are being used, and what each staff member delivered. Every report exports to CSV.
import { Tabs } from 'antd';
import { useMeta } from '../../lib/meta';
import { AgingReportTab } from './ReportAging';
import { AppealsReportTab } from './ReportAppeals';
import { DenialsReportTab, HoldsReportTab } from './ReportDenials';
import { AuthorizationsReportTab, PaymentsReportTab, ProductivityReportTab, UnbilledReportTab } from './ReportMoney';
import { ExpectedChargesTab } from './chargeExtras';
import { PeriodPicker, useReportParams, type ReportTab } from './reportShared';
import { BillingPage, NoAccess } from './shared';
import { ToReport } from './ToReport';
import { useSearchParams } from 'react-router';

const USES_PERIOD: ReportTab[] = ['denials', 'payments', 'productivity'];

export function BillingReportsPage() {
  const { can } = useMeta();
  const { tab, from, to, set } = useReportParams();
  const [params] = useSearchParams(); if (params.get('report') && can('reports.view')) return <ToReport report={params.get('report')} />;
  if (!can('reports.view') || !can('claim.view')) return <NoAccess what="see billing reports" />;
  return (
    <BillingPage
      title="Billing reports" about="Exports contain member health information."
      actions={USES_PERIOD.includes(tab) ? <PeriodPicker from={from} to={to} onChange={(f, t) => set({ from: f, to: t })} /> : undefined}
    >
      <Tabs
        activeKey={tab} onChange={(key) => set({ tab: key })} destroyOnHidden
        items={[
          { key: 'aging', label: 'A/R aging', children: <AgingReportTab /> },
          { key: 'denials', label: 'Denials', children: <DenialsReportTab /> },
          { key: 'appeals', label: 'Appeals and write-offs', children: <AppealsReportTab /> },
          { key: 'unbilled', label: 'Unbilled charges', children: <UnbilledReportTab /> },
          { key: 'expected', label: 'Expected charges', children: <ExpectedChargesTab /> },
          { key: 'payments', label: 'Payments by month', children: <PaymentsReportTab /> },
          { key: 'authorizations', label: 'Authorization utilization', children: <AuthorizationsReportTab /> },
          { key: 'productivity', label: 'Productivity', children: <ProductivityReportTab /> },
          { key: 'holds', label: 'Holds', children: <HoldsReportTab /> },
        ]}
      />
    </BillingPage>
  );
}
