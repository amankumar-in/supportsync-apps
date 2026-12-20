import { lazy } from 'react';
import { registerModule } from '../registry';
import '../../styles/reports.css';

registerModule({
  routes: [
    { path: 'reports', element: lazy(() => import('./ReportsHome').then((m) => ({ default: m.ReportsHomePage }))) },
    { path: 'reports/new', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'reports/schedules', element: lazy(() => import('./Schedules').then((m) => ({ default: m.SchedulesPage }))) },
    { path: 'reports/runs/:id', element: lazy(() => import('./Schedules').then((m) => ({ default: m.RunPage }))) },
    { path: 'reports/approvals', element: lazy(() => import('./Approvals').then((m) => ({ default: m.ApprovalsPage }))) },
    { path: 'reports/ecm-summary', element: lazy(() => import('./EcmSummary').then((m) => ({ default: m.EcmSummaryPage }))) },
    { path: 'reports/:id', element: lazy(() => import('./ReportView').then((m) => ({ default: m.ReportViewPage }))) },
    { path: 'reports/:id/edit', element: lazy(() => import('./ReportBuilder').then((m) => ({ default: m.ReportBuilderPage }))) },
    { path: 'dashboards/:id', element: lazy(() => import('./DashboardPage').then((m) => ({ default: m.DashboardPage }))) },
  ],
  nav: [
    { key: 'reports-home', label: 'Reports and dashboards', path: '/reports', group: 'reports', permission: 'reports.view', order: 1 },
    { key: 'reports-schedules', label: 'Scheduled reports', path: '/reports/schedules', group: 'reports', permission: 'reports.view', order: 2 },
    { key: 'reports-ecm', label: 'ECM provider summary', path: '/reports/ecm-summary', group: 'reports', permission: 'reports.view', order: 3 },
    { key: 'reports-approvals', label: 'Outside-sharing approvals', path: '/reports/approvals', group: 'reports', permission: 'reports.view', order: 4 },
  ],
});
