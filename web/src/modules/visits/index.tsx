// Visits: today's list, sessions, the staff visit screen and dictations. The member's join page is a public route (see App.tsx).
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/visits', element: lazy(() => import('./QueuePage').then((m) => ({ default: m.VisitQueuePage }))) },
    { path: '/visits/history', element: lazy(() => import('./HistoryPage').then((m) => ({ default: m.VisitHistoryPage }))) },
    { path: '/dictations', element: lazy(() => import('./Dictations').then((m) => ({ default: m.DictationsPage }))) },
    { path: '/dictations/:id', element: lazy(() => import('./Dictations').then((m) => ({ default: m.DictationPage }))) },
    { path: '/admin/video-visits', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.VisitSettingsPage }))) },
    { path: '/visits/:id/recordings/:rid', element: lazy(() => import('./RecordingPage').then((m) => ({ default: m.RecordingPage }))) },
    { path: '/visits/:id', element: lazy(() => import('./StaffVisitPage').then((m) => ({ default: m.StaffVisitPage }))) },
  ],
});
