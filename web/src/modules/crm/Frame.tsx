// CRM settings: one page for what an administrator sets up once. The settings, the pipelines, lead scoring, lead conversion and the list of web-to-lead forms were pages of their own
// until 2026-12-26; they are views of one page under one head (`platform/Views.tsx`), like the tabs of a CRM's setup in HubSpot.
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useViews, viewPath, ViewsFrame, type ViewDef } from '../../platform/Views';

export type CrmView = 'settings' | 'pipelines' | 'scoring' | 'conversion' | 'forms';
export const CRM_VIEWS: Array<ViewDef<CrmView>> = [
  { key: 'settings', label: 'Settings', may: 'setup.customize' }, { key: 'pipelines', label: 'Pipelines', may: 'setup.customize' }, { key: 'scoring', label: 'Lead scoring', may: 'setup.customize' }, { key: 'conversion', label: 'Lead conversion', may: 'setup.customize' },
  // The list of public forms, with the rights of its old page: whoever reads leads reads it, and only who customizes changes a form.
  { key: 'forms', label: 'Web-to-lead forms', may: 'lead.view&module.crm' },
];
export const crmView = (view: CrmView, query = '') => viewPath('/admin/crm', 'settings', view, query);
export const useCrmView = () => useViews(CRM_VIEWS);
/** Who reads only the forms sees the page under their name. */
export function CrmFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { const { mine } = useCrmView(); return <ViewsFrame title={mine.length === 1 && mine[0]!.key === 'forms' ? 'Web-to-lead forms' : 'CRM settings'} views={CRM_VIEWS} {...props} />; }
/** The old address of a page that is a view now, with what it was asked for. */
export function ToCrm({ view }: { view: CrmView }) { const { search } = useLocation(); return <Navigate replace to={crmView(view, search.slice(1))} />; }
