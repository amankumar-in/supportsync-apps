// Staff time: the clock and time cards, staff time by funding source, mileage and expenses, and their settings.
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/workforce/time', element: lazy(() => import('./TimePage').then((m) => ({ default: m.TimePage }))) },
    { path: '/workforce/expenses', element: lazy(() => import('./ExpensesPage').then((m) => ({ default: m.ExpensesPage }))) },
    { path: '/admin/time-cards', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
  ],
});
