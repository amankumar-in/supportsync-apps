import { lazy } from 'react';
import { registerModule, registerRecordExtras } from '../registry';
import { OpportunityRequests } from './OpportunityRequests';

registerRecordExtras('opportunity', (record) => ({ banner: <OpportunityRequests opportunity={record} /> }));
registerModule({
  routes: [
    { path: 'getting-started', element: lazy(() => import('./GettingStartedPage').then((m) => ({ default: m.GettingStartedPage }))) },
    { path: 'readiness', element: lazy(() => import('./ReadinessPage').then((m) => ({ default: m.ReadinessPage }))) },
  ],
});
