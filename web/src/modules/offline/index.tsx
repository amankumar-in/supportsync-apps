// Work without a connection. The server's side is api/src/modules/offline, the store on the device is lib/offline.
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({ routes: [{ path: '/offline', element: lazy(() => import('./InApp').then((m) => ({ default: m.OfflineWork }))) }] });
