import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/api', element: lazy(() => import('./ApiPage').then((m) => ({ default: m.ApiPage }))) }] });
