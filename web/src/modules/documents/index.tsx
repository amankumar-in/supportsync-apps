// Documents: the workspace (files and folders), the signing inbox and each signature request (module 09). The public
// signing page is routed in App.tsx.
import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: 'documents', element: lazy(() => import('./files/DocumentsPage').then((m) => ({ default: m.DocumentsPage }))) },
    { path: 'documents/signing', element: lazy(() => import('./sign/SigningInboxPage').then((m) => ({ default: m.SigningInboxPage }))) },
    { path: 'documents/signing/:id', element: lazy(() => import('./sign/SignRequestPage').then((m) => ({ default: m.SignRequestPage }))) },
  ],
});
