// Staff-side additions for the member app (the "Member app" tab on a member record). Registered at start-up.
import { registerRecordExtras } from '../../modules/registry';
import { MemberAppTab } from './MemberAppTab';

registerRecordExtras('member', (record) => ({ tabs: [{ key: 'member-app', label: 'Member app', children: <MemberAppTab member={record} /> }] }));
