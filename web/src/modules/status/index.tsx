import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/status', element: lazy(() => import('./StatusPage').then((m) => ({ default: m.StatusPage }))) }, { path: '/whats-new', element: lazy(() => import('./WhatsNewPage').then((m) => ({ default: m.WhatsNewPage }))) }] });
