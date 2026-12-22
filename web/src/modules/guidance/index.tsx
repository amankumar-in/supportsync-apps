import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: 'documents/guidance', element: lazy(() => import('./GuidancePages').then((m) => ({ default: m.GuidancePage }))) },
  { path: 'documents/guidance/:id', element: lazy(() => import('./GuidancePages').then((m) => ({ default: m.GuidanceReaderPage }))) },
] });
