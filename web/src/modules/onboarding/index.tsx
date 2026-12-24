import { lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import { CustomerAccount } from './CustomerAccount';
import { OpportunityPapers } from './OpportunityPapers';
import { SalePlan } from './SalePlan';
import { OpportunityRequests } from './OpportunityRequests';

registerRecordExtras('opportunity', (record) => ({ banner: <><OpportunityRequests opportunity={record} /><OpportunityPapers opportunity={record} /><SalePlan opportunity={record} /></> }));
registerRecordExtras('organization', (record) => ({ banner: <CustomerAccount organizationId={record.id} /> }));
registerModule({
  routes: [
    { path: 'getting-started', element: lazy(() => import('./GettingStartedPage').then((m) => ({ default: m.GettingStartedPage }))) },
    { path: 'readiness', element: lazy(() => import('./ReadinessPage').then((m) => ({ default: m.ReadinessPage }))) },
  ],
});
