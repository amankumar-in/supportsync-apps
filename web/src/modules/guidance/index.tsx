import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: 'documents/guidance', element: lazy(() => import('./GuidancePages').then((m) => ({ default: m.GuidancePage }))) },
  { path: 'documents/guidance/:id', element: lazy(() => import('./GuidancePages').then((m) => ({ default: m.GuidanceReaderPage }))) },
] });
