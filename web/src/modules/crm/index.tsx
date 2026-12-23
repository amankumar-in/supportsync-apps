import { lazy } from 'react';
import { registerListAction, registerModule, registerRecordExtras, registerRecordLayout } from '../registry';
import { ScanBusinessCard } from './ScanBusinessCard';
import '../../styles/crm.css';
import { RecordNotice, UndoMerges } from './Duplicates';
import { leadHead } from './LeadHead';
import { LeadEligibility, LeadScore } from './LeadSide';
import { PartnerBranches, PartnerPeople, PartnerReferrals, PartnerRequests, SendToCareTeam } from './PartnerTabs';
import { Relationships } from './Relationships';

registerRecordExtras('lead', (record, _def, can) => ({ head: leadHead(record, can), side: <><LeadEligibility lead={record} /><LeadScore lead={record} /></> }));
registerRecordExtras('organization', (record) => ({
  actions: <SendToCareTeam organizationId={record.id} organizationName={String(record._name ?? '')} />,
  tabs: [
    { key: 'people', label: 'People', children: <PartnerPeople record={record} /> }, { key: 'referrals', label: 'Referrals', children: <PartnerReferrals record={record} /> },
    { key: 'requests', label: 'Requests', children: <PartnerRequests record={record} /> }, { key: 'hierarchy', label: 'Hierarchy', children: <PartnerBranches record={record} /> },
  ],
}));
registerRecordLayout('organization', [
  { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'people', label: 'People', tabs: ['people'] }, { key: 'referrals', label: 'Referrals', tabs: ['referrals'] }, { key: 'rel-opportunity-organization_id', label: 'Opportunities', tabs: ['rel-opportunity-organization_id'] },
  { key: 'requests', label: 'Requests', tabs: ['requests'] }, { key: 'hierarchy', label: 'Hierarchy', tabs: ['hierarchy'] }, { key: 'rel-task-organization_id', label: 'Tasks', tabs: ['rel-task-organization_id'] }, { key: 'messages', label: 'Messages', tabs: ['messages'] }, { key: 'workflow', label: 'Workflow', tabs: ['workflow'] }, { key: 'files', label: 'Files', tabs: ['files'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
registerRecordExtras('contact', (record) => ({
  actions: record.organization_id ? <SendToCareTeam organizationId={String(record.organization_id)} organizationName={String((record._labels as Record<string, string | null> | undefined)?.organization_id ?? '')} contactId={record.id} contactName={String(record._name ?? '')} /> : null,
  tabs: [{ key: 'relationships', label: 'Relationships', children: <Relationships object="contact" id={record.id} /> }],
}));
for (const object of ['member', 'lead', 'contact', 'organization', 'payer']) registerRecordExtras(object, (record, def) => ({ banner: <RecordNotice def={def} record={record} />, actions: <UndoMerges def={def} record={record} /> }));

registerListAction('contact', () => <ScanBusinessCard object="contact" />);
registerListAction('lead', () => <ScanBusinessCard object="lead" />);

registerModule({
  routes: [
    { path: 'crm/lead-forms', element: lazy(() => import('./LeadFormsPage').then((m) => ({ default: m.LeadFormsPage }))) },
    { path: 'crm/lead-forms/:id', element: lazy(() => import('./LeadFormPage').then((m) => ({ default: m.LeadFormPage }))) },
    { path: 'admin/crm/pipelines', element: lazy(() => import('./PipelinesPage').then((m) => ({ default: m.PipelinesPage }))) },
    { path: 'admin/crm/scoring', element: lazy(() => import('./ScoringPage').then((m) => ({ default: m.ScoringPage }))) },
    { path: 'admin/crm', element: lazy(() => import('./CrmSettingsPage').then((m) => ({ default: m.CrmSettingsPage }))) },
  ],
  nav: [{ key: 'crm-lead-forms', label: 'Web-to-lead forms', path: '/crm/lead-forms', group: 'crm', permission: 'lead.view', order: 90 }],
});
