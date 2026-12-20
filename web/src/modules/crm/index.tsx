import { lazy } from 'react';
import { registerModule, registerRecordExtras } from '../registry';
import { ConvertLeadButton } from './ConvertLead';
import { DuplicatesBanner } from './Duplicates';

registerRecordExtras('lead', (record) => ({ actions: <ConvertLeadButton lead={record} /> }));
for (const object of ['member', 'lead', 'contact', 'organization', 'payer']) registerRecordExtras(object, (record, def) => ({ banner: <DuplicatesBanner def={def} record={record} /> }));

registerModule({
  routes: [{ path: 'crm/lead-forms', element: lazy(() => import('./LeadFormsPage').then((m) => ({ default: m.LeadFormsPage }))) }],
  nav: [{ key: 'crm-lead-forms', label: 'Lead capture forms', path: '/crm/lead-forms', group: 'crm', permission: 'lead.view', order: 90 }],
});
