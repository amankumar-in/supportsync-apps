import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/integrations', element: lazy(() => import('./IntegrationsPage').then((m) => ({ default: m.IntegrationsPage }))) }] });
