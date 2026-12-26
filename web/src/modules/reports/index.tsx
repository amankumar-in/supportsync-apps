import { lazy } from '../../lib/ahead';
import { ToReports } from './Frame';
import { registerModule } from '../registry';
import '../../styles/reports.css';

registerModule({
  routes: [
    { path: 'reports', element: lazy(() => import('./ReportsPage').then((m) => ({ default: m.ReportsPage }))) },
    { path: 'reports/new', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'reports/schedules', element: () => <ToReports view="schedules" /> },
    { path: 'reports/runs/:id', element: lazy(() => import('./Schedules').then((m) => ({ default: m.RunPage }))) },
    { path: 'reports/metrics', element: () => <ToReports view="metrics" /> },
    { path: 'reports/releases/:id', element: lazy(() => import('./ReleasePage').then((m) => ({ default: m.ReleasePage }))) },
    { path: 'reports/approvals', element: lazy(() => import('./Approvals').then((m) => ({ default: m.ApprovalsPage }))) },
    { path: 'reports/required', element: () => <ToReports view="required" /> },
    { path: 'reports/required/:id', element: lazy(() => import('./RequiredOne').then((m) => ({ default: m.RequiredReportPage }))) },
    { path: 'reports/ecm-summary', element: lazy(() => import('./EcmSummary').then((m) => ({ default: m.EcmSummaryPage }))) },
    { path: 'reports/booked-time', element: lazy(() => import('./BookedTime').then((m) => ({ default: m.BookedTimePage }))) },
    { path: 'reports/:id', element: lazy(() => import('./ReportView').then((m) => ({ default: m.ReportViewPage }))) },
    { path: 'reports/:id/edit', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'dashboards/:id', element: lazy(() => import('./DashboardPage').then((m) => ({ default: m.DashboardPage }))) },
  ],
  nav: [
    // No right here: the page opens for whoever may open one of its views (`REPORT_VIEWS`), and the menu entry in `shell/nav.tsx` names both rights.
    { key: 'reports-home', label: 'Reports', path: '/reports', group: 'reports', order: 1 },
  ],
});
