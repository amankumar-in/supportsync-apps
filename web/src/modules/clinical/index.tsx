// Clinical documentation: the member chart, notes, forms and screening tools, the form builder, care plans,
// consents and disclosures, referrals out, supervision. Prescribing is in modules/rx.
import { TraineeHoldAccess } from './supervision/TraineeAccess';
import type { ComponentType } from 'react';
import { later, lazy } from '../../lib/ahead';
import { Link, Navigate, useLocation } from 'react-router';
import { withQuery } from '../../platform/Views';
import { Button } from 'antd';
import { registerModule, registerRecordExtras } from '../registry';
import '../../styles/clinical.css';
import './_styles/forms-chart.css';

const page = <T extends Record<string, ComponentType>>(load: () => Promise<T>, name: keyof T) => lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));

const SummaryTab = later(() => import('./chart/SummaryTab'), 'SummaryTab');
const HealthRecordTab = later(() => import('./chart/HealthRecordTab'), 'HealthRecordTab');
const MemberAssessmentsTab = later(() => import('./forms/MemberAssessmentsTab'), 'MemberAssessmentsTab');
const NotesAndContacts = later(() => import('../members/NotesAndContacts'), 'NotesAndContacts');
const MemberCarePlanTab = later(() => import('./careplan/MemberCarePlanTab'), 'MemberCarePlanTab');
const MemberConsentsTab = later(() => import('./consents/MemberConsentsTab'), 'MemberConsentsTab');
const MemberReferralsTab = later(() => import('./referrals/MemberReferralsTab'), 'MemberReferralsTab');

// The member record becomes a chart: one tab per part of the record. Its head is in modules/members/Head.tsx.
registerRecordExtras('member', (record) => ({
  actions: <TraineeHoldAccess member={record} />,
  tabs: [
    { key: 'chart-summary', label: 'Summary', children: <SummaryTab member={record} /> },
    { key: 'chart-notes', label: 'Notes and contacts', children: <NotesAndContacts member={record} /> },
    { key: 'chart-assessments', label: 'Assessments and screenings', children: <MemberAssessmentsTab member={record} /> },
    { key: 'chart-care-plan', label: 'Care plan', children: <MemberCarePlanTab member={record} /> },
    { key: 'chart-health', label: 'Health record', children: <HealthRecordTab member={record} /> },
    { key: 'chart-consents', label: 'Consents and disclosures', children: <MemberConsentsTab member={record} /> },
    { key: 'chart-referrals', label: 'Outgoing referrals', children: <MemberReferralsTab member={record} /> },
  ],
}));

// Records that have their own working screen get a button to it from the plain record page.
const openIn = (object: string, label: string, path: (id: string) => string) =>
  registerRecordExtras(object, (record) => ({ actions: <Link to={path(record.id)}><Button>{label}</Button></Link> }));
openIn('note', 'Open in the note editor', (id) => `/notes/${id}`);
openIn('form_response', 'Open the form', (id) => `/forms/responses/${id}`);
openIn('care_plan', 'Open the care plan', (id) => `/care-plans/${id}`);
openIn('group_session', 'Open the group session', (id) => `/notes/groups/${id}`);
openIn('form_definition', 'Open in the form builder', (id) => `/setup/forms/${id}`);

/** The old address of a list that is a tab of another page now: what it was asked for goes along, and its own states (`?tab=`) become `?state=`. */
function ToTab({ to }: { to: string }) { const { search } = useLocation(); const q = new URLSearchParams(search); const state = q.get('tab'); q.delete('tab'); if (state) q.set('state', state); return <Navigate replace to={withQuery(to, q.toString())} />; }

registerModule({
  // Paths with a leading slash match the route named on the record type, so the menu shows one entry for it.
  routes: [
    { path: '/notes', element: page(() => import('./notes/NotesPage'), 'NotesPage') },
    { path: '/notes/groups', element: () => <ToTab to="/notes?tab=groups" /> },
    { path: '/notes/groups/new', element: () => <Navigate to="/notes?tab=groups&record=1" replace /> },
    { path: '/notes/settings', element: page(() => import('./notes/NoteSettings'), 'NoteSettings') },
    { path: '/notes/groups/:id', element: page(() => import('./notes/GroupSessionPage'), 'GroupSessionPage') },
    { path: '/notes/:id', element: page(() => import('./notes/NoteEditorPage'), 'NoteEditorPage') },
    { path: '/notes/:id/print', element: page(() => import('./notes/NotePrintPage'), 'NotePrintPage') },
    { path: '/forms', element: page(() => import('./forms/FormsPage'), 'FormsPage') },
    { path: '/forms/responses', element: () => <ToTab to="/forms?tab=responses" /> },
    { path: '/forms/packets', element: () => <Navigate replace to="/setup/forms?tab=packets" /> },
    { path: '/forms/responses/:id', element: page(() => import('./forms/ResponsePage'), 'ResponsePage') },
    { path: '/forms/responses/:id/print', element: page(() => import('./forms/ResponsePrintPage'), 'ResponsePrintPage') },
    { path: '/setup/forms', element: page(() => import('./builder/FormLibraryPage'), 'FormLibraryPage') },
    { path: '/setup/forms/:id', element: page(() => import('./builder/FormBuilderPage'), 'FormBuilderPage') },
    { path: '/setup/health-record', element: page(() => import('./chart/HealthSetupPage'), 'HealthSetupPage') },
    { path: '/setup/review', element: page(() => import('./supervision/ReviewSetupPage'), 'ReviewSetupPage') },
    { path: '/setup/screening', element: page(() => import('./screening/ScreeningSetupPage'), 'ScreeningSetupPage') },
    { path: '/care-plans/library', element: page(() => import('./careplan/GoalLibraryPage'), 'GoalLibraryPage') },
    { path: '/care-plans/start', element: page(() => import('./careplan/StartPlanPage'), 'StartPlanPage') },
    { path: '/care-plans/templates/:id', element: page(() => import('./careplan/PlanSetPage'), 'PlanSetPage') },
    { path: '/care-plans/:id', element: page(() => import('./careplan/CarePlanPage'), 'CarePlanPage') },
    { path: '/care-plans/:id/thread', element: lazy(() => import('./careplan/ThreadPage').then((m) => ({ default: m.CarePlanThreadPage }))) },
    { path: '/care-plans/:id/print', element: page(() => import('./careplan/CarePlanPrintPage'), 'CarePlanPrintPage') },
    { path: '/referrals-out', element: page(() => import('./referrals/ReferralsOutPage'), 'ReferralsOutPage') },
    { path: '/referrals-out/:id', element: page(() => import('./referrals/ReferralPage'), 'ReferralOutPage') },
    { path: '/supervision', element: page(() => import('./supervision/SupervisionPage'), 'SupervisionPage') },
    { path: '/clinical/hospital-follow-ups', element: page(() => import('./health/TransitionsPage'), 'TransitionsPage') },
    { path: '/clinical/hospital-follow-ups/:id', element: page(() => import('./health/CarePage'), 'TransitionPage') },
    { path: '/clinical/pregnancies/:id', element: page(() => import('./health/CarePage'), 'PregnancyPage') },
    { path: '/clinical/pregnancies', element: () => <Navigate to="/clinical/hospital-follow-ups?tab=pregnancies" replace /> },
    { path: '/clinical/e-prescribing', element: () => <Navigate to="/prescriptions" replace /> },
  ],
  nav: [
    { key: 'clinical-notes', label: 'Notes', path: '/notes', group: 'clinical', order: 10 },
    { key: 'clinical-forms', label: 'Assessments and screenings', path: '/forms', group: 'clinical', permission: 'form_response.view', order: 20 },
    { key: 'clinical-referrals-out', label: 'Outgoing referrals', path: '/referrals-out', group: 'clinical', permission: 'referral_out.view', order: 30 },
    { key: 'clinical-transitions', label: 'Transitions of care', path: '/clinical/hospital-follow-ups', group: 'clinical', permission: 'transition_event.view', order: 32 },
    { key: 'clinical-supervision', label: 'Supervision', path: '/supervision', group: 'clinical', permission: 'review_item.view', order: 40 },
    { key: 'clinical-goal-library', label: 'Goal and action library', path: '/care-plans/library', group: 'clinical', permission: 'care_plan_template.view', order: 45 },
    { key: 'setup-forms', label: 'Forms and note templates', path: '/setup/forms', group: 'setup', permission: 'forms.build', order: 6 },
    { key: 'setup-health-record', label: 'Health record', path: '/setup/health-record', group: 'setup', permission: 'setup.customize', order: 6 },
    { key: 'setup-screening', label: 'Screening and assessment', path: '/setup/screening', group: 'setup', permission: 'setup.customize', order: 6 },
  ],
});
