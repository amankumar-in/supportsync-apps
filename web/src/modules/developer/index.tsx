import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/admin/api', element: lazy(() => import('./ApiPage').then((m) => ({ default: m.ApiPage }))) }] });
