// Medications and orders: the area pages, one page for each order and container, settings, and the member record's two tabs.
import { lazy } from 'react';
import { registerModule, registerRecordExtras } from '../registry';
import { MedRecordTab, MemberOrdersTab } from './MemberMeds';
import '../../styles/compliance.css';
import '../../styles/meds.css';

registerModule({ routes: [
  { path: '/medications', element: lazy(() => import('./MedicationsPage').then((m) => ({ default: m.MedicationsPage }))) },
  { path: '/medications/orders/:id', element: lazy(() => import('./MedOrderPage').then((m) => ({ default: m.MedOrderPage }))) },
  { path: '/medications/stored/:id', element: lazy(() => import('./Stored').then((m) => ({ default: m.StoredPage }))) },
  { path: '/orders', element: lazy(() => import('./OrdersPage').then((m) => ({ default: m.OrdersPage }))) },
  { path: '/orders/:id', element: lazy(() => import('./OrderPage').then((m) => ({ default: m.OrderPage }))) },
  { path: '/admin/medications', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });

registerRecordExtras('member', (record, _def, can) => ({ tabs: [
  ...(can('feature.medications') ? [{ key: 'med-record', label: 'Medication record', children: <MedRecordTab member={record} /> }] : []),
  ...(can('clinical_order.view') ? [{ key: 'orders', label: 'Orders and results', children: <MemberOrdersTab member={record} /> }] : []),
] }));
