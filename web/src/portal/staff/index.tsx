// Staff-side additions for the member app (the "Member app" tab on a member record). Registered at start-up.
import { lazy } from 'react';
import { registerModule, registerRecordExtras } from '../../modules/registry';
import { MemberAppTab } from './MemberAppTab';

registerModule({ routes: [{ path: '/admin/member-app', element: lazy(() => import('./SettingsPage').then((m) => ({ default: m.MemberAppSettingsPage }))) }] });
registerRecordExtras('member', (record) => ({ tabs: [{ key: 'member-app', label: 'Member app', children: <MemberAppTab member={record} /> }] }));
