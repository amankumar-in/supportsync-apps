// Moving an agency from the system it used before, and the records it brought along.
import { lazy } from 'react';
import { registerModule, registerRecordExtras } from '../registry';
import { PriorList } from './PriorRecords';
import '../../styles/imports.css';

registerModule({ routes: [
  { path: '/migrations', element: lazy(() => import('./MigrationsPage').then((m) => ({ default: m.MigrationsPage }))) }, { path: '/migrations/:id', element: lazy(() => import('./MigrationPage').then((m) => ({ default: m.MigrationPage }))) },
  { path: '/documents/prior-system', element: lazy(() => import('./PriorRecords').then((m) => ({ default: m.PriorRecordsPage }))) }, { path: '/documents/prior-system/:id', element: lazy(() => import('./PriorRecords').then((m) => ({ default: m.PriorRecordPage }))) },
] });
registerRecordExtras('member', (record, _def, can) => ({ tabs: can('feature.prior_system') ? [{ key: 'prior-records', label: 'Prior system records', children: <PriorList memberId={record.id} /> }] : [] }));
