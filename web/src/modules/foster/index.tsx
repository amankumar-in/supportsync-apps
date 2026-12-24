// Foster care screens: the area with its lists, one page for each home, request, placement and statement, and what the member
// record and the generic record page show from them.
import { later, lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import { PlanActions, RateActions } from './RecordActions';
import { MemberActions } from './MemberFoster';
import '../../styles/compliance.css';
import '../../styles/foster.css';

const MemberTab = later(() => import('./MemberFoster'), 'MemberTab');

registerModule({ routes: [
  { path: '/foster-care', element: lazy(() => import('./FosterPage').then((m) => ({ default: m.FosterPage }))) },
  { path: '/foster-care/requirement/:id', element: lazy(() => import('./RequirementLink').then((m) => ({ default: m.RequirementLink }))) },
  { path: '/foster-care/homes/:id', element: lazy(() => import('./HomePage').then((m) => ({ default: m.HomePage }))) },
  { path: '/foster-care/requests/:id', element: lazy(() => import('./RequestPage').then((m) => ({ default: m.RequestPage }))) },
  { path: '/foster-care/placements/:id', element: lazy(() => import('./PlacementPage').then((m) => ({ default: m.PlacementPage }))) },
  { path: '/foster-care/statements/:id', element: lazy(() => import('./StatementPage').then((m) => ({ default: m.StatementPage }))) },
  { path: '/admin/foster-care', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });

registerRecordExtras('member', (record, _def, can) => (can('feature.foster_care') && can('foster_placement.view') ? { actions: <MemberActions member={record} />, tabs: [{ key: 'foster', label: 'Foster care', children: <MemberTab member={record} /> }] } : {}));
registerRecordExtras('foster_plan', (record) => ({ actions: <PlanActions record={record} /> }));
registerRecordExtras('foster_rate', (record) => ({ actions: <RateActions record={record} /> }));
