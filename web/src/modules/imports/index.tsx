import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/imports', element: lazy(() => import('./ImportsPage').then((m) => ({ default: m.ImportsPage }))) }, { path: '/imports/:id', element: lazy(() => import('./ImportPage').then((m) => ({ default: m.ImportPage }))) }] });
