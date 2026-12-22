// Emergency access: the button on the member list and the banner on a member opened that way.
import { registerListAction, registerRecordExtras } from '../registry';
import { EmergencyAccessButton, EmergencyBanner } from './EmergencyAccess';

registerListAction('member', () => <EmergencyAccessButton />);
registerRecordExtras('member', (record, _def, can) => (can('phi.break_glass') ? { banner: <EmergencyBanner memberId={record.id} /> } : {}));
