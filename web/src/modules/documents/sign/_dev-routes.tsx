// TEMPORARY (deleted after visual checks): registers the signing routes when the module index is not there yet.
import { registerModule } from '../../registry';
import { SigningInboxPage } from './SigningInboxPage';
import { SignRequestPage } from './SignRequestPage';
registerModule({ routes: [{ path: 'documents/signing', element: SigningInboxPage }, { path: 'documents/signing/:id', element: SignRequestPage }] });
