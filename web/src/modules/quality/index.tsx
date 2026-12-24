// Quality measures: rates, the members behind them, and what closes a gap.
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: '/reports/quality', element: lazy(() => import('./QualityPage').then((m) => ({ default: m.QualityPage }))) },
  { path: '/reports/quality/:key', element: lazy(() => import('./MeasurePage').then((m) => ({ default: m.MeasurePage }))) },
] });
