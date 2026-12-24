// A program's own page: what it is, its rules by health plan, the services the agency may give, and its places. Precedent: a program record in Salesforce Health Cloud and a
// program setup page in CaseWorthy, where rules, services and enrollment capacity stand beside the program's details.
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Status } from '../../ui/Page';
import { registerListAction, registerRecordExtras, registerRecordLayout } from '../registry';
import { Capacity } from './Capacity';
import { CaseStatuses } from './CaseStatuses';
import { CaseWork } from './case/CaseWork';
import { CloseAfterDenial } from './case/Decisions';
import { Rules } from './Rules';
import { Services } from './Services';
import { StarterPrograms } from './StarterPrograms';
import '../../styles/programs.css';

function Standing({ program }: { program: RecordRow }) { const { field, option } = useMeta(); const o = option(field('program', 'status')?.picklist ?? '', program.status); return o ? <Status tone={program.status === 'active' ? 'good' : 'none'}>{o.label}</Status> : null; }

registerListAction('program', () => <StarterPrograms />);
registerRecordExtras('episode', (record) => ({ tabs: [{ key: 'program', label: 'Program', ownWork: true, children: <CaseWork episodeId={record.id} /> }] }));
registerRecordExtras('authorization', (record) => ({ actions: <CloseAfterDenial authorization={record} /> }));
registerRecordExtras('program', (record, _def, can) => ({ head: { status: <Standing program={record} />, shown: ['capacity'] }, tabs: [
  ...(can('program_rule.view') ? [{ key: 'rules', label: 'Rules', ownWork: true, children: <Rules programId={record.id} /> }] : []),
  { key: 'statuses', label: 'Case statuses', ownWork: true, children: <CaseStatuses programId={record.id} /> },
  ...(can('program_service.view') ? [{ key: 'services', label: 'Services', ownWork: true, children: <Services programId={record.id} /> }] : []),
  ...(can('episode.view') ? [{ key: 'capacity', label: 'Capacity', ownWork: true, children: <Capacity record={record} /> }] : []),
] }));
registerRecordLayout('program', [
  { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'rules', label: 'Rules', tabs: ['rules'] }, { key: 'statuses', label: 'Case statuses', tabs: ['statuses'] }, { key: 'services', label: 'Services', tabs: ['services'] }, { key: 'capacity', label: 'Capacity', tabs: ['capacity'] },
  { key: 'cases', label: 'Cases', tabs: ['rel-episode-program_id'] }, { key: 'referrals', label: 'Referrals', tabs: ['rel-referral-program_id'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
