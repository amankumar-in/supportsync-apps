// A program's own page: what it is, its rules by health plan, the services the agency may give, and its places. Precedent: a program record in Salesforce Health Cloud and a
// program setup page in CaseWorthy, where rules, services and enrollment capacity stand beside the program's details.
import { Button } from 'antd';
import { Suspense } from 'react';
import { Link } from 'react-router';
import { later, lazy } from '../../lib/ahead';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Status } from '../../ui/Page';
import { registerListAction, registerRecordExtras, registerRecordLayout } from '../registry';
import { CloseAfterDenial } from './case/Decisions';
import '../../styles/programs.css';

const ConsentBasisPanel = later(() => import('../consents/ConsentBasis'), 'ConsentBasisPanel');
const Capacity = later(() => import('./Capacity'), 'Capacity');
const CaseStatuses = later(() => import('./CaseStatuses'), 'CaseStatuses');
const CaseWork = later(() => import('./case/CaseWork'), 'CaseWork');
const Rules = later(() => import('./Rules'), 'Rules');
const Services = later(() => import('./Services'), 'Services');
const StarterPrograms = later(() => import('./StarterPrograms'), 'StarterPrograms');

function Standing({ program }: { program: RecordRow }) { const { field, option } = useMeta(); const o = option(field('program', 'status')?.picklist ?? '', program.status); return o ? <Status tone={program.status === 'active' ? 'good' : 'none'}>{o.label}</Status> : null; }

const Paper = lazy(() => import('../setup/PlaceLetterhead').then((m) => ({ default: m.PlaceLetterhead })));
const PlaceLetterhead = (p: { place: 'site' | 'program'; id: string }) => <Suspense fallback={null}><Paper {...p} /></Suspense>;
registerListAction('program', () => <StarterPrograms />);
registerRecordExtras('episode', (record, _def, can) => ({ ...(can('episode.edit') && ['referral', 'outreach', 'enrolled', 'closing'].includes(String(record.stage ?? 'referral')) ? { actions: <Link to={`/closing/${record.id}`}><Button>{record.stage === 'closing' ? 'Continue closing' : 'Close case'}</Button></Link> } : {}), tabs: [{ key: 'program', label: 'Program', ownWork: true, children: <CaseWork episodeId={record.id} /> }], ...(record.member_id ? { side: <ConsentBasisPanel memberId={String(record.member_id)} beside /> } : {}) }));
registerRecordExtras('authorization', (record) => ({ actions: <CloseAfterDenial authorization={record} /> }));
registerRecordExtras('program', (record, _def, can) => ({ head: { status: <Standing program={record} />, shown: ['capacity'] }, tabs: [
  ...(can('program_rule.view') ? [{ key: 'rules', label: 'Rules', ownWork: true, children: <Rules programId={record.id} /> }] : []),
  { key: 'statuses', label: 'Case statuses', ownWork: true, children: <CaseStatuses programId={record.id} /> },
  ...(can('program_service.view') ? [{ key: 'services', label: 'Services', ownWork: true, children: <Services programId={record.id} /> }] : []),
  ...(can('episode.view') ? [{ key: 'capacity', label: 'Capacity', ownWork: true, children: <Capacity record={record} /> }] : []),
  ...(can('setup.agency') ? [{ key: 'letterhead', label: 'Letterhead', ownWork: true, children: <PlaceLetterhead place="program" id={record.id} /> }] : []),
] }));
registerRecordLayout('program', [
  { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'rules', label: 'Rules', tabs: ['rules'] }, { key: 'statuses', label: 'Case statuses', tabs: ['statuses'] }, { key: 'services', label: 'Services', tabs: ['services'] }, { key: 'capacity', label: 'Capacity', tabs: ['capacity'] },
  { key: 'cases', label: 'Cases', tabs: ['rel-episode-program_id'] }, { key: 'referrals', label: 'Referrals', tabs: ['rel-referral-program_id'] }, { key: 'letterhead', label: 'Letterhead', tabs: ['letterhead'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
registerRecordExtras('site', (record, _def, can) => (can('setup.agency') ? { tabs: [{ key: 'letterhead', label: 'Letterhead', ownWork: true, children: <PlaceLetterhead place="site" id={record.id} /> }] } : {}));
