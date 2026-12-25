// Foster care screens: the area with its lists, one page for each home, request, placement and statement, and what the member
// record and the generic record page show from them.
import { Navigate } from 'react-router';
import { later, lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import { PlanActions, RateActions } from './RecordActions';
import { MemberActions, MemberPlacement } from './MemberFoster';
import '../../styles/compliance.css';
import '../../styles/foster.css';

const MemberTab = later(() => import('./MemberFoster'), 'MemberTab');

registerModule({ routes: [
  { path: '/foster-care', element: lazy(() => import('./FosterPage').then((m) => ({ default: m.FosterPage }))) },
  // The lists of the record types are tabs of the area.
  { path: '/foster-care/homes', element: () => <Navigate to="/foster-care?tab=homes" replace /> },
  { path: '/foster-care/requests', element: () => <Navigate to="/foster-care?tab=requests" replace /> },
  { path: '/foster-care/placements', element: () => <Navigate to="/foster-care?tab=placements" replace /> },
  { path: '/foster-care/statements', element: () => <Navigate to="/foster-care?tab=payments" replace /> },
  { path: '/foster-care/requirement/:id', element: lazy(() => import('./RequirementLink').then((m) => ({ default: m.RequirementLink }))) },
  { path: '/foster-care/homes/:id', element: lazy(() => import('./HomePage').then((m) => ({ default: m.HomePage }))) },
  { path: '/foster-care/requests/:id', element: lazy(() => import('./RequestPage').then((m) => ({ default: m.RequestPage }))) },
  { path: '/foster-care/placements/:id', element: lazy(() => import('./PlacementPage').then((m) => ({ default: m.PlacementPage }))) },
  { path: '/foster-care/statements/:id', element: lazy(() => import('./StatementPage').then((m) => ({ default: m.StatementPage }))) },
  { path: '/admin/foster-care', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });

registerRecordExtras('member', (record, _def, can) => (can('feature.foster_care') && can('foster_placement.view') ? { actions: <MemberActions member={record} />, banner: <MemberPlacement member={record} />, tabs: [{ key: 'foster', label: 'Foster care', children: <MemberTab member={record} /> }] } : {}));
registerRecordExtras('foster_plan', (record) => ({ actions: <PlanActions record={record} /> }));
registerRecordExtras('foster_rate', (record) => ({ actions: <RateActions record={record} /> }));
