import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/whats-new', element: lazy(() => import('./WhatsNewPage').then((m) => ({ default: m.WhatsNewPage }))) }] });
