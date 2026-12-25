// The member record as one story: a timeline, and the record's many lists grouped into a few sections.
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { TraineeDisclosure } from '../workforce/people/TraineeDisclosure';
import { MemberCrisis } from '../crisis/CrisisMark';
import { DeathNotice } from './DeathNotice';
import { later, lazy } from '../../lib/ahead';
import { registerBulkAction, registerListAction, registerListColumn, registerListViews, registerListSwitch, registerModule, registerRecordExtras, registerRecordLayout, registerRelatedScope, registerTabsLeftOut } from '../registry';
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
const CaseWorkflow = later(() => import('./CaseWorkflow'), 'CaseWorkflow');
const TimelineTab = later(() => import('./TimelineTab'), 'TimelineTab');
const RenewalRules = later(() => import('./RenewalRules'), 'RenewalRules');
const CoverageAuthorizations = later(() => import('./CoverageAuthorizations'), 'CoverageAuthorizations');
const Openings = later(() => import('./Openings'), 'Openings');
const RelationshipsTab = later(() => import('./RelationshipsTab'), 'RelationshipsTab'); const MayTell = later(() => import('./RelationshipsTab'), 'MayTell', true);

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
registerRecordExtras('member', (record, def, can) => ({ head: memberHead(record), actions: <ConfidentialAddressActions member={record} />, banner: <><MemberCrisis memberId={record.id} /><p><EligibilityMarker memberId={record.id} bannerSays /></p><TraineeDisclosure memberId={record.id} /><DeathNotice member={record} /><MemberNotice def={def} member={record} /><StickyNotes memberId={record.id} /></>, tabs: [{ key: 'case', label: 'Case', children: <CaseOverview member={record} /> }, ...(can('episode.view') ? [{ key: 'case-workflow', label: 'Workflow', children: <CaseWorkflow memberId={record.id} /> }] : []), { key: 'timeline', label: 'Timeline', children: <TimelineTab member={record} /> }, { key: 'relationships', label: 'Family and helpers', children: <RelationshipsTab member={record} /> }, ...(can('audit.view') ? [{ key: 'openings', label: 'Who opened this record', children: <Openings memberId={record.id} /> }] : [])] }));

registerRelatedScope('member', ({ recordId, other, children }) => <MemberListScope memberId={recordId} other={other}>{children}</MemberListScope>, useNarrowed);
/** Whether this person opens the member of a case: only then do the case's lists stand on the member's page for them. */
const useOpensMember = (episode: RecordRow | undefined) => { const id = episode?.member_id ? String(episode.member_id) : ''; return Boolean(useRecord('member', id).data); };
// The case's own record keeps what only it has (all fields, workflow, program, consents, transitions, files, history). Its lists stand on the member, narrowed to the case.
registerTabsLeftOut('episode', ['appointments', ...['outreach_attempt', 'authorization', 'note', 'task', 'care_plan', 'form_response', 'plan_form', 'referral', 'referral_out', 'service_line'].map((o) => `rel-${o}-episode_id`)], useOpensMember);
registerRecordLayout('member', [
  // The case first (research CM-S06): stage, what is missing, tasks, contacts, holds, consent, authorizations, team.
  { key: 'overview', label: 'Overview', tabs: ['case', 'case-workflow', 'timeline', 'chart-summary'], labels: { 'chart-summary': 'Health summary' } },
  { key: 'care', label: 'Care', tabs: ['rel-episode-member_id', 'chart-notes', 'chart-assessments', 'chart-care-plan', 'chart-health', 'med-record', 'orders', 'outside-records', 'foster', 'rel-outreach_attempt-member_id', 'chart-referrals', 'rel-task-member_id'], labels: { 'rel-episode-member_id': 'Episodes', 'chart-assessments': 'Assessments', 'rel-outreach_attempt-member_id': 'Outreach', 'chart-referrals': 'Referrals out' } },
  { key: 'schedule', label: 'Schedule', tabs: ['appointments'] },
  { key: 'coverage', label: 'Coverage', tabs: ['eligibility', 'rel-authorization-member_id'], labels: { eligibility: 'Eligibility' } },
  { key: 'documents', label: 'Documents', tabs: ['rel-document-member_id', 'chart-consents', 'prior-records'] },
  { key: 'messages', label: 'Messages', tabs: ['messages'] },
  { key: 'billing', label: 'Billing', tabs: ['billing'] },
  { key: 'record', label: 'Record', tabs: ['details', 'rel-referral-member_id', 'relationships', 'rel-member_address-member_id', 'member-app', 'compliance', 'history', 'openings'], labels: { 'rel-referral-member_id': 'Incoming referrals' } },
]);
