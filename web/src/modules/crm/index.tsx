import { lazy } from 'react';
import { registerListAction, registerModule, registerRecordExtras } from '../registry';
import { ScanBusinessCard } from './ScanBusinessCard';
import '../../styles/crm.css';
import { RecordNotice, UndoMerges } from './Duplicates';
import { leadHead } from './LeadHead';

registerRecordExtras('lead', (record, _def, can) => ({ head: leadHead(record, can) }));
for (const object of ['member', 'lead', 'contact', 'organization', 'payer']) registerRecordExtras(object, (record, def) => ({ banner: <RecordNotice def={def} record={record} />, actions: <UndoMerges def={def} record={record} /> }));

registerListAction('contact', () => <ScanBusinessCard object="contact" />);
registerListAction('lead', () => <ScanBusinessCard object="lead" />);

registerModule({
  routes: [
    { path: 'crm/lead-forms', element: lazy(() => import('./LeadFormsPage').then((m) => ({ default: m.LeadFormsPage }))) },
    { path: 'crm/lead-forms/:id', element: lazy(() => import('./LeadFormPage').then((m) => ({ default: m.LeadFormPage }))) },
    { path: 'admin/crm', element: lazy(() => import('./CrmSettingsPage').then((m) => ({ default: m.CrmSettingsPage }))) },
  ],
  nav: [{ key: 'crm-lead-forms', label: 'Web-to-lead forms', path: '/crm/lead-forms', group: 'crm', permission: 'lead.view', order: 90 }],
});
