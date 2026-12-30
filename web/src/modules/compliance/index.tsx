// Compliance screens: registers with a case page each, the program, and what other screens show from them.
import { useReviewState } from './reviewState';
import { useRetentionBasis } from './retention';
import { ToView } from '../../platform/Views';
import { later, lazy } from '../../lib/ahead';
import { registerListAction, registerListColumn, registerListViews, registerModule, registerRecordExtras } from '../registry';
import { DisclosureActions, DisclosureNotice, useEntryStates } from './Disclosures';
import { useTimeLeft } from './timeLeft';
import { LogAttempts } from './LogAttempts';
import { ProgramActions } from './ProgramActions';
import { MemberActions } from './MemberCompliance';
import '../../styles/compliance.css';

const GrievanceLayout = later(() => import('./GrievanceLayout'), 'GrievanceLayout');
const DutyHistory = later(() => import('./ProgramActions'), 'DutyHistory');
const PolicyAcks = later(() => import('./ProgramActions'), 'PolicyAcks');
const ReviewPeople = later(() => import('./ProgramActions'), 'ReviewPeople');
const MemberTab = later(() => import('./MemberCompliance'), 'MemberTab');

const Page = lazy(() => import('./CompliancePage').then((m) => ({ default: m.CompliancePage })));
registerModule({ routes: [
  { path: '/compliance/disclosures', element: function Old() { return <ToView base="/compliance" first="items" view="disclosures" />; } },
  { path: '/compliance/program', element: function Old() { return <ToView base="/compliance" first="items" view="program" />; } },
  { path: '/compliance', element: Page }, { path: '/compliance/:slug', element: Page },
  { path: '/compliance/:slug/:id', element: lazy(() => import('./CasePage').then((m) => ({ default: m.CasePage }))) },
  { path: '/admin/compliance', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });

registerRecordExtras('plan_requirement', (record, _def, can) => ({ tabs: can('compliance.manage') && record.payer_id ? [{ key: 'grievance-log', label: 'Grievance log', children: <GrievanceLayout payerId={String(record.payer_id)} /> }] : [] }));
registerRecordExtras('disclosure', (record) => ({ actions: <DisclosureActions record={record} />, banner: <DisclosureNotice record={record} /> }));
registerListColumn('retention_rule', { title: 'Counted from and source', last: true, wide: true, useValues: useRetentionBasis });
registerListColumn('access_review', { title: 'Where it stands', optional: true, useValues: useReviewState });
registerListColumn('disclosure', { title: 'Information and legal basis', last: true, useValues: useEntryStates });
for (const register of ['grievance', 'incident_report', 'privacy_incident', 'records_request', 'compliance_duty']) registerListColumn(register, { title: 'Time left', optional: true, useValues: useTimeLeft });
for (const register of ['grievance', 'incident_report', 'privacy_incident', 'records_request', 'corrective_action', 'corrective_plan']) registerListViews(register, [{ id: 'overdue', name: 'Overdue', config: { filters: [{ field: 'overdue', op: 'eq', value: true }], sort: [{ field: 'next_due_on', dir: 'asc' }] } }]);
registerListAction('privacy_incident', () => <LogAttempts />);
const PublishedTerms = later(() => import('./SettingsPage'), 'PublishedTerms'); registerListAction('plan_requirement', () => <PublishedTerms />);
registerRecordExtras('member', (record, _def, can) => ({ actions: <MemberActions member={record} />, tabs: ['records_request', 'grievance', 'incident_report'].some((o) => can(`${o}.view`)) ? [{ key: 'compliance', label: 'Compliance', children: <MemberTab member={record} /> }] : [] }));
for (const object of ['compliance_duty', 'policy', 'corrective_action', 'access_review']) {
  registerRecordExtras(object, (record, _def, can) => ({
    // Signing is the point of an open access review: it takes the place of Edit, which moves to the menu.
    ...(object === 'access_review' && !record.signed_at ? { head: { buttons: <ProgramActions object={object} record={record} /> } } : { actions: <ProgramActions object={object} record={record} /> }),
    tabs: object === 'policy' && record.status === 'active' && can('compliance.manage') ? [{ key: 'acks', label: 'Acknowledgments', children: <PolicyAcks id={record.id} /> }]
      : object === 'compliance_duty' ? [{ key: 'completions', label: 'Completions', children: <DutyHistory record={record} /> }]
      : object === 'access_review' ? [{ key: 'people', label: 'Staff', children: <ReviewPeople record={record} /> }] : [],
  }));
}
