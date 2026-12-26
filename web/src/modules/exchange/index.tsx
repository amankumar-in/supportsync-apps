import { later, lazy } from '../../lib/ahead';
import { ToView } from '../../platform/Views';
import { registerModule, registerRecordExtras } from '../registry';

const CasePopulations = later(() => import('./recordParts'), 'CasePopulations');
const PlanValues = later(() => import('./recordParts'), 'PlanValues');

registerRecordExtras('episode', (record, _def, can) => (can('exchange_file.view') || can('episode.edit') ? { side: <CasePopulations episode={record} /> } : {}));
registerRecordExtras('member', (record, _def, can) => (can('exchange_file.view') ? { side: <PlanValues memberId={record.id} /> } : {}));

registerModule({
  routes: [
    { path: '/exchange', element: lazy(() => import('./ExchangePage').then((m) => ({ default: m.ExchangePage }))) }, { path: '/exchange/files/:id', element: lazy(() => import('./FilePage').then((m) => ({ default: m.FilePage }))) },
    { path: '/exchange/setup', element: () => <ToView base="/exchange" first="files" view="setup" /> }, { path: '/exchange/setup/:id', element: lazy(() => import('./PlanSetupPage').then((m) => ({ default: m.PlanSetupPage }))) },
    { path: '/exchange/connections/:id', element: lazy(() => import('./ConnectionPage').then((m) => ({ default: m.ConnectionPage }))) },
  ],
});
