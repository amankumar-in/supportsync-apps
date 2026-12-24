// County referrals: the queue and the page of one referral.
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';
import '../../styles/county.css';

registerModule({ routes: [
  { path: '/county-referrals', element: lazy(() => import('./QueuePage').then((m) => ({ default: m.QueuePage }))) },
  { path: '/county-referrals/:id', element: lazy(() => import('./ReferralPage').then((m) => ({ default: m.ReferralPage }))) },
] });
