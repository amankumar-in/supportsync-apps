import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({
  routes: [{ path: '/exchange', element: lazy(() => import('./ExchangePage').then((m) => ({ default: m.ExchangePage }))) }],
});
