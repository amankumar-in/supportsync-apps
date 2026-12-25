import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';
import '../../styles/record.css';

registerModule({ routes: [
  { path: '/o/:object/:id/print', element: lazy(() => import('../../platform/RecordPrintPage').then((m) => ({ default: m.RecordPrintPage }))) },
  { path: '/entered-in-error/:object/:id', element: lazy(() => import('../../platform/EnteredInErrorPage').then((m) => ({ default: m.EnteredInErrorPage }))) },
  { path: '/admin/deleted-records', element: lazy(() => import('../../platform/DeletedRecordsPage').then((m) => ({ default: m.DeletedRecordsPage }))) },
] });
