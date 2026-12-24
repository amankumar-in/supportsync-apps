// Data export: the agency's whole record, a chosen part of it or one member, and the public description of the files.
import { lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';
import { ExportMember } from './ExportMember';

registerModule({ routes: [{ path: '/admin/data-export', element: lazy(() => import('./DataExportPage').then((m) => ({ default: m.DataExportPage }))) }] });
registerRecordExtras('member', (record, _def, can) => (can('data.export_health') ? { actions: <ExportMember member={record} /> } : {}));
