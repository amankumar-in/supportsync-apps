import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/clinical/immunization-registry', element: lazy(() => import('./RegistryPage').then((m) => ({ default: m.RegistryPage }))) }] });
