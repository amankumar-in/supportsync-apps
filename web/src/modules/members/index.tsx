import { MemberCrisis } from '../crisis/CrisisMark';
// The member record as one story: a timeline, and the record's many lists grouped into a few sections.
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { TraineeDisclosure } from '../workforce/people/TraineeDisclosure';
import { DeathNotice } from './DeathNotice';
import { later, lazy } from '../../lib/ahead';
import { registerBulkAction, registerListAction, registerListColumn, registerListViews, registerListSwitch, registerModule, registerMovedTabs, registerRecordExtras, registerRecordLayout, registerRelatedScope, registerTabsLeftOut } from '../registry';
import { MemberListScope, useNarrowed } from './ListCase';
import { MemberListSwitch } from './ListSwitch';
import { AuthorizationAbout, AuthorizationMenu, AuthorizationStanding, AuthorizationState } from './AuthorizationHead';
import { CaseTasks, ExportCounts } from './CaseTasks';
import { StickyNotes } from './ChartNotes';
import { SAID_IN_TOP, holdWays, saidName } from './Head';
import { MemberTop } from './Top';
import { useOnOverview } from './places';
import { ConfidentialAddressActions } from './ConfidentialAddress';
import { Waitlist } from './Waitlist';
import { useNextStep } from './next-step';
import '../../styles/members.css';
import '../../styles/member.css';
import { registerSectionAction, type RecordGroup } from '../registry';
import { MEMBER_PLACES, type MemberPlace } from '../../lib/member-places';
import type { IconName } from '../../ui/Icon';
import { CopyFromMember } from './CopyFromMember';

const CaseOverview = later(() => import('./Overview'), 'CaseOverview');
const CareGaps = later(() => import('../quality/CareGaps'), 'CareGaps');
const CareTeam = later(() => import('./CaseOverview'), 'CareTeam');
const CasePart = later(() => import('./CasePart'), 'CasePart');
const TimelineTab = later(() => import('./TimelineTab'), 'TimelineTab');
const RenewalRules = later(() => import('./RenewalRules'), 'RenewalRules');
const CoverageAuthorizations = later(() => import('./CoverageAuthorizations'), 'CoverageAuthorizations');
const MemberCalls = later(() => import('./Calls'), 'MemberCalls'); const MemberTasks = later(() => import('./Tasks'), 'MemberTasks');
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
/** What stands over a place: a person in danger on every one of them, in full on the first and as one line on the others. Notes of the team stand on the first. */
function Warnings({ member }: { member: RecordRow }) {
  const first = useOnOverview();
  return <><MemberCrisis memberId={member.id} name={String(member.preferred_name || member.first_name || '')} slim={!first} hold={member.safety_hold ? holdWays(member) : null} /><TraineeDisclosure memberId={member.id} /><DeathNotice member={member} />{first && <StickyNotes memberId={member.id} />}</>;
}
registerRecordExtras('member', (record, _def, can) => ({ head: { title: saidName(record), story: 'timeline', shown: SAID_IN_TOP, top: (at) => <MemberTop member={record} at={at} /> }, actions: <ConfidentialAddressActions member={record} />, banner: <Warnings member={record} />, tabs: [{ key: 'case', label: 'Case', children: <CaseOverview member={record} /> }, ...(record.case_stages && can('episode.view') ? [{ key: 'case-workflow', label: 'Workflow', children: <CasePart member={record} part="workflow" /> }, { key: 'case-program', label: 'Program', children: <CasePart member={record} part="program" /> }, { key: 'case-details', label: 'Case details', children: <CasePart member={record} part="details" /> }] : []), ...(can('authorization.view') ? [{ key: 'case-authorization', label: 'Current authorization', children: <CasePart member={record} part="authorization" /> }] : []), ...(record.case_stages && can('plan_form.view') ? [{ key: 'case-forms', label: 'Plan forms', children: <CasePart member={record} part="forms" /> }] : []), { key: 'calls', label: 'Calls and contacts', children: <MemberCalls member={record} /> }, { key: 'tasks', label: 'Tasks', children: <MemberTasks member={record} /> }, { key: 'care-gaps', label: 'Care gaps', children: <CareGaps memberId={String(record.id)} /> }, { key: 'timeline', label: 'Timeline', children: <TimelineTab member={record} /> }, ...(record.case_stages ? [{ key: 'care-team', label: 'Care team', children: <CareTeam member={record} /> }] : []), { key: 'relationships', label: 'Family and helpers', children: <RelationshipsTab member={record} /> }, ...(can('audit.view') ? [{ key: 'openings', label: 'Who opened this record', children: <Openings memberId={record.id} /> }] : [])] }));

registerRelatedScope('member', ({ recordId, other, children }) => <MemberListScope memberId={recordId} other={other}>{children}</MemberListScope>, useNarrowed);
/** Whether this person opens the member of a case: only then do the case's lists stand on the member's page for them. */
const useOpensMember = (episode: RecordRow | undefined) => { const id = episode?.member_id ? String(episode.member_id) : ''; return Boolean(useRecord('member', id).data); };
// The case's own record keeps what only it has (all fields, workflow, program, consents, transitions, files, history). Its lists stand on the member, narrowed to the case.
registerTabsLeftOut('episode', ['appointments', ...['outreach_attempt', 'authorization', 'note', 'task', 'care_plan', 'form_response', 'plan_form', 'referral', 'referral_out', 'service_line'].map((o) => `rel-${o}-episode_id`)], useOpensMember);
// Old names of tabs and places on a member's page, and where each stands now. A name of a part (?tab=chart-notes) needs no line here: it opens the place that holds the part (platform/Places.tsx).
registerMovedTabs('member', {
  'case#authorization': 'authorization', 'case#plan-forms': 'case-forms', authorizations: 'rel-authorization-member_id', 'plan-forms': 'case-forms', 'rel-member_address-member_id': 'relationships',
  consents: 'chart-consents', summary: 'chart-summary', medications: 'med-record', contacts: 'relationships', cases: 'rel-episode-member_id', workflow: 'case-workflow', program: 'case-program',
  care: 'overview', schedule: 'visits', profile: 'person', record: 'person', chart: 'health', more: 'story',
});
// The places of a person (lib/member-places.ts has their names and what else belongs to each; docs/design-rules.md, "A person"): eighteen, always in view at the left with a word on how each stands,
// so nobody has to guess which of eight tabs holds a thing. A part named in `show` stands on its place; the others are rows at its end.
const place = (key: MemberPlace, icon: IconName, tabs: string[], show: NonNullable<RecordGroup['show']>, labels: Record<string, string> = {}, section?: string): RecordGroup => ({ key, label: MEMBER_PLACES[key], icon, tabs, show, labels, section });
const CARE = 'Care'; const HEALTH = 'Health'; const MONEY = 'Coverage and money'; const PAPERS = 'Person and papers';
registerRecordLayout('member', [
  place('overview', 'home', ['case', 'case-workflow'], { case: 'bare' }, { 'case-workflow': 'Steps of the workflow' }),
  place('assessments', 'assessment', ['chart-assessments'], { 'chart-assessments': 'bare' }, {}, CARE),
  place('care-plan', 'target', ['chart-care-plan', 'care-gaps'], { 'chart-care-plan': 'bare', 'care-gaps': 'bare' }, { 'care-gaps': 'Care gaps' }, CARE),
  place('notes', 'note', ['chart-notes'], { 'chart-notes': 'bare' }, {}, CARE),
  place('calls', 'phone', ['calls', 'rel-outreach_attempt-member_id'], { calls: 'bare' }, { 'rel-outreach_attempt-member_id': 'Full list with filters' }, CARE),
  place('tasks', 'tasks', ['tasks', 'rel-task-member_id'], { tasks: 'bare' }, { 'rel-task-member_id': 'Full list with filters' }, CARE),
  place('referrals', 'referrals', ['chart-referrals'], { 'chart-referrals': 'bare' }, {}, CARE),
  place('visits', 'calendar', ['appointments'], { appointments: 'bare' }, {}, CARE),
  place('messages', 'chat', ['messages'], { messages: 'bare' }, {}, CARE),
  place('health', 'heart', ['chart-health', 'outside-records', 'chart-summary'], { 'chart-health': 'bare' }, { 'outside-records': 'Records from other places', 'chart-summary': 'One-page health summary' }, HEALTH),
  place('medicines', 'pill', ['med-record'], { 'med-record': 'bare' }, {}, HEALTH),
  place('orders', 'flask', ['orders'], { orders: 'bare' }, {}, HEALTH),
  place('coverage', 'shield', ['eligibility'], { eligibility: 'bare' }, {}, MONEY),
  place('authorization', 'seal', ['case-authorization', 'case-forms', 'rel-authorization-member_id'], { 'case-authorization': 'bare', 'case-forms': 'bare' }, { 'rel-authorization-member_id': 'Full list with filters', 'case-forms': 'Forms of the health plan' }, MONEY),
  place('charges', 'billing', ['billing'], { billing: 'bare' }, {}, MONEY),
  place('documents', 'documents', ['chart-consents', 'rel-document-member_id', 'prior-records'], { 'chart-consents': 'bare', 'rel-document-member_id': 'card' }, { 'rel-document-member_id': 'Files' }, PAPERS),
  place('person', 'person', ['relationships', 'care-team', 'member-app', 'details'], { relationships: 'bare', 'care-team': 'bare', details: 'bare', 'member-app': 'bare' }, {}, PAPERS),
  place('story', 'briefcase', ['case-program', 'case-details', 'timeline', 'activity', 'rel-episode-member_id', 'foster', 'rel-referral-member_id', 'history', 'openings', 'compliance'], { 'case-program': 'bare', 'case-details': 'own', foster: 'own', compliance: 'own' }, { 'case-program': 'The program’s work', 'case-details': 'Dates and details of the case', timeline: 'Timeline of all records', 'rel-episode-member_id': 'All cases', 'rel-referral-member_id': 'Incoming referrals', history: 'Changes to this record', openings: 'Who opened this record', compliance: 'Records requests, complaints and incidents' }, PAPERS),
]);
