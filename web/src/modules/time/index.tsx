// Staff time: the clock and time cards, staff time by funding source, mileage and expenses, and their settings.
import { lazy } from '../../lib/ahead';
import { Navigate, useSearchParams } from 'react-router';
import { registerModule } from '../registry';

/** Expenses and Time off were pages of their own; they are views of Time now. Their old tab becomes the state of the view, and other words go along. */
function ToTime({ view }: { view: 'expenses' | 'time-off' }) {
  const [params] = useSearchParams(); const rest = new URLSearchParams(params); const state = rest.get('tab'); rest.delete('tab'); if (state && state !== 'mine') rest.set('state', state);
  return <Navigate to={`/workforce/time?tab=${view}${rest.toString() ? `&${rest}` : ''}`} replace />;
}

registerModule({
  routes: [
    { path: '/workforce/time', element: lazy(() => import('./TimePage').then((m) => ({ default: m.TimePage }))) },
    { path: '/workforce/expenses', element: () => <ToTime view="expenses" /> },
    { path: '/workforce/time-off', element: () => <ToTime view="time-off" /> },
    { path: '/admin/time-cards', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage }))) },
  ],
});
