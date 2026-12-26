// Visits: today's list, sessions, the staff visit screen and dictations. The member's join page is a public route (see App.tsx).
import { lazy } from '../../lib/ahead';
import { Navigate, useLocation } from 'react-router';
import { withQuery } from '../../platform/Views';
import { registerModule } from '../registry';

/** The list of visits is a view of the calendar. */
function ToVisits() { const { search } = useLocation(); return <Navigate replace to={`/calendar/visits${search}`} />; }
/** Dictations are a view of Notes. */
function ToDictations() { const { search } = useLocation(); const q = new URLSearchParams(search); const state = q.get('tab'); q.delete('tab'); if (state) q.set('state', state); return <Navigate replace to={withQuery('/notes?tab=dictations', q.toString())} />; }

registerModule({
  routes: [
    { path: '/visits', element: () => <ToVisits /> },
    { path: '/visits/history', element: lazy(() => import('./HistoryPage').then((m) => ({ default: m.VisitHistoryPage }))) },
    { path: '/dictations', element: () => <ToDictations /> },
    { path: '/dictations/:id', element: lazy(() => import('./Dictations').then((m) => ({ default: m.DictationPage }))) },
    { path: '/admin/video-visits', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.VisitSettingsPage }))) },
    { path: '/visits/:id/recordings/:rid', element: lazy(() => import('./RecordingPage').then((m) => ({ default: m.RecordingPage }))) },
    { path: '/visits/:id', element: lazy(() => import('./StaffVisitPage').then((m) => ({ default: m.StaffVisitPage }))) },
  ],
});
