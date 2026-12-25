import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';
import '../../styles/reports.css';

registerModule({
  routes: [
    { path: 'reports', element: lazy(() => import('./ReportsHome').then((m) => ({ default: m.ReportsHomePage }))) },
    { path: 'reports/new', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'reports/schedules', element: lazy(() => import('./Schedules').then((m) => ({ default: m.SchedulesPage }))) },
    { path: 'reports/runs/:id', element: lazy(() => import('./Schedules').then((m) => ({ default: m.RunPage }))) },
    { path: 'reports/metrics', element: lazy(() => import('./MetricsPage').then((m) => ({ default: m.MetricsPage }))) },
    { path: 'reports/releases/:id', element: lazy(() => import('./ReleasePage').then((m) => ({ default: m.ReleasePage }))) },
    { path: 'reports/approvals', element: lazy(() => import('./Approvals').then((m) => ({ default: m.ApprovalsPage }))) },
    { path: 'reports/required', element: lazy(() => import('./Required').then((m) => ({ default: m.RequiredReportsPage }))) },
    { path: 'reports/required/:id', element: lazy(() => import('./RequiredOne').then((m) => ({ default: m.RequiredReportPage }))) },
    { path: 'reports/ecm-summary', element: lazy(() => import('./EcmSummary').then((m) => ({ default: m.EcmSummaryPage }))) },
    { path: 'reports/booked-time', element: lazy(() => import('./BookedTime').then((m) => ({ default: m.BookedTimePage }))) },
    { path: 'reports/:id', element: lazy(() => import('./ReportView').then((m) => ({ default: m.ReportViewPage }))) },
    { path: 'reports/:id/edit', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'dashboards/:id', element: lazy(() => import('./DashboardPage').then((m) => ({ default: m.DashboardPage }))) },
  ],
  nav: [
    { key: 'reports-home', label: 'Reports', path: '/reports', group: 'reports', permission: 'reports.view', order: 1 },
    { key: 'reports-required', label: 'Required reports', path: '/reports/required', group: 'reports', permission: 'duty.required_reports', order: 1.5 },
    { key: 'reports-schedules', label: 'Scheduled reports', path: '/reports/schedules', group: 'reports', permission: 'reports.view', order: 5 },
    { key: 'reports-metrics', label: 'Metric definitions', path: '/reports/metrics', group: 'reports', permission: 'reports.view', order: 9 },
    { key: 'reports-ecm', label: 'ECM provider summary', path: '/reports/ecm-summary', group: 'reports', permission: 'reports.view&episode.view', order: 3 },
    { key: 'reports-booked', label: 'Booked and available time', path: '/reports/booked-time', group: 'reports', permission: 'reports.view', order: 3.5 },
  ],
});
