// Reports: one page for what is read and what is sent. The library, the required reports, the schedules, the quality measures and the metric
// definitions were pages of their own until 2026-12-26; they are views of one page under one head (`platform/Views.tsx`), like the views of a reports home in Salesforce.
import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { useViews, viewPath, ViewTabs, type ViewDef } from '../../platform/Views';
import { NameSlot } from '../../ui/Frame';
import { ViewSwitch } from '../../ui/ListBar';
import { Head, Page, Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';

export type ReportsView = 'library' | 'required' | 'schedules' | 'quality' | 'metrics';
export const REPORT_VIEWS: Array<ViewDef<ReportsView>> = [
  { key: 'library', label: 'Library', may: 'reports.view' }, { key: 'required', label: 'Required reports', may: 'duty.required_reports' }, { key: 'schedules', label: 'Scheduled reports', may: 'reports.view' },
  { key: 'quality', label: 'Quality measures', may: 'reports.view&member.view' }, { key: 'metrics', label: 'Metric definitions', may: 'reports.view' },
];
export const reportsView = (view: ReportsView, query = '') => viewPath('/reports', 'library', view, query);
export const useReportsView = () => useViews(REPORT_VIEWS);
/** The page of every view stands open (the sheets lie on the gray ground, as on Home), so that what is read is a card of its own. */
export function ReportsFrame({ about, actions, children }: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  // On a phone the top bar already says Reports: the view's name stands there with the others behind it, and there is no second title or row of tabs.
  const phone = useSize() === 'phone'; const { mine, view } = useReportsView(); const [, setParams] = useSearchParams(); const bar = useContext(NameSlot);
  return (
    <Page open className={phone ? 'ss-list ls-led rp-page' : 'ss-list rp-page'}>
      <Head title="Reports" about={about} actions={bar ? undefined : actions} />
      {bar && actions && createPortal(actions, bar)}
      {phone ? <ViewSwitch views={mine.map((v) => ({ key: v.key, name: v.label }))} value={view ?? ''} onChange={(key) => setParams(key === mine[0]!.key ? {} : { view: key })} /> : <ViewTabs views={REPORT_VIEWS} />}
      {children}
    </Page>
  );
}
/** One card of a reports page: a list, a table or a figure, on the gray ground. */
export function Sheet({ title, count, extra, children, className, id }: { title?: ReactNode; count?: number; extra?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const card = <Panel title={title} count={count} extra={extra} className={className ? `rp-sheet ${className}` : 'rp-sheet'}>{children}</Panel>;
  return id ? <div id={id} className="rp-anchor">{card}</div> : card;
}
/** The old address of a page that is a view now, with what it was asked for. */
export function ToReports({ view }: { view: ReportsView }) { const { search } = useLocation(); return <Navigate replace to={reportsView(view, search.slice(1))} />; }
