// Consent forms: the agency's wording in each language (Admin), and giving forms to a member to sign (the member's Consents tab).
import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';
import '../../styles/consents.css';

registerModule({
  routes: [
    { path: '/admin/consent-forms', element: lazy(() => import('./FormsPage').then((m) => ({ default: m.FormsPage }))) },
    { path: '/admin/consent-forms/:key', element: lazy(() => import('./FormPage').then((m) => ({ default: m.FormPage }))) },
  ],
});
