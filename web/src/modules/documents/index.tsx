// Documents: the workspace (files and folders), the signing inbox and each signature request (module 09). The public
// signing page is routed in App.tsx.
import { Navigate } from 'react-router';
import { later, lazy } from '../../lib/ahead';
import { registerListAction, registerModule } from '../registry';

registerModule({
  routes: [
    { path: 'documents', element: lazy(() => import('./files/DocumentsPage').then((m) => ({ default: m.DocumentsPage }))) },
    { path: 'documents/templates', element: lazy(() => import('./templates/TemplatesPage').then((m) => ({ default: m.TemplatesPage }))) },
    { path: 'documents/templates/:id', element: lazy(() => import('./templates/TemplatePage').then((m) => ({ default: m.TemplatePage }))) },
    { path: 'admin/documents', element: lazy(() => import('./AdminPage').then((m) => ({ default: m.DocumentAdminPage }))) },
    // Older links and saved favorites.
    { path: 'documents/sent', element: () => <Navigate to="/o/document_send" replace /> },
    { path: 'documents/signing', element: lazy(() => import('./sign/SigningInboxPage').then((m) => ({ default: m.SigningInboxPage }))) },
    { path: 'documents/signing/reports', element: lazy(() => import('./sign/ReportsPage').then((m) => ({ default: m.ReportsPage }))) },
    { path: 'documents/signing/:id', element: lazy(() => import('./sign/SignRequestPage').then((m) => ({ default: m.SignRequestPage }))) },
  ],
});

// Records of these two are made from a file or a template, never by a form of their own (R-290): the list offers that way instead.
const StartSigning = later(() => import('./sign/StartSigning'), 'StartSigningButton');
registerListAction('signature_request', () => <StartSigning type="primary">Request signature</StartSigning>);
