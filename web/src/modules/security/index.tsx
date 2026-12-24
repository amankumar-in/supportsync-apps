// Emergency access: the button on the member list and the banner on a member opened that way.
import { lazy } from '../../lib/ahead';
import { registerListAction, registerModule, registerRecordExtras } from '../registry';
import { EmergencyAccessButton, EmergencyBanner } from './EmergencyAccess';
import { RestrictedEntry } from './RestrictedRecords';

registerListAction('member', () => <EmergencyAccessButton />);
registerRecordExtras('member', (record, _def, can) => ({ ...(can('phi.break_glass') ? { banner: <EmergencyBanner memberId={record.id} /> } : {}), side: <RestrictedEntry memberId={record.id} /> }));
// Records with a sensitive tag, for the person who opened them with a reason.
registerModule({ routes: [{ path: '/restricted/:memberId', element: lazy(() => import('./RestrictedRecords').then((m) => ({ default: m.RestrictedRecordsPage }))) }] });
