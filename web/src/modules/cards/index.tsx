// Card scanning: on the member list, on a member (ID), and on Coverage and check-in (insurance).
import { registerListAction, registerRecordExtras } from '../registry';
import '../../styles/cards.css';
import { ScanCardButton } from './ScanCardButton';

registerListAction('member', () => <ScanCardButton kind="id" />);
registerRecordExtras('member', (record) => ({ actions: <ScanCardButton kind="id" memberId={record.id} /> }));
