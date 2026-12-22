import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/assistant', element: lazy(() => import('./AdminPage').then((m) => ({ default: m.AssistantAdminPage }))) }] });
