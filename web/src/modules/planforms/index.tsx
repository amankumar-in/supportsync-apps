// Plan forms: the health plan's own fillable forms, completed on the plan's PDF (flow steps b_refform, b_refsend,
// f_up, g_up, n_forme, n_send).
import { later, lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';

const PayerMethodsTab = later(() => import('./PayerMethodsTab'), 'PayerMethodsTab');

registerRecordExtras('payer', (record) => ({ tabs: [{ key: 'methods', label: 'Methods and forms', ownWork: true, children: <PayerMethodsTab payer={record} /> }] }));

registerModule({
  routes: [
    { path: '/plan-forms/for', element: lazy(() => import('./PlanFormsForPage').then((m) => ({ default: m.PlanFormsForPage }))) },
    { path: '/plan-forms/:id', element: lazy(() => import('./FormPage').then((m) => ({ default: m.FormPage }))) },
  ],
});
