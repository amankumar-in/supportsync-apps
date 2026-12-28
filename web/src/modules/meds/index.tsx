// Medications and orders: the area pages, one page for each order and container, settings, and the member record's two tabs.
import { later, lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import '../../styles/compliance.css';
import '../../styles/meds.css';

const MedRecordTab = later(() => import('./MemberMeds'), 'MedRecordTab');
const MemberOrdersTab = later(() => import('./MemberMeds'), 'MemberOrdersTab');

registerModule({ routes: [
  { path: '/medications', element: lazy(() => import('./MedicationsPage').then((m) => ({ default: m.MedicationsPage }))) },
  { path: '/medications/orders/:id', element: lazy(() => import('./MedOrderPage').then((m) => ({ default: m.MedOrderPage }))) },
  { path: '/medications/stored/:id', element: lazy(() => import('./Stored').then((m) => ({ default: m.StoredPage }))) },
  { path: '/orders', element: lazy(() => import('./OrdersPage').then((m) => ({ default: m.OrdersPage }))) },
  { path: '/orders/:id', element: lazy(() => import('./OrderPage').then((m) => ({ default: m.OrderPage }))) },
  { path: '/admin/medications', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });

registerRecordExtras('member', (record, _def, can) => ({ tabs: [
  ...(can('medication.view') || can('feature.medications') || can('prescription.view') ? [{ key: 'med-record', label: 'Medicines', children: <MedRecordTab member={record} /> }] : []),
  ...(can('clinical_order.view') ? [{ key: 'orders', label: 'Orders and results', children: <MemberOrdersTab member={record} /> }] : []),
] }));
