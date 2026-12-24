import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/assistant', element: lazy(() => import('./AdminPage').then((m) => ({ default: m.AssistantAdminPage }))) }] });
