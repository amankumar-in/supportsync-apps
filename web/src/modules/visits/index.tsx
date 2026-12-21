// Video visits: the waiting list and the staff visit screen. The member's join page is a public route (see App.tsx).
import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/visits', element: lazy(() => import('./QueuePage').then((m) => ({ default: m.VisitQueuePage }))) },
    { path: '/visits/:id', element: lazy(() => import('./StaffVisitPage').then((m) => ({ default: m.StaffVisitPage }))) },
  ],
});
