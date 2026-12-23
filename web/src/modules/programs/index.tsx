// A program's own page: what it is, its rules by health plan, the services the agency may give, and its places. Precedent: a program record in Salesforce Health Cloud and a
// program setup page in CaseWorthy, where rules, services and enrollment capacity stand beside the program's details.
import { registerRecordExtras, registerRecordLayout } from '../registry';
import { Capacity } from './Capacity';
import { Rules } from './Rules';
import { Services } from './Services';
import '../../styles/programs.css';

registerRecordExtras('program', (record, _def, can) => ({ tabs: [
  ...(can('program_rule.view') ? [{ key: 'rules', label: 'Rules', ownWork: true, children: <Rules programId={record.id} /> }] : []),
  ...(can('program_service.view') ? [{ key: 'services', label: 'Services', ownWork: true, children: <Services programId={record.id} /> }] : []),
  ...(can('episode.view') ? [{ key: 'capacity', label: 'Capacity', ownWork: true, children: <Capacity record={record} /> }] : []),
] }));
registerRecordLayout('program', [
  { key: 'details', label: 'Details', tabs: ['details'] }, { key: 'rules', label: 'Rules', tabs: ['rules'] }, { key: 'services', label: 'Services', tabs: ['services'] }, { key: 'capacity', label: 'Capacity', tabs: ['capacity'] },
  { key: 'cases', label: 'Cases', tabs: ['rel-episode-program_id'] }, { key: 'referrals', label: 'Referrals', tabs: ['rel-referral-program_id'] }, { key: 'history', label: 'History', tabs: ['history'] },
]);
