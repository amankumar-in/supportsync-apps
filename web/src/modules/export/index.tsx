import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/data-export', element: lazy(() => import('./DataExportPage').then((m) => ({ default: m.DataExportPage }))) }] });
