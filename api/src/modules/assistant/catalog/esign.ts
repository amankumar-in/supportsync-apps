// Assistant catalog: staff e-signature routes (/api/esign).
import { route, skip } from '../catalog.js';

route('GET /api/esign/inbox', 'get_signature_inbox', 'Get signature requests needing attention', 'read', 'Lists signature requests waiting on staff or signers.');
route('GET /api/esign/suggest', 'list_suggested_signers', 'Suggest signers for a member', 'read', 'Lists likely signers for a member.', { fields: { member: 'member id' } });
route('POST /api/esign/requests', 'create_signature_request', 'Set up a signature request', 'draft', 'Creates a signature request from a document or template. Nothing goes to signers until it is sent.', { fields: { document_id: 'id of the document', template_id: 'id of the template', record_id: 'id of the related record', signers: 'who signs: kind member, helper, staff or outside, with name' } });
route('GET /api/esign/requests/:id', 'get_signature_request', 'Get a signature request', 'read', 'Returns a signature request with its signers, fields and progress. id: the request.');
route('PUT /api/esign/requests/:id', 'update_signature_request', 'Change a signature request draft', 'draft', 'Changes signers, order, identity check, message, expiry and fields before sending. id: the request.');
route('POST /api/esign/requests/:id/send', 'send_signature_request', 'Send for signature', 'final', 'Sends the request to its signers. id: the request.', { contacts: true });
route('POST /api/esign/requests/:id/remind', 'remind_signers', 'Remind signers', 'final', 'Sends a reminder to signers who have not signed. id: the request.', { contacts: true });
route('GET /api/esign/requests/:id/verify', 'get_signed_document_check', 'Check a signed document', 'read', 'Verifies that the signed document and its record are unchanged. id: the request.');
route('POST /api/esign/requests/:id/void', 'cancel_signature_request', 'Cancel a signature request', 'final', 'Cancels a request with a reason; signing links stop working and it stays on file. id: the request.');

skip('the person signs on the screen', 'POST /api/esign/requests/:id/signers/:signer/explained', 'POST /api/esign/requests/:id/signers/:signer/verbal');
skip('makes a signing link', 'POST /api/esign/requests/:id/my-link', 'POST /api/esign/requests/:id/signers/:signer/link', 'POST /api/esign/requests/:id/signers/:signer/in-person');
