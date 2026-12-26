// Quality measures: rates, the members behind them, and what closes a gap.
import { lazy } from '../../lib/ahead';
import { ToReports } from '../reports/Frame';
import { registerModule } from '../registry';

registerModule({ routes: [
  { path: '/reports/quality', element: () => <ToReports view="quality" /> },
  { path: '/reports/quality/:key', element: lazy(() => import('./MeasurePage').then((m) => ({ default: m.MeasurePage }))) },
] });
