// Prescribing: the work queue, one prescription, pharmacies, controlled substance access and reports, and the settings.
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: '/prescriptions', element: lazy(() => import('./PrescriptionsPage').then((m) => ({ default: m.PrescriptionsPage }))) },
  { path: '/prescriptions/pharmacies', element: lazy(() => import('./PharmaciesPage').then((m) => ({ default: m.PharmaciesPage }))) },
  { path: '/prescriptions/prescribers', element: lazy(() => import('./PrescribersPage').then((m) => ({ default: m.PrescribersPage }))) },
  { path: '/prescriptions/reports', element: lazy(() => import('./ReportsPage').then((m) => ({ default: m.ReportsPage }))) },
  { path: '/prescriptions/:id', element: lazy(() => import('./PrescriptionPage').then((m) => ({ default: m.PrescriptionPage }))) },
  { path: '/admin/prescribing', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });
