// Prescribing: one page with the work queue, controlled substance access and the controlled substance reports as views; one prescription, pharmacies, and the settings.
import { lazy } from '../../lib/ahead';
import { ToRx } from './Frame';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: '/prescriptions', element: lazy(() => import('./PrescriptionsPage').then((m) => ({ default: m.PrescriptionsPage }))) },
  { path: '/prescriptions/pharmacies', element: lazy(() => import('./PharmaciesPage').then((m) => ({ default: m.PharmaciesPage }))) },
  { path: '/prescriptions/prescribers', element: () => <ToRx view="access" /> },
  { path: '/prescriptions/reports', element: () => <ToRx view="reports" /> },
  { path: '/prescriptions/:id', element: lazy(() => import('./PrescriptionPage').then((m) => ({ default: m.PrescriptionPage }))) },
  { path: '/admin/prescribing', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
] });
