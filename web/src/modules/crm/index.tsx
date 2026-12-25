import { later, lazy } from '../../lib/ahead';
import { registerBulkAction, registerListAction, registerListColumn, registerListFoot, registerListViews, registerModule, registerRecordExtras, registerRecordLayout } from '../registry';
import { NearMe } from './NearMe';
import { TextFromPhone } from '../../platform/TextFromPhone';
import { AcceptFromQueue } from './AcceptFromQueue';
import { AddToCampaign, CampaignsOf } from './Campaign';
import '../../styles/crm.css';
import { RecordNotice, UndoMerges } from './Duplicates';
import { HiddenLeads } from './HiddenLeads';
import { LeadAttempts } from './LeadAttempts';
import { leadHead } from './LeadHead';
import { useDealNext, useLeadNext } from './next-activity';
import { LeadEligibility } from './LeadSide';
import { SendToCareTeam } from './PartnerTabs';
import { RestrictedLeads } from './RestrictedLeads';

const CampaignPeople = later(() => import('./Campaign'), 'CampaignPeople');
const CampaignResults = later(() => import('./Campaign'), 'CampaignResults');
const PartnerBranches = later(() => import('./PartnerTabs'), 'PartnerBranches');
const PartnerPeople = later(() => import('./PartnerTabs'), 'PartnerPeople');
const PartnerReferrals = later(() => import('./PartnerTabs'), 'PartnerReferrals');
const PartnerRequests = later(() => import('./PartnerTabs'), 'PartnerRequests');
const ReferralVolume = later(() => import('./PartnerTabs'), 'ReferralVolume');
const PartnerAgreements = later(() => import('../partners/AgreementsTab'), 'PartnerAgreements');
const Relationships = later(() => import('./Relationships'), 'Relationships');

registerRecordExtras('lead', (record, _def, can) => ({ head: leadHead(record, can), side: <><LeadEligibility lead={record} /><LeadAttempts lead={record} /><CampaignsOf object="lead" id={record.id} /></> }));
registerRecordExtras('organization', (record) => ({
  actions: <><TextFromPhone number={record.phone} /><SendToCareTeam organizationId={record.id} organizationName={String(record._name ?? '')} /></>,
  tabs: [
    { key: 'people', label: 'People', children: <PartnerPeople record={record} /> }, { key: 'referrals', label: 'Referrals', children: <PartnerReferrals record={record} /> },
    { key: 'agreements', label: 'Agreements', children: <PartnerAgreements record={record} /> }, { key: 'requests', label: 'Requests', children: <PartnerRequests record={record} /> }, { key: 'hierarchy', label: 'Hierarchy', children: <PartnerBranches record={record} /> },
  ],
}));
registerRecordLayout('organization', [
  { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'people', label: 'People', tabs: ['people'] }, { key: 'referrals', label: 'Referrals', tabs: ['referrals'] }, { key: 'rel-resource-organization_id', label: 'Programs', tabs: ['rel-resource-organization_id'] }, { key: 'agreements', label: 'Agreements', tabs: ['agreements'] }, { key: 'rel-opportunity-organization_id', label: 'Opportunities', tabs: ['rel-opportunity-organization_id'] },
  { key: 'requests', label: 'Requests', tabs: ['requests'] }, { key: 'hierarchy', label: 'Hierarchy', tabs: ['hierarchy'] }, { key: 'rel-task-organization_id', label: 'Tasks', tabs: ['rel-task-organization_id'] }, { key: 'rel-calendar_event-organization_id', label: 'Meetings', tabs: ['rel-calendar_event-organization_id'] }, { key: 'rel-crm_gift-organization_id', label: 'Gifts', tabs: ['rel-crm_gift-organization_id'] }, { key: 'rel-member-pcp_organization_id', label: 'Members', tabs: ['rel-member-pcp_organization_id'] }, { key: 'messages', label: 'Messages', tabs: ['messages'] }, { key: 'workflow', label: 'Workflow', tabs: ['workflow'] }, { key: 'files', label: 'Files', tabs: ['files'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
registerRecordExtras('contact', (record) => ({
  actions: <><TextFromPhone number={record.mobile ?? record.phone} />{record.organization_id ? <SendToCareTeam organizationId={String(record.organization_id)} organizationName={String((record._labels as Record<string, string | null> | undefined)?.organization_id ?? '')} contactId={record.id} contactName={String(record._name ?? '')} /> : null}</>,
  tabs: [{ key: 'relationships', label: 'Relationships', children: <Relationships object="contact" id={record.id} /> }, ...(record.type === 'referral_partner' ? [{ key: 'referrals', label: 'Referrals', children: <ReferralVolume record={record} of="contact" /> }] : [])], side: <CampaignsOf object="contact" id={record.id} />,
}));
registerRecordExtras('campaign', (record) => ({ tabs: [{ key: 'people', label: 'People', children: <CampaignPeople campaign={record} /> }, { key: 'results', label: 'Results', children: <CampaignResults campaign={record} /> }] }));
registerRecordLayout('campaign', [
  { key: 'people', label: 'People', tabs: ['people'] }, { key: 'results', label: 'Results', tabs: ['results'] }, { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'rel-lead-campaign_id', label: 'Leads', tabs: ['rel-lead-campaign_id'] },
  { key: 'rel-opportunity-campaign_id', label: 'Opportunities', tabs: ['rel-opportunity-campaign_id'] }, { key: 'workflow', label: 'Workflow', tabs: ['workflow'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
for (const object of ['contact', 'lead'] as const) registerBulkAction(object, ({ ids, done }) => <AddToCampaign object={object} ids={ids} onDone={done} />);
// A member's duplicates stand in the member's one notice (members/MemberNotice.tsx).
for (const object of ['lead', 'contact', 'organization', 'payer']) registerRecordExtras(object, (record, def) => ({ banner: <RecordNotice def={def} record={record} />, actions: <UndoMerges def={def} record={record} /> }));

for (const object of ['contact', 'organization', 'opportunity', 'crm_request'] as const) registerRecordExtras(object, (record, _def, can) => ({ actions: record.queue_id && !record.owner_id && can(`${object}.edit`) ? <AcceptFromQueue object={object} record={record} /> : null }));
registerListFoot('lead', () => <><HiddenLeads /><RestrictedLeads object="lead" /></>);
registerListFoot('crm_request', () => <RestrictedLeads object="crm_request" />);
registerListColumn('lead', { title: 'Next activity', useValues: useLeadNext });
registerListColumn('opportunity', { title: 'Next activity', useValues: useDealNext });
const open = { field: 'result', op: 'in' as const, value: ['open'] }; const late = { field: 'next_follow_up', op: 'relative' as const, value: 'past' };
registerListViews('lead', [
  { id: 'open', name: 'Open leads', config: { filters: [open] } }, { id: 'waiting', name: 'Not accepted', config: { filters: [open, { field: 'owner_id', op: 'is_empty' }] } },
  { id: 'late', name: 'Response overdue', config: { filters: [{ field: 'status', op: 'in', value: ['new'] }, { field: 'first_response_at', op: 'is_empty' }, { field: 'response_due_at', op: 'relative', value: 'before_now' }], sort: [{ field: 'response_due_at', dir: 'asc' }] } },
]);
registerListAction('organization', () => <NearMe />);
registerListViews('organization', [
  { id: 'partners', name: 'Referral partners', config: { filters: [{ field: 'relationships', op: 'in', value: ['referral_partner', 'referral_source'] }], columns: ['name', 'type', 'last_contact_date', 'next_follow_up', 'referral_volume', 'owner_id'] } },
  { id: 'visits', name: 'Visits overdue', config: { filters: [{ field: 'visit_every_days', op: 'is_not_empty' }, late], columns: ['name', 'type', 'owner_id', 'visit_every_days', 'last_contact_date', 'next_follow_up'], sort: [{ field: 'next_follow_up', dir: 'asc' }] } },
]);
registerListViews('contact', [{ id: 'late', name: 'Follow-ups overdue', config: { filters: [late], sort: [{ field: 'next_follow_up', dir: 'asc' }] } }]);
registerListViews('opportunity', [
  { id: 'open', name: 'Open opportunities', config: { filters: [open] } }, { id: 'closing', name: 'Closing this month', config: { filters: [open, { field: 'close_date', op: 'relative', value: 'this_month' }], sort: [{ field: 'close_date', dir: 'asc' }] } },
  { id: 'overdue', name: 'Past close date', config: { filters: [open, { field: 'close_date', op: 'relative', value: 'past' }], sort: [{ field: 'close_date', dir: 'asc' }] } },
  { id: 'undated', name: 'No close date', config: { filters: [open, { field: 'close_date', op: 'is_empty' }] } },
]);


registerModule({
  routes: [
    { path: 'duplicates', element: lazy(() => import('./DuplicatesPage').then((m) => ({ default: m.DuplicatesPage }))) },
    { path: 'crm/lead-forms', element: lazy(() => import('./LeadFormsPage').then((m) => ({ default: m.LeadFormsPage }))) },
    { path: 'crm/lead-forms/:id', element: lazy(() => import('./LeadFormPage').then((m) => ({ default: m.LeadFormPage }))) },
    { path: 'crm/activities', element: lazy(() => import('./ActivitiesPage').then((m) => ({ default: m.ActivitiesPage }))) },
    { path: 'crm/forecast', element: lazy(() => import('./ForecastPage').then((m) => ({ default: m.ForecastPage }))) },
    { path: 'admin/crm/pipelines', element: lazy(() => import('./PipelinesPage').then((m) => ({ default: m.PipelinesPage }))) },
    { path: 'admin/crm/scoring', element: lazy(() => import('./ScoringPage').then((m) => ({ default: m.ScoringPage }))) },
    { path: 'admin/crm/conversion', element: lazy(() => import('./ConversionPage').then((m) => ({ default: m.ConversionPage }))) },
    { path: 'admin/crm', element: lazy(() => import('./CrmSettingsPage').then((m) => ({ default: m.CrmSettingsPage }))) },
  ],
  nav: [{ key: 'crm-lead-forms', label: 'Web-to-lead forms', path: '/crm/lead-forms', group: 'crm', permission: 'lead.view', order: 90 }],
});
