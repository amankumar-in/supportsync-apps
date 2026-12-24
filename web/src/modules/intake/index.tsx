// Referrals and intake: the shared referral inbox and the referral page (research CM-S03, CM-S04).
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/referrals', element: lazy(() => import('./InboxPage').then((m) => ({ default: m.InboxPage }))) },
    { path: '/referrals/:id', element: lazy(() => import('./ReferralPage').then((m) => ({ default: m.ReferralPage }))) },
  ],
});
