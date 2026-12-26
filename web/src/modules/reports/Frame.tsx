// Reports: one page for what is read and what is sent. The library, the required reports, the schedules, the quality measures and the metric
// definitions were pages of their own until 2026-12-26; they are views of one page under one head (`platform/Views.tsx`), like the views of a reports home in Salesforce.
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useViews, viewPath, ViewsFrame, type ViewDef } from '../../platform/Views';

export type ReportsView = 'library' | 'required' | 'schedules' | 'quality' | 'metrics';
export const REPORT_VIEWS: Array<ViewDef<ReportsView>> = [
  { key: 'library', label: 'Library', may: 'reports.view' }, { key: 'required', label: 'Required reports', may: 'duty.required_reports' }, { key: 'schedules', label: 'Scheduled reports', may: 'reports.view' },
  { key: 'quality', label: 'Quality measures', may: 'reports.view&member.view' }, { key: 'metrics', label: 'Metric definitions', may: 'reports.view' },
];
export const reportsView = (view: ReportsView, query = '') => viewPath('/reports', 'library', view, query);
export const useReportsView = () => useViews(REPORT_VIEWS);
export function ReportsFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <ViewsFrame title="Reports" views={REPORT_VIEWS} {...props} />; }
/** The old address of a page that is a view now, with what it was asked for. */
export function ToReports({ view }: { view: ReportsView }) { const { search } = useLocation(); return <Navigate replace to={reportsView(view, search.slice(1))} />; }
