// Plan forms: the health plan's own fillable forms, completed on the plan's PDF (flow steps b_refform, b_refsend,
// f_up, g_up, n_forme, n_send).
import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: '/plan-forms/for', element: lazy(() => import('./PlanFormsForPage').then((m) => ({ default: m.PlanFormsForPage }))) },
    { path: '/plan-forms/:id', element: lazy(() => import('./PlanFormPage').then((m) => ({ default: m.PlanFormPage }))) },
  ],
});
