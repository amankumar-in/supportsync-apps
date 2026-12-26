import { MemberCrisis } from '../crisis/CrisisMark';
// The member record as one story: a timeline, and the record's many lists grouped into a few sections.
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { TraineeDisclosure } from '../workforce/people/TraineeDisclosure';
import { DeathNotice } from './DeathNotice';
import { later, lazy } from '../../lib/ahead';
import { registerBulkAction, registerListAction, registerListColumn, registerListViews, registerListSwitch, registerModule, registerMovedTabs, registerPartGlance, registerRecordExtras, registerRecordLayout, registerRelatedScope, registerTabsLeftOut } from '../registry';
import { MemberListScope, useNarrowed } from './ListCase';
import { MemberListSwitch } from './ListSwitch';
import { AuthorizationAbout, AuthorizationMenu, AuthorizationStanding, AuthorizationState } from './AuthorizationHead';
import { CaseTasks, ExportCounts } from './CaseTasks';
import { StickyNotes } from './ChartNotes';
import { memberHead } from './Head';
import { ConfidentialAddressActions } from './ConfidentialAddress';
import { MemberNotice } from './MemberNotice';
import { Waitlist } from './Waitlist';
import { useNextStep } from './next-step';
import '../../styles/members.css';
import '../../styles/relationships.css';
import { EligibilityMarker } from '../eligibility/Marker';
import { registerSectionAction } from '../registry';
import { CopyFromMember } from './CopyFromMember';

const CaseOverview = later(() => import('./CaseOverview'), 'CaseOverview');
const CareGaps = later(() => import('../quality/CareGaps'), 'CareGaps');
const CareTeam = later(() => import('./CaseOverview'), 'CareTeam');
const CasePart = later(() => import('./CasePart'), 'CasePart');
const TimelineTab = later(() => import('./TimelineTab'), 'TimelineTab');
const RenewalRules = later(() => import('./RenewalRules'), 'RenewalRules');
const CoverageAuthorizations = later(() => import('./CoverageAuthorizations'), 'CoverageAuthorizations');
const Openings = later(() => import('./Openings'), 'Openings');
const RelationshipsTab = later(() => import('./RelationshipsTab'), 'RelationshipsTab'); const MayTell = later(() => import('./RelationshipsTab'), 'MayTell', true);

// The short form of each part on the person's tabs (./glances.tsx).
for (const [part, name] of [['chart-care-plan', 'CarePlanGlance'], ['chart-notes', 'NotesGlance'], ['chart-assessments', 'AssessmentsGlance'], ['rel-task-member_id', 'TasksGlance'], ['chart-referrals', 'ReferralsOutGlance'], ['rel-outreach_attempt-member_id', 'ContactsGlance'], ['chart-consents', 'ConsentsGlance'], ['relationships', 'FamilyGlance'], ['rel-member_address-member_id', 'AddressesGlance'], ['rel-referral-member_id', 'IncomingReferralsGlance']] as const) registerPartGlance('member', part, later(() => import('./glances'), name));

// Closing a case is its own page: the graduation review, the reasons, the handoff, the approval, the plan's form and the close.
registerModule({ routes: [
  { path: '/authorizations', element: lazy(() => import('./AuthorizationsPage').then((m) => ({ default: m.AuthorizationsPage }))) },
  { path: '/member-todos', element: lazy(() => import('./TodoQueuePage').then((m) => ({ default: m.TodoQueuePage }))) },
  { path: '/member-groups', element: lazy(() => import('./GroupsPage').then((m) => ({ default: m.GroupsPage }))) },
  { path: '/member-groups/:id', element: lazy(() => import('./GroupsPage').then((m) => ({ default: m.GroupPage }))) },
  { path: '/o/member/:id/face-sheet', element: lazy(() => import('./FaceSheetPage').then((m) => ({ default: m.FaceSheetPage }))) },
  { path: '/o/member/:id/search', element: lazy(() => import('./ChartSearchPage').then((m) => ({ default: m.ChartSearchPage }))) },
  { path: '/o/member/:id/notes-report', element: lazy(() => import('./NotesReportPage').then((m) => ({ default: m.NotesReportPage }))) },
  { path: '/o/:object/:id/activity-print', element: lazy(() => import('./ActivityPrintPage').then((m) => ({ default: m.ActivityPrintPage }))) },
  { path: '/closing/:episodeId', element: lazy(() => import('../programs/closing/ClosingPage').then((m) => ({ default: m.ClosingPage }))) }] });

registerListSwitch(['member', 'episode'], () => <MemberListSwitch />);
registerListColumn('member', { title: 'Next step', wide: true, useValues: useNextStep });
// While somebody is off, their backup finds the work here; it leaves on its own when the absence ends.
for (const object of ['episode', 'task'] as const) registerListViews(object, [{ id: 'covering', name: 'Covering for others', config: { filters: [{ field: 'covered_by', op: 'eq', value: 'me' }] } }]);
registerListAction('episode', () => <ExportCounts />);
registerRecordExtras('episode', (record) => ({ actions: <Waitlist episode={record} /> }));
registerListViews('episode', [{ id: 'waitlist', name: 'Waitlist', config: { filters: [{ field: 'waitlisted_on', op: 'is_not_empty' }], sort: [{ field: 'waitlist_priority', dir: 'desc' }, { field: 'waitlisted_on', dir: 'asc' }], columns: ['member_id', 'program_id', 'waitlist_place', 'waitlist_priority', 'waitlisted_on', 'stage'] } }]);
registerBulkAction('episode', ({ ids, done }) => <CaseTasks ids={ids} onDone={done} />);

/** What the head, the sentence under it and the unit counts have said. Without an approval those counts are not there. */
const SAID = (r: Record<string, unknown>) => ['number', 'member_id', 'payer_id', 'program_id', 'type', 'status', 'plan_reference', 'units_used', ...(r.status === 'denied' ? ['denial_reason', 'decision_on'] : []), ...(['approved', 'partial', 'expired'].includes(String(r.status)) ? ['start_date', 'end_date', 'units_authorized', 'max_per_day', 'max_per_week', 'max_per_month', 'amount_authorized'] : [])];
registerRecordExtras('member_contact', (record) => ({ banner: <MayTell helper={record} /> }));
registerRecordExtras('coverage', (record, _def, can) => ({ tabs: can('authorization.view') && record.member_id && record.payer_id ? [{ key: 'authorizations', label: 'Authorizations', children: <CoverageAuthorizations coverage={record} /> }] : [] }));
registerRecordExtras('authorization', (record) => ({ head: { status: <AuthorizationState authorization={record} />, about: <AuthorizationAbout authorization={record} />, folded: <AuthorizationMenu authorization={record} />, shown: SAID(record), filledOnly: true, without: ['stages', 'clone', ...(record.status === 'draft' ? [] : ['delete' as const])] }, banner: <AuthorizationStanding authorization={record} /> }));

registerRecordExtras('payer', (record, _def, can) => (can('payer.view') ? { tabs: [{ key: 'renewal', label: 'Renewal packet', ownWork: true, children: <RenewalRules payer={record} /> }] } : {}));
registerSectionAction('coverage', 'subscriber', (form) => <CopyFromMember form={form} />);
registerRecordExtras('member', (record, def, can) => ({ head: memberHead(record), side: record.case_stages ? <CareTeam member={record} /> : undefined, actions: <ConfidentialAddressActions member={record} />, banner: <><MemberCrisis memberId={record.id} hold={Boolean(record.safety_hold)} /><p><EligibilityMarker memberId={record.id} bannerSays /></p><TraineeDisclosure memberId={record.id} /><DeathNotice member={record} /><MemberNotice def={def} member={record} /><StickyNotes memberId={record.id} /></>, tabs: [{ key: 'case', label: 'Case', children: <CaseOverview member={record} /> }, ...(record.case_stages && can('episode.view') ? [{ key: 'case-workflow', label: 'Workflow', children: <CasePart member={record} part="workflow" /> }, { key: 'case-program', label: 'Program', children: <CasePart member={record} part="program" /> }, { key: 'case-details', label: 'Case details', children: <CasePart member={record} part="details" /> }] : []), ...(can('authorization.view') ? [{ key: 'case-authorization', label: 'Current authorization', children: <CasePart member={record} part="authorization" /> }] : []), ...(record.case_stages && can('plan_form.view') ? [{ key: 'case-forms', label: 'Plan forms', children: <CasePart member={record} part="forms" /> }] : []), { key: 'care-gaps', label: 'Care gaps', children: <CareGaps memberId={String(record.id)} /> }, { key: 'timeline', label: 'Timeline', children: <TimelineTab member={record} /> }, { key: 'relationships', label: 'Family and helpers', children: <RelationshipsTab member={record} /> }, ...(can('audit.view') ? [{ key: 'openings', label: 'Who opened this record', children: <Openings memberId={record.id} /> }] : [])] }));

registerRelatedScope('member', ({ recordId, other, children }) => <MemberListScope memberId={recordId} other={other}>{children}</MemberListScope>, useNarrowed);
/** Whether this person opens the member of a case: only then do the case's lists stand on the member's page for them. */
const useOpensMember = (episode: RecordRow | undefined) => { const id = episode?.member_id ? String(episode.member_id) : ''; return Boolean(useRecord('member', id).data); };
// The case's own record keeps what only it has (all fields, workflow, program, consents, transitions, files, history). Its lists stand on the member, narrowed to the case.
registerTabsLeftOut('episode', ['appointments', ...['outreach_attempt', 'authorization', 'note', 'task', 'care_plan', 'form_response', 'plan_form', 'referral', 'referral_out', 'service_line'].map((o) => `rel-${o}-episode_id`)], useOpensMember);
// Old names of tabs and places on a member's page, and where each stands now.
registerMovedTabs('member', {
  'case#authorization': 'case-authorization', 'case#plan-forms': 'case-forms', authorization: 'case-authorization', authorizations: 'rel-authorization-member_id', 'plan-forms': 'case-forms',
  consents: 'chart-consents', 'care-plan': 'chart-care-plan', notes: 'chart-notes', assessments: 'chart-assessments', referrals: 'chart-referrals', summary: 'chart-summary', medications: 'med-record',
  contacts: 'relationships', tasks: 'rel-task-member_id', cases: 'rel-episode-member_id', workflow: 'case-workflow', program: 'case-program', profile: 'record', chart: 'health',
});
registerRecordLayout('member', [
  // One page for a person (docs/design-rules.md, "A person"): eight tabs in one row. Overview is a page of its own (`lead`): the next step and the facts of the day, then the
  // activity (which has its own search and filter) and the workflow, closed. The program's own work, the case's details and the timeline over all records stand under Care. A part belongs to one tab.
  { key: 'overview', label: 'Overview', lead: true, tabs: ['case', 'case-workflow'], labels: { case: 'Case' } },
  { key: 'care', label: 'Care', tabs: ['rel-task-member_id', 'chart-care-plan', 'chart-notes', 'chart-assessments', 'chart-referrals', 'rel-outreach_attempt-member_id', 'care-gaps', 'case-program', 'case-details', 'timeline', 'rel-episode-member_id', 'foster'], open: { 'care-gaps': 'bare' }, labels: { timeline: 'Timeline', 'rel-episode-member_id': 'All cases', 'chart-assessments': 'Assessments', 'rel-outreach_attempt-member_id': 'Contacts', 'chart-referrals': 'Outgoing referrals' } },
  { key: 'health', label: 'Health', tabs: ['chart-health', 'med-record', 'orders', 'outside-records', 'chart-summary'], open: { 'chart-health': 'bare' }, labels: { 'chart-summary': 'One-page health summary' } },
  { key: 'schedule', label: 'Visits', tabs: ['appointments'] },
  { key: 'coverage', label: 'Coverage and billing', tabs: ['eligibility', 'case-authorization', 'rel-authorization-member_id', 'case-forms', 'billing'], open: { eligibility: 'titled', 'case-authorization': 'bare', 'case-forms': 'bare' }, labels: { eligibility: 'Coverage', 'case-authorization': 'Authorization', 'rel-authorization-member_id': 'All authorizations', billing: 'Charges and claims' } },
  { key: 'documents', label: 'Documents', tabs: ['chart-consents', 'rel-document-member_id', 'prior-records'], open: { 'rel-document-member_id': 'titled' } },
  { key: 'messages', label: 'Messages', tabs: ['messages'] },
  { key: 'record', label: 'Profile', tabs: ['details', 'relationships', 'rel-member_address-member_id', 'member-app', 'rel-referral-member_id'], open: { details: 'bare' }, labels: { 'rel-referral-member_id': 'Incoming referrals', 'rel-member_address-member_id': 'Other addresses' } },
  { key: 'more', label: 'Record', menu: true, tabs: ['history', 'openings', 'compliance'], labels: { history: 'History', openings: 'Who opened this record', compliance: 'Compliance' } },
]);
