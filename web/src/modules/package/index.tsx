import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/setup/package', element: lazy(() => import('./PackagePage').then((m) => ({ default: m.PackagePage }))) }] });
