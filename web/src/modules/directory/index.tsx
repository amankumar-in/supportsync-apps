import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/directory', element: lazy(() => import('./DirectoryPage').then((m) => ({ default: m.DirectoryPage }))) }, { path: '/directory/:id', element: lazy(() => import('./ListingPage').then((m) => ({ default: m.ListingPage }))) },
    { path: '/directory/shared/:id', element: lazy(() => import('./SharedPage').then((m) => ({ default: m.SharedPage }))) }, { path: '/admin/referrals', element: lazy(() => import('./ReferralSetupPage').then((m) => ({ default: m.ReferralSetupPage }))) },
  ],
});
