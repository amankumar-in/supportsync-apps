// Health record exchange: the outside records queue and review page, the member's tab, and connected apps in Admin.
import { later, lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import '../../styles/compliance.css';
import '../../styles/health-exchange.css';

const MemberRecordsTab = later(() => import('./MemberRecords'), 'MemberRecordsTab');

registerModule({ routes: [
  { path: '/clinical/outside-records', element: lazy(() => import('./OutsideRecordsPage').then((m) => ({ default: m.OutsideRecordsPage }))) },
  { path: '/clinical/outside-records/:id', element: lazy(() => import('./OutsideRecordPage').then((m) => ({ default: m.OutsideRecordPage }))) },
  { path: '/admin/health-records', element: lazy(() => import('./ConnectionsPage').then((m) => ({ default: m.ConnectionsPage }))) },
] });

registerRecordExtras('member', (record, _def, can) => ({ tabs: can('outside_record.view') ? [{ key: 'outside-records', label: 'Outside records', children: <MemberRecordsTab member={record} /> }] : [] }));
